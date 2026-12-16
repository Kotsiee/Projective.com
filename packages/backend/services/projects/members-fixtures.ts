import type {
	MemberInvite,
	MemberRequest,
	MemberRole,
	MemberRosterPage,
	MemberRosterParams,
	MemberSession,
	MemberStageRef,
	MemberViewerCaps,
	ProjectDetail,
	ProjectFormat,
	ProjectMemberRow,
	ProjectParty,
	RemovalImpact,
	SessionAttendance,
} from "@projective/types/projects";
import { findProjectDetail } from "./detail-fixtures.ts";
import { mockAvatar } from "../../mocks/assets.ts";
import {
	expandChannelRef,
	findStageChannel,
	NO_REMOVAL_IMPACT,
	stageAssignmentOf,
} from "@projective/types/projects";

/**
 * projects members fixtures — the fat {@link ProjectBackendService}'s in-memory answer for the Members
 * roster read (`/projects/[projectId]/members` + the channel-scoped variant), while
 * `PROJECTS_BACKEND_LIVE` is off (thin-frontend pattern, root CLAUDE.md §10). Rather than author a second
 * corpus this DERIVES the rich {@link MemberRosterPage} deterministically from the same
 * {@link ProjectDetail} the sidebar uses — so the roster always agrees with the engagement that linked
 * to it — and the live path (RLS-scoped `projects.project_participants` + `org.*_members` +
 * `projects.invitations`) replaces this builder behind the same gate with zero shape churn. No RNG: a
 * small slug/id hash gives stable per-engagement variation, and a fixed reference clock keeps join dates
 * / invite ages identical across SSR and the client refetch.
 *
 * It also honours the DEV-ONLY simulation hints ({@link MemberRosterParams.simViewer} /
 * `simProjectType` / `simPendingInvites`) the Dev Tools Context Switcher passes, so the surface can be
 * exercised across every role, project type, and invite state — the live path ignores them.
 */

// #region Reference clock + avatars
/** A fixed reference "now" so derived join dates / invite ages are SSR==client stable (no `Date.now`). */
const NOW = Date.parse("2026-07-17T16:20:00.000Z");
const DAY = 86_400_000;
/** The REAL clock, read once per process — the declined invitations are dated against it (see `buildInvites`). */
const TODAY = Date.now();

const FACE = (id: string) => mockAvatar(id);

/**
 * A supporting cast that fills the roster out so EVERY role badge is demonstrable on any engagement
 * (the derived `detail.members` only ever carries owner / client-or-freelancer / plain member seats).
 * Each carries the role it joins as.
 */
const EXTRA_CAST: ReadonlyArray<{ party: ProjectParty; role: MemberRole }> = [
	{
		party: {
			name: "Sol Nakamura",
			avatar: FACE("photo-1531123897727-8f129e1688ce"),
			handle: "sol",
		},
		role: "admin",
	},
	{
		party: { name: "Dara Okafor", avatar: FACE("photo-1544005313-94ddf0286df2"), handle: "dara" },
		role: "manager",
	},
	{
		party: { name: "Theo Marsh", avatar: FACE("photo-1500648767791-00dcc994a43e"), handle: "theo" },
		role: "freelancer",
	},
	{
		party: {
			name: "Priya Raman",
			avatar: FACE("photo-1438761681033-6461ffad8d80"),
			handle: "priya",
		},
		role: "member",
	},
	{
		party: { name: "Jonah Reed", avatar: null, handle: "jonah-guest" },
		role: "guest",
	},
];
// #endregion

// #region Deterministic helpers
/** A tiny stable hash of a string → non-negative int (no RNG; SSR/resume stable). */
function hash(s: string): number {
	let h = 0;
	for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
	return h;
}

/** A contact email for a party — the handle when present, else a slugified name. */
function emailOf(party: ProjectParty): string {
	const local = (party.handle ?? party.name.toLowerCase().replace(/[^a-z0-9]+/g, ".")).replace(
		/^\.+|\.+$/g,
		"",
	);
	return `${local || "member"}@projective.app`;
}

/** Deterministic presence off an id hash. */
function presenceOf(id: string): "online" | "away" | "offline" {
	const wheel = ["online", "away", "offline"] as const;
	return wheel[hash(id) % 3];
}

/** A pre-formatted absolute join date ("Jul 14, 2026") from a UTC ms — SSR==client stable. */
function dateLabel(ms: number): string {
	const d = new Date(ms);
	const MONTHS = [
		"Jan",
		"Feb",
		"Mar",
		"Apr",
		"May",
		"Jun",
		"Jul",
		"Aug",
		"Sep",
		"Oct",
		"Nov",
		"Dec",
	];
	return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/** A pre-formatted relative age ("2 days ago") from a UTC ms. */
function agoLabel(ms: number): string {
	const diff = Math.max(0, NOW - ms);
	const days = Math.round(diff / DAY);
	if (days <= 0) return "Today";
	if (days === 1) return "Yesterday";
	if (days < 7) return `${days} days ago`;
	const weeks = Math.round(days / 7);
	return weeks === 1 ? "1 week ago" : `${weeks} weeks ago`;
}
// #endregion

// #region Effective stages / format
/**
 * The effective stage set for the roster, honouring a dev project-type override. A pipeline exposes its
 * multi-stage list; a one-off collapses to a single "Full delivery" milestone; a session engagement has
 * no delivery stages (assignment is session-based). Non-overridden, it mirrors the detail's own stages.
 */
function effectiveStages(detail: ProjectDetail, format: ProjectFormat): MemberStageRef[] {
	if (format === "session") return [];
	if (format === "one_off") return [{ id: "stage-0", name: "Full delivery" }];
	const stages = detail.channels.stages.map((s) => ({ id: s.id, name: s.name }));
	return stages.length > 0 ? stages : [{ id: "stage-0", name: "Delivery" }];
}
// #endregion

// #region Viewer role / capabilities
/** The management gate for a role — Client · Owner · Admin · Manager oversee; everyone else does not. */
function capsFor(role: MemberRole): MemberViewerCaps {
	const manages = role === "client" || role === "owner" || role === "admin" || role === "manager";
	// A manager can assign + edit + remove + invite (task §3/§2), same as owner/admin; only the
	// authority TIER differs, which the live path will refine (e.g. a manager cannot demote an owner).
	return {
		canManage: manages,
		canInvite: manages,
		canAssign: manages,
		canEditRoles: manages,
		canRemove: manages,
	};
}

/** Map the thin detail viewer role onto the richer roster role vocabulary. */
function roleFromViewer(detail: ProjectDetail): MemberRole {
	// `detail.viewerRole` is `owner|admin|freelancer|client|member` — all valid MemberRole values.
	return detail.viewerRole as MemberRole;
}

interface ViewerResolution {
	role: MemberRole;
	caps: MemberViewerCaps;
	/** Whether the (freelancer) viewer is assigned to the routed stage/channel — drives visibility. */
	assigned: boolean;
	/** A dev simulation is in effect — inject a distinct "You" row rather than marking an existing one. */
	simulated: boolean;
}

/** Resolve the acting viewer's effective role + caps, honouring the dev `simViewer` override. */
function resolveViewer(
	detail: ProjectDetail,
	sim: MemberRosterParams["simViewer"],
): ViewerResolution {
	switch (sim) {
		case "owner_admin":
			return { role: "admin", caps: capsFor("admin"), assigned: true, simulated: true };
		case "manager":
			return { role: "manager", caps: capsFor("manager"), assigned: true, simulated: true };
		case "freelancer_assigned":
			return { role: "freelancer", caps: capsFor("freelancer"), assigned: true, simulated: true };
		case "freelancer_unassigned":
			return { role: "freelancer", caps: capsFor("freelancer"), assigned: false, simulated: true };
		default: {
			const role = roleFromViewer(detail);
			const caps = capsFor(role);
			// A real freelancer viewer is assigned when the engagement is one they contribute to; the
			// detail's viewerIsClient already tells the client side apart. Treat a non-managing viewer as
			// assigned by default (they were routed into this channel), so they see co-assigned collaborators.
			return { role, caps, assigned: true, simulated: false };
		}
	}
}
// #endregion

// #region Member rows
/** The full participant list, deterministically enriched from the detail + supporting cast. */
function baseRows(detail: ProjectDetail, stages: MemberStageRef[]): ProjectMemberRow[] {
	const seed = hash(detail.slug);
	const stageName = (i: number) => stages[i % Math.max(1, stages.length)]?.name;

	// The derived detail members (owner + counterparty + a couple of plain seats) …
	const seen = new Set<string>();
	const parties: Array<{ party: ProjectParty; role: MemberRole }> = [];
	for (const m of detail.members) {
		const key = m.party.handle ?? m.party.name;
		if (seen.has(key)) continue;
		seen.add(key);
		parties.push({ party: m.party, role: m.role as MemberRole });
	}
	// … augmented so every badge (admin · manager · freelancer · member · guest) is demonstrable.
	for (const extra of EXTRA_CAST) {
		const key = extra.party.handle ?? extra.party.name;
		if (seen.has(key)) continue;
		seen.add(key);
		parties.push(extra);
	}

	// Affiliations, derived from facts the detail already holds: a contributor may deliver through one of
	// the engagement's hired teams, and the client-side seats belong to the paying business.
	const hiredTeam = detail.channels.teams[0] ?? null;
	const clientBusiness = detail.client;
	const BUSINESS_ROLE: Partial<Record<MemberRole, string>> = {
		client: "Owner",
		admin: "Admin",
		manager: "Manager",
	};

	return parties.map((p, i) => {
		const id = `${detail.slug}-mem-${p.party.handle ?? i}`;
		// Contributors deliver on 1–2 stages; observers/leadership carry none. Deterministic off the seed.
		const isContributor = p.role === "freelancer" || p.role === "member";
		const team = hiredTeam && p.role === "freelancer" && (seed + i) % 3 === 0
			? { id: hiredTeam.teamId, name: hiredTeam.teamName }
			: null;
		const businessRole = BUSINESS_ROLE[p.role];
		const business = clientBusiness && businessRole
			? { name: clientBusiness.name, role: businessRole }
			: null;
		const assigned: string[] = [];
		if (isContributor && stages.length > 0) {
			assigned.push(stageName(seed + i)!);
			if ((seed + i) % 2 === 0 && stages.length > 1) assigned.push(stageName(seed + i + 1)!);
		}
		const openTickets = isContributor ? (seed + i * 7) % 5 : 0;
		const joinedMs = NOW - ((seed % 40) + i * 6 + 3) * DAY;
		const stagesHeld = [...new Set(assigned)];
		return {
			id,
			party: p.party,
			email: emailOf(p.party),
			role: p.role,
			assignment: null, // resolved per-channel in `scopeRows`
			presence: presenceOf(id),
			assignedStages: stagesHeld,
			openTickets,
			ticketsLabel: openTickets > 0 ? `${openTickets} open` : "—",
			joinedAt: new Date(joinedMs).toISOString(),
			joinedLabel: dateLabel(joinedMs),
			isViewer: false,
			impact: impactOf(seed + i, openTickets, stagesHeld.length),
			team,
			business,
		};
	});
}

/**
 * What removing this participant would touch, derived from the same seed as their open tickets.
 *
 * Spread deliberately so every branch of `removalNotices` is reachable from the stub: a contributor's
 * open tickets split between claimed and submitted on the seed, a held stage counts as started on
 * alternate rows, and leadership — with no tickets and no stages — lands on the "no financial
 * consequence" sentence. Nothing here is a claim about a real ticket; it is the fixture's answer to
 * the question the live path counts from `projects.tickets` and `project_stages.status`.
 */
function impactOf(seed: number, openTickets: number, stagesHeld: number): RemovalImpact {
	if (openTickets === 0 && stagesHeld === 0) return NO_REMOVAL_IMPACT;
	const submittedTickets = openTickets > 0 && seed % 3 === 0 ? 1 : 0;
	return {
		claimedTickets: Math.max(0, openTickets - submittedTickets),
		submittedTickets,
		startedStages: stagesHeld > 0 ? Math.min(stagesHeld, 1 + (seed % 2)) : 0,
	};
}

/**
 * Resolve each row's `assignment` on the routed stage through `stageAssignmentOf` (Decision #145): a
 * row holding the stage is a contributor, unassigned oversight an observer, and anyone else `null` —
 * which `findMemberRoster` then leaves off the stage's roster. `stageName` is `null` off a stage
 * channel and in project scope, where assignment stays null and `assignedStages` carries the picture.
 */
function withAssignment(rows: ProjectMemberRow[], stageName: string | null): ProjectMemberRow[] {
	if (stageName === null) return rows;
	return rows.map((r) => ({
		...r,
		assignment: stageAssignmentOf(r.role, r.assignedStages.includes(stageName)),
	}));
}

/** The routed stage's name as `assignedStages` spells it, or `null` off a stage channel. */
function routedStageName(
	identity: { isStage: boolean; stageId: string | null; name: string | null },
	stages: readonly MemberStageRef[],
): string | null {
	if (!identity.isStage) return null;
	const byId = stages.find((stage) => stage.id === identity.stageId);
	if (byId) return byId.name;
	// A one-off collapses its milestones into one delivery stage; every stage room is that stage.
	if (stages.length === 1) return stages[0].name;
	return identity.name;
}

/** Prepend a distinct simulated "You" row (dev sim), or mark the best-fit existing row as the viewer. */
function markViewer(
	rows: ProjectMemberRow[],
	viewer: ViewerResolution,
	stages: MemberStageRef[],
	scope: "channel" | "project",
	isStageChannel: boolean,
): { rows: ProjectMemberRow[]; viewerId: string } {
	if (viewer.simulated) {
		const you: ProjectMemberRow = {
			id: "you",
			party: {
				name: "You (simulated)",
				avatar: FACE("photo-1527980965255-d3b416303d12"),
				handle: "you",
			},
			email: "you@projective.app",
			role: viewer.role,
			assignment: scope === "channel" && isStageChannel
				? stageAssignmentOf(viewer.role, viewer.assigned)
				: null,
			presence: "online",
			assignedStages: viewer.assigned && viewer.role === "freelancer" && stages.length > 0
				? [stages[0].name]
				: [],
			openTickets: viewer.role === "freelancer" && viewer.assigned ? 2 : 0,
			ticketsLabel: viewer.role === "freelancer" && viewer.assigned ? "2 open" : "—",
			joinedAt: new Date(NOW - 12 * DAY).toISOString(),
			joinedLabel: dateLabel(NOW - 12 * DAY),
			isViewer: true,
		};
		return { rows: [you, ...rows], viewerId: "you" };
	}
	// Real session: mark the leadership seat (owner/client) as the acting viewer, else the first row.
	const idx = rows.findIndex((r) => r.role === "owner" || r.role === "client");
	const at = idx >= 0 ? idx : 0;
	const marked = rows.map((r, i) => (i === at ? { ...r, isViewer: true } : r));
	return { rows: marked, viewerId: rows[at]?.id ?? "viewer" };
}

/**
 * Apply the access-visibility rule (task §1): oversight roles (client/owner/admin/manager) see EVERY
 * participant; a freelancer/member/guest sees only leadership plus the collaborators they share the
 * routed stage / public channel with (an ASSIGNED freelancer), or just leadership + themselves (an
 * UNASSIGNED one).
 */
function visibleTo(
	rows: ProjectMemberRow[],
	viewer: ViewerResolution,
	scope: "channel" | "project",
	isStageChannel: boolean,
	viewerStages: string[],
): ProjectMemberRow[] {
	if (viewer.caps.canManage) return rows; // oversight — full roster
	const LEADERSHIP: MemberRole[] = ["client", "owner", "admin", "manager"];
	const publicChannel = scope === "channel" && !isStageChannel;
	return rows.filter((r) => {
		if (r.isViewer) return true;
		if (LEADERSHIP.includes(r.role)) return true;
		if (!viewer.assigned) return false; // an unassigned freelancer sees only leadership + self
		if (publicChannel) return true; // a public channel is visible to any assigned contributor
		if (scope === "channel") return r.assignment !== null; // co-assigned on this stage
		return r.assignedStages.some((s) => viewerStages.includes(s)); // shares an assigned stage
	});
}
// #endregion

// #region Invitations
/**
 * A deterministic pending-invitation queue (only surfaced to a managing viewer).
 *
 * Every third project also carries a DECLINED identity-addressed invitation to `@juno` (declined
 * 5 days ago — inside the 48-day re-invitation cooldown) and every project one to `@kenji` declined
 * 60 days ago (outside it), so both sides of the cooldown rule are reachable from the stub: on
 * `/@juno` a third of the viewer's Add-to-project rows are locked with the date, on `/@kenji` none.
 *
 * The two declines are dated against the REAL clock, not the corpus's pinned `NOW` — the one
 * deliberate exception in this file. A cooldown is a relation to today (the write path and the
 * refusal both read `Date.now()`), so a decline pinned to the corpus clock would have stopped being
 * active 48 days after the corpus was written and the locked row would be unreachable from the stub
 * for good. Their `invitedLabel` is fixed text for the same reason.
 */
function buildInvites(detail: ProjectDetail, stages: MemberStageRef[]): MemberInvite[] {
	const seed = hash(detail.slug);
	const inviter = detail.owner.name;
	const seeds: ReadonlyArray<
		{
			email: string;
			handle?: string;
			role: MemberRole;
			withStage: boolean;
			ageDays: number;
			declinedDaysAgo?: number;
		}
	> = [
		{ email: "casey.wong@studio.co", role: "freelancer", withStage: true, ageDays: 2 },
		{ email: "m.alvarez@agency.io", role: "member", withStage: true, ageDays: 5 },
		{ email: "riley.finance@corp.com", role: "manager", withStage: false, ageDays: 9 },
		...(seed % 3 === 0
			? [{
				email: "@juno",
				handle: "@juno",
				role: "freelancer" as const,
				withStage: true,
				ageDays: 6,
				declinedDaysAgo: 5,
			}]
			: []),
		{
			email: "@kenji",
			handle: "@kenji",
			role: "freelancer",
			withStage: true,
			ageDays: 62,
			declinedDaysAgo: 60,
		},
	];
	const today = TODAY;
	const invites: MemberInvite[] = seeds.map((s, i) => {
		const stage = s.withStage && stages.length > 0 ? stages[(seed + i) % stages.length] : null;
		const declined = s.declinedDaysAgo !== undefined;
		const at = (declined ? today : NOW) - s.ageDays * DAY;
		const declinedAt = declined
			? new Date(today - (s.declinedDaysAgo as number) * DAY).toISOString()
			: null;
		return {
			id: `${detail.slug}-inv-${i}`,
			email: s.email,
			handle: s.handle ?? null,
			role: s.role,
			stageId: stage?.id ?? null,
			stageName: stage?.name ?? null,
			invitedBy: inviter,
			invitedAt: new Date(at).toISOString(),
			invitedLabel: declined ? `${s.ageDays} days ago` : agoLabel(at),
			status: declined ? "declined" : s.ageDays > 7 ? "expired" : "pending",
			declinedAt,
		};
	});

	/*
	 * One ACCEPTED invitation, linked to the row it brought in — Theo Marsh, the supporting cast's
	 * freelancer, whose participant id `baseRows` mints from his handle. It is addressed to the stage he
	 * contributes to, so a stage-scoped roster of that stage lists it and a sibling stage's does not,
	 * and the "Remove" action on an accepted record has a real member to act on. Pinned to the corpus
	 * clock like every non-decline.
	 */
	const theo = stages.find((s) => s.name === stageNameFor(detail, stages, "theo")) ??
		stages[0] ?? null;
	const acceptedAt = NOW - 4 * DAY;
	invites.push({
		id: `${detail.slug}-inv-accepted`,
		email: "@theo",
		handle: "@theo",
		role: "freelancer",
		stageId: theo?.id ?? null,
		stageName: theo?.name ?? null,
		invitedBy: inviter,
		invitedAt: new Date(acceptedAt - 2 * DAY).toISOString(),
		invitedLabel: agoLabel(acceptedAt - 2 * DAY),
		status: "accepted",
		acceptedAt: new Date(acceptedAt).toISOString(),
		memberId: `${detail.slug}-mem-theo`,
	});

	/*
	 * One emailed invitation whose reader reported it reached the wrong person (PJ-17, Decision #753):
	 * withdrawn by the report, it stays on the list badged "Wrong address" until the client dismisses
	 * it. Its own id, like the accepted one, so the indexed seeds above keep their ids.
	 */
	const reportedAt = NOW - 3 * DAY;
	invites.push({
		id: `${detail.slug}-inv-wrong`,
		email: "sam.lee@oldmail.net",
		handle: null,
		role: "member",
		stageId: null,
		stageName: null,
		invitedBy: inviter,
		invitedAt: new Date(reportedAt - DAY).toISOString(),
		invitedLabel: agoLabel(reportedAt - DAY),
		status: "wrong_recipient",
	});
	return invites;
}

/**
 * The name of the FIRST stage a cast member contributes to, by the same arithmetic `baseRows` uses to
 * assign it — so the accepted invitation above names a stage its member is actually on. `undefined`
 * when the person is not on the roster or holds no stage.
 */
function stageNameFor(
	detail: ProjectDetail,
	stages: MemberStageRef[],
	handle: string,
): string | undefined {
	return baseRows(detail, stages).find((r) => r.party.handle === handle)?.assignedStages[0];
}
// #endregion

// #region Requests
/**
 * The people who have APPLIED to an engagement — kept apart from {@link EXTRA_CAST} because an
 * applicant is, by definition, not yet on the roster. One is a team so the team-lead application is
 * reachable from the stub; one wrote no cover note so the quiet case renders too.
 */
const APPLICANT_CAST: ReadonlyArray<
	{ party: ProjectParty; kind: "freelancer" | "team"; note: string | null }
> = [
	{
		party: { name: "Ivy Chen", avatar: FACE("photo-1534528741775-53994a69daeb"), handle: "ivy" },
		kind: "freelancer",
		note: "I shipped a near-identical onboarding flow last quarter and can start on Monday.",
	},
	{
		party: {
			name: "Mateo Silva",
			avatar: FACE("photo-1506794778202-cad84cf45f1d"),
			handle: "mateo",
		},
		kind: "freelancer",
		note: null,
	},
	{
		party: { name: "Northwind Studio", avatar: null, handle: "northwind" },
		kind: "team",
		note: "Our three-person team covers research, UI and front-end build for this stage.",
	},
];

/**
 * A deterministic queue of open applications (only surfaced to a managing viewer, and only on an
 * engagement with stages to apply to). One to three applicants per project off the slug hash, each
 * addressed to a stage, so the stage filter and a stage page's narrowing both have something to do.
 * A request the stub has already answered is dropped by the service, not here.
 */
function buildRequests(detail: ProjectDetail, stages: MemberStageRef[]): MemberRequest[] {
	if (stages.length === 0) return [];
	const seed = hash(detail.slug);
	const count = 1 + (seed % APPLICANT_CAST.length);
	return APPLICANT_CAST.slice(0, count).map((applicant, i) => {
		const stage = stages[(seed + i) % stages.length];
		const at = NOW - (i * 2 + 1) * DAY;
		return {
			id: `${detail.slug}-req-${i}`,
			applicant: applicant.party,
			applicantKind: applicant.kind,
			stageId: stage.id,
			stageName: stage.name,
			roleName: null,
			message: applicant.note,
			appliedAt: new Date(at).toISOString(),
			appliedLabel: agoLabel(at),
		};
	});
}

/**
 * The fixture request an application id names, with the project it was made to — the stub accept's
 * way back from a bare id to the person it seats. `undefined` for an id this corpus never minted.
 */
export function findFixtureRequest(
	applicationId: string,
): { projectId: string; request: MemberRequest; stages: MemberStageRef[] } | undefined {
	const match = /^(.+)-req-\d+$/.exec(applicationId);
	if (!match) return undefined;
	const detail = findProjectDetail(match[1]);
	if (!detail) return undefined;
	const stages = effectiveStages(detail, detail.format);
	const request = buildRequests(detail, stages).find((r) => r.id === applicationId);
	return request ? { projectId: match[1], request, stages } : undefined;
}
// #endregion

// #region Session seats
const SLOT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const SLOT_MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec",
] as const;

/** Whether a role books a seat on a session (the attendee side) rather than hosting it. */
function attendsSessions(role: MemberRole): boolean {
	return role === "client" || role === "member" || role === "guest";
}

/**
 * The seat picture of a `session` engagement, and each attendee's standing, derived off the slug hash:
 * every other engagement is a group cohort (a third of those uncapped), the rest a 1-1 booking. The
 * attendance spread reaches all three states on any roster large enough to show them.
 */
function sessionSeats(
	detail: ProjectDetail,
	rows: ProjectMemberRow[],
): { session: MemberSession; rows: ProjectMemberRow[] } {
	const seed = hash(detail.slug);
	const group = seed % 2 === 0;
	const wheel: SessionAttendance[] = ["confirmed", "confirmed", "pending", "declined"];
	let attendees = 0;
	const marked = rows.map((row) => {
		if (!attendsSessions(row.role)) return row;
		if (!group && attendees > 0) return row;
		attendees += 1;
		const attendance = attendees === 1 ? "confirmed" : wheel[hash(row.id) % wheel.length];
		return { ...row, attendance };
	});
	const slot = new Date(NOW + ((seed % 5) + 1) * DAY);
	slot.setUTCHours([10, 14, 16][seed % 3], 30, 0, 0);
	return {
		session: {
			mode: group ? "group" : "solo",
			seatCap: group ? (seed % 3 === 0 ? null : 12) : 1,
			seatsTaken: marked.filter((row) => row.attendance === "confirmed").length,
			nextSlotLabel: `${SLOT_WEEKDAYS[slot.getUTCDay()]} ${slot.getUTCDate()} ${
				SLOT_MONTHS[slot.getUTCMonth()]
			} · ${String(slot.getUTCHours()).padStart(2, "0")}:30 UTC`,
		},
		rows: marked,
	};
}
// #endregion

// #region Public builder
/**
 * Resolve the routed channel's identity (name + kind + whether it is a stage, and which), or null in
 * project scope. `stageId` is the stage's OWN id (`StageChannel.stageId`, the key the roster's stages
 * and invitations carry) — equal to the channel id in this corpus, and still read from its own field
 * so a consumer that later meets a real `comms` channel id is not surprised.
 */
function channelIdentity(
	detail: ProjectDetail,
	channelId: string | null,
): {
	name: string | null;
	kind: MemberRosterPage["channelKind"];
	isStage: boolean;
	stageId: string | null;
} {
	const none = { name: null, kind: null, isStage: false, stageId: null };
	if (!channelId) return none;
	// `discussion` is the room it stands for — a Task's stage, or the project-wide room.
	channelId = expandChannelRef(detail, channelId);
	const { general, stages, teams, dms } = detail.channels;
	for (const c of general) {
		if (c.id === channelId) return { name: c.name, kind: "general", isStage: false, stageId: null };
	}
	const stage = findStageChannel(stages, channelId);
	if (stage) return { name: stage.name, kind: "stage", isStage: true, stageId: stage.stageId };
	for (const t of teams) {
		for (const c of t.channels) {
			if (c.id === channelId) return { name: c.name, kind: "team", isStage: false, stageId: null };
		}
	}
	for (const d of dms) {
		if (d.chatId === channelId) {
			return { name: d.party.name, kind: "dm", isStage: false, stageId: null };
		}
	}
	// An unknown segment (e.g. the roster reached via `/projects/{slug}/members`) — treat as project scope.
	return none;
}

/** Build the full {@link MemberRosterPage} for the request (the stub read path). */
export function findMemberRoster(params: MemberRosterParams): MemberRosterPage | undefined {
	const detail = findProjectDetail(params.projectId);
	if (!detail) return undefined;

	const channelId = params.channelId ?? null;
	const identity = channelIdentity(detail, channelId);
	// A `/projects/{slug}/members` (or an unresolved channel) is project scope.
	const scope: "channel" | "project" = channelId && identity.kind ? "channel" : "project";

	const format: ProjectFormat = params.simProjectType ?? detail.format;
	const stages = effectiveStages(detail, format);
	const viewer = resolveViewer(detail, params.simViewer);

	const stageName = scope === "channel" ? routedStageName(identity, stages) : null;
	const rows = withAssignment(baseRows(detail, stages), stageName);
	const marked = markViewer(rows, viewer, stages, scope, identity.isStage);
	const seats = format === "session" ? sessionSeats(detail, marked.rows) : null;
	const allRows = seats?.rows ?? marked.rows;
	const viewerStages = allRows.find((r) => r.id === marked.viewerId)?.assignedStages ?? [];
	// A stage's roster is the people who can act on it (Decision #145).
	const rostered = stageName === null ? allRows : allRows.filter((r) => r.assignment !== null);
	const visible = visibleTo(rostered, viewer, scope, identity.isStage, viewerStages);

	// Both queues are a management concern — only a managing viewer sees them, and the dev toggles can
	// force each off/on. Total counts the full participant list (independent of the viewer's visibility).
	const includeInvites = viewer.caps.canInvite && (params.simPendingInvites ?? true);
	const invites = includeInvites ? buildInvites(detail, stages) : [];
	const includeRequests = viewer.caps.canInvite && (params.simPendingRequests ?? true);
	const requests = includeRequests ? buildRequests(detail, stages) : [];

	return {
		scope,
		projectId: params.projectId,
		channelId: scope === "channel" ? channelId : null,
		channelName: scope === "channel" ? identity.name : null,
		channelKind: scope === "channel" ? identity.kind : null,
		stageId: scope === "channel" ? identity.stageId : null,
		projectTitle: detail.title,
		format,
		members: visible,
		invites,
		requests,
		session: seats?.session ?? null,
		stages,
		viewerId: marked.viewerId,
		viewerRole: viewer.role,
		viewerCaps: viewer.caps,
		// No fixture engagement is billed to a business; the Dev Context Switcher's "Paying client"
		// axis is how the ticket-delegation action (Decision #294) is reached here.
		businessClient: params.simBusinessClient ?? false,
		total: rostered.length,
	};
}
// #endregion
