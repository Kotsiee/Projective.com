import { z } from "zod";
import { ProposalAllowanceStatusSchema } from "../finance/allowance.ts";
import { MoneyViewSchema } from "../finance/wallet.ts";
import { isReservedHandle } from "../profile/reserved.ts";
import { canOpenVerification } from "./access.ts";
import { EntityChannelSchema } from "./channels.ts";
import { BusinessReadinessSchema } from "./readiness.ts";
import { InviteRecipientRefusalSchema } from "../invites/recipients.ts";
import { OrgInviteLinkSchema, WorkspaceJoinRequestSchema } from "./invite-links.ts";
import {
	VerificationState,
	WorkspaceCapability,
	WorkspaceKind,
	WorkspaceRole,
	WorkspaceStatus,
} from "./common.ts";
import {
	IncomingInviteSchema,
	WorkspaceInviteSchema,
	WorkspaceMemberSchema,
	WorkspaceRoleDefSchema,
} from "./members.ts";
import {
	BusinessKybSchema,
	BusinessMoneyTileSchema,
	BusinessSpendPolicySchema,
	BusinessViewerCanSchema,
	SpendPeriod,
	SplitRuleInputSchema,
	TeamPayoutPolicySchema,
} from "./policy.ts";

/**
 * workspace/workspace — the read projections the `/teams` and `/businesses` surfaces render, plus the
 * mutation payloads they write.
 *
 * The roster ({@link WorkspaceSummary}) and the console ({@link WorkspaceDetail}) are deliberately two
 * shapes: the index paints dozens of cards and must not drag a full member roster, role table and
 * money policy per card across the wire.
 */

// #region Roster
/** The three live stats a roster card carries — chosen per kind so the number always means something. */
export const WorkspaceStatSchema = z.object({
	label: z.string().max(32),
	/** Pre-formatted value ("12", "£4,280") — the client never formats money or compacts a figure. */
	value: z.string().max(24),
	/** Signed period-over-period delta for the stat tile contract, or `null` when not applicable. */
	delta: z.string().max(16).nullable().default(null),
});
export type WorkspaceStat = z.infer<typeof WorkspaceStatSchema>;

/** A member's face on a roster card's avatar stack. */
export const MemberFaceSchema = z.object({
	handle: z.string().max(40),
	name: z.string().max(120),
	avatar: z.string().max(400),
});
export type MemberFace = z.infer<typeof MemberFaceSchema>;

/** One entity on the roster index. */
export const WorkspaceSummarySchema = z.object({
	id: z.string().max(64),
	kind: WorkspaceKind,
	name: z.string().max(120),
	/** `@handle` without the `@`. */
	handle: z.string().max(40),
	/** Entity mark — a logo URL, or `""` to fall back to the initial badge. */
	avatar: z.string().max(400),
	status: WorkspaceStatus,
	verification: VerificationState,
	/** The viewer's role in this entity. */
	role: WorkspaceRole,
	/** Whether the viewer owns it — drives the `Owned` / `Member` roster partitions. */
	isOwner: z.boolean(),
	memberCount: z.number().int().min(0),
	/**
	 * Live projects — a team's projects with a live stage assignment, a business's projects as client —
	 * that are `active` or `on_hold`. The roster card's MetaLine and table count it.
	 */
	activeProjects: z.number().int().min(0).default(0),
	/**
	 * Up to five member faces — a SAMPLE of the membership. The roster card draws them as the ui
	 * `AvatarStack` with a `+N` for the rest (`memberCount − faces`); its MetaLine states the count.
	 */
	faces: z.array(MemberFaceSchema),
	stats: z.array(WorkspaceStatSchema),
	/**
	 * A business's 30-day spend, one figure per currency, each server-formatted in its OWN currency,
	 * largest first (compared in major units), never summed or converted. `[]` when nothing moved, when
	 * the viewer may not open Finance (the roster read withholds it, as it withholds the console's
	 * money tiles), and always for a team. The business roster table's Spent (30d) column draws it
	 * (BU1); the card keeps the pre-formatted `stats[2]`, which the server drops when withheld.
	 */
	money30d: z.array(MoneyViewSchema).default([]),
	/** When the entity's row last changed (ISO), or `null` when it is not known — the table's Updated. */
	updatedAt: z.string().max(40).nullable().default(null),
	/** Unseen activity — a pulsing dot, never a count (§D.1). */
	hasUpdate: z.boolean().default(false),
	/** Whether the session is currently ACTING as this entity. At most one summary may carry it. */
	isActing: z.boolean().default(false),
	/** One-line description shown under the name. */
	tagline: z.string().max(160),
	/** How complete the Draft-First setup is, 0–1. `1` hides the checklist. */
	setupProgress: z.number().min(0).max(1).default(1),
});
export type WorkspaceSummary = z.infer<typeof WorkspaceSummarySchema>;

/** The roster page — every entity the viewer belongs to, plus the invitations awaiting them. */
export const WorkspaceRosterSchema = z.object({
	kind: WorkspaceKind,
	items: z.array(WorkspaceSummarySchema),
	/** Invitations addressed to the viewer — the index's dismissible strip. */
	invitations: z.array(IncomingInviteSchema),
	/** The id of the entity the session is acting as, or `null` when acting personally. */
	actingId: z.string().max(64).nullable(),
	/** Whether the viewer may create another entity of this kind (plan metering, brief §8 Settings). */
	canCreate: z.boolean().default(true),
	/** Why creation is unavailable, when it is. */
	createBlockedReason: z.string().max(200).nullable().default(null),
});
export type WorkspaceRoster = z.infer<typeof WorkspaceRosterSchema>;
// #endregion

// #region Setup checklist
/**
 * Which Draft-First step a row is. A team walks `invite` (a second active member — two are needed to
 * apply) · `money` (the split) · `profile` (mark and one-liner) · `verification` (the owner's identity,
 * Decision #196) · `publish`; a business walks `invite` (a colleague) · `verification` (KYB) · `fund`
 * (money added to its pooled wallet) · `money` (its spending rules — only on a plan that lets it set
 * them) · `publish` (BU6, Decision #248).
 */
export const SetupStepId = z.enum([
	"invite",
	"money",
	"profile",
	"fund",
	"verification",
	"publish",
]);
export type SetupStepId = z.infer<typeof SetupStepId>;

/** One row of the Draft-First setup list — the Overview's setup hero. */
export const SetupStepSchema = z.object({
	id: SetupStepId,
	label: z.string().max(80),
	/** What doing it gets them — never a bare instruction. */
	note: z.string().max(160),
	done: z.boolean(),
	/**
	 * Where the step's action goes: a console module, the public profile editor, the business's
	 * pooled wallet (`fund`, which the Overview turns into the wallet's top-up intent), or — for a
	 * team's owner verification — the owner's own `/settings/verification`.
	 */
	href: z.string().max(200),
	/**
	 * Whether the VIEWER may act on the step — decided by the read from their effective capabilities
	 * (and, for a team's verification, whether they are its owner) through {@link canActOnSetupStep},
	 * so a step they cannot finish never offers them a control. A verification already with the
	 * reviewers (`pending`) is actionable for nobody: nothing is left to do.
	 */
	actionable: z.boolean().default(false),
});
export type SetupStep = z.infer<typeof SetupStepSchema>;
// #endregion

// #region Console detail
/** The workspace's money summary — tiles + a deep link, never a second finance UI (brief §7). */
export const WorkspaceFinanceSchema = z.object({
	available: MoneyViewSchema,
	/** Escrowed / committed. */
	locked: MoneyViewSchema,
	/** Clearing (team) or committed-but-unspent (business). */
	pending: MoneyViewSchema,
	/** The `/wallet?w=scope:id` deep link this entity's finance page hands off to. */
	walletHref: z.string().max(200),
	/** Sparkline points, 0–1, for the stat-tile accent. */
	trend: z.array(z.number().min(0).max(1)).default([]),
	/** Signed period delta, pre-formatted. */
	delta: z.string().max(16).nullable().default(null),
});
export type WorkspaceFinance = z.infer<typeof WorkspaceFinanceSchema>;

/** A project the entity is delivering (team) or has commissioned (business). */
export const WorkspaceProjectSchema = z.object({
	id: z.string().max(64),
	title: z.string().max(160),
	href: z.string().max(200),
	/** Pre-resolved counterparty name (the client for a team, the provider for a business). */
	counterparty: z.string().max(120),
	counterpartyAvatar: z.string().max(400),
	state: z.enum(["active", "proposal", "completed"]),
	/** Short status word rendered beside an icon, never a sentence (§B.6). */
	statusLabel: z.string().max(32),
	/** Completion 0–1. */
	progress: z.number().min(0).max(1),
	/** Pre-formatted next milestone date ("20–24 July"). */
	due: z.string().max(40).nullable(),
});
export type WorkspaceProject = z.infer<typeof WorkspaceProjectSchema>;

/**
 * A person working a team engagement. Every W_i figure is in Workload Intensity units (the summed
 * `workload_intensity` of claimed / in-progress / in-review tickets, as `projects.check_ticket_capacity`
 * sums it); `wi` and `wiCap` are the person's GLOBAL load and cap (the soft cap a warning reads),
 * `stageWi` their load on this stage alone.
 */
export const EngagementAssigneeSchema = z.object({
	handle: z.string().max(40),
	displayName: z.string().max(120),
	/** Avatar URL, or `""` for the initials fallback. */
	avatarUrl: z.string().max(400),
	wi: z.number().min(0),
	wiCap: z.number().positive(),
	stageWi: z.number().min(0),
});
export type EngagementAssignee = z.infer<typeof EngagementAssigneeSchema>;

/**
 * One of a team's live stage assignments (not declined, cancelled, released or completed; on an active
 * or on-hold project) — the Projects module's row. Addressed by slugs only: uuids never reach the
 * client (Decision #88).
 */
export const TeamEngagementSchema = z.object({
	projectSlug: z.string().regex(/^prj-[a-z0-9]+$/).max(64),
	title: z.string().max(160),
	stageSlug: z.string().regex(/^stg-[a-z0-9]+$/).max(64),
	stageTitle: z.string().max(160),
	/** The `projects.stage_assignments.status` code (`accepted`, …). */
	assignmentStatus: z.string().max(32),
	projectStatus: z.enum(["active", "on_hold"]),
	/** Active members holding live tickets on the stage, heaviest first. */
	assignees: z.array(EngagementAssigneeSchema),
	/** The team's total W_i on the stage — the sum of its assignees' `stageWi`. */
	stageWi: z.number().min(0),
	/** The stage's per-person hard cap (`max_concurrent_intensity`), W_i units; `null` when unset. */
	stageCap: z.number().positive().nullable(),
});
export type TeamEngagement = z.infer<typeof TeamEngagementSchema>;

/**
 * Whether the public directory lists the entity (`org.teams.visibility` /
 * `org.business_profiles.visibility`, Decision #230 (h)): `public` is listed, `unlisted` resolves by
 * handle only, `invite_only` is absent. Only an `active` entity is ever in the directory.
 */
export const WorkspaceVisibility = z.enum(["public", "unlisted", "invite_only"]);
export type WorkspaceVisibility = z.infer<typeof WorkspaceVisibility>;

/**
 * What stops a business being archived (`org.fn_business_archive_blockers`), in the order the database
 * checks them; the archive refusal's 55000 MESSAGE leads with the first one's code.
 */
export const BusinessArchiveBlockerCode = z.enum([
	"escrow_held",
	"live_projects",
	"pending_approvals",
	"unpaid_invoices",
	"on_account_owed",
	"wallet_balance",
	"pending_payouts",
]);
export type BusinessArchiveBlockerCode = z.infer<typeof BusinessArchiveBlockerCode>;

/**
 * What stops a team being archived (`org.fn_team_archive_blockers`), in the order the database checks
 * them: money held in escrow for the team's work, a live stage assignment, money in a team wallet,
 * money still clearing into one, then a withdrawal from one still in flight (IW-M5). The archive
 * refusal keeps its `status:` sentence and carries every blocker in DETAIL (Teams C6).
 */
export const TeamArchiveBlockerCode = z.enum([
	"escrow_held",
	"live_assignments",
	"wallet_balance",
	"pending_funds",
	"pending_payouts",
]);
export type TeamArchiveBlockerCode = z.infer<typeof TeamArchiveBlockerCode>;

/** Every archive blocker code either kind can be refused with. */
export const ArchiveBlockerCode = z.enum([
	...BusinessArchiveBlockerCode.options,
	"live_assignments",
	"pending_funds",
]);
export type ArchiveBlockerCode = z.infer<typeof ArchiveBlockerCode>;

/**
 * One kind of blocker and how many of it there are (escrows; stage assignments, for
 * `live_assignments`; currencies, for `on_account_owed`; wallets, for `wallet_balance`; clearing
 * releases, for `pending_funds`).
 */
export const ArchiveBlockerSchema = z.object({
	code: ArchiveBlockerCode,
	count: z.number().int().positive(),
});
export type ArchiveBlocker = z.infer<typeof ArchiveBlockerSchema>;

/**
 * Where restoring an archived entity lands (`org.fn_workspace_restore_target`, Decision #250 (c); a
 * business's by #236 (d)): `active` when it was ever published — a published entity never returns to
 * draft — else `draft`, so one that never was cannot skip the publish step.
 */
export const RestoreTarget = z.enum(["draft", "active"]);
export type RestoreTarget = z.infer<typeof RestoreTarget>;

/**
 * The lifecycle move a client asks for (`UpdateWorkspaceInput.status`): a {@link WorkspaceStatus}, or
 * `restore` — leave `archived` for wherever the server's {@link RestoreTarget} says. Naming the other
 * target outright is refused ({@link RESTORE_TARGET_REASON}), so a client never needs to know it.
 */
export const WorkspaceStatusChange = z.enum([...WorkspaceStatus.options, "restore"]);
export type WorkspaceStatusChange = z.infer<typeof WorkspaceStatusChange>;

/**
 * The refusal reason (`details.reason`) for a restore that names the target the server did not
 * decide; `details.target` carries the one it did.
 */
export const RESTORE_TARGET_REASON = "restore_target";

/**
 * The part of a draft's profile it must finish before Publish (`org.fn_publish_blocker`, Decision
 * #720): the first open part, in the score's order, and the address of its editor on the console
 * Profile (`/businesses/acme/profile#photo`, `/teams/fern/profile#headline`).
 */
export const PublishBlockerSchema = z.object({
	key: z.string().min(1).max(40),
	label: z.string().min(1).max(120),
	href: z.string().startsWith("/").max(300),
});
export type PublishBlocker = z.infer<typeof PublishBlockerSchema>;

/**
 * The refusal reason (`details.reason`) for a Publish of a draft whose profile is not complete;
 * `details.key`, `details.label` and `details.href` carry the {@link PublishBlocker}.
 */
export const PUBLISH_INCOMPLETE_REASON = "publish_incomplete";

/** The 55000 sub-code a draft or archived business's spend, hire or billing door refuses with. */
export const BUSINESS_NOT_ACTIVE_REASON = "business_not_active";

/** One line of the overview's recent-activity feed. */
export const ActivityEntrySchema = z.object({
	id: z.string().max(64),
	/** Drives the leading glyph. */
	kind: z.enum(["member", "project", "money", "role", "listing", "system"]),
	/** One line — the feed is scannable, so this is a fragment, not a paragraph. */
	text: z.string().max(200),
	actor: z.string().max(120).nullable(),
	actorAvatar: z.string().max(400).nullable(),
	at: z.string().max(40),
	/** When it happened (ISO) — what `at`'s relative label was made from; absent on a hand-made entry. */
	occurredAt: z.string().max(40).optional(),
	href: z.string().max(200).nullable().default(null),
});
export type ActivityEntry = z.infer<typeof ActivityEntrySchema>;

/**
 * A team's seats (`get_workspace_detail`'s `seats`): `used` is what holds one — active members plus
 * pending, unexpired invitations, the count `org.fn_assert_seat` checks (`org.fn_team_seats_used`) —
 * and `limit` the plan's `team_seats` entitlement, `null` when unlimited. A business has none.
 */
export const WorkspaceSeatsSchema = z.object({
	used: z.number().int().min(0),
	limit: z.number().int().min(0).nullable(),
});
export type WorkspaceSeats = z.infer<typeof WorkspaceSeatsSchema>;

/**
 * A business's managers (`get_workspace_detail`'s `managers`, Decision #230 (b)): `used` is what
 * `finance.fn_assert_business_entitlement` counts for `business_managers` — admins, and members whose
 * role or own grants hold `manage_projects` (never the owner), plus the pending, unexpired invitations
 * that offer such a seat — and `limit` the ceiling it refuses past, `null` while the plan gates are
 * off or the plan is unlimited (nothing would refuse). A team has none.
 */
export const BusinessManagersSchema = z.object({
	used: z.number().int().min(0),
	limit: z.number().int().min(0).nullable(),
});
export type BusinessManagers = z.infer<typeof BusinessManagersSchema>;

/** The full console projection for one entity. */
export const WorkspaceDetailSchema = z.object({
	id: z.string().max(64),
	kind: WorkspaceKind,
	name: z.string().max(120),
	handle: z.string().max(40),
	avatar: z.string().max(400),
	/** Banner image reused from the public profile — the console never forks presentation (brief §7). */
	banner: z.string().max(400),
	tagline: z.string().max(160),
	status: WorkspaceStatus,
	/** Whether the public directory lists it — read only while {@link status} is `active`. */
	visibility: WorkspaceVisibility.default("invite_only"),
	verification: VerificationState,
	/** What clears the verification lock; `null` once verified. */
	verificationPrompt: z.string().max(200).nullable(),
	/** ISO creation date. */
	createdAt: z.string().max(40),

	// Viewer-scoped
	/** The viewer's role id ({@link WorkspaceRoleDef.id}). */
	viewerRoleId: z.string().max(64),
	/** The viewer's member id. */
	viewerMemberId: z.string().max(64),
	/** The viewer's effective capabilities — server-resolved, so the client never recomputes the union. */
	viewerCapabilities: z.array(WorkspaceCapability),
	/** Whether the session is acting as this entity right now. */
	isActing: z.boolean(),

	// Membership
	members: z.array(WorkspaceMemberSchema),
	roles: z.array(WorkspaceRoleDefSchema),
	invites: z.array(WorkspaceInviteSchema),
	/** A team's seats against its plan's cap; `null` for a business (never seat-capped). */
	seats: WorkspaceSeatsSchema.nullable().default(null),
	/** A business's manager headroom against its plan's `business_managers`; `null` for a team. */
	managers: BusinessManagersSchema.nullable().default(null),
	/** The active ask-to-join link — only for an `invite_members` holder (Decision #318). */
	inviteLink: OrgInviteLinkSchema.nullable().default(null),
	/** Pending requests to join, oldest first — only for an `invite_members` holder (Decision #318). */
	joinRequests: z.array(WorkspaceJoinRequestSchema).default([]),

	// Money — at most one is present, matching {@link kind}; a team's payout only for `manage_finances`,
	// a business's spend only for a viewer who may open Spend (`spend_funds` · `manage_finances` ·
	// `approve_spend`).
	payout: TeamPayoutPolicySchema.nullable(),
	spend: BusinessSpendPolicySchema.nullable(),
	finance: WorkspaceFinanceSchema,
	/**
	 * A business's money tiles, one per wallet currency (all of them, not only the largest) — present
	 * for a viewer who may open Finance (`contribute_funds` · `spend_funds` · `manage_finances`); `[]`
	 * for anybody else and for a team.
	 */
	moneyTiles: z.array(BusinessMoneyTileSchema).default([]),

	// Business — server-decided (`null` for a team)
	/** What the viewer may do here, decided in SQL; the screens render from it. */
	viewerCan: BusinessViewerCanSchema.nullable().default(null),
	/** The business's KYB picture. */
	kyb: BusinessKybSchema.nullable().default(null),
	/**
	 * A business's Readiness Score (`org.fn_compute_business_setup_score`, Decision #715) — to every
	 * member; `null` for a team (whose readiness is its Discovery Score) or a drifted read.
	 */
	readiness: BusinessReadinessSchema.nullable().default(null),

	// Surfaces
	projects: z.array(WorkspaceProjectSchema),
	/** A team's live stage assignments with W_i; always `[]` for a business. */
	engagements: z.array(TeamEngagementSchema).default([]),
	/**
	 * A team's proposal allowance — `finance.get_proposal_allowance`'s answer, resolved (team status,
	 * head-count and the viewer's `bind_seat` included). `null` for a business.
	 */
	allowance: ProposalAllowanceStatusSchema.nullable().default(null),
	/**
	 * What would refuse archiving the entity right now (`org.fn_team_archive_blockers` /
	 * `org.fn_business_archive_blockers`), so Settings can list it before the confirm. Answered only to
	 * a viewer holding `archive_entity`; `[]` for everybody else.
	 */
	archiveBlockers: z.array(ArchiveBlockerSchema).default([]),
	/** Where a restore would land while the entity is `archived`; `null` otherwise. */
	restoreTarget: RestoreTarget.nullable().default(null),
	/**
	 * What a `draft` must finish before Publish (Decision #720), to every member; `null` once its
	 * profile is complete, and for a live or archived entity.
	 */
	publishBlocker: PublishBlockerSchema.nullable().default(null),
	/**
	 * The entity's live chat channels (Decision #306) — the default first, then by name — with the
	 * viewer's unread count on each. Every active member reads them.
	 */
	channels: z.array(EntityChannelSchema).default([]),
	activity: z.array(ActivityEntrySchema),
	setup: z.array(SetupStepSchema),

	/** Earned Standing rung label, or `null` before the ladder applies. */
	standing: z.string().max(40).nullable().default(null),
	/**
	 * Whether the team may send proposals. A one-person team is LEGAL — it simply cannot bid
	 * (PRODUCT_SPEC ≥2 members; brief §12B (d)), so this is surfaced as an honest pre-state rather
	 * than a creation block. Always `true` for a business.
	 */
	canPropose: z.boolean().default(true),
});
export type WorkspaceDetail = z.infer<typeof WorkspaceDetailSchema>;

/**
 * What a multi-recipient send (`InviteMembersInput`) answers: the re-read detail, the addresses it
 * issued, and the ones it refused with the database's own sentence. Only when NOTHING was issued is
 * the whole send a failure, carrying the first refusal's status.
 */
export const InviteMembersResultSchema = z.object({
	detail: WorkspaceDetailSchema,
	sent: z.array(z.string().max(161)),
	refused: z.array(InviteRecipientRefusalSchema),
});
export type InviteMembersResult = z.infer<typeof InviteMembersResultSchema>;
// #endregion

// #region Handles — the claim rule of the one shared namespace
/** The shortest `@handle` an entity may claim (`org.fn_handle_refusal`). */
export const WORKSPACE_HANDLE_MIN = 3;

/** The longest `@handle` an entity may claim (`org.fn_handle_refusal`). */
export const WORKSPACE_HANDLE_MAX = 40;

/**
 * The handle charset: lowercase letters, digits and inner hyphens, never a hyphen at either end. The
 * TypeScript twin of `org.fn_handle_refusal`'s `!~` pattern, pinned to it by
 * `workspace.contract.test.ts` — a create form that judged a handle by a different rule would offer a
 * handle the database then refuses.
 */
export const WORKSPACE_HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]*[a-z0-9]$/;

/** The shortest display name `org.create_workspace` accepts. */
export const WORKSPACE_NAME_MIN = 2;

/** The longest display name `org.create_workspace` accepts. */
export const WORKSPACE_NAME_MAX = 80;

/**
 * Why a handle cannot be claimed — one code per `WHEN` branch of `org.fn_handle_refusal`, in its order.
 * `taken` is the one only the database can answer: it needs the whole namespace (people, teams,
 * businesses, enterprises and the 90-day holds on renamed handles).
 */
export const HandleRefusalCode = z.enum(["short", "long", "format", "reserved", "taken"]);
export type HandleRefusalCode = z.infer<typeof HandleRefusalCode>;

/** The sentence `org.fn_handle_refusal` answers for each refusal, verbatim (pinned by the contract test). */
export const HANDLE_REFUSALS: Readonly<Record<HandleRefusalCode, string>> = {
	short: "Handles are at least 3 characters.",
	long: "Handles are 40 characters or fewer.",
	format: "Lowercase letters, numbers and hyphens only.",
	reserved: "That handle is reserved.",
	taken: "That handle is taken.",
};

/**
 * The refusal a handle earns WITHOUT asking the namespace — length, then charset, then a reserved
 * route word — or `null` when only the database can still say no. The same branches, in the same
 * order, as `org.fn_handle_refusal`, so a form can settle these locally and spend a probe only on
 * the question it cannot answer itself.
 */
export function localHandleRefusal(handle: string): Exclude<HandleRefusalCode, "taken"> | null {
	if (handle.length < WORKSPACE_HANDLE_MIN) return "short";
	if (handle.length > WORKSPACE_HANDLE_MAX) return "long";
	if (!WORKSPACE_HANDLE_PATTERN.test(handle)) return "format";
	if (isReservedHandle(handle)) return "reserved";
	return null;
}

/**
 * Read a probe's `reason` back to its refusal code: `null` for no reason, the matching code for one of
 * {@link HANDLE_REFUSALS}' sentences, and `taken` for any other sentence — a refusal the client does
 * not recognise is still a handle it cannot have.
 */
export function handleRefusalOf(reason: string | null | undefined): HandleRefusalCode | null {
	if (!reason) return null;
	const code = HandleRefusalCode.options.find((c) => HANDLE_REFUSALS[c] === reason);
	return code ?? "taken";
}

/** Suffixes tried, in order, when a handle is taken — short, neutral to the kind, never a word. */
const ALTERNATIVE_SUFFIXES: readonly string[] = ["hq", "co", "2", "3", "4", "5"];

/**
 * Candidate alternatives to a taken handle, in the order they should be offered: each one passes
 * {@link localHandleRefusal}, differs from the original, and fits {@link WORKSPACE_HANDLE_MAX} (the
 * stem is shortened, never the suffix). Candidates only — whether one is free is the namespace's
 * answer, so a caller probes them before offering any.
 */
export function handleAlternatives(handle: string): string[] {
	const out: string[] = [];
	for (const suffix of ALTERNATIVE_SUFFIXES) {
		const room = WORKSPACE_HANDLE_MAX - suffix.length - 1;
		const stem = handle.slice(0, room).replace(/-+$/, "");
		if (!stem) continue;
		const candidate = `${stem}-${suffix}`;
		if (candidate === handle || out.includes(candidate)) continue;
		if (localHandleRefusal(candidate) === null) out.push(candidate);
	}
	return out;
}
// #endregion

// #region The bench (Talent module, BU5 — Decision #230 (i), #241)
/** Who sits on a business's bench: a freelancer (a person) or a team (an entity). */
export const BenchPartyKind = z.enum(["freelancer", "team"]);
export type BenchPartyKind = z.infer<typeof BenchPartyKind>;

/**
 * The person a bench row's Message reaches: the freelancer themself, or a team's OWNER — a direct
 * conversation is between two people, so a team is reached through the person who runs it.
 */
export const BenchContactSchema = z.object({
	handle: z.string().min(1).max(40),
	name: z.string().max(120),
});
export type BenchContact = z.infer<typeof BenchContactSchema>;

/**
 * One freelancer or team a business has hired (`org.get_business_bench`): at least one live or
 * completed engagement on a project billed to the business. Addressed by handle — no row id is a
 * field (a public avatar URL keeps the storage bucket's owner-prefixed object path).
 */
export const BenchEntrySchema = z.object({
	kind: BenchPartyKind,
	/** The party's `@handle` without the `@` — its profile address. */
	handle: z.string().min(1).max(40),
	name: z.string().min(1).max(120),
	/** A public avatar URL, or `""` (drawn as initials). */
	avatar: z.string().max(400),
	/** Whom Message reaches, or `null` when nobody can be messaged. */
	contact: BenchContactSchema.nullable(),
	/**
	 * Whether the party's `/@handle` profile opens for the viewer (`org.fn_profile_visible`). A team
	 * starts invite-only and a person may go private; such a row stays on the bench without a profile
	 * link, View profile or Add to project.
	 */
	profileVisible: z.boolean(),
	/**
	 * Whether the viewer manages the party's profile (`org.fn_profile_manages`) — their own, or a team
	 * they own or administer. The profile offers no Add to project to its manager, so neither does the row.
	 */
	viewerManages: z.boolean(),
	/** How many of the business's projects the party was staffed on (each counted once). */
	engagements: z.number().int().min(1),
	/** Whether the party is working on one of the business's projects right now. */
	liveNow: z.boolean(),
	/** When the party last delivered a paid stage for the business (ISO), or `null`. */
	lastWorkedAt: z.string().max(40).nullable(),
	/** Server-formatted: `"Now"` while working, a date (`"2 Oct"`) after, `"–"` when undated. */
	lastWorkedLabel: z.string().max(24),
	/** The business's own reviews of the party: the mean (2 dp) and how many, `null` at zero. */
	rating: z.object({
		average: z.number().min(1).max(5).nullable(),
		count: z.number().int().min(0),
	}),
});
export type BenchEntry = z.infer<typeof BenchEntrySchema>;

/** The Talent module's read: live first, then the most recent delivery, then by name. */
export const BusinessBenchSchema = z.object({ entries: z.array(BenchEntrySchema) });
export type BusinessBench = z.infer<typeof BusinessBenchSchema>;
// #endregion

// #region Mutations
/**
 * Create — Draft-First: name + handle is the whole form (brief §5). The logo is added afterwards
 * through the media pipeline (the profile editor), never as a URL a client supplies.
 */
export const CreateWorkspaceInputSchema = z.object({
	kind: WorkspaceKind,
	name: z.string().min(WORKSPACE_NAME_MIN, "Give it a name.").max(WORKSPACE_NAME_MAX),
	handle: z.string()
		.min(WORKSPACE_HANDLE_MIN, HANDLE_REFUSALS.short)
		.max(WORKSPACE_HANDLE_MAX, HANDLE_REFUSALS.long)
		.regex(WORKSPACE_HANDLE_PATTERN, HANDLE_REFUSALS.format),
});
export type CreateWorkspaceInput = z.infer<typeof CreateWorkspaceInputSchema>;

/**
 * Update the entity's identity or lifecycle. Every field optional — this is a patch. Pictures are not
 * here: they move through the media pipeline (`org.set_profile_avatar`), which scans and re-encodes.
 */
export const UpdateWorkspaceInputSchema = z.object({
	kind: WorkspaceKind,
	id: z.string().max(64),
	name: z.string().min(2).max(80).optional(),
	tagline: z.string().max(160).optional(),
	/** Directory visibility (`org.update_workspace`); the entity still has to be active to be listed. */
	visibility: WorkspaceVisibility.optional(),
	/**
	 * The lifecycle move (`org.set_workspace_status`): publish (`active`), archive, or `restore` — which
	 * lands on the server's {@link RestoreTarget}.
	 */
	status: WorkspaceStatusChange.optional(),
});
export type UpdateWorkspaceInput = z.infer<typeof UpdateWorkspaceInputSchema>;

/** Invite somebody by handle or email, to one of the entity's roles. */
export const InviteMemberInputSchema = z.object({
	kind: WorkspaceKind,
	workspaceId: z.string().max(64),
	/** One of these must be present — checked in {@link inviteTargetOf}. */
	handle: z.string().max(40).optional(),
	email: z.string().max(160).optional(),
	roleId: z.string().max(64),
	note: z.string().max(400).optional(),
});
export type InviteMemberInput = z.infer<typeof InviteMemberInputSchema>;

/** The addressable target of an invite, or `null` when neither field was supplied. */
export function inviteTargetOf(input: InviteMemberInput): string | null {
	return input.handle?.trim() || input.email?.trim() || null;
}

/**
 * Change a member: role, overrides, title, org-chart edge, spend envelope, or removal. Leaving is the
 * same patch applied to one's own row with `remove: true`.
 */
export const UpdateMemberInputSchema = z.object({
	kind: WorkspaceKind,
	workspaceId: z.string().max(64),
	memberId: z.string().max(64),
	roleId: z.string().max(64).optional(),
	granted: z.array(WorkspaceCapability).optional(),
	revoked: z.array(WorkspaceCapability).optional(),
	title: z.string().max(80).nullable().optional(),
	/** The member id this one reports to, or `null` to make them a root. */
	reportsTo: z.string().max(64).nullable().optional(),
	/** Business only — the member's spend envelope, in the business's default currency. */
	spendLimitMinor: z.number().int().min(0).nullable().optional(),
	perTransactionMinor: z.number().int().min(0).nullable().optional(),
	canSpend: z.boolean().optional(),
	/** Remove them from the entity (soft — becomes `left`). */
	remove: z.boolean().optional(),
	/**
	 * The typed answer (`RESERVED_GRANT_CONFIRMATION`) to the warning a grant of an owner-reserved
	 * right shows: the billing right, or a business's co-owner set (Decision #230 (d); a team's billing
	 * right, #618 (5)).
	 */
	confirm: z.string().max(16).optional(),
	/**
	 * The caller's own seat — owner-reserved rights they were granted and now give up (a business's
	 * three, a team's billing right). The one change a member may make to their own permissions.
	 */
	relinquish: z.array(WorkspaceCapability).optional(),
});
export type UpdateMemberInput = z.infer<typeof UpdateMemberInputSchema>;

/** Hand the owner seat to another active member — one act, never two role edits. */
export const TransferOwnershipInputSchema = z.object({
	kind: WorkspaceKind,
	workspaceId: z.string().max(64),
	successorMemberId: z.string().max(64),
	/** Leave the entity in the same act, rather than staying on as an admin. */
	leave: z.boolean().default(false),
});
export type TransferOwnershipInput = z.infer<typeof TransferOwnershipInputSchema>;

/** Revoke or resend a pending invitation (the inviting side's two queue actions). */
export const InviteActionInputSchema = z.object({
	kind: WorkspaceKind,
	workspaceId: z.string().max(64),
	inviteId: z.string().max(64),
	action: z.enum(["revoke", "resend"]),
});
export type InviteActionInput = z.infer<typeof InviteActionInputSchema>;

/** Accept or decline an invitation addressed to the viewer. */
export const RespondInviteInputSchema = z.object({
	inviteId: z.string().max(64),
	accept: z.boolean(),
});
export type RespondInviteInput = z.infer<typeof RespondInviteInputSchema>;

/** Create or edit a custom role. */
export const UpsertRoleInputSchema = z.object({
	kind: WorkspaceKind,
	workspaceId: z.string().max(64),
	/** Absent when creating. */
	roleId: z.string().max(64).optional(),
	name: z.string().min(1).max(48),
	summary: z.string().max(160).default(""),
	capabilities: z.array(WorkspaceCapability),
	/** The preset it ranks as. Never `owner`, and never above the author's own rank (server-checked). */
	basePreset: WorkspaceRole.exclude(["owner"]).default("member"),
});
export type UpsertRoleInput = z.infer<typeof UpsertRoleInputSchema>;

/** Retire a custom role (archived, never deleted). Refused while anybody holds or is offered it. */
export const ArchiveRoleInputSchema = z.object({
	kind: WorkspaceKind,
	workspaceId: z.string().max(64),
	roleId: z.string().max(64),
});
export type ArchiveRoleInput = z.infer<typeof ArchiveRoleInputSchema>;

/**
 * Write a team's split: its template (`rule`), its members' stakes, or both — at least one. Stakes are
 * rejected server-side unless the active members' shares sum to exactly 100%; a template is checked by
 * `finance.save_split_rule`. When both travel the template is written first, then the stakes.
 */
export const UpdatePayoutInputSchema = z.object({
	workspaceId: z.string().max(64),
	stakes: z.array(z.object({
		memberId: z.string().max(64),
		shareBp: z.number().int().min(0).max(10_000),
		held: z.boolean().default(false),
	})).min(1).optional(),
	rule: SplitRuleInputSchema.optional(),
}).refine((input) => input.stakes !== undefined || input.rule !== undefined, {
	message: "Change the split's template or its stakes.",
	path: ["stakes"],
});
export type UpdatePayoutInput = z.infer<typeof UpdatePayoutInputSchema>;

/**
 * One member's entry in a spend-policy patch — itself a patch: a key present is a change, so an editor
 * sends only what moved (restating a stored ceiling is a ceiling being SET, which Business Free refuses).
 * At least one key besides the member. No key carries a default: a defaulted key would travel as a
 * change nobody made (Decision #246).
 */
export const SpendLimitPatchSchema = z.object({
	memberId: z.string().max(64),
	/** Whether they may spend at all (`spend_funds`). */
	canSpend: z.boolean().optional(),
	/** The rolling ceiling in minor units; `null` clears it. */
	limitMinor: z.number().int().min(0).nullable().optional(),
	/** The per-purchase ceiling in minor units; `null` clears it. */
	perTransactionMinor: z.number().int().min(0).nullable().optional(),
	/**
	 * The window the ceiling rolls over. Changing it carries what the current window counted over and
	 * restarts the window at the new period's next boundary — never a reset of what has been spent.
	 */
	period: SpendPeriod.optional(),
}).refine(
	(entry) =>
		entry.canSpend !== undefined || entry.limitMinor !== undefined ||
		entry.perTransactionMinor !== undefined || entry.period !== undefined,
	{ message: "Change something about this member's limit.", path: ["memberId"] },
);
export type SpendLimitPatch = z.infer<typeof SpendLimitPatchSchema>;

/**
 * Write a business's spend policy — a patch; a key present is a change. The threshold is at least one
 * minor unit or `null` (off): `0` would read as "every spend needs approval" to one reader and as
 * "disabled" to another, so it is not a value this schema admits.
 */
export const UpdateSpendInputSchema = z.object({
	workspaceId: z.string().max(64),
	/** Which of the business's wallets the threshold and limits apply to; the default currency when absent. */
	currency: z.string().regex(/^[A-Z]{3}$/).optional(),
	approvalThresholdMinor: z.number().int().min(1).nullable().optional(),
	approverIds: z.array(z.string().max(64)).optional(),
	contributorIds: z.array(z.string().max(64)).optional(),
	limits: z.array(SpendLimitPatchSchema).optional(),
});
export type UpdateSpendInput = z.infer<typeof UpdateSpendInputSchema>;

/** Switch the session's acting context. `null` returns to personal. */
export const SwitchContextInputSchema = z.object({
	contextType: z.enum(["personal", "team", "business", "enterprise"]),
	contextId: z.string().max(64).nullable(),
});
export type SwitchContextInput = z.infer<typeof SwitchContextInputSchema>;

/**
 * An enterprise the caller may act as (`GET /api/context/enterprises`) — the third list beside the
 * team and business rosters in the account popover's context switcher. A thin projection over
 * `org.enterprises` for the enterprises the caller OWNS or holds an ACTIVE membership in; an enterprise is
 * not a {@link WorkspaceKind}, so it has no roster entry of its own.
 */
export const ActingEnterpriseSchema = z.object({
	id: z.string().max(64),
	/** The trading name, else the legal name. */
	name: z.string().max(200),
	/** The enterprise's `@handle`, without the `@`. */
	handle: z.string().max(40),
	/** Whether the caller owns it (otherwise a member). */
	owner: z.boolean(),
});
export type ActingEnterprise = z.infer<typeof ActingEnterpriseSchema>;

/** The outcome of a handle-availability probe. */
export const HandleCheckSchema = z.object({
	handle: z.string().max(40),
	available: z.boolean(),
	/** Why it is unavailable — taken, reserved, or malformed. */
	reason: z.string().max(160).nullable(),
	/** Suggestions when taken. */
	suggestions: z.array(z.string().max(40)).default([]),
});
export type HandleCheck = z.infer<typeof HandleCheckSchema>;
// #endregion

// #region Derived helpers
/** Overall setup completion, 0–1 — drives the checklist's ring and its auto-dismissal at 1. */
export function setupProgress(steps: readonly SetupStep[]): number {
	if (steps.length === 0) return 1;
	return steps.filter((s) => s.done).length / steps.length;
}

/**
 * Whether a viewer holding `caps` may act on a setup step — the same right that opens the step's
 * module (`module-registry-gates.test.ts` pins the agreement), or the right its in-place write checks:
 * inviting needs `invite_members`; the split (a team's Payouts) and a business's threshold need
 * `manage_finances`; the profile needs `edit_profile`; adding money to a business's pooled wallet needs
 * `contribute_funds` (the vault's `add_funds`, which Finance opens on); publishing needs `manage_settings`
 * (`org.set_workspace_status`). Verification differs by kind: a business's KYB follows
 * {@link canOpenVerification} (the billing right), while a team's is its OWNER's own identity check
 * (`org.fn_workspace_verification` reads the owner's `kyc_status`, Decision #196), finished in their
 * personal settings — so only `viewerIsOwner` may act on it, whatever rights an admin holds.
 */
export function canActOnSetupStep(
	kind: WorkspaceKind,
	step: SetupStepId,
	caps: readonly WorkspaceCapability[],
	viewerIsOwner = false,
): boolean {
	switch (step) {
		case "invite":
			return caps.includes("invite_members");
		case "money":
			return caps.includes("manage_finances");
		case "profile":
			return caps.includes("edit_profile");
		case "fund":
			return kind === "business" && caps.includes("contribute_funds");
		case "verification":
			return kind === "team" ? viewerIsOwner : canOpenVerification(kind, caps);
		case "publish":
			return caps.includes("manage_settings");
	}
}

/** The route base for an entity kind (`/teams` · `/businesses`). */
export function workspaceBase(kind: WorkspaceKind): string {
	return kind === "team" ? "/teams" : "/businesses";
}

/**
 * The console href for an entity, optionally deep into a module. Consoles are addressed by the
 * entity's `@handle` (Decision #122) — the same address as its public profile, one namespace — never by
 * its row id.
 */
export function workspaceHref(
	kind: WorkspaceKind,
	handle: string,
	module?: string,
): string {
	const base = `${workspaceBase(kind)}/${handle}`;
	if (!module || module === "overview") return base;
	return `${base}/${RETIRED_CONSOLE_MODULES[module] ?? module}`;
}

/**
 * The console addresses that are no longer modules of their own (Decision #713), and where each one
 * now lives: Verification is a section of Settings, Standing a section of Analytics. The route answers
 * the old address with a 308 to the new one; {@link workspaceHref} writes the new one directly.
 */
export const RETIRED_CONSOLE_MODULES: Readonly<Record<string, string>> = {
	verification: "settings?view=verification",
	standing: "analytics#home-standing",
};

/**
 * The wallet deep link for an entity — the finance page hands off here rather than rendering a second
 * finance UI. Note the `?w=` scope param is a **page-local view filter** on `/wallet`, NOT a session
 * context switch (brief §6.1) — the two switchers stay distinct on purpose.
 *
 * `section` lands on one part of that wallet's overview: `"access"` is its spend approvals — the
 * overview's Upcoming list, where pending requests sit with Review — which is where the retired
 * `/wallet/access` page now answers (`TARGET_OF.access`), scoped to the entity rather than the
 * personal wallet (Decision #246).
 */
export function walletHrefFor(kind: WorkspaceKind, id: string, section?: "access"): string {
	const href = `/wallet?w=${kind}:${id}`;
	return section === "access" ? `${href}#upcoming` : href;
}
// #endregion
