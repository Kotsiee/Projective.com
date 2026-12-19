import { z } from "zod";
import { ProjectFormat, ProjectPartySchema } from "./summary.ts";
import { ChannelKind } from "./detail.ts";
import { classifyInviteToken, InviteRecipientsSchema } from "../invites/recipients.ts";
import { RemovalTicketOutcomeSchema } from "./settlement.ts";
import { timestamp } from "../comms/common.ts";

/**
 * projects.members — the Zod SSOT for the Members roster read (`/projects/[projectId]/members` and the
 * channel-scoped `/projects/[projectId]/[channelId]/members`). Where {@link ProjectMemberSchema} in
 * `detail.ts` is the thin participant chip the sidebar shows, THIS is the deep management projection the
 * Members tab renders: each participant with their access role, stage assignment (contributor vs
 * observer), presence, assigned-stage / ticket summary, contact handle, and join date — plus the
 * invitation queue, the open applications, a session's seat picture, and the viewer capability flags
 * that gate the client/admin/manager actions.
 *
 * Like {@link ProjectDetailSchema} / {@link FileListPageSchema} this is a READ projection, not a table
 * row — the fat {@link ProjectBackendService} DERIVES it deterministically from the resolved
 * `ProjectDetail` while `PROJECTS_BACKEND_LIVE` is off (thin-frontend pattern, root CLAUDE.md §10); the
 * live path (RLS-scoped `projects.project_participants` + `org.*_members` + `projects.invitations`
 * reads) slots in behind the same gate with no shape churn. Only enum/array/string/number/boolean
 * primitives are used so the schema is stable across Zod majors (matching the sibling projects schemas).
 */

// #region Role & status
/**
 * The access role a participant holds in the engagement — the union the roster badges. `client`/`owner`
 * are the client authority tier; `admin`/`manager` are delegated oversight; `freelancer` is the hired
 * worker; `member` is any other team seat ("Team Member"); `guest` is a read-limited external observer.
 * A superset of {@link ProjectViewerRole} (which has no `manager`/`guest`) — the roster needs the finer
 * grain the management surface distinguishes.
 */
export const MemberRole = z.enum([
	"client",
	"owner",
	"admin",
	"manager",
	"freelancer",
	"member",
	"guest",
]);
export type MemberRole = z.infer<typeof MemberRole>;

/**
 * A participant's engagement WITH a specific stage/channel: an `contributor` is actively assigned to
 * deliver on it; an `observer` oversees it without a seat. `null` on a non-stage channel or in project
 * scope (where the per-stage relationship is summarised by {@link ProjectMemberRow.assignedStages}).
 */
export const StageAssignment = z.enum(["contributor", "observer"]);
export type StageAssignment = z.infer<typeof StageAssignment>;

/** The roles that oversee every stage of an engagement and can act on each without holding a seat. */
export const OVERSIGHT_ROLES: ReadonlySet<MemberRole> = new Set<MemberRole>([
	"client",
	"owner",
	"admin",
	"manager",
]);

/**
 * A participant's relationship to one stage, or `null` when they have none and so stay off that
 * stage's roster (Decision #145). Assigned → `contributor`; unassigned oversight → `observer`; an
 * unassigned freelancer · member · guest can view the stage as a project participant but cannot act
 * on it, so they are not one of its members.
 */
export function stageAssignmentOf(role: MemberRole, assignedHere: boolean): StageAssignment | null {
	if (assignedHere) return "contributor";
	return OVERSIGHT_ROLES.has(role) ? "observer" : null;
}

/** Coarse presence — a tonal dot beside the avatar (label revealed on hover, never inline text §B.6). */
export const MemberPresence = z.enum(["online", "away", "offline"]);
export type MemberPresence = z.infer<typeof MemberPresence>;

/**
 * Which space the roster is reading. `channel`/`project` are the engagement scopes; `conversation` is
 * the global-inbox scope (`/messages/[conversationId]/members`) — the SAME projection derived from a
 * conversation's participants, so the inbox mounts the identical Members roster rather than a
 * lookalike list. A conversation roster has no stages and no invitation queue.
 */
export const MemberScope = z.enum(["channel", "project", "conversation"]);
export type MemberScope = z.infer<typeof MemberScope>;

/**
 * The lifecycle of an invitation as the Invitations list renders it.
 *
 * `pending` is an open offer; `accepted` is the invitee's yes — the row stays, badged, because the
 * client's action on it is now "remove the freelancer it brought in"; `declined` is the invitee's no
 * — it stays in the list (so a client can see WHY they cannot re-invite) and starts the re-invitation
 * cooldown (`INVITE_COOLDOWN_DAYS`, `hire.ts`); `expired` is time's answer. The database's fifth
 * value, `revoked`, is the CLIENT's own act (cancelling a pending offer) and never renders — a client
 * withdrawing an offer does not need to be shown the offer they withdrew.
 *
 * The task vocabulary "rejected" is this enum's `declined`: the column, its `declined_at` twin and the
 * cooldown all speak `declined`, and a second spelling of one state is a second chance to disagree.
 *
 * `wrong_recipient` is the one state the column does not hold: an emailed invitation whose reader
 * said it reached the wrong person (`wrong_recipient_at`, Decision #753). The report withdrew it, so
 * the column says `revoked` (or `expired`, when it had lapsed first), but unlike the inviter's own
 * withdrawal it renders, badged "Wrong address", because the inviter needs to see that the address was
 * wrong. Dismissing it takes it off the list.
 */
export const InviteStatus = z.enum([
	"pending",
	"accepted",
	"declined",
	"expired",
	"wrong_recipient",
]);
export type InviteStatus = z.infer<typeof InviteStatus>;

/**
 * `projects.project_invitations.status` as the database holds it: {@link InviteStatus} plus `revoked`,
 * which never renders but is the instant a withdrawn invitation's cooling-off counts from.
 */
export const InvitationRowStatus = z.enum([
	"pending",
	"accepted",
	"declined",
	"expired",
	"revoked",
]);
export type InvitationRowStatus = z.infer<typeof InvitationRowStatus>;

/**
 * `projects.project_invitations.revoked_at` (T&S P2b): when the inviter withdrew the offer, set exactly
 * when `status === "revoked"` (`ck_project_invitations_revoked_at`). The database stamps it
 * (`projects.tg_stamp_request_decision`), never a client.
 */
export const InvitationRevokedRowSchema = z.object({
	status: InvitationRowStatus,
	revoked_at: timestamp.nullable(),
}).refine((row) => (row.status === "revoked") === (row.revoked_at !== null), {
	message: "A withdrawn invitation carries the instant it was withdrawn, and no other does.",
});
export type InvitationRevokedRow = z.infer<typeof InvitationRevokedRowSchema>;

/**
 * The {@link InviteStatus} members the column never holds: derived on read from an attribute
 * (`wrong_recipient` from `wrong_recipient_at`).
 */
export const DERIVED_INVITE_STATUSES: ReadonlySet<InviteStatus> = new Set<InviteStatus>([
	"wrong_recipient",
]);

/**
 * `projects.project_invitations.wrong_recipient_at` (PJ-17, Decision #753): when the reader of an
 * invitation email reported that it reached the wrong person. Only an emailed invitation carries one,
 * and only once it is withdrawn or lapsed (`ck_project_invitations_wrong_recipient`). Written only by
 * `projects.act_on_invitation_mail`, never a client. An attribute, never a status.
 */
export const InvitationWrongRecipientRowSchema = z.object({
	status: InvitationRowStatus,
	target_email: z.string().nullable(),
	wrong_recipient_at: timestamp.nullable(),
}).refine(
	(row) =>
		row.wrong_recipient_at === null ||
		((row.status === "revoked" || row.status === "expired") && row.target_email !== null),
	{ message: "Only a withdrawn or lapsed emailed invitation can have reached the wrong person." },
);
export type InvitationWrongRecipientRow = z.infer<typeof InvitationWrongRecipientRowSchema>;

/** What a managing viewer may do to an invitation, decided by its status alone. */
export const InviteAction = z.enum(["cancel", "dismiss", "remove"]);
export type InviteAction = z.infer<typeof InviteAction>;

/**
 * Where a session attendee stands on the engagement's sittings — `confirmed` holds a seat,
 * `pending` has been offered one and not answered, `declined` said no. A lifecycle status (it
 * changes), so the roster may contain it in a status tag (DESIGN_SYSTEM §B.11.3).
 */
export const SessionAttendance = z.enum(["confirmed", "pending", "declined"]);
export type SessionAttendance = z.infer<typeof SessionAttendance>;

/**
 * The one client action an invitation in a given state admits, or `null`.
 *
 * `pending` → **cancel** (withdraw the offer; the row becomes `revoked` and leaves the list).
 * `declined` / `expired` / `wrong_recipient` → **dismiss** (acknowledge the answer and take the record
 * off the list; the decline itself is KEPT, because the cooldown counts from it). `accepted` → **remove** the
 * freelancer the invitation brought in, which is a roster act rather than an invitation act and
 * carries the consequences {@link removalNotices} spells out. One rule, read by the list that renders
 * the control and the service that honours it, so a control can never be offered for a state the
 * write refuses.
 */
export function inviteActionFor(status: InviteStatus): InviteAction | null {
	switch (status) {
		case "pending":
			return "cancel";
		case "declined":
		case "expired":
		case "wrong_recipient":
			return "dismiss";
		case "accepted":
			return "remove";
	}
	return null;
}
// #endregion

// #region Removal impact
/**
 * What removing a participant would touch — the facts the confirmation reads its consequences from.
 *
 * Counted SERVER-side (the ticket and stage tables are the authority) and carried on the row so the
 * dialog that warns the client never has to fetch to say something true. Every figure is a count of
 * work UNDER WAY: a member with zeros everywhere can be removed with no financial consequence, which
 * is a sentence the dialog also has to be able to say.
 */
export const RemovalImpactSchema = z.object({
	/** Tickets this member holds that are `claimed` or `in_progress` — work they are doing now. */
	claimedTickets: z.number().int().min(0),
	/** Tickets this member has submitted (`in_review`) and that await the client's verdict. */
	submittedTickets: z.number().int().min(0),
	/**
	 * Stages this member contributes to whose work has started (`in_progress` · `submitted` ·
	 * `revisions`). Not a money fact — a seat opening up mid-stage — but a fact the client should
	 * hear before they confirm.
	 */
	startedStages: z.number().int().min(0),
});
export type RemovalImpact = z.infer<typeof RemovalImpactSchema>;

/** The impact of a participant nothing has been counted for — the neutral, not the unknown. */
export const NO_REMOVAL_IMPACT: RemovalImpact = {
	claimedTickets: 0,
	submittedTickets: 0,
	startedStages: 0,
};

/** English plural helper for the notices — `1 ticket` / `2 tickets`. */
function plural(n: number, noun: string): string {
	return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * The consequences of removing a participant, as the confirmation dialog states them.
 *
 * ONE implementation of `PRODUCT_SPEC.md` §"Freelancer Removal Mid-Ticket" (Decision #338, ruling P2 (a);
 * PM-WP4b): the money follows the work. A ticket whose work had not started (claimed) is refunded to
 * the client in full; one in progress or submitted ends under its own Fair Exit at its floor, after the
 * contest window; either way the ticket returns to New. The submitted files stay with the project. A
 * stage merely under way with nothing claimed is a seat opening up, not a payout. The per-ticket outcome
 * and its figures come from the server's preview (`RemovalPreview`); these sentences state the rule.
 *
 * Returned as sentences rather than flags so the dialog cannot phrase the rule a second way, and so
 * the empty case is stated positively — "no financial consequence" is information, not the absence
 * of a warning.
 */
export function removalNotices(impact: RemovalImpact | undefined | null): string[] {
	const facts = impact ?? NO_REMOVAL_IMPACT;
	const notices: string[] = [];
	if (facts.claimedTickets > 0) {
		const n = facts.claimedTickets;
		notices.push(
			`${plural(n, "claimed ticket")} ${
				n === 1 ? "is" : "are"
			} theirs. Work not yet started is refunded to you in full; work in progress settles at its Fair Exit floor. The ${
				n === 1 ? "ticket returns" : "tickets return"
			} to New for someone else to claim.`,
		);
	}
	if (facts.submittedTickets > 0) {
		const n = facts.submittedTickets;
		notices.push(
			`${plural(n, "submitted ticket")} ${n === 1 ? "is" : "are"} awaiting your review. ${
				n === 1 ? "It settles" : "Each settles"
			} at its Fair Exit floor, the ${
				n === 1 ? "ticket returns" : "tickets return"
			} to New, and the submitted files stay on the project.`,
		);
	}
	if (facts.startedStages > 0) {
		const n = facts.startedStages;
		notices.push(
			`They are contributing to ${plural(n, "stage")} already under way. ${
				n === 1 ? "That seat opens" : "Those seats open"
			} up again for someone else; the ${n === 1 ? "stage keeps" : "stages keep"} their funding.`,
		);
	}
	if (notices.length === 0) {
		notices.push(
			"They have not started any work here, so removing them has no financial consequence.",
		);
	}
	return notices;
}

/** Whether a removal touches money — decides the dialog's severity, not its presence. */
export function removalTouchesMoney(impact: RemovalImpact | undefined | null): boolean {
	const facts = impact ?? NO_REMOVAL_IMPACT;
	return facts.claimedTickets > 0 || facts.submittedTickets > 0;
}
// #endregion

// #region Member row
/** A hired team a participant is seated through. */
export const MemberTeamSchema = z.object({
	id: z.string().min(1).max(120),
	name: z.string().min(1).max(120),
});
export type MemberTeam = z.infer<typeof MemberTeamSchema>;

/** A participant's membership of the paying client business. */
export const MemberBusinessSchema = z.object({
	name: z.string().min(1).max(120),
	/** The corporate role preset they rank as there ("Owner", "Admin", "Member"…), already worded. */
	role: z.string().min(1).max(60),
});
export type MemberBusiness = z.infer<typeof MemberBusinessSchema>;

/** One participant row in the roster. */
export const ProjectMemberRowSchema = z.object({
	/** Stable participant id (the roster key + the actions-menu selector). */
	id: z.string().min(1).max(120),
	party: ProjectPartySchema,
	/** Contact email (derived from the handle in fixtures; the real column when live). */
	email: z.string().max(160),
	role: MemberRole,
	/**
	 * This participant's relationship to the routed stage/channel — `contributor` (assigned to deliver)
	 * or `observer` (visibility only). `null` for a non-stage channel row or a project-scope row.
	 */
	assignment: StageAssignment.nullable(),
	presence: MemberPresence,
	/** Human names of the stages this participant contributes to (the project-scope summary column). */
	assignedStages: z.array(z.string().max(120)),
	/** Open tickets assigned to this participant on the engagement. */
	openTickets: z.number().int().min(0),
	/** Pre-formatted ticket summary ("3 open", "—") so SSR and the client render identically. */
	ticketsLabel: z.string().max(24),
	/** ISO join timestamp — the sortable "joined" key. */
	joinedAt: z.string(),
	/** Pre-formatted join date ("Jul 14, 2026") — UTC-derived so SSR == the client refetch. */
	joinedLabel: z.string().max(28),
	/** Whether this row is the acting viewer (a subtle "You" marker; never self-manageable). */
	isViewer: z.boolean(),
	/**
	 * What removing this participant would touch — see {@link RemovalImpactSchema}. OPTIONAL (not
	 * defaulted) so every literal that builds a row keeps compiling; a reader treats absence as
	 * {@link NO_REMOVAL_IMPACT}, which is the neutral value and never a guess.
	 */
	impact: RemovalImpactSchema.optional(),
	/**
	 * On a `session` engagement, where this attendee stands on its sittings — see
	 * {@link SessionAttendance}. `null`/absent for the host side and on every non-session roster.
	 */
	attendance: SessionAttendance.nullable().optional(),
	/**
	 * The hired team this participant delivers through, when they hold a seat as part of one. `null`/
	 * absent for an individual hire or a client-side seat.
	 */
	team: MemberTeamSchema.nullable().optional(),
	/**
	 * Their membership of the paying client business and the corporate role they hold there. `null`/
	 * absent when the engagement has no client business or they are not a member of it.
	 */
	business: MemberBusinessSchema.nullable().optional(),
	/**
	 * Whether the business client has let this delegated project manager (an `admin` / `manager` seat)
	 * compose and edit tickets on its behalf — `project_participants.can_manage_tickets`, granted only
	 * through `projects.set_ticket_manager` (Decision #294). Absent reads as `false`.
	 */
	canManageTickets: z.boolean().optional(),
});
export type ProjectMemberRow = z.infer<typeof ProjectMemberRowSchema>;
// #endregion

// #region Inbound request
/**
 * One PENDING application to the engagement — the Members tab's Requests section, the owner's side of
 * `PRODUCT_SPEC.md` §The Hiring Process "The Inbound Request". Only open applications are carried: an
 * accepted one is a roster row, a rejected or withdrawn one is history the owner has already answered.
 *
 * The cover note is carried as stored — `projects.apply_to_project` masks it while the project is
 * protected — and is the applicant's own words, so it renders as content rather than metadata.
 */
export const MemberRequestSchema = z.object({
	/** The application id — the key `accept` / `reject` act on. */
	id: z.string().min(1).max(120),
	applicant: ProjectPartySchema,
	/** Whether a freelancer applied as themselves or a team lead applied for their team. */
	applicantKind: z.enum(["freelancer", "team"]),
	/** The stage the application targets (a seat's or a staffing role's stage resolves to it). */
	stageId: z.string().max(120).nullable(),
	stageName: z.string().max(120).nullable(),
	/** The staffing role named, when the stage lists them. */
	roleName: z.string().max(120).nullable(),
	/** The cover note, as stored (PII-masked during the protected phase); `null` when none was written. */
	message: z.string().max(4000).nullable(),
	/**
	 * The applicant's answers to the screening questions as they were asked (Decision #779), one line
	 * per answered question in the words a reader would use (`intakeAnswerText`). Absent or empty when
	 * the project asked none.
	 */
	screening: z.array(z.object({
		question: z.string().max(120),
		answer: z.string().max(4000),
	})).max(24).optional(),
	appliedAt: z.string(),
	/** Pre-formatted relative age ("2 days ago"). */
	appliedLabel: z.string().max(28),
	/**
	 * The request arrived through the stage's invite link rather than the listing (Decision #145).
	 * Optional so every literal keeps compiling; absence reads as `false`.
	 */
	viaInviteLink: z.boolean().optional(),
});
export type MemberRequest = z.infer<typeof MemberRequestSchema>;

/**
 * The requests a STAGE-scoped roster lists: exactly those addressed to that stage — the
 * {@link invitesForScope} rule applied to the inbound half, so the two queues a stage page shows agree
 * about what "this stage" means. Project scope (`stageId` null) lists everything.
 */
export function requestsForScope(
	requests: readonly MemberRequest[],
	stageId: string | null,
): MemberRequest[] {
	if (stageId === null) return [...requests];
	return requests.filter((request) => request.stageId === stageId);
}
// #endregion

// #region Session summary
/**
 * The seat picture of a `session` engagement — the Members tab's capacity line. `solo` is a 1-1
 * booking; `group` is a cohort with an optional seat cap (`PRODUCT_SPEC.md` §Session Services: "Group
 * sessions allow for multiple attendees with optional seat caps").
 */
export const MemberSessionSchema = z.object({
	mode: z.enum(["solo", "group"]),
	/** The cohort's seat cap; `null` when the cohort is uncapped. */
	seatCap: z.number().int().min(0).nullable(),
	/** Seats held by confirmed attendees. */
	seatsTaken: z.number().int().min(0),
	/** The next scheduled sitting, pre-formatted ("Thu 17 Jul · 14:30 UTC"); `null` when none is booked. */
	nextSlotLabel: z.string().max(60).nullable(),
});
export type MemberSession = z.infer<typeof MemberSessionSchema>;
// #endregion

// #region Pending invitation
/** One outstanding invitation in the Pending Invitations queue. */
export const MemberInviteSchema = z.object({
	id: z.string().min(1).max(120),
	/** The invited email address. */
	email: z.string().max(160),
	/**
	 * The invited `@handle`, when the invitation addressed a PLATFORM identity rather than an email —
	 * a client hiring a seller from their profile names a person, not an inbox. Absent on an
	 * email-addressed invitation; `email` then still carries the line the queue prints, so nothing
	 * that renders the queue has to branch. OPTIONAL (not defaulted) so every existing literal that
	 * builds an invite keeps compiling — a `.default()` is required on the OUTPUT side.
	 */
	handle: z.string().max(41).nullable().optional(),
	/** The role the invitee will hold once they accept. */
	role: MemberRole,
	/** The stage the invitee is being assigned to on acceptance, or null for a whole-project invite. */
	stageId: z.string().max(120).nullable(),
	stageName: z.string().max(120).nullable(),
	/** Display name of whoever sent the invite. */
	invitedBy: z.string().max(120),
	invitedAt: z.string(),
	/** Pre-formatted relative age ("2 days ago"). */
	invitedLabel: z.string().max(28),
	status: InviteStatus,
	/**
	 * A STAGED assignment on an unpublished project: the seller is attached to the stage now, at no
	 * stated price, and the terms are settled when the client prices and publishes (root CLAUDE.md
	 * §8 Decision #108). An attribute of the invitation, not a lifecycle state — it stays `pending`
	 * and expires like any other. Absent (not `false`) on every invitation built before it existed.
	 */
	placeholder: z.boolean().optional(),
	/**
	 * When the invitee DECLINED — ISO, set iff `status === "declined"` (the DB pairs the two with
	 * `ck_project_invitations_declined_at`). The instant the re-invitation cooldown counts from.
	 * Optional (not defaulted) for the same reason as `handle`.
	 */
	declinedAt: z.string().nullable().optional(),
	/**
	 * When the invitee ACCEPTED — ISO, set iff `status === "accepted"` (`ck_project_invitations_accepted_at`).
	 * Optional for the same reason.
	 */
	acceptedAt: z.string().nullable().optional(),
	/**
	 * The roster row the accepted invitation brought in — `ProjectMemberRow.id` — so the list's
	 * "Remove" acts on the person and not on the record. `null` until accepted, and `null` on an
	 * accepted row whose participant the viewer cannot see. Optional for the same reason.
	 */
	memberId: z.string().max(120).nullable().optional(),
	/**
	 * When the record left the CLIENT's Invitations list — `projects.project_invitations.dismissed_at`:
	 * the client dismissing a declined or expired record, or a removal retiring an accepted one whose
	 * member is gone. Nothing else changes: the answer underneath is kept, and a dismissed decline still
	 * starts the re-invitation cooldown (`hire.ts`), which reads `declinedAt` and never this. An attribute
	 * of the record, never a status. Read paths filter dismissed rows out (`invitesForScope`), so a
	 * renderer rarely sees a non-null value here; the cooldown read is the one consumer that asks for them.
	 */
	dismissedAt: z.string().nullable().optional(),
});
export type MemberInvite = z.infer<typeof MemberInviteSchema>;

/**
 * The invitations a STAGE-scoped roster lists: exactly those addressed to that stage.
 *
 * `/projects/[project]/[stage]/members` answers "who is invited to THIS stage", so a whole-project
 * invitation (`stageId: null`) is not on it — that person was invited to the engagement, not to the
 * stage — and an invitation to a sibling stage is not either. Project scope (`stageId` null) lists
 * everything. Dismissed records are dropped everywhere: the client has already acknowledged them.
 *
 * Pure, and the one place the scoping rule lives, so the fixture branch, the live branch and the
 * island's own re-filter cannot each narrow the list a different way.
 */
export function invitesForScope(
	invites: readonly MemberInvite[],
	stageId: string | null,
): MemberInvite[] {
	return invites.filter((invite) => {
		if (invite.dismissedAt) return false;
		if (stageId === null) return true;
		return invite.stageId === stageId;
	});
}
// #endregion

// #region Supporting references
/** A stage reference for the stage filter + the invite/assign stage picker. */
export const MemberStageRefSchema = z.object({
	id: z.string().min(1).max(120),
	name: z.string().min(1).max(120),
});
export type MemberStageRef = z.infer<typeof MemberStageRefSchema>;

/** One open stage invitation, paired with the stage it offers. */
export interface PendingStageInvite {
	stage: MemberStageRef;
	invite: MemberInvite;
}

/** One member's relationship to every stage of the engagement. */
export interface MemberStagePicture {
	/** Stages the member holds a seat on, in stage order. */
	held: MemberStageRef[];
	/** Stages the member has an open (pending) invitation to, in stage order. */
	pending: PendingStageInvite[];
	/** Stages neither held nor pending — what "Invite to stage" may still offer. */
	available: MemberStageRef[];
}

/**
 * Resolve a member's held seats, open stage invitations and offerable stages. Seats match by stage
 * NAME (the roster's `assignedStages` column); invitations match by `@handle`, since an identity-addressed
 * invitation names a person and the roster row carries the same handle. Whole-project invitations and
 * answered ones are not stage invitations and are ignored.
 */
export function memberStagePicture(
	member: ProjectMemberRow,
	stages: readonly MemberStageRef[],
	invites: readonly MemberInvite[],
): MemberStagePicture {
	const handle = bareHandle(member.party.handle);
	const open = new Map<string, MemberInvite>();
	if (handle) {
		for (const invite of invites) {
			if (invite.status !== "pending" || !invite.stageId || invite.dismissedAt) continue;
			if (bareHandle(invite.handle ?? null) !== handle) continue;
			if (!open.has(invite.stageId)) open.set(invite.stageId, invite);
		}
	}
	const held: MemberStageRef[] = [];
	const pending: PendingStageInvite[] = [];
	const available: MemberStageRef[] = [];
	for (const stage of stages) {
		const invite = open.get(stage.id);
		if (member.assignedStages.includes(stage.name)) held.push(stage);
		else if (invite) pending.push({ stage, invite });
		else available.push(stage);
	}
	return { held, pending, available };
}

function bareHandle(handle: string | null): string | null {
	const bare = handle?.replace(/^@+/, "").toLowerCase() ?? "";
	return bare || null;
}

/**
 * The acting viewer's management capabilities on the roster, re-derived server-side from their role
 * (never trusted from the client, root CLAUDE.md §6). `canManage` is the master gate for the row
 * actions menu + the Invite affordance; the finer flags let the UI grey individual actions.
 */
export const MemberViewerCapsSchema = z.object({
	/** Master gate: can this viewer manage members at all (Client · Owner · Admin · Manager)? */
	canManage: z.boolean(),
	/** Can open the Invite modal + resend/cancel pending invitations. */
	canInvite: z.boolean(),
	/** Can assign/unassign participants to the current stage/channel. */
	canAssign: z.boolean(),
	/** Can change a participant's role. */
	canEditRoles: z.boolean(),
	/** Can revoke a participant's access. */
	canRemove: z.boolean(),
});
export type MemberViewerCaps = z.infer<typeof MemberViewerCapsSchema>;
// #endregion

// #region Request params
/**
 * The roster query. `channelId` unset/null selects the whole project (project scope). The `sim*` fields
 * are DEV-ONLY simulation hints the Dev Tools Context Switcher passes so the members surface can be
 * exercised from every role/project-type/invite-state angle — the live path ignores them (the real
 * viewer role + engagement format + invitation table are authoritative).
 */
export const MemberRosterParamsSchema = z.object({
	projectId: z.string().min(1).max(120),
	channelId: z.string().min(1).max(120).nullable().optional(),
	/** DEV-ONLY. Simulate the acting viewer's role/assignment (drives {@link MemberViewerCaps}). */
	simViewer: z.enum([
		"owner_admin",
		"manager",
		"freelancer_assigned",
		"freelancer_unassigned",
	]).optional(),
	/** DEV-ONLY. Override the engagement format so pipeline/one-off/session rules can be checked. */
	simProjectType: ProjectFormat.optional(),
	/** DEV-ONLY. Force the pending-invitation queue on/off. */
	simPendingInvites: z.boolean().optional(),
	/** DEV-ONLY. Force the inbound-request (application) queue on/off. */
	simPendingRequests: z.boolean().optional(),
	/** DEV-ONLY. Simulate whether the engagement is billed to a business (ticket delegation, #294). */
	simBusinessClient: z.boolean().optional(),
});
export type MemberRosterParams = z.infer<typeof MemberRosterParamsSchema>;
// #endregion

// #region Page envelope
/** The full roster projection the Members tab renders. */
export const MemberRosterPageSchema = z.object({
	scope: MemberScope,
	projectId: z.string().min(1).max(120),
	channelId: z.string().max(120).nullable(),
	/** The channel/stage name in channel scope; null in project scope. */
	channelName: z.string().max(160).nullable(),
	channelKind: ChannelKind.nullable(),
	/**
	 * The routed STAGE's own id when this is a stage channel, else `null` — the key
	 * {@link invitesForScope} narrows the invitation list on. Carried separately from `channelId`
	 * because on the live path a stage's ROW id and its channel's id are two different strings (the
	 * fixtures happen to make them one, which is exactly why the distinction has to be explicit here).
	 * Defaulted so every existing page literal keeps parsing.
	 */
	stageId: z.string().max(120).nullable().default(null),
	projectTitle: z.string().min(1).max(160),
	/** The (possibly dev-overridden) engagement format — drives the stage-assignment columns. */
	format: ProjectFormat,
	members: z.array(ProjectMemberRowSchema),
	invites: z.array(MemberInviteSchema),
	/**
	 * Open applications to the engagement (already narrowed to a stage page's own stage by
	 * {@link requestsForScope}). Carried only for a viewer who can invite — the same management gate as
	 * {@link invites} — and always empty in `conversation` scope.
	 */
	requests: z.array(MemberRequestSchema).default([]),
	/** The seat picture of a `session` engagement; `null` for every other format and scope. */
	session: MemberSessionSchema.nullable().default(null),
	/** Every stage of the engagement — the stage filter + the invite/assign picker. */
	stages: z.array(MemberStageRefSchema),
	/** The acting viewer's participant id — the "You" marker + self-action guard. */
	viewerId: z.string().max(120),
	viewerRole: MemberRole,
	viewerCaps: MemberViewerCapsSchema,
	/**
	 * Whether the engagement is billed to a business client. Only a business delegates its tickets, so
	 * only here can an `admin` / `manager` seat be let manage them (Decision #294). Absent reads as
	 * `false`.
	 */
	businessClient: z.boolean().optional(),
	/**
	 * Total people on this roster — the project's participants, or on a stage page that stage's
	 * members (Decision #145). Drives the "N members" caption; independent of any visibility filter.
	 */
	total: z.number().int().min(0),
});
export type MemberRosterPage = z.infer<typeof MemberRosterPageSchema>;
// #endregion

// #region Invitation & membership writes
/**
 * A client's act on ONE invitation they sent — `cancel` a pending offer (the row becomes `revoked`
 * and leaves the list) or `dismiss` a declined/expired record (the row gains `dismissed_at` and
 * leaves the list; the decline underneath is kept for the cooldown). Which of the two a row admits
 * is {@link inviteActionFor}'s decision, re-checked by the fat service — a client cannot dismiss an
 * open offer to make it disappear from their own queue, nor "cancel" a decline to reset a cooldown.
 *
 * `remove` is deliberately NOT one of these: an accepted invitation's action removes the PERSON, and
 * that is {@link RemoveMemberInputSchema}'s write, with its own consequences.
 */
export const InviteActionInputSchema = z.object({
	/** The project's route slug. */
	projectId: z.string().min(1).max(120),
	inviteId: z.string().min(1).max(120),
	action: z.enum(["cancel", "dismiss"]),
});
export type InviteActionInput = z.infer<typeof InviteActionInputSchema>;

/**
 * An invitee's answer to an invitation — or, in DEVELOPMENT ONLY, a forced one from the Dev Tools
 * Invites window so an invite flow can be walked through every state without a second account.
 *
 * The same shape serves both on purpose: the forced path must write exactly the rows a real
 * acceptance writes, and one payload into one service method is how that stays true. The service,
 * not this schema, decides who may send it (the invitee always; the project owner only where the
 * SERVER says it is a development environment).
 */
export const InviteDecisionInputSchema = z.object({
	projectId: z.string().min(1).max(120),
	inviteId: z.string().min(1).max(120),
	decision: z.enum(["accept", "decline"]),
});
export type InviteDecisionInput = z.infer<typeof InviteDecisionInputSchema>;

/**
 * Remove an active participant from the engagement, or from ONE of its stages.
 *
 * `stageId` is the removal's scope and it is the INVITATION's scope: an accepted stage invitation is
 * undone by unassigning the person from that stage, an accepted whole-project one by removing them
 * from the project. A stage-scoped removal leaves their other seats untouched. Consequences follow
 * `removalNotices` — the service applies them; this only names the target.
 */
export const RemoveMemberInputSchema = z.object({
	projectId: z.string().min(1).max(120),
	/** The roster row (`ProjectMemberRow.id`) — the participant, never a user id from the client. */
	memberId: z.string().min(1).max(120),
	/** The stage to unassign from, or `null`/absent to remove from the whole project. */
	stageId: z.string().max(120).nullable().default(null),
});
export type RemoveMemberInput = z.infer<typeof RemoveMemberInputSchema>;

/** What a removal reports back — the facts the confirmation warned about, as they were applied. */
export const RemoveMemberResultSchema = z.object({
	memberId: z.string().min(1).max(120),
	/** `stage` when only a seat was released, `project` when the person left the engagement. */
	removedFrom: z.enum(["project", "stage"]),
	impact: RemovalImpactSchema,
	/** What became of each ticket's money (PM-WP4b), as the door applied it. Empty on the stub path. */
	tickets: z.array(RemovalTicketOutcomeSchema).optional(),
	/** The totals refunded to the client and owed to the freelancer, in minor units. */
	refundedMinor: z.number().int().min(0).optional(),
	paidMinor: z.number().int().min(0).optional(),
});
export type RemoveMemberResult = z.infer<typeof RemoveMemberResultSchema>;

/**
 * Every invitation the acting viewer has SENT, grouped by project — the Dev Tools Invites window's
 * read. Development-only on the server; a production caller is refused before the service is asked.
 */
export const SentInvitesPageSchema = z.object({
	projects: z.array(z.object({
		/** The project's route slug. */
		id: z.string().min(1).max(120),
		title: z.string().max(160),
		status: z.string().max(24),
		invites: z.array(MemberInviteSchema),
	})),
	/** Invitations across every project, before any per-project grouping. */
	total: z.number().int().min(0),
});
export type SentInvitesPage = z.infer<typeof SentInvitesPageSchema>;
// #endregion

// #region Invite people · change role (writes)
/**
 * The roles an owner may GRANT — by invitation or by a role change. `owner` and `client` are the
 * engagement's own authority tier and move only by owning the project, so neither is grantable; the
 * five here are exactly the set `projects.invite_to_project`, `projects.invite_by_email` and
 * `projects.set_member_role` accept.
 */
export const AssignableMemberRole = z.enum(["admin", "manager", "freelancer", "member", "guest"]);
export type AssignableMemberRole = z.infer<typeof AssignableMemberRole>;

/** At most this many addresses per send — the outbound ceiling's whole window in one go. */
export const INVITE_BATCH_MAX = 10;

/**
 * One invitee as typed into the Invite modal: a platform `@handle` (an identity-addressed invitation
 * the person answers in-app) or an email address (an email-addressed one). Normalised to lowercase so
 * two spellings of one address are one invitee.
 */
export const InviteAddressSchema = z.string().trim().min(3).max(160).transform((raw) =>
	raw.toLowerCase()
)
	.refine(
		(v) => /^@[a-z0-9][a-z0-9_.-]{1,39}$/.test(v) || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v),
		"Enter an @handle or an email address.",
	);

/**
 * The pre-batch payload (`addresses` + one `role`) read as recipients, so a caller that has not moved
 * to {@link InviteRecipientsSchema} keeps working. An address neither kind of recipient is passed on
 * as an email, which the recipient schema then refuses with its own sentence.
 */
function legacyInvitePayload(raw: unknown): unknown {
	if (!raw || typeof raw !== "object" || "recipients" in raw || !("addresses" in raw)) return raw;
	const { addresses, role, ...rest } = raw as { addresses?: unknown; role?: unknown };
	if (!Array.isArray(addresses)) return raw;
	const roleId = typeof role === "string" ? role : "freelancer";
	return {
		...rest,
		recipients: addresses.map((address) => {
			const text = typeof address === "string" ? address : "";
			return { ...(classifyInviteToken(text) ?? { type: "email", value: text }), roleId };
		}),
	};
}

/**
 * `POST /api/projects/[id]/invites` — invite people to the engagement (or one stage of it). The
 * project is the route segment. Each recipient is one invitation at its OWN role (the invite modal's
 * per-row role, Decision #318), addressed as the field read it (`type: "handle" | "email"`); the fat
 * service sends them in order and reports which landed, because a refusal on the fourth (a cooldown,
 * a duplicate) must not unsend the first three.
 */
export const InviteProjectMemberInputSchema = z.preprocess(
	legacyInvitePayload,
	z.object({
		recipients: InviteRecipientsSchema,
		/** The stage the invitee is seated on when they accept, or `null` for a whole-project invitation. */
		stageId: z.string().max(120).nullable().default(null),
	}).superRefine((input, ctx) => {
		input.recipients.forEach((r, i) => {
			if (!AssignableMemberRole.safeParse(r.roleId).success) {
				ctx.addIssue({
					code: "custom",
					path: ["recipients", i, "roleId"],
					message: "Choose a role they can join as.",
				});
			}
		});
	}),
);
export type InviteProjectMemberInput = z.infer<typeof InviteProjectMemberInputSchema>;
/** What the invite modal sends: the recipient batch and the stage. */
export interface InviteProjectMemberPayload {
	recipients: { type: "handle" | "email"; value: string; roleId: AssignableMemberRole }[];
	stageId: string | null;
}

/** One address the send did NOT issue, with the database's (or the service's) own sentence. */
export const InviteRefusalSchema = z.object({
	address: z.string().max(160),
	message: z.string().max(240),
	code: z.string().max(40),
});
export type InviteRefusal = z.infer<typeof InviteRefusalSchema>;

/** What an invite send answers with: the rows it issued, re-read from the queue, and any it could not. */
export const InvitesSentSchema = z.object({
	invites: z.array(MemberInviteSchema),
	refused: z.array(InviteRefusalSchema),
});
export type InvitesSent = z.infer<typeof InvitesSentSchema>;

/**
 * `PATCH /api/projects/[id]/members/[memberId]/role` — change one participant's role. The member is
 * the route segment (`ProjectMemberRow.id`, a participant row id — never a user id from the client).
 */
export const UpdateMemberRoleInputSchema = z.object({ role: AssignableMemberRole });
export type UpdateMemberRoleInput = z.infer<typeof UpdateMemberRoleInputSchema>;

/** What a role change answers with. `changed` is false when the member already held the role. */
export const MemberRoleChangedSchema = z.object({
	memberId: z.string().min(1).max(120),
	role: AssignableMemberRole,
	changed: z.boolean(),
});
export type MemberRoleChanged = z.infer<typeof MemberRoleChangedSchema>;

/** The seats a business client may let manage tickets on its behalf (Decision #294). */
export const TICKET_MANAGER_ROLES: ReadonlySet<MemberRole> = new Set<MemberRole>([
	"admin",
	"manager",
]);

/**
 * `PATCH /api/projects/[id]/members/[memberId]/tickets` — let a delegated project manager compose and
 * edit tickets for the business client, or stop them (`projects.set_ticket_manager`, Decision #294).
 */
export const SetTicketManagerInputSchema = z.object({ allowed: z.boolean() });
export type SetTicketManagerInput = z.infer<typeof SetTicketManagerInputSchema>;

/** What a ticket-management change answers with. `changed` is false when nothing moved. */
export const TicketManagerChangedSchema = z.object({
	memberId: z.string().min(1).max(120),
	canManageTickets: z.boolean(),
	changed: z.boolean(),
});
export type TicketManagerChanged = z.infer<typeof TicketManagerChangedSchema>;
// #endregion
