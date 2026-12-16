import { type ProposalAllowanceStatus, TEAM_PROPOSAL_MIN_MEMBERS } from "@projective/types/finance";
import type { SentApplication } from "@projective/types/projects";
import type { WorkspaceStatus } from "@projective/types/workspace";

/**
 * projects-model — the team rules a console's Projects module composes (Teams work order C5), as pure
 * functions over the server's read: the allowance and its gate, and the team's pending proposals. The
 * portfolio itself — both kinds' table, cards and peek — is `entity-projects-model.ts` (Decision #724).
 *
 * The island only paints what this returns, so the rules the module is judged by — the gate carries at
 * most ONE filled control, a gate names the fix the viewer can actually make, only a filer or a
 * `bind_seat` holder is offered Withdraw — are unit-tested here
 * (`projects-model.test.ts`). Nothing here guesses a fact: the team's status, head-count and the
 * viewer's `bind_seat` are the allowance read's (`finance.get_proposal_allowance`, folded into
 * `org.get_workspace_detail` by B7, Decision #233), and a figure the read did not answer renders as
 * absent.
 *
 * CSS-free and DOM-free (no `@projective/ui` barrel, no dev seam), so a unit test loads it directly.
 * Team-only rules, gated on the kind by `EntityProjectsScreen` (Decision #61 — one implementation).
 */

// #region Shared
/** Where a team with nothing on its books goes to find work: Explore, narrowed to projects. */
export const FIND_PROJECTS_HREF = "/explore?category=projects";

/** The engagement's address — `/projects/prj-…` (Decision #88: a slug, opaque, only encoded). */
export function projectHref(projectSlug: string): string {
	return `/projects/${encodeURIComponent(projectSlug)}`;
}

/**
 * The stage's address — the project's channel namespace, `/projects/prj-…/stg-…`, which resolves a
 * `stg-` segment to the stage itself (Decision #93).
 */
export function stageHref(projectSlug: string, stageSlug: string): string {
	return `${projectHref(projectSlug)}/${encodeURIComponent(stageSlug)}`;
}

/**
 * How many tickets somebody, a stage or a project has in hand (claimed, in progress or in review), in
 * words: "3 tickets in hand". A count and nothing more: nobody's work is capped (Decision #769), so it
 * never reads as a share, a limit or a warning.
 */
export function ticketsInHand(count: number): string {
	if (count <= 0) return "No tickets in hand";
	return `${count} ${count === 1 ? "ticket" : "tickets"} in hand`;
}

/** The same count as a table cell under a "Tickets" header: "3 in hand", or "None". */
export function ticketsCell(count: number): string {
	return count > 0 ? `${count} in hand` : "None";
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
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
] as const;

/** The UTC weekday of an instant (`Mon`), or `null` for an unreadable one. */
export function utcWeekday(iso: string): string | null {
	const at = Date.parse(iso);
	return Number.isFinite(at) ? WEEKDAYS[new Date(at).getUTCDay()] : null;
}

/** The UTC day and month of an instant (`12 Oct`), or `null` for an unreadable one. */
export function utcDayMonth(iso: string): string | null {
	const at = Date.parse(iso);
	if (!Number.isFinite(at)) return null;
	const day = new Date(at);
	return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}
// #endregion

// #region The allowance band — its gate
/** Why the team cannot send proposals, as the band names it. */
export type BandGateReason = "team_not_active" | "team_too_small";

/**
 * A gate's control, when the viewer can make its fix: a tier-4 outlined link to Settings (where a
 * draft team is published and an archived one restored), or the tier-2 monochrome Invite member — the
 * band's one filled control, because adding the second member IS the band's structural commit
 * (§B.8.1).
 */
export type BandAction =
	| { key: "settings"; tier: 4; filled: false; label: string; href: string }
	| { key: "invite"; tier: 2; filled: true; label: string };

/** One team-level gate: the band's `InlineNotice` sentence and, when the viewer may make it, its fix. */
export interface BandGateItem {
	reason: BandGateReason;
	notice: string;
	/** The fix, when the viewer may make it; `null` otherwise — never a control that would only refuse. */
	action: BandAction | null;
}

/** The gate the band draws beside its meter. */
export interface BandGate {
	/**
	 * Every team-level gate that stands in the way, in `projects.fn_assert_team_can_apply`'s order (a
	 * published team, then two members); empty when none does.
	 */
	items: BandGateItem[];
	/**
	 * The viewer-level fact — they may not bind the team (`bind_seat`), so somebody else applies — said
	 * as Meta text, never as a control.
	 */
	viewerNote: string | null;
}

/** What the gate is decided from — the allowance read's facts and the viewer's rights. */
export interface BandGateInput {
	/** `allowance.teamStatus`. */
	status: WorkspaceStatus | null;
	/** `allowance.teamMemberCount` — active members. */
	members: number | null;
	/** `allowance.canBindSeat` — whether the VIEWER may bind the team to work. */
	canBindSeat: boolean | null;
	/** `invite_members` — Invite member does something for this viewer. */
	canInvite: boolean;
	/** `manage_settings` — the Settings module opens for this viewer (where Publish lives). */
	canOpenSettings: boolean;
	/**
	 * `archive_entity` — the viewer may restore an archived team. `org.set_workspace_status` asks for it
	 * (not `manage_settings`) to leave `archived`, and the admin preset does not hold it.
	 */
	canRestore: boolean;
	/** The team's Settings module address. */
	settingsHref: string;
}

/** The draft team's sentence (Teams C5's wording). */
export const BAND_DRAFT_NOTICE = "Publish the team to send proposals.";
/** The archived team's sentence: an archived team is restored, not published (Decision #250). */
export const BAND_ARCHIVED_NOTICE = "Restore the team to send proposals.";
/** The one-member team's sentence. */
export const BAND_TOO_SMALL_NOTICE =
	`A team needs at least ${TEAM_PROPOSAL_MIN_MEMBERS} active members to send proposals.`;
/** The viewer without `bind_seat` (Teams C5's wording). */
export const BAND_ASK_A_LEAD = "Ask a lead to apply for the team";

/** The tier-4 link to the team's Settings module. */
function settingsAction(href: string): BandAction {
	return { key: "settings", tier: 4, filled: false, label: "Open settings", href };
}

/**
 * The band's gate. Each condition Teams C5 names is its own line, so a team that is both unpublished
 * and short of members is told both, each with the fix the viewer may make:
 *
 *   - **draft** → "Publish the team to send proposals" and a tier-4 link to Settings for a viewer who
 *     may open it (`manage_settings`);
 *   - **fewer than two active members** → the sentence and the tier-2 Invite member for a viewer who
 *     may invite — the band's one filled control;
 *   - **a viewer without `bind_seat`** → Meta "Ask a lead to apply for the team".
 *
 * An **archived** team is told only to restore: it takes no invitation (`org.invite_workspace_member`
 * refuses one) and sends no proposal until it is back, so its one line is "Restore the team to send
 * proposals", linked to Settings only for a viewer who may both open Settings and restore
 * (`archive_entity`).
 *
 * So the band holds exactly one filled control (a sub-two, non-archived team viewed by an inviter) or
 * none.
 */
export function bandGate(input: BandGateInput): BandGate {
	if (input.status === "archived") {
		return {
			items: [{
				reason: "team_not_active",
				notice: BAND_ARCHIVED_NOTICE,
				action: input.canOpenSettings && input.canRestore
					? settingsAction(input.settingsHref)
					: null,
			}],
			viewerNote: null,
		};
	}
	const items: BandGateItem[] = [];
	if (input.status === "draft") {
		items.push({
			reason: "team_not_active",
			notice: BAND_DRAFT_NOTICE,
			action: input.canOpenSettings ? settingsAction(input.settingsHref) : null,
		});
	}
	if (input.members !== null && input.members < TEAM_PROPOSAL_MIN_MEMBERS) {
		items.push({
			reason: "team_too_small",
			notice: BAND_TOO_SMALL_NOTICE,
			action: input.canInvite
				? { key: "invite", tier: 2, filled: true, label: "Invite member" }
				: null,
		});
	}
	return { items, viewerNote: input.canBindSeat === false ? BAND_ASK_A_LEAD : null };
}

/** Whether the band draws a gate at all — a team-level line or the viewer's note. */
export function bandGated(gate: BandGate): boolean {
	return gate.items.length > 0 || gate.viewerNote !== null;
}

/** How many filled controls a gate puts in the band — 0 or 1, never more. */
export function bandFilledCount(gate: BandGate): number {
	return gate.items.filter((item) => item.action?.filled).length;
}
// #endregion

// #region The allowance band — its meter
/** The weekly meter. */
export interface AllowanceMeter {
	used: number;
	total: number;
	/** The ProgressBar's fill, 0–100. */
	percent: number;
	/** `12 / 50` — the visible, tabular figure. */
	figure: string;
	/** `12 of 50 proposals used this week` — the bar's accessible name. */
	label: string;
}

/** The band. */
export interface AllowanceBandModel {
	/** "Proposals this week". */
	title: string;
	/** `null` when the read answered no allowance. */
	meter: AllowanceMeter | null;
	/**
	 * The MetaLine facts: the anti-burst buffer and the weekly refill day. The pool's OWNER is not
	 * named: whether a team's proposals draw on a dedicated pool or on its members' is still open
	 * (Decision #154 flag (b), TEAMS_AUDIT A6), so the band shows the read's numbers and no label.
	 */
	meta: string[];
	gate: BandGate;
	/** Said instead of a meter when the read answered no allowance — never a guessed figure. */
	unavailable: string | null;
}

/** The band's inputs: the read's allowance (simulated or not) and the viewer's rights. */
export interface AllowanceBandInput {
	allowance: ProposalAllowanceStatus | null;
	canInvite: boolean;
	canOpenSettings: boolean;
	/** `archive_entity` — see {@link BandGateInput.canRestore}. */
	canRestore: boolean;
	settingsHref: string;
}

/** What the band says when the read answered no allowance. */
export const ALLOWANCE_UNAVAILABLE = "The team's proposal allowance couldn't be read just now.";

/** The weekly meter of a status — units used against the week's grant. */
export function allowanceMeter(status: ProposalAllowanceStatus): AllowanceMeter {
	const used = Math.max(0, status.weeklyConsumed);
	const total = Math.max(0, status.weeklyGranted);
	const percent = total > 0 ? Math.min(100, (used / total) * 100) : used > 0 ? 100 : 0;
	return {
		used,
		total,
		percent,
		figure: `${used} / ${total}`,
		label: `${used} of ${total} proposals used this week`,
	};
}

/** The band, decided. */
export function allowanceBand(input: AllowanceBandInput): AllowanceBandModel {
	const title = "Proposals this week";
	const status = input.allowance;
	if (!status) {
		return {
			title,
			meter: null,
			meta: [],
			gate: { items: [], viewerNote: null },
			unavailable: ALLOWANCE_UNAVAILABLE,
		};
	}
	const refill = utcWeekday(status.weeklyResetsAt);
	return {
		title,
		meter: allowanceMeter(status),
		meta: [
			status.bufferCap > 0 ? `buffer ${status.bufferUnits}/${status.bufferCap}` : null,
			refill ? `refills ${refill}` : null,
		].filter((fact): fact is string => fact !== null),
		gate: bandGate({
			status: status.teamStatus,
			members: status.teamMemberCount,
			canBindSeat: status.canBindSeat,
			canInvite: input.canInvite,
			canOpenSettings: input.canOpenSettings,
			canRestore: input.canRestore,
			settingsHref: input.settingsHref,
		}),
		unavailable: null,
	};
}
// #endregion

// #region Proposals
/** One pending proposal row. */
export interface ProposalRowModel {
	id: string;
	title: string;
	href: string;
	/** Stage · role · when it was sent. */
	meta: string[];
	/** The row's one action — the tier-5 Withdraw — offered only to the filer or a `bind_seat` holder. */
	canWithdraw: boolean;
	/**
	 * Withdraw's accessible name — the project AND the row's facts, because a team may hold several
	 * proposals on one project, and a name that says only the project reads the same on each.
	 */
	withdrawLabel: string;
}

/**
 * The team's proposals awaiting a client's answer, newest first: pending applications filed FOR the
 * team (whoever filed them). The read is already narrowed to the team (`list_my_applications`'
 * `p_team`); the filter is repeated here so a read that was not narrowed can never show a personal
 * proposal on a team's page. Withdraw is the server's `canWithdraw` — the filer, or a member holding
 * `bind_seat` (Decision #154) — and only while pending.
 */
export function teamProposals(
	rows: readonly SentApplication[],
	teamId: string,
): ProposalRowModel[] {
	return rows
		.filter((r) => r.status === "pending" && r.applicantType === "team" && r.teamId === teamId)
		.slice()
		.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
		.map((r) => {
			const sent = utcDayMonth(r.createdAt);
			const meta = [r.stageName ?? r.stageSlug, r.roleTitle, sent ? `sent ${sent}` : null].filter(
				(fact): fact is string => !!fact,
			);
			return {
				id: r.id,
				title: r.projectTitle,
				href: projectHref(r.projectSlug),
				meta,
				canWithdraw: r.canWithdraw,
				withdrawLabel: `Withdraw the proposal for ${[r.projectTitle, ...meta].join(", ")}`,
			};
		});
}

/**
 * The Withdraw confirm's sentence. It names no pool owner, exactly as the band does not: whether a
 * team's proposals draw on a pool of its own or on its members' is still open (Decision #154 flag (b),
 * TEAMS_AUDIT A6), so the returned unit goes back to "this week's allowance" — the figure the band
 * shows.
 */
export function withdrawConfirmMessage(row: Pick<ProposalRowModel, "title">): string {
	return `${row.title} — one proposal returns to this week's allowance. The anti-burst token does not come back, so applying again spends one.`;
}

/**
 * Where keyboard focus goes once a withdrawn proposal leaves the list (`rows` as it stood): the next
 * row's Withdraw, else the previous row's, else `null` — the list's heading, which stays.
 */
export function focusAfterWithdraw(rows: readonly ProposalRowModel[], id: string): string | null {
	const at = rows.findIndex((r) => r.id === id);
	if (at < 0) return null;
	const after = rows.slice(at + 1).find((r) => r.canWithdraw);
	if (after) return after.id;
	return rows.slice(0, at).reverse().find((r) => r.canWithdraw)?.id ?? null;
}

/** The Proposals view's fact line — how many await an answer. Empty with none. */
export function proposalsSummary(rows: readonly ProposalRowModel[]): string[] {
	return rows.length === 0 ? [] : [`${rows.length} awaiting a reply`];
}
// #endregion
