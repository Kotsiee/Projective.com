import {
	accessOf,
	type DmChannel,
	isTaskProject,
	type ProjectChannel,
	type ProjectDetail,
	type ProjectMember,
	type ProjectParty,
	type ProjectStatus,
	type ProjectStructure,
	type ProjectSummary,
	type ProjectViewerRole,
	type StageChannel,
	type StageDisplay,
	stageDisplayFromTickets,
	type StageStatus,
	type TeamChannel,
	type TicketStatus,
} from "@projective/types/projects";
import { ACTOR_HANDLE, allProjects } from "./fixtures.ts";
import { matchesProjectKey } from "./project-identity.ts";
import { fixtureStructureOf } from "./structure-fixtures.ts";
import { SLUG_ALPHABET, SLUG_BODY_LENGTH, SLUG_PREFIXES } from "@projective/types/slugs";
import { mockAvatar, mockCover } from "../../mocks/assets.ts";

/**
 * projects detail fixtures — the fat {@link ProjectBackendService}'s in-memory answer for the deep
 * single-engagement read behind the Project Details sidebar, while `PROJECTS_BACKEND_LIVE` is off
 * (thin-frontend pattern, root CLAUDE.md §10). Rather than hand-author a second parallel corpus, this
 * DERIVES the rich {@link ProjectDetail} deterministically from the same {@link ProjectSummary} rows
 * the feed uses — so the detail view always agrees with the card that linked to it, and the live path
 * (RLS-scoped `projects.*` + `projects.channels` + assigned `org.team_members` reads) replaces this
 * builder behind the same gate with zero shape churn (the projection is already the SSOT
 * {@link ProjectDetailSchema}). No RNG — a small slug hash gives stable per-engagement variation.
 */

// #region Avatars & supporting cast (Unsplash crops — open registry, DESIGN_SYSTEM.md §C.4)
const FACE = (id: string) => mockAvatar(id);
const SCENE = (id: string) => mockCover(id, 640, 280);

/** A rotating supporting cast for members / DMs (beyond the row's owner + counterparty). */
const CAST: readonly ProjectParty[] = [
	{ name: "Ivy Chen", avatar: FACE("photo-1487412720507-e7ab37603c6f"), handle: "ivy" },
	{ name: "Marcus Lee", avatar: FACE("photo-1519085360753-af0119f7cbe7"), handle: "marcus" },
	{ name: "Aria Novak", avatar: FACE("photo-1524504388940-b1c1722653e1"), handle: "aria" },
	{ name: "Ravi Menon", avatar: FACE("photo-1508214751196-bcfd4ca60f91"), handle: "ravi" },
];

/** Service banner scenes, chosen by slug hash so a given service is always the same. */
const BANNERS: readonly string[] = [
	SCENE("photo-1618005182384-a83a8bd57fbe"),
	SCENE("photo-1550684848-fac1c5b4e853"),
	SCENE("photo-1558655146-9f40138edfeb"),
	SCENE("photo-1620121692029-d088224ddc74"),
];
// #endregion

// #region Deterministic helpers
/** A tiny stable hash of a slug → non-negative int (no RNG; SSR/resume stable). */
function hash(slug: string): number {
	let h = 0;
	for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
	return h;
}

/**
 * An avalanche over {@link hash}, so nearby seeds do not produce nearby outputs.
 *
 * `hash` multiplies by 31, and 31 is 1 mod 3 — so seeds differing by a trailing digit walk a small
 * modulus in lockstep, and any stride through them lands on one residue forever. That has already
 * cost this codebase a whole class of fixture (the scheduling corpus lost every pending ballot to
 * exactly this). Mixing before taking a modulus is what makes consecutive stage indices independent.
 */
function mix32(h: number): number {
	h = Math.imul(h ^ (h >>> 16), 0x21f0aaad) >>> 0;
	h = Math.imul(h ^ (h >>> 15), 0x735a2d97) >>> 0;
	return (h ^ (h >>> 15)) >>> 0;
}

/**
 * A deterministic, WELL-FORMED `stg-…` address for a fixture stage.
 *
 * Drawn from {@link SLUG_ALPHABET} at {@link SLUG_BODY_LENGTH} symbols so it satisfies the same
 * pattern the column's CHECK enforces and `isSlug` tests. That agreement is the point: a fixture slug
 * of a shape the database would refuse makes the stub MORE permissive than production, and a route
 * that resolves all through development then 404s the day the gate is turned on.
 *
 * Seeded per symbol from the project slug, the stage index and the position, so two stages of one
 * engagement cannot collide and the corpus is stable across SSR and resume.
 */
function fixtureStageSlug(projectSlug: string, index: number): string {
	let body = "";
	for (let i = 0; i < SLUG_BODY_LENGTH; i++) {
		const seed = mix32(hash(`${projectSlug}:stage:${index}:${i}`));
		body += SLUG_ALPHABET[seed % SLUG_ALPHABET.length];
	}
	return `${SLUG_PREFIXES.stage}-${body}`;
}

/** Pick `n` distinct entries from `pool`, offset by the slug hash (stable, wraps). */
function pick<T>(pool: readonly T[], n: number, seed: number): T[] {
	const out: T[] = [];
	for (let i = 0; i < Math.min(n, pool.length); i++) out.push(pool[(seed + i) % pool.length]);
	return out;
}

/** The canonical stage vocabulary, sliced to the engagement's stage count. */
const STAGE_NAMES = [
	"Discovery",
	"Concepts",
	"Design",
	"Build",
	"Review",
	"Launch",
	"Handover",
];
// #endregion

// #region Type labels
/** A friendly type badge derived from the engagement's provider service or its kind/format. */
function typeLabelFor(row: ProjectSummary): string {
	const byService: Record<string, string> = {
		s_brand_identity: "Brand Identity",
		s_webapp_build: "Web App",
		s_motion_system: "Motion System",
	};
	if (row.serviceId && byService[row.serviceId]) return byService[row.serviceId];
	if (row.format === "session") return "Coaching";
	if (row.format === "one_off") return "One-off Project";
	return row.kind === "service" ? "Service" : "Project";
}

/** A templated description (stands in for the real `projects.description` column). */
function describe(row: ProjectSummary): string {
	const other = row.counterparty?.name ?? "an internal team";
	const noun = row.kind === "service" ? "service engagement" : "project";
	return `${row.title} is a ${row.format.replace("_", "-")} ${noun} with ${other}, ` +
		`scoped under ${row.scopeLabel}. This workspace tracks every stage, submission, and ` +
		`conversation for the engagement — from kickoff through delivery — with escrow-backed ` +
		`milestones released as each stage is accepted. Open the full page for the complete brief, ` +
		`budget breakdown, and the live board.`;
}
// #endregion

// #region Channel builders
/**
 * The project-wide room — ONE, because that is all the live schema can hold:
 * `comms.get_or_create_project_channel` dedupes `project_all` per project. It is the room
 * `/projects/{slug}/discussion` opens on every engagement that is not a Task, and a second one here
 * would be a room the stub offers and production cannot have.
 */
function generalChannels(row: ProjectSummary): ProjectChannel[] {
	return [
		{
			id: "general",
			chatId: `chan-${row.slug}-general`,
			name: "Discussion",
			kind: "general",
			unread: row.unread,
		},
	];
}

/**
 * The stage's icon-only activity signal, assigned deterministically so a couple of stages on an
 * active engagement demonstrate each state (new ticket / revision requested / stage-join invite).
 */
function stageActivityFor(
	row: ProjectSummary,
	index: number,
	status: string,
): "new_ticket" | "revision_requested" | "stage_invite" | null {
	if (status === "completed" || status === "cancelled") return null;
	const wheel = ["new_ticket", "revision_requested", "stage_invite"] as const;
	// The active stage always carries the row's headline pressure; a later draft stage may carry an
	// invite. Deterministic off the slug hash — no RNG.
	if (status === "active") return wheel[hash(row.slug) % wheel.length];
	if (status === "draft" && index === (row.completedStages ?? 0) + 1) return "stage_invite";
	return null;
}

/**
 * The settlement a fixture stage's projected status stands for: a completed stage was paid, a
 * cancelled one cancelled, a running one funded, and a draft one is open. The stub's twin of the
 * stored `project_stages.status` (PM-S3).
 */
export function fixtureStageSettlement(status: ProjectStatus): StageStatus {
	switch (status) {
		case "completed":
			return "paid";
		case "cancelled":
			return "cancelled";
		case "active":
		case "on_hold":
			return "in_progress";
		default:
			return "open";
	}
}

/**
 * A fixture stage's display status (PM-S3), by the live read's own rule (`deriveStageDisplayStatus`)
 * over the work the board's fixtures put on a stage of that status: New tickets on a draft stage, Ready
 * through In review on a running one. The lane and the board's stage refs therefore agree in the stub.
 */
export function fixtureStageDisplay(status: ProjectStatus): StageDisplay {
	const work: TicketStatus[] = status === "draft"
		? ["backlog"]
		: status === "active" || status === "on_hold"
		? ["todo", "claimed", "in_progress", "in_review"]
		: [];
	return stageDisplayFromTickets(fixtureStageSettlement(status), work.map((s) => ({ status: s })));
}

/**
 * One stage + its stage-scoped channel per stage, statuses derived from progress.
 *
 * A Task takes exactly ONE, named "Delivery" — the invariant `fn_enforce_structure_variation` holds a
 * `single_task` row to, and the name `projects.create_project` gives the implicit stage. The general
 * two-stage floor below would otherwise hand the stub a Task with a stage run the database refuses to
 * store, and the lane would draw a single-channel project from a corpus row that has two.
 */
function stageChannels(row: ProjectSummary, structure: ProjectStructure): StageChannel[] {
	const task = isTaskProject(row.format, structure);
	const total = task ? 1 : Math.min(
		STAGE_NAMES.length,
		Math.max(2, row.totalStages ?? (row.format === "session" ? 3 : 4)),
	);
	const done = Math.max(0, Math.min(total, row.completedStages ?? 0));
	const out: StageChannel[] = [];
	for (let i = 0; i < total; i++) {
		const status = i < done ? "completed" : i === done ? "active" : "draft";
		const name = task ? "Delivery" : STAGE_NAMES[i] ?? `Stage ${i + 1}`;
		out.push({
			id: `stage-${i}`,
			// A REAL `stg-…` address, not `stage-${i}`. The route resolves a stage by this, so a fixture
			// carrying a shape the column's CHECK would refuse is a stub that routes where production
			// does not.
			slug: fixtureStageSlug(row.slug, i),
			// Equal to `id` here, and deliberately still written out. The stub's channel and its stage
			// are one row, so the two keys coincide — but a consumer that read `id` because the fixture
			// let it would break the moment it met a real `comms` channel id.
			stageId: `stage-${i}`,
			name,
			order: i,
			status,
			display: fixtureStageDisplay(status),
			activity: stageActivityFor(row, i, status),
			// The fixture stages are open; the Dev Context Switcher's `stageStart` simulates a waiting one.
			waitingFor: null,
			opensAt: null,
			canOpen: false,
			channel: {
				id: `stage-${i}`,
				chatId: `chan-${row.slug}-stage-${i}`,
				name,
				kind: "stage",
				// The live stage is the one likely to carry unseen chatter.
				unread: row.unread && status === "active",
			},
		});
	}
	return out;
}

/**
 * The hired team the viewer is on, if any. In this corpus that is a team-scope engagement past draft
 * with a client on the other side: Northwind Studio — the freelancer-side team the actor belongs to —
 * was hired onto it. Business and enterprise scopes are the buying side and personal work has no
 * team, so those never have a Teams group.
 */
function teamChannels(row: ProjectSummary, stages: StageChannel[]): TeamChannel[] {
	if (row.scopeType !== "team" || !row.counterparty || row.status === "draft") return [];
	const seed = hash(row.slug);
	const held = [...new Set([0, Math.min(1, stages.length - 1)])];
	const stageName = (i: number) => stages[i]?.name ?? `Stage ${i + 1}`;

	const chan = (stageIdx: number): ProjectChannel => ({
		id: `team-core-${stageIdx}`,
		chatId: `chan-${row.slug}-team-core-${stageIdx}`,
		name: `${stageName(stageIdx)} Team`,
		kind: "team",
		sublabel: stageName(stageIdx),
		unread: row.unread && stageIdx === Math.min(row.completedStages ?? 0, stages.length - 1),
	});

	return [
		{
			teamId: row.scopeId,
			teamName: row.scopeLabel,
			avatar: row.owner.avatar ?? CAST[seed % CAST.length].avatar,
			assignedStages: held.map(stageName),
			channels: held.map(chan),
		},
	];
}

/**
 * The business client's private room on each stage (PROJECTS CH2): a business-scope engagement past
 * draft, read from its client side. A Session or a Task keeps its one conversation, so neither has one.
 */
function businessChannels(
	row: ProjectSummary,
	stages: StageChannel[],
	structure: ReturnType<typeof fixtureStructureOf>,
): ProjectChannel[] {
	if (row.scopeType !== "business" || row.status === "draft" || !viewerIsClient(row)) return [];
	if (row.format === "session" || isTaskProject(row.format, structure)) return [];
	return stages.map((stage, i) => ({
		id: `business-${i}`,
		chatId: `chan-${row.slug}-business-${i}`,
		name: stage.name,
		kind: "business",
		sublabel: null,
		unread: false,
	}));
}

/**
 * The viewer's DM threads with the other people on the roster. `chatId` is the unified `dm-{handle}`
 * id — identical to that person's thread on the global messages page — so history is shared.
 *
 * Only the thread with the counterparty carries project messages, and only when the viewer holds the
 * relationship: past draft, and in a seat other than a plain `member`, who reaches the client through
 * the shared rooms instead. Every other thread exists but was never used for this engagement.
 */
function dmChannels(row: ProjectSummary): DmChannel[] {
	const counterHandle = row.counterparty?.handle ?? null;
	const holdsRelationship = row.status !== "draft" && row.viewerRole !== "member";
	const seen = new Set<string>();
	const out: DmChannel[] = [];

	for (const { party } of membersOf(row)) {
		if (party.handle === ACTOR_HANDLE) continue;
		const chatId = `dm-${party.handle ?? party.name.toLowerCase().replace(/\s+/g, "-")}`;
		if (seen.has(chatId)) continue;
		seen.add(chatId);
		const isCounterparty = counterHandle !== null && party.handle === counterHandle;
		out.push({
			chatId,
			party,
			unread: row.unread && isCounterparty,
			hasProjectContext: isCounterparty && holdsRelationship,
		});
	}
	return out;
}
// #endregion

// #region Members
/** Participants of the engagement — owner + counterparty + a small supporting cast. */
function membersOf(row: ProjectSummary): ProjectMember[] {
	const seed = hash(row.slug);
	const out: ProjectMember[] = [
		{ id: `${row.slug}-m-owner`, party: row.owner, role: "owner" },
	];
	if (row.counterparty) {
		const counterRole: ProjectViewerRole = row.kind === "service" ? "client" : "freelancer";
		out.push({ id: `${row.slug}-m-counter`, party: row.counterparty, role: counterRole });
	}
	pick(CAST, 2, seed + 1).forEach((party, i) =>
		out.push({ id: `${row.slug}-m-${i}`, party, role: "member" })
	);
	return out;
}
// #endregion

// #region Viewer capability
/**
 * Whether the acting user is on the client side. An `owner` is the client of an engagement they
 * posted; a **project** also counts its admin and client seats, a **service** only its `client` seat —
 * its seller owns it and works it from the provider side (Decision #427). The live board's
 * `viewerIsClientOf` applies the same rule.
 */
function viewerIsClient(row: ProjectSummary): boolean {
	if (row.viewerRole === "owner" || row.viewerRole === "client") return true;
	return row.kind === "project" && row.viewerRole === "admin";
}

/**
 * Whether the acting user configures the engagement (`projects.can_edit_project_details`). A service is
 * configured by its seller — the corpus's `freelancer` seat, which owns every service row — and only
 * read by its client (Decision #427); everything else is configured by its client side.
 */
function viewerCanConfigure(row: ProjectSummary): boolean {
	return row.kind === "service" ? row.viewerRole === "freelancer" : viewerIsClient(row);
}
// #endregion

// #region Public builder
/** Build the full {@link ProjectDetail} for a summary row (the stub read path). */
function buildDetail(row: ProjectSummary): ProjectDetail {
	const structure = fixtureStructureOf(row.slug, row.format);
	const stages = stageChannels(row, structure);
	return {
		id: row.id,
		slug: row.slug,
		title: row.title,
		kind: row.kind,
		format: row.format,
		structure,
		// A session a workspace buys enrols a cohort; one a person books for themselves is 1-1.
		sessionKind: row.format !== "session" ? "none" : row.scopeType === "personal" ? "normal" : "group",
		status: row.status,
		typeLabel: typeLabelFor(row),
		description: describe(row),
		viewerRole: row.viewerRole,
		viewerIsClient: viewerIsClient(row),
		// The corpus's admin and client seats stand in for members of the paying business.
		viewerCanConfigure: viewerCanConfigure(row),
		// Every corpus row is one of the viewer's OWN engagements (the feed is "my projects"), so the
		// stub path has no stranger to resolve: the client side is the owner, everyone else is on it.
		viewerAccess: accessOf(viewerIsClient(row), true),
		// The corpus prices every engagement in dollars, as its boards do (`board-fixtures.ts`).
		currency: "USD",
		scopeType: row.scopeType,
		scopeLabel: row.scopeLabel,
		starred: row.starred,
		owner: row.owner,
		client: row.counterparty,
		bannerImage: row.kind === "service" ? BANNERS[hash(row.slug) % BANNERS.length] : null,
		members: membersOf(row),
		channels: {
			general: generalChannels(row),
			stages,
			teams: teamChannels(row, stages),
			business: businessChannels(row, stages, structure),
			dms: dmChannels(row),
		},
		// Rolled up from the fixture board by `ProjectBackendService.detail` (this corpus has no tickets).
		funding: null,
	};
}

/**
 * Resolve the deep detail projection for a route segment — uuid or slug — or `undefined` when no such
 * engagement.
 *
 * The second of the two fixture roots (with {@link findProject}). The Project Details lane is resolved
 * for EVERY `/projects/{x}`, so a segment shape this could not match would empty the lane on every
 * engagement reached from a create rather than fail visibly on one.
 */
export function findProjectDetail(projectKey: string): ProjectDetail | undefined {
	const row = allProjects().find((p) => matchesProjectKey(p, projectKey));
	return row ? buildDetail(row) : undefined;
}
// #endregion
