import type { SupabaseClient } from "supabaseClient";
import { getUserClient } from "../../core/supabase.ts";
import { fetchPartyRows, partyRowsWithAvatars } from "../profile/party-cards.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	isDiscussionRef,
	isTaskProject,
	ProjectFormat,
	type ProjectStatus,
	ProjectStructure,
} from "@projective/types/projects";
import { isSlug } from "@projective/types/slugs";
import { clamp, clampOr } from "../../core/text.ts";

/**
 * live-support — the plumbing every live read in this domain shares, and the single place each
 * schema/contract contradiction is resolved.
 *
 * ## Why the contradictions live here rather than at their call sites
 *
 * Ten endpoints project overlapping slices of the same tables, and every one of them hits the same
 * handful of disagreements between the Postgres enums and the Zod SSOT. Resolving them per-endpoint
 * would mean ten chances to spell `revisions_requested` the way Zod does rather than the way the
 * database does — and that particular mistake does not fail loudly. It fails as a Zod parse error on
 * the first row of a state the fixtures never produce, or, worse, as a value that parses and means
 * something else.
 *
 * So each mapping below is written once, next to the evidence for it, and named after the question
 * it answers rather than the table it came from.
 *
 * ## The truncation contract
 *
 * Every free-text column in this schema is unbounded `text`; almost every Zod field that carries one
 * is bounded and THROWS rather than truncating. A single long description therefore fails an entire
 * page read. {@link clamp} is applied at the mapping boundary — not at the call site — so a new
 * consumer inherits it instead of having to remember it.
 */

// #region Clients

/** An RLS-scoped client on the `projects` schema profile. */
export function projectsDb(actor: ReadActor & { accessToken: string }): SupabaseClient {
	return getUserClient(actor.accessToken).schema("projects") as unknown as SupabaseClient;
}

/** An RLS-scoped client on the `org` schema profile. */
export function orgDb(actor: ReadActor & { accessToken: string }): SupabaseClient {
	return getUserClient(actor.accessToken).schema("org") as unknown as SupabaseClient;
}

/** An RLS-scoped client on the `comms` schema profile. */
export function commsDb(actor: ReadActor & { accessToken: string }): SupabaseClient {
	return getUserClient(actor.accessToken).schema("comms") as unknown as SupabaseClient;
}

/** An RLS-scoped client on the `files` schema profile. */
export function filesDb(actor: ReadActor & { accessToken: string }): SupabaseClient {
	return getUserClient(actor.accessToken).schema("files") as unknown as SupabaseClient;
}

// #endregion

// #region Addresses
/**
 * A canonical uuid, as this schema's `id` columns store one.
 *
 * Declared once here and re-exported rather than re-declared: six modules in this directory each
 * carried a private copy of the identical literal.
 *
 * It no longer says anything about a PROJECT address — those are slugs, and `isProjectSlug` in
 * `project-identity.ts` is the guard for those. It remains in use because ticket, channel, stage and
 * attachment ids still arrive in payloads as uuids, and handing a malformed one to a uuid column
 * raises `22P02` rather than returning nothing.
 */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve a `/projects/[projectSlug]` path segment.
 *
 * One address, one column, one query. This used to try the slug and then fall back to the uuid,
 * because `create` returned a durable id that some links carried. That cost a wasted round trip on
 * every genuine miss, and it left the same project reachable at two URLs; both are gone with the
 * second address.
 *
 * Throws on a genuine query failure and returns `null` for an address that matches nothing this
 * viewer may see. The two are deliberately distinguishable: a caller must be able to tell an outage
 * from a 404.
 */
export async function resolveProjectRef<T>(
	db: SupabaseClient,
	columns: string,
	projectId: string,
): Promise<T | null> {
	const bySlug = await db.from("projects").select(columns).eq("slug", projectId).maybeSingle();
	if (bySlug.error) {
		throw new Error(`projects.projects slug read failed: ${bySlug.error.message}`);
	}
	return bySlug.data ? bySlug.data as unknown as T : null;
}
// #endregion

// #region Text

/**
 * Clamp a string to a Zod `.max()` bound, tolerating null.
 *
 * Returns `""` for absent input. Callers that need `min(1)` must supply their own fallback — an
 * empty string is a legitimate value for an optional field and a parse failure for a required one,
 * and this function cannot know which it is looking at.
 */
/**
 * The `comms.project_channels` id a routed channel segment opens, or `null`.
 *
 * The segment is polymorphic and self-describing, which is what lets one route serve four kinds of
 * channel: a `stg-…` prefix names a STAGE and is resolved through it, and anything else is a channel
 * id used directly. `isSlug` decides between them on shape alone, so the discrimination costs no
 * query and cannot be fooled by a caller — a stage slug is not a legal uuid and a uuid is not a legal
 * slug.
 *
 * Written once, here, because five live reads and one write each need this answer and each of them
 * gated on `UUID_RE` before stage slugs existed. Five copies of a rule this small is how two of them
 * end up disagreeing about whether a stage's own id is also acceptable.
 *
 * Scoped by `project_id` on BOTH arms. The slug is globally unique, so the scope adds nothing to
 * uniqueness — it is there so a stage of ANOTHER project cannot be addressed through this project's
 * URL, which would otherwise render one engagement's work under another's chrome. RLS is still the
 * real gate; this only decides what was asked for.
 *
 * A stage whose `stage_all` room has not been provisioned yet resolves to `null`: the stage exists and
 * its address is valid, but there is no room to open, and inventing one is not a read's job.
 *
 * The word `discussion` is the fifth form (`DISCUSSION_REF`), resolved by {@link resolveDiscussionRoom}
 * to the engagement's one primary conversation. It cannot be confused with the other four on shape:
 * it is neither a `stg-…` slug nor a uuid.
 *
 * `null` is a MISS — no such stage, no room, or a row RLS withholds. A query that fails THROWS, with
 * the table named, so the service answers a `503` rather than reading a stopped database as "no such
 * channel" (PRD-B1).
 */
export async function resolveChannelRef(
	actor: ReadActor & { accessToken: string },
	projectId: string,
	ref: string | null | undefined,
): Promise<string | null> {
	if (!ref) return null;

	if (isDiscussionRef(ref)) return await resolveDiscussionRoom(actor, projectId);

	if (isSlug(ref, "stage")) {
		const stage = await projectsDb(actor)
			.from("project_stages")
			.select("id")
			.eq("project_id", projectId)
			.is("archived_at", null)
			.eq("slug", ref)
			.maybeSingle();
		if (stage.error) {
			throw new Error(`projects.project_stages slug read failed: ${stage.error.message}`);
		}
		if (!stage.data) return null;
		return await stageRoomOf(actor, projectId, (stage.data as unknown as { id: string }).id);
	}

	return UUID_RE.test(ref) ? ref : null;
}

/**
 * A stage's SHARED room — `stage_all`, never one of its two private rooms.
 *
 * `comms.get_stage_channels` inserts all three rooms for a stage, so a bare `stage_id` match could
 * hand back the talent-side or client-side private room depending on which row the planner returned
 * first. The visibility filter and its order are `projects`' own read-access rule for the same
 * question (`stage_all` before a legacy `project_all` stage row), so the room a link opens and the
 * room a stage's access is computed from are one room.
 */
async function stageRoomOf(
	actor: ReadActor & { accessToken: string },
	projectId: string,
	stageId: string,
): Promise<string | null> {
	const room = await commsDb(actor)
		.from("project_channels")
		.select("id")
		.eq("project_id", projectId)
		.eq("stage_id", stageId)
		.in("visibility", ["stage_all", "project_all"])
		.order("visibility", { ascending: false })
		.limit(1)
		.maybeSingle();
	if (room.error) {
		throw new Error(`comms.project_channels stage room read failed: ${room.error.message}`);
	}
	if (!room.data) return null;
	return (room.data as unknown as { id: string }).id;
}

/**
 * The room `/projects/{slug}/discussion` opens — the live twin of `discussionRoomOf`, and the SAME
 * rule, because a lane that links one room and a route that opens another would be worse than no
 * link at all.
 *
 *   - A **Task** (`isTaskProject` over the row's two stored axes) talks in its root stage's shared
 *     room — lowest `sort_order`, the stage `create_project` mints for it.
 *   - Everything else, and a Task whose stage room was never provisioned, talks in the project-wide
 *     room: no `stage_id`, `visibility = 'project_all'`, the oldest if a legacy project holds two
 *     (`comms.get_or_create_project_channel` dedupes, so a current one cannot).
 *
 * `null` when the engagement has neither — the read then answers "no such channel", exactly as an
 * unprovisioned stage room does. An unrecognised `format` or `structure_variation` reads as NOT a
 * Task, which keeps the project-wide room rather than narrowing the conversation to one stage.
 */
async function resolveDiscussionRoom(
	actor: ReadActor & { accessToken: string },
	projectId: string,
): Promise<string | null> {
	const project = await projectsDb(actor)
		.from("projects")
		.select("format, structure_variation")
		.eq("id", projectId)
		.maybeSingle();
	if (project.error) {
		throw new Error(`projects.projects shape read failed: ${project.error.message}`);
	}
	if (!project.data) return null;
	const row = project.data as unknown as { format: string; structure_variation: string | null };
	const format = ProjectFormat.safeParse(row.format);
	const task = format.success &&
		isTaskProject(format.data, toProjectStructure(row.structure_variation));

	if (task) {
		const root = await projectsDb(actor)
			.from("project_stages")
			.select("id")
			.eq("project_id", projectId)
			.is("archived_at", null)
			.order("sort_order", { ascending: true })
			.limit(1)
			.maybeSingle();
		if (!root.error && root.data) {
			const room = await stageRoomOf(actor, projectId, (root.data as unknown as { id: string }).id);
			if (room) return room;
		}
	}

	const general = await commsDb(actor)
		.from("project_channels")
		.select("id")
		.eq("project_id", projectId)
		.is("stage_id", null)
		.eq("visibility", "project_all")
		.order("created_at", { ascending: true })
		.limit(1)
		.maybeSingle();
	if (general.error) {
		throw new Error(`comms.project_channels general room read failed: ${general.error.message}`);
	}
	if (!general.data) return null;
	return (general.data as unknown as { id: string }).id;
}

/** The string bounds, re-exported from their one home so every projects importer keeps its path. */
export { clamp, clampOr };

// #endregion

// #region Parties

/** An `org.users_public` row. Column names verified against `00000011_tables_org.sql`. */
export interface PartyRow {
	user_id: string;
	username: string;
	first_name: string | null;
	last_name: string | null;
	/**
	 * The profile photo at its `sm` tier, when the row came through `org.get_party_cards` — the one
	 * door that resolves a person's picture, so a new photo reaches every roster on its next read.
	 */
	avatar?: string | null;
}

/**
 * The `org.users_public` columns a display party needs when the identity door cannot be read. There
 * is no `display_name` or `avatar_url` column — the photo is a file reference only
 * `org.get_party_cards` resolves.
 */
export const PARTY_COLUMNS = "user_id, username, first_name, last_name";

/**
 * A display name from a party row.
 *
 * Falls through composed → username → `"Unknown"` because every name field in these projections is
 * `min(1)`: an empty string is not a value they can carry, so the absence has to be spelled. That
 * absence is a real state — RLS can withhold a public profile row from a viewer who can still see
 * the project the person is working on.
 */
export function partyName(row: PartyRow | undefined | null): string {
	if (!row) return "Unknown";
	const composed = [row.first_name, row.last_name]
		.map((part) => part?.trim() ?? "")
		.filter((part) => part.length > 0)
		.join(" ");
	return composed || row.username.trim() || "Unknown";
}

/**
 * The shape shared by `ProjectParty`, `MessageSender` and `AssetActor` — three near-identical person
 * projections that differ only in whether they carry an `id`.
 *
 * `avatar` is the photo's public rendition as `org.get_party_cards` resolved it, or `null` — the
 * `Avatar` component then draws initials. Never a guessed path: a URL composed without the files
 * domain's own projection renders as a broken image on every row.
 */
export function partyOf(row: PartyRow | undefined | null): {
	name: string;
	avatar: string | null;
	handle: string | null;
} {
	return { name: partyName(row), avatar: row?.avatar ?? null, handle: row?.username ?? null };
}

/** {@link partyOf} plus the `id` that `MessageSender` and `AssetActor` additionally require. */
export function senderOf(userId: string, row: PartyRow | undefined | null): {
	id: string;
	name: string;
	avatar: string | null;
	handle: string | null;
} {
	return { id: userId, ...partyOf(row) };
}

/**
 * The CLIENT PERSON of an engagement (Decision #427): the buyer of a seller-owned service
 * (`client_user_id`), else its owner. The payer, the reviewer and the ticket author, and what to pass
 * as {@link resolveReviewAuthority}'s `ownerUserId`.
 */
export function clientPersonOf(ownerUserId: string, clientUserId: string | null | undefined): string {
	return clientUserId && clientUserId.length > 0 ? clientUserId : ownerUserId;
}

/**
 * Whether the acting user may edit the engagement's own details — the TypeScript mirror of
 * `projects.can_edit_project_details` (Decision #427). On a seller-owned service (`clientUserId`
 * set) that is its owner, the provider, alone; the client reads it. Everywhere else it is
 * {@link resolveReviewAuthority}, unchanged. Fails CLOSED like it.
 */
export async function resolveConfigureAuthority(
	actor: ReadActor & { accessToken: string },
	ownerUserId: string,
	clientUserId: string | null | undefined,
	clientBusinessId: string | null,
): Promise<boolean> {
	if (clientUserId) return actor.userId.length > 0 && actor.userId === ownerUserId;
	return await resolveReviewAuthority(actor, ownerUserId, clientBusinessId);
}

/**
 * Whether the acting user holds review authority — the TypeScript mirror of
 * `projects.can_review_project`, both clauses: the client person (see {@link clientPersonOf}, which
 * callers pass as `ownerUserId`), or an active member of the paying client business. Asked as a
 * column read rather than the RPC, which no migration grants `EXECUTE` on. Fails CLOSED: a failed
 * membership lookup withholds the configuration rather than offering one RLS refuses.
 */
export async function resolveReviewAuthority(
	actor: ReadActor & { accessToken: string },
	ownerUserId: string,
	clientBusinessId: string | null,
): Promise<boolean> {
	if (actor.userId.length > 0 && actor.userId === ownerUserId) return true;
	if (!clientBusinessId || actor.userId.length === 0) return false;
	const { data, error } = await orgDb(actor)
		.from("business_members")
		.select("user_id")
		.eq("business_id", clientBusinessId)
		.eq("user_id", actor.userId)
		.eq("status", "active")
		.limit(1);
	if (error) return false;
	return ((data ?? []) as unknown[]).length > 0;
}

/**
 * Resolve display parties for a set of user ids — names and photos, through `org.get_party_cards`.
 *
 * A failure or a partial result is NOT an error: every consumer degrades a missing id to the
 * "Unknown" placeholder, and a page that renders with one unnamed person is strictly better than a
 * page that 500s because one public profile row was withheld. When the identity door itself cannot
 * be read, the plain column read still names everybody; only the photos are lost.
 */
export async function fetchParties(
	actor: ReadActor & { accessToken: string },
	userIds: readonly (string | null | undefined)[],
): Promise<Map<string, PartyRow>> {
	const out = new Map<string, PartyRow>();
	const unique = [...new Set(userIds.filter((id): id is string => !!id && id.length > 0))];
	if (unique.length === 0) return out;
	// The identity door first: names AND the photo, for anyone the caller may see.
	const cards = await fetchPartyRows(getUserClient(actor.accessToken), unique);
	if (cards) return partyRowsWithAvatars(cards);
	// The door could not be read — names alone, so rosters still say who is who.
	const { data, error } = await orgDb(actor)
		.from("users_public")
		.select(PARTY_COLUMNS)
		.in("user_id", unique);
	if (error) return out;
	for (const row of (data ?? []) as PartyRow[]) out.set(row.user_id, row);
	return out;
}

// #endregion

// #region Enum reconciliation

/**
 * `projects.stage_submissions.status` → the Zod `SubmissionStatus`.
 *
 * **The database spells it `revisions_requested`; the Zod enum spells it `revision_requested`.**
 * Singular against plural, one character apart, and nothing in either file points at the other. On
 * the live path every revision row would fail `SubmissionStatusSchema.parse` — which is a thrown
 * page read, not a missing badge.
 *
 * Compounding it, the column is NULLABLE and a SQL CHECK is NULL-tolerant, so an explicit NULL is
 * storable, satisfies the constraint, and fails the required Zod field. A NULL is mapped to `draft`:
 * a submission with no recorded status has not been sent for review, which is what draft means.
 *
 * Both spellings are accepted on the way in. The DB one is what exists today; the Zod one is what
 * the column would hold if the two were ever reconciled in the other direction, and accepting it
 * costs nothing while making this function survive that change. Keeping the two spellings behind
 * this one mapper is the recorded choice (Decision #167(I), `PRODUCT_MANAGEMENT.md` §3.7).
 */
export function toSubmissionStatus(
	raw: string | null | undefined,
): "draft" | "pending_review" | "revision_requested" | "accepted" {
	switch (raw) {
		case "pending_review":
			return "pending_review";
		case "accepted":
			return "accepted";
		case "revisions_requested":
		case "revision_requested":
			return "revision_requested";
		case "draft":
		case null:
		case undefined:
			return "draft";
		default:
			return "draft";
	}
}

/**
 * `projects.project_stages.status` (`stage_status`) → the Zod `ProjectStatus` those projections reuse.
 *
 * These two enums share exactly ONE member. The column is
 * `('open','assigned','in_progress','submitted','approved','revisions','paid','cancelled')`; the
 * projection is `('draft','active','on_hold','completed','cancelled')`. Only `cancelled` overlaps,
 * so without a deliberate mapping every live stage lands on a value the projection cannot express.
 *
 * The mapping is about what a stage MEANS to a reader, not about matching names:
 *  - `open` is a stage nobody has been assigned to yet — the projection's `draft`, and the value
 *    `stageLocked()` tests for, which is why getting this one wrong quietly unlocks every stage.
 *  - `assigned`, `in_progress`, `submitted` and `revisions` are all work in flight — `active`.
 *    `submitted` is deliberately NOT `completed`: awaiting review is not done.
 *  - `approved` and `paid` are both terminal — `completed`.
 *  - `cancelled` maps to itself.
 *
 * There is no `stage_status` value that means "paused", so `on_hold` is unreachable from this
 * direction. That is a real asymmetry rather than an omission: the schema has no way to say it.
 */
export function toStageProjectStatus(raw: string | null | undefined): ProjectStatus {
	switch (raw) {
		case "open":
			return "draft";
		case "assigned":
		case "in_progress":
		case "submitted":
		case "revisions":
			return "active";
		case "approved":
		case "paid":
			return "completed";
		case "cancelled":
			return "cancelled";
		default:
			// An unknown member is treated as work in flight. `draft` would unlock a stage that may be
			// mid-delivery, which is the more damaging way to be wrong.
			return "active";
	}
}

/**
 * `projects.projects.structure_variation` → the Zod `ProjectStructure`.
 *
 * The two vocabularies agree member for member, so this is a guard rather than a mapping. An
 * unrecognised value reads as `standard`, the column's own default — and deliberately NOT as a Task:
 * a Task strips the lane of its channel tree and the tabs of Timeline and Calendar, so guessing one
 * would hide surfaces an engagement may well have, where guessing `standard` only keeps them.
 */
export function toProjectStructure(raw: string | null | undefined): ProjectStructure {
	const parsed = ProjectStructure.safeParse(raw);
	return parsed.success ? parsed.data : "standard";
}

/**
 * The `stage_status` members {@link toStageProjectStatus} projects as `completed`: the settlement side
 * of "delivered". A surface that shows or counts delivered stages reads the display status instead
 * (PM-S3, `stageDelivered`), which a stage also reaches when every ticket on it is done; `approved` is
 * reserved and written by nothing.
 */
export const DELIVERED_STAGE_STATUS: ReadonlySet<string> = new Set(["approved", "paid"]);

/**
 * `projects.project_invitations.status` → the Zod `InviteStatus`.
 *
 * The CHECK allows `('pending','accepted','declined','expired','revoked')`; the Zod enum carries the
 * first four. `revoked` has no representation, deliberately: it is the client's own withdrawal of an
 * offer, and the client's Invitations list has no reason to show them the offer they withdrew.
 *
 * Returning `null` for it is deliberate rather than coercing it into `expired`: a withdrawn
 * invitation is not an expired one. A caller filters a `null` out rather than displaying a lie.
 *
 * The one exception is a report: a withdrawn or lapsed invitation whose reader said it reached the
 * wrong person (`wrongRecipientAt`, Decision #753) reads `wrong_recipient`, because the inviter
 * needs to see that the address was wrong.
 */
export function toInviteStatus(
	raw: string | null | undefined,
	wrongRecipientAt: string | null = null,
): "pending" | "accepted" | "expired" | "declined" | "wrong_recipient" | null {
	if (wrongRecipientAt && (raw === "revoked" || raw === "expired")) return "wrong_recipient";
	if (raw === "pending") return "pending";
	if (raw === "expired") return "expired";
	// A decline stays in the list: it is the invitee's answer, it explains why the client cannot
	// re-invite them yet, and the re-invitation cooldown is counted from its `declined_at`.
	if (raw === "declined") return "declined";
	// An acceptance stays too, badged, because the client's action on it is now to remove the person
	// it brought in — a roster act the list offers from the record that caused it.
	if (raw === "accepted") return "accepted";
	// 'revoked' is the inviter's own act; it leaves the list rather than appearing under a borrowed
	// label.
	return null;
}

/**
 * `projects.project_participants.role` → the Zod `MemberRole`.
 *
 * The column is unconstrained free text with no CHECK and no default, and the only value any
 * migration writes is `'assignee'` — which is not a member of `MemberRole` at all. So the mapping
 * has to name that value explicitly or every hired freelancer reads as a bare `member`.
 *
 * A happy accident worth relying on: `MemberRole`'s seven members match the CHECK list on
 * `projects.project_invitations.role` exactly, so an invited-then-accepted member's role survives
 * the round trip unchanged.
 */
export function toMemberRole(
	raw: string | null | undefined,
): "client" | "owner" | "admin" | "manager" | "freelancer" | "member" | "guest" {
	switch (raw) {
		case "client":
		case "owner":
		case "admin":
		case "manager":
		case "freelancer":
		case "guest":
			return raw;
		case "assignee":
			// The only role the staffing RPC writes. An assignee is the person doing the work.
			return "freelancer";
		default:
			return "member";
	}
}

/**
 * `projects.tickets.status` (`ticket_status`) → the Zod `TicketStatus`.
 *
 * The two vocabularies agree today, so this is a guard against a future member reaching a client as
 * an unparseable row rather than a translation. `backlog` is the default and the safe landing place:
 * an unknown status is work nobody has started, which is the reading that misleads least.
 */
export function toTicketStatus(raw: string | null | undefined): string {
	const known = new Set([
		"backlog",
		"todo",
		"claimed",
		"in_progress",
		"in_review",
		"completed",
		"cancelled",
		"reported_hidden",
	]);
	return raw && known.has(raw) ? raw : "backlog";
}

// #endregion

// #region Presence and per-viewer state

/**
 * The presence value every roster row gets.
 *
 * There is no presence column in `org`, `projects` or `comms` — not a `last_seen_at`, not an
 * `online` flag, nothing. `MemberPresence` is a REQUIRED field, so the absence has to resolve to
 * something, and `offline` is the honest reading of "we have no evidence this person is here".
 *
 * Exported as a named constant rather than inlined at each call site so that the day a presence
 * source exists there is one place to change, and so a reader grepping for why everyone is offline
 * finds this explanation rather than four scattered literals.
 */
export const NO_PRESENCE_SIGNAL = "offline" as const;

/**
 * Whether a project channel can report an unread state. It cannot.
 *
 * `comms.project_channel_participants` is keyed by `(profile_type, profile_id)` — a PROFILE, not a
 * user — carries no `user_id` and no `last_read_at`, and is consulted by no RLS policy. The DM side
 * has all four columns on `dm_participants`; the project side has none of them. So
 * `ProjectChannel.unread`, `StageChannel.channel.unread` and `ProjectSummary.unread` have no backing
 * and are returned `false`.
 *
 * `false` rather than a synthesised value: deriving it from `last_activity_at` would put a pulsing
 * unread dot on every channel the viewer simply had not opened today. A missing signal that reads as
 * "nothing awaiting you" is wrong quietly; an invented one is wrong in the direction people act on.
 */
export const NO_UNREAD_SIGNAL = false;

// #endregion

// #region Ordering

/**
 * Compare two possibly-null ISO timestamps, newest first, with nulls last.
 *
 * Written once because `Date.parse(null)` is `NaN` and `NaN` comparisons are all false, which makes
 * a null silently sort wherever the engine happens to leave it — stable in one runtime and not in
 * another.
 */
export function byNewest(a: string | null | undefined, b: string | null | undefined): number {
	const ta = a ? Date.parse(a) : NaN;
	const tb = b ? Date.parse(b) : NaN;
	if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
	if (Number.isNaN(ta)) return 1;
	if (Number.isNaN(tb)) return -1;
	return tb - ta;
}

// #endregion
