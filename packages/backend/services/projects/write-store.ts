import {
	blankStage,
	type BoardCard,
	type BoardPage,
	type BoardStageRef,
	buildBoardColumns,
	CHAIN_REACTION_DEFAULT,
	type ChatMessage,
	type CommitTicket,
	type CreateSubmission,
	formatTicketMoney,
	type InviteStatus,
	type MemberInvite,
	type MemberRole,
	type MemberRosterPage,
	memoAudioOf,
	type MessageAttachment,
	messageDeltaFor,
	type MessagePage,
	type MessageReply,
	type MessageSender,
	type MoveTicket,
	normaliseSeats,
	type ProjectDetail,
	type ProjectFeedPayload,
	type ProjectMemberRow,
	type ProjectOverview,
	type ProjectParty,
	type ProjectSetup,
	type ProjectSetupPatch,
	type ProjectSummary,
	reconcileSetup,
	resolveStageStart,
	type SendProjectMessage,
	type StageAssignmentMode,
	stageCostCents,
	stageDefaultIntensity,
	stageIntensityLocked,
	type StageSetup,
	type SubmissionListPage,
	type SubmissionListParams,
	type SubmissionStatus,
	type SubmissionTreeNode,
	type SubmissionUnit,
	stageAssignmentOf,
	TICKET_MANAGER_ROLES,
	ticketDueFromStages,
	type TicketIntensity,
	type TicketStageRef,
	ticketTotalCents,
	type UpdateProject,
	workloadIntensity,
} from "@projective/types/projects";
import { flattenRichText } from "@projective/types/richtext";
import { mintSlug } from "@projective/types/slugs";
import { toMajorUnits } from "@projective/types/finance";
import type { ReadActor } from "../read-actor.ts";
import { fixtureFunding } from "./board-fixtures.ts";
import { fixtureSubmissionId } from "./submissions-fixtures.ts";
import { CLIENT_STAGE_TERMS } from "./stage-terms.ts";

/**
 * projects write store — the mutable, PER-PROCESS overlay the projects write path keeps while
 * `PROJECTS_BACKEND_LIVE` is off.
 *
 * ## It is not a database, and a restart loses everything
 *
 * This is an in-module `Map`, exactly like {@link ./draft-store.ts} and the catalogue session store
 * that preceded it. Nothing here is written to disk, nothing survives a server restart, and nothing
 * is shared between processes. It exists for one reason: a stub that returns `ok()` and mutates
 * nothing fails the only test that matters for a write — that the change is still there after the
 * browser reloads. With the gate off, this is what makes a ticket move, a renamed stage or a sent
 * message survive a full refresh.
 *
 * The live path replaces this file and nothing else. Every shape it stores is already the projection
 * the read returns, so the fat service's return values are identical either side of the gate.
 *
 * ## An OVERLAY, never a rewritten corpus
 *
 * The fixture modules beside this one are shared module state, derived deterministically from one
 * corpus. Mutating them in place would make one caller's edit everybody's — including the SSR render
 * of an unrelated request — and would quietly destroy the determinism the whole fixture layer is
 * built on. So this store holds PATCHES keyed by id, and the read path folds them over a freshly
 * derived page at the single point it returns one. The corpus is never touched.
 *
 * Each fold is applied only where the FIXTURE branch answered. With the gate on, a write goes to
 * Postgres and the read comes back from Postgres, so folding a stub patch over it would be applying
 * an edit twice.
 *
 * ## Scoped by owner
 *
 * Keyed by the acting identity the same way {@link ./draft-store.ts} keys drafts, so one developer's
 * simulated edits are not another session's. `""` collapses to a shared anonymous bucket rather than
 * being refused: a write route requires an identity, but a READ may legitimately arrive without one,
 * and a guest who cannot write simply sees an empty overlay.
 */

// #region Owner scoping
/**
 * The per-viewer bucket key.
 *
 * Both halves are carried because the same person acting personally and acting as a team is reading
 * two different feeds — the distinction {@link ReadActor} exists to draw, and the one a single-field
 * key would collapse.
 */
export function writeOwnerOf(actor?: ReadActor): string {
	return `${actor?.userId || "anon"}::${actor?.contextId || "personal"}`;
}
// #endregion

// #region Stored shapes
/** A project's accumulated configuration edits, plus the archive flag that is not a status. */
interface StoredSetup {
	/**
	 * The folded patch. Successive PATCHes accumulate here rather than replacing one another, so a
	 * form that saves one section does not blank the section saved a moment earlier.
	 */
	patch: ProjectSetupPatch;
	/**
	 * When the project was archived, or `null`.
	 *
	 * Held apart from `patch.status` deliberately: the `project_status` column carries an `archived`
	 * member and the Zod {@link ProjectStatus} does not, so writing it into the status field would
	 * produce a projection that fails its own schema. The archive is recorded as its own fact and the
	 * last real status is preserved.
	 */
	archivedAt: string | null;
}

/** One submission created through the stub path, with the scope facts the tree overlay needs. */
export interface StoredSubmission {
	unit: SubmissionUnit;
	stageId: string;
	/** The channel the submission was filed from; `null` when it was created in project scope. */
	channelId: string | null;
}

/** Everything one viewer has written, partitioned by the read that has to fold it back. */
interface OwnerBucket {
	/**
	 * Configuration edits, keyed by the project's CANONICAL uuid.
	 *
	 * It used to be keyed by slug, and the two were the same string only because every `/projects`
	 * route carried a slug. Now that the Quick-Init modal navigates to a uuid, a store keyed by
	 * whatever segment the caller happened to arrive on would answer a save made through one address
	 * and lose it through the other — the owner's edit vanishing from the page that made it.
	 *
	 * Writers therefore resolve the row first and key on its `id`; readers go through
	 * {@link storedSetupFor}, which tries every identifier the project answers to.
	 */
	setups: Map<string, StoredSetup>;
	/**
	 * Projects CREATED through the stub path, keyed by their minted uuid.
	 *
	 * Held apart from `setups` because the two are different kinds of fact: a `StoredSetup` is a patch
	 * that folds OVER a fixture, and a created project has no fixture to fold over. Without this map
	 * the Quick-Init modal would mint an id, navigate to it, and land on a 404 — the create would
	 * report success and produce nothing anybody can open.
	 *
	 * Keyed by uuid rather than by slug for the same reason `setups` is: the modal navigates to the
	 * canonical id, a title-derived slug moves on the first rename, and a store keyed by the mutable
	 * half would lose a project through the very address its owner just edited.
	 */
	created: Map<string, StoredProject>;
	/**
	 * Every non-canonical identifier a project answers to, pointing at its uuid.
	 *
	 * One entry per slug a writer has seen. It exists because a reader does not always hold enough to
	 * resolve the canonical id for itself — {@link overlayBoardPage} gets a bare routed segment and
	 * this module must not reach into the fixture corpus to turn it into an id — so the writer, which
	 * DOES hold both, records the mapping when it stores the edit.
	 */
	aliases: Map<string, string>;
	/** Whole replacement cards, keyed by project id then ticket id. */
	cards: Map<string, Map<string, BoardCard>>;
	/** Tickets the client deleted, keyed by project id — withheld from every board read after. */
	deletedCards: Map<string, Set<string>>;
	/** Stage routing the client chose (Decision #547), keyed by project id then stage id. */
	stageModes: Map<string, Map<string, StageAssignmentMode>>;
	/** Sent messages, keyed by {@link channelKey}, oldest first. */
	messages: Map<string, ChatMessage[]>;
	/** Created submission units, keyed by project id, newest first. */
	submissions: Map<string, StoredSubmission[]>;
	/**
	 * Invitations sent from a seller's profile (the Hire flow), keyed by the project's ROUTE SLUG,
	 * newest first. They fold onto the roster's pending-invitation queue, which is where an owner
	 * goes to see who they have asked and to resend or withdraw.
	 *
	 * Keyed by slug rather than uuid because the roster read is addressed by the slug (`projectId`
	 * on `MemberRosterParams` IS the route segment) and its page echoes it back; the hire brief is
	 * built from the same slug. On the stub path the two are one string.
	 */
	hires: Map<string, MemberInvite[]>;
	/**
	 * Transitions applied OVER an invitation — a fixture's or a hire's — keyed by project slug, then
	 * by invitation id. The invitation itself is never rewritten (the fixtures are shared module state);
	 * the overlay is folded onto it at read time, so a forced acceptance from the Dev Tools window, a
	 * cancel or a dismiss all survive a reload exactly the way a moved ticket does.
	 */
	invites: Map<string, Map<string, InviteOverlay>>;
	/** Members an ACCEPTED invitation brought onto the roster, keyed by project slug, newest first. */
	joined: Map<string, ProjectMemberRow[]>;
	/**
	 * Members the client removed, keyed by project slug then by roster row id. `"project"` means they
	 * left the engagement; a set of stage ids means they were unassigned from those stages only.
	 */
	removed: Map<string, Map<string, "project" | Set<string>>>;
	/**
	 * Role changes the client made, keyed by project slug then by roster row id — the stub twin of
	 * `projects.set_member_role`. Folded onto the roster at read time by {@link overlayMemberRoster}.
	 */
	roles: Map<string, Map<string, MemberRole>>;
	/**
	 * Ticket-management grants the client gave or ended, keyed by project slug then by roster row id —
	 * the stub twin of `projects.set_ticket_manager` (Decision #294). Folded on after the role changes,
	 * so a seat that has left admin/manager carries no grant.
	 */
	ticketManagers: Map<string, Map<string, boolean>>;
	/**
	 * Review verdicts recorded over submissions — a fixture's or a stub-created one — keyed by project
	 * id, then by submission id (a unit's LAST path segment). Like `invites`, the unit itself is never
	 * rewritten; the verdict is folded onto it at read time by {@link overlaySubmissionPage}.
	 */
	reviews: Map<string, Map<string, SubmissionStatus>>;
}

/** The stub path's record of what happened to one invitation after it was issued. */
interface InviteOverlay {
	/** `accepted` or `declined` — the invitee's (or the Dev Tools window's forced) answer. */
	status?: Extract<InviteStatus, "accepted" | "declined">;
	acceptedAt?: string;
	declinedAt?: string;
	/** The client acknowledged an answered/lapsed record and took it off the list. */
	dismissedAt?: string;
	/** The client withdrew the open offer — the row leaves the list and starts no cooldown. */
	revoked?: boolean;
	/** The roster row an acceptance produced. */
	memberId?: string | null;
}

/**
 * An engagement created through the stub path.
 *
 * The whole record rather than a patch: there is no fixture underneath it to fold over. Stored as a
 * {@link ProjectSetup} because that is the projection the owner's own surface reads, and because
 * `reconcileSetup` derives the ladder, the percentage and the gate from it — so a project drafted here
 * measures its own completeness by exactly the function that measures a live one's.
 */
interface StoredProject {
	id: string;
	setup: ProjectSetup;
	createdAt: number;
	/** The seller of a service this viewer instantiated, who owns it (Decision #427); absent otherwise. */
	provider?: ProjectParty;
}

const buckets = new Map<string, OwnerBucket>();

/** The bucket for an owner, created on first write. */
function bucketFor(owner: string): OwnerBucket {
	const existing = buckets.get(owner);
	if (existing) return existing;
	const fresh: OwnerBucket = {
		setups: new Map(),
		created: new Map(),
		aliases: new Map(),
		cards: new Map(),
		deletedCards: new Map(),
		stageModes: new Map(),
		messages: new Map(),
		submissions: new Map(),
		hires: new Map(),
		invites: new Map(),
		joined: new Map(),
		removed: new Map(),
		roles: new Map(),
		ticketManagers: new Map(),
		reviews: new Map(),
	};
	buckets.set(owner, fresh);
	return fresh;
}

/** The bucket for an owner, or `undefined` — the read path must not create one. */
function peekBucket(owner: string): OwnerBucket | undefined {
	return buckets.get(owner);
}

/**
 * The separator between the two halves of a composite key.
 *
 * A control character rather than a punctuation mark because a project id and a channel id are both
 * caller-supplied strings: any separator they could legally contain lets `a` + `b-c` and `a-b` + `c`
 * collide onto one key, which would serve one channel's messages into another.
 *
 * Built with {@link String.fromCharCode} rather than typed into the string literal. A raw NUL in a
 * source file makes it binary to git and invisible to `grep`, so the code around it stops appearing
 * in a diff and stops being reviewable — a defect this repository has shipped twice. This spelling
 * is plain ASCII on disk and the identical character at runtime.
 */
const KEY_SEPARATOR = String.fromCharCode(0);

/** The composite key one channel's messages are stored under. */
function channelKey(projectId: string, channelId: string): string {
	return `${projectId}${KEY_SEPARATOR}${channelId}`;
}

/**
 * Forget everything. Tests only — a suite that leaves state behind makes the NEXT test's result
 * depend on the order it ran in, which is the failure mode a shared module-level store invites.
 */
export function resetWriteStore(): void {
	buckets.clear();
}
// #endregion

// #region Setup writes
/**
 * Fold a configuration patch into a project's stored edits.
 *
 * `budget` and `rules` merge field-by-field for the same reason {@link reconcileSetup} does: a PATCH
 * that carries one changed rule must not blank the other seven. `stages` and `roles` REPLACE, because
 * the array the client sent is the whole list after its own create/update/remove reconciliation, and
 * merging two lists positionally would resurrect a row the owner deleted.
 */
export function mergeSetupPatch(
	owner: string,
	project: ProjectIdentity,
	patch: ProjectSetupPatch,
): ProjectSetupPatch {
	const bucket = bucketFor(owner);
	const projectId = canonicalise(bucket, project);
	const current = bucket.setups.get(projectId) ?? { patch: {}, archivedAt: null };
	const merged: ProjectSetupPatch = {
		...current.patch,
		...patch,
		budget: patch.budget || current.patch.budget
			? { ...current.patch.budget, ...patch.budget }
			: undefined,
		rules: patch.rules || current.patch.rules
			? { ...current.patch.rules, ...patch.rules }
			: undefined,
	};
	bucket.setups.set(projectId, { ...current, patch: merged });
	return merged;
}

/**
 * Record a soft archive.
 *
 * Idempotent on purpose: archiving an already-archived project returns the ORIGINAL instant rather
 * than restamping it, so a double-press cannot rewrite when the decision was taken.
 */
export function recordProjectArchive(
	owner: string,
	project: ProjectIdentity,
	at: string,
): string {
	const bucket = bucketFor(owner);
	const projectId = canonicalise(bucket, project);
	const current = bucket.setups.get(projectId) ?? { patch: {}, archivedAt: null };
	const archivedAt = current.archivedAt ?? at;
	bucket.setups.set(projectId, { ...current, archivedAt });
	return archivedAt;
}

/**
 * The pair a writer holds: an engagement's canonical id and the readable address beside it.
 *
 * Taken as a pair rather than as one key because the store has to be indexed by something stable
 * (the uuid) while readers arrive holding whichever identifier their link carried. A writer that
 * passed only the segment it was routed with would key the same project two different ways depending
 * on which link the owner happened to follow.
 */
export interface ProjectIdentity {
	id: string;
	slug: string;
}

/**
 * The canonical key an edit is stored under, recording the readable alias on the way.
 *
 * Falls back to the slug when a caller has no id, so a projection that predates the id field stores
 * SOMETHING rather than under the empty string — where every such project would share one entry and
 * one owner's edits would appear on another's project.
 */
function canonicalise(bucket: OwnerBucket, project: ProjectIdentity): string {
	const id = project.id || project.slug;
	if (project.slug && project.slug !== id) bucket.aliases.set(project.slug, id);
	return id;
}

/**
 * The edits stored against a project, found under ANY of the identifiers it answers to.
 *
 * The reason this takes a list: writes are keyed by the canonical uuid, and a reader holds whichever
 * identifier the link it followed carried. Before every `/projects` route became uuid-addressable the
 * two were always the same string, so a single-key lookup was correct by accident; now a reader
 * arriving on a slug would find nothing stored under it and the owner's last save would silently
 * vanish from the very page that made it.
 *
 * The alias table is the second half of that, and it is what serves a reader holding ONLY a routed
 * segment — a board page carries no slug beside its `projectId` and this module must not reach into
 * the fixture corpus to resolve one.
 *
 * `undefined` entries are tolerated so a caller can pass an optional field without guarding it.
 */
function storedSetupFor(
	owner: string,
	keys: readonly (string | undefined)[],
): StoredSetup | undefined {
	const bucket = peekBucket(owner);
	if (!bucket) return undefined;
	for (const key of keys) {
		if (!key) continue;
		const found = bucket.setups.get(key) ??
			bucket.setups.get(bucket.aliases.get(key) ?? "");
		if (found) return found;
	}
	return undefined;
}

/** When this viewer archived the project through the stub path, or `null`. */
export function storedArchivedAt(owner: string, ...keys: (string | undefined)[]): string | null {
	return storedSetupFor(owner, keys)?.archivedAt ?? null;
}
// #endregion

// #region Created projects
/**
 * Record a project minted through the stub create path.
 *
 * Stored WHOLE rather than as a patch, for the same reason a committed ticket card is: there is no
 * fixture underneath it for a diff to be re-applied against, so the projection the service just
 * returned is the only thing that can make the next read agree with the response.
 */
export function recordCreatedProject(owner: string, setup: ProjectSetup, provider?: ProjectParty): void {
	bucketFor(owner).created.set(setup.id, { id: setup.id, setup, createdAt: Date.now(), provider });
}

/**
 * A project this viewer created through the stub path, addressed by its slug.
 *
 * By slug alone, matching the live query exactly — see {@link findCreated} for why answering to the
 * uuid as well was a divergence rather than a convenience.
 *
 * Scoped to the CREATING viewer, like every other read on this store. That is not an authorisation
 * decision — RLS is the real gate on the live path — but it does mean a stub draft is invisible to
 * anybody else, which is the correct shape for a project that exists only in one process's memory.
 */
export function storedCreatedProject(owner: string, projectKey: string): ProjectSetup | undefined {
	return findCreated(peekBucket(owner), projectKey)?.setup;
}

/** Whether a slug is already taken by a project this viewer created — the stub uniqueness check. */
export function stubSlugTaken(owner: string, slug: string): boolean {
	const bucket = peekBucket(owner);
	if (!bucket) return false;
	for (const record of bucket.created.values()) {
		if (record.setup.slug === slug) return true;
	}
	return false;
}
// #endregion

// #region Ticket writes
/**
 * Store a whole card rather than a diff.
 *
 * A diff would have to be re-applied against a corpus that is re-derived on every read, so a field
 * the diff did not mention could change underneath it between two requests and the reader would see
 * half an edit. The card the service just computed is the answer it returned, so storing exactly that
 * makes the next read agree with the response by construction.
 */
export function putTicketCard(owner: string, projectId: string, card: BoardCard): void {
	const bucket = bucketFor(owner);
	const forProject = bucket.cards.get(projectId) ?? new Map<string, BoardCard>();
	forProject.set(card.id, card);
	bucket.cards.set(projectId, forProject);
}

/** Record a deleted ticket: its stored card goes, and the corpus card is withheld from now on. */
/** Record the routing the client chose for one stage (`set_stage_assignment_mode`'s stub). */
export function recordStageMode(
	owner: string,
	projectId: string,
	stageId: string,
	mode: StageAssignmentMode,
): void {
	const modes = bucketFor(owner).stageModes;
	const forProject = modes.get(projectId) ?? new Map<string, StageAssignmentMode>();
	forProject.set(stageId, mode);
	modes.set(projectId, forProject);
}

export function recordTicketDeletion(owner: string, projectId: string, ticketId: string): void {
	const bucket = bucketFor(owner);
	bucket.cards.get(projectId)?.delete(ticketId);
	const gone = bucket.deletedCards.get(projectId) ?? new Set<string>();
	gone.add(ticketId);
	bucket.deletedCards.set(projectId, gone);
}

/** The stored card for one ticket, or `undefined` — the write path's read-before-write. */
export function storedTicketCard(
	owner: string,
	projectId: string,
	ticketId: string,
): BoardCard | undefined {
	return peekBucket(owner)?.cards.get(projectId)?.get(ticketId);
}

/**
 * The project key a stub-written ticket was stored under, by the ticket's `tkt-…` slug, or `null`.
 *
 * The deep link arrives with no project alongside it, so the store has to be searchable by the
 * address alone. A stub-created ticket is the one kind of ticket the fixture corpus cannot find,
 * because it exists nowhere else — so without this a ticket created through the stub path would
 * be addressable on the board and unreachable by its own link, which is the class of defect
 * Decision #88 records (a stub more permissive than production, or here, less).
 */
export function storedTicketProjectBySlug(owner: string, slug: string): string | null {
	const bucket = peekBucket(owner);
	if (!bucket) return null;
	for (const [projectId, cards] of bucket.cards) {
		for (const card of cards.values()) {
			if (card.slug === slug) return projectId;
		}
	}
	return null;
}
// #endregion

// #region Message writes
/** Append a sent message to a channel's stored tail. */
export function appendChannelMessage(
	owner: string,
	projectId: string,
	channelId: string,
	message: ChatMessage,
): void {
	const bucket = bucketFor(owner);
	const key = channelKey(projectId, channelId);
	const existing = bucket.messages.get(key) ?? [];
	existing.push(message);
	bucket.messages.set(key, existing);
}

/** How many messages this viewer has sent into a channel — the id suffix a fresh one takes. */
export function sentMessageCount(owner: string, projectId: string, channelId: string): number {
	return peekBucket(owner)?.messages.get(channelKey(projectId, channelId))?.length ?? 0;
}

/**
 * One message this viewer sent into a channel, by id — the half of a reply's original the corpus
 * cannot answer for. Scoped to the channel by the key, so an id sent elsewhere is a miss here, as it
 * is for `comms.tg_guard_message_reply`.
 */
export function findSentMessage(
	owner: string,
	projectId: string,
	channelId: string,
	messageId: string,
): ChatMessage | undefined {
	return peekBucket(owner)?.messages.get(channelKey(projectId, channelId))?.find((m) =>
		m.id === messageId
	);
}
// #endregion

// #region Hire writes
/** Record the pending invitations a profile-side Hire produced, newest first. */
export function appendHireInvites(owner: string, projectId: string, invites: MemberInvite[]): void {
	if (invites.length === 0) return;
	const bucket = bucketFor(owner);
	const existing = bucket.hires.get(projectId) ?? [];
	existing.unshift(...invites);
	bucket.hires.set(projectId, existing);
}

/** How many invitations this viewer has sent from profiles into a project — the id a fresh one takes. */
export function hireInviteCount(owner: string, projectId: string): number {
	return peekBucket(owner)?.hires.get(projectId)?.length ?? 0;
}

/** The overlay slot for one invitation, created on first write. */
function inviteOverlay(owner: string, projectId: string, inviteId: string): InviteOverlay {
	const bucket = bucketFor(owner);
	const byProject = bucket.invites.get(projectId) ?? new Map<string, InviteOverlay>();
	bucket.invites.set(projectId, byProject);
	const existing = byProject.get(inviteId);
	if (existing) return existing;
	const fresh: InviteOverlay = {};
	byProject.set(inviteId, fresh);
	return fresh;
}

/**
 * Record the client's act on one invitation: `cancel` withdraws an open offer (it leaves the list
 * and starts no cooldown); `dismiss` acknowledges an answered or lapsed one (it leaves the list and
 * keeps its answer — a decline still counts toward the re-invitation cooldown).
 */
export function recordInviteAction(
	owner: string,
	projectId: string,
	inviteId: string,
	action: "cancel" | "dismiss",
	now: number = Date.now(),
): void {
	const overlay = inviteOverlay(owner, projectId, inviteId);
	if (action === "cancel") overlay.revoked = true;
	else overlay.dismissedAt = new Date(now).toISOString();
}

/**
 * Record an invitation's answer. An acceptance carries the roster row it brought in, which is
 * appended to the project's members (once — a second acceptance of the same person is a no-op on
 * the roster).
 */
export function recordInviteDecision(
	owner: string,
	projectId: string,
	inviteId: string,
	decision: "accept" | "decline",
	joined: ProjectMemberRow | null,
	now: number = Date.now(),
): void {
	const overlay = inviteOverlay(owner, projectId, inviteId);
	const at = new Date(now).toISOString();
	if (decision === "decline") {
		overlay.status = "declined";
		overlay.declinedAt = at;
		return;
	}
	overlay.status = "accepted";
	overlay.acceptedAt = at;
	overlay.memberId = joined?.id ?? null;
	if (!joined) return;
	const bucket = bucketFor(owner);
	const rows = bucket.joined.get(projectId) ?? [];
	const known = rows.findIndex((row) => row.id === joined.id);
	if (known === -1) rows.unshift(joined);
	else rows[known] = withStages(rows[known], joined.assignedStages);
	bucket.joined.set(projectId, rows);
	// A person who was removed and then re-invited and re-accepted is back.
	bucket.removed.get(projectId)?.delete(joined.id);
}

function withStages(row: ProjectMemberRow, stageNames: readonly string[]): ProjectMemberRow {
	const added = stageNames.filter((name) => !row.assignedStages.includes(name));
	return added.length === 0 ? row : { ...row, assignedStages: [...row.assignedStages, ...added] };
}

/**
 * Seat the person an accepted APPLICATION brought in — the stub twin of the participant row
 * `assign_from_application` inserts. Appended once, like an accepted invitation's member, and a
 * previously removed person who applied again and was accepted is back.
 */
export function recordApplicationSeat(
	owner: string,
	projectId: string,
	joined: ProjectMemberRow,
): void {
	const bucket = bucketFor(owner);
	const rows = bucket.joined.get(projectId) ?? [];
	if (!rows.some((row) => row.id === joined.id)) rows.unshift(joined);
	bucket.joined.set(projectId, rows);
	bucket.removed.get(projectId)?.delete(joined.id);
}

/**
 * Record a removal: from the whole project (`stageId` null — the row disappears from every roster
 * and the accepted record that brought them in leaves the list) or from one stage (the row loses
 * that stage and disappears from that stage's roster alone).
 */
export function recordMemberRemoval(
	owner: string,
	projectId: string,
	memberId: string,
	stageId: string | null,
	now: number = Date.now(),
): void {
	const bucket = bucketFor(owner);
	const byProject = bucket.removed.get(projectId) ?? new Map<string, "project" | Set<string>>();
	bucket.removed.set(projectId, byProject);
	if (stageId === null) {
		byProject.set(memberId, "project");
	} else {
		const current = byProject.get(memberId);
		if (current === "project") return;
		const stages = current ?? new Set<string>();
		stages.add(stageId);
		byProject.set(memberId, stages);
	}
	// The accepted invitations this undoes leave the list; their acceptance stays as history.
	const overlays = bucket.invites.get(projectId);
	if (!overlays) return;
	for (const overlay of overlays.values()) {
		if (overlay.status === "accepted" && overlay.memberId === memberId && !overlay.dismissedAt) {
			overlay.dismissedAt = new Date(now).toISOString();
		}
	}
}

/** The stored overlay for one invitation, or `undefined` — the read path must not create one. */
export function storedInviteOverlay(
	owner: string,
	projectId: string,
	inviteId: string,
): Readonly<InviteOverlay> | undefined {
	return peekBucket(owner)?.invites.get(projectId)?.get(inviteId);
}
// #endregion

// #region Submission writes
/** Record a created submission unit against its stage. */
export function appendSubmission(
	owner: string,
	projectId: string,
	entry: StoredSubmission,
): void {
	const bucket = bucketFor(owner);
	const existing = bucket.submissions.get(projectId) ?? [];
	existing.unshift(entry);
	bucket.submissions.set(projectId, existing);
}

/**
 * Send a stored draft for review, in place.
 *
 * Returns the updated entry, or null when nothing in the store carries that id — which is what tells
 * the caller to insert instead. Matched on the unit's own id (`SubmissionUnit.id`), so the stub
 * reconciles the same way the live path does rather than on a title that may repeat.
 */
export function submitStoredSubmission(
	owner: string,
	projectId: string,
	submissionId: string,
	unit: SubmissionUnit,
): StoredSubmission | null {
	const entries = peekBucket(owner)?.submissions.get(projectId);
	if (!entries) return null;
	const index = entries.findIndex((e) => e.unit.id === submissionId);
	if (index === -1) return null;
	const updated: StoredSubmission = { ...entries[index], unit };
	entries[index] = updated;
	return updated;
}

/** How many submissions this viewer has created in a project — the number a fresh unit takes. */
export function submissionCount(owner: string, projectId: string): number {
	return peekBucket(owner)?.submissions.get(projectId)?.length ?? 0;
}

/**
 * Record a reviewer's verdict over a submission.
 *
 * The stub moves no money and raises no revision request — it records only the status the live
 * `projects.review_submission` would leave the row in, so the explorer reads the same verdict back
 * after a reload that it showed the moment the reviewer pressed the button.
 */
export function recordStubReview(
	owner: string,
	projectId: string,
	submissionId: string,
	status: SubmissionStatus,
): void {
	const bucket = bucketFor(owner);
	const verdicts = bucket.reviews.get(projectId) ?? new Map<string, SubmissionStatus>();
	verdicts.set(submissionId, status);
	bucket.reviews.set(projectId, verdicts);
}

/** The verdict recorded over a submission on the stub path, if any. */
export function storedReview(
	owner: string,
	projectId: string,
	submissionId: string,
): SubmissionStatus | undefined {
	return peekBucket(owner)?.reviews.get(projectId)?.get(submissionId);
}
// #endregion

// #region Created engagements
/**
 * The drafted record a reference names — by uuid OR by slug.
 *
 * Both, because the live path resolves both: `resolveProjectRef` tries the slug and falls back to the
 * primary key, and the SLUG is the only address, so the lookup is a scan over the bucket rather than a
 * map hit.
 *
 * It used to try the map first and fall back to a slug scan, so a caller holding either half of what
 * the create returned could open the project. That is now a leak rather than a convenience: the live
 * query matches `slug` alone, so a store that also answered to the uuid would make the DEFAULT mode
 * strictly more permissive than the one that ships — a URL that works all through development and
 * 404s the day the gate is turned on.
 *
 * A bucket holds one viewer's drafts from one process's lifetime, so the scan is over a handful of
 * rows. Keying the map by slug instead would make it a single hit, but the map's key is the row id
 * everywhere else in this file and two keying schemes in one store is a worse trade than a short scan.
 */
function findCreated(bucket: OwnerBucket | undefined, ref: string): StoredProject | undefined {
	if (!bucket) return undefined;
	for (const record of bucket.created.values()) {
		if (record.setup.slug === ref) return record;
	}
	return undefined;
}

/** Whether a reference names an engagement this viewer drafted in stub mode. */
export function isStoredCreated(ref: string, actor?: ReadActor): boolean {
	return findCreated(peekBucket(writeOwnerOf(actor)), ref) !== undefined;
}

/**
 * Every engagement this viewer drafted, newest first.
 *
 * Ordered here rather than at the call site so the feed and any other consumer agree on what "newest"
 * means without each re-sorting a map's insertion order.
 */
export function storedCreatedProjects(actor?: ReadActor): { id: string; setup: ProjectSetup }[] {
	const bucket = peekBucket(writeOwnerOf(actor));
	if (!bucket) return [];
	return [...bucket.created.values()]
		.sort((a, b) => b.createdAt - a.createdAt)
		.map(({ id, setup }) => ({ id, setup }));
}
// #endregion

// #region Read overlays
/**
 * Fold a project's stored edits over a derived {@link ProjectSetup}.
 *
 * {@link reconcileSetup} is what re-derives the ladder, the percentage and the gate, so the bar the
 * owner reads after a save is computed by exactly the code that computed it before one.
 */
export function overlaySetup(base: ProjectSetup, actor?: ReadActor): ProjectSetup {
	const stored = storedSetupFor(writeOwnerOf(actor), [base.id, base.slug]);
	if (!stored) return base;
	// The archive travels with the patch. It was recorded and then read by nothing, so archiving a
	// project in stub mode returned "Project archived.", navigated the owner to the feed, and left it
	// listed and editable — a soft delete nobody could see had happened.
	return reconcileSetup(base, { ...stored.patch, archivedAt: stored.archivedAt });
}

/**
 * The setup projection for an engagement that exists ONLY in the store.
 *
 * Returns `null` when the slug names nothing this viewer created, which is what lets a caller try the
 * store first and fall through to the fixture corpus. Any later edits are folded on top, so a project
 * drafted and then configured reads back as configured rather than as it was named.
 */
export function createdSetup(ref: string, actor?: ReadActor): ProjectSetup | null {
	const owner = writeOwnerOf(actor);
	const record = findCreated(peekBucket(owner), ref);
	if (!record) return null;
	// Through {@link storedSetupFor} with BOTH of the record's own identifiers, never the reference
	// that found it and never one of the two alone. Edits are keyed by the canonical uuid, so a lookup
	// by slug reads back an UNEDITED project — which is how an archived draft went on appearing in the
	// feed after the archive had been recorded perfectly well one map away.
	const stored = storedSetupFor(owner, [record.setup.id, record.setup.slug]);
	if (!stored) return record.setup;
	return reconcileSetup(record.setup, { ...stored.patch, archivedAt: stored.archivedAt });
}

/**
 * The sidebar/dispatcher projection for an engagement that exists ONLY in the store.
 *
 * Needed because the ROLE DISPATCHER at `/projects/[projectId]` decides which of the two surfaces to
 * render from `detail.viewerIsClient`, and a null detail defaults it to `false` — so without this a
 * freshly drafted project sent its own creator to the MEMBER dashboard, which then rendered "Project
 * not found" over a project that had just been created successfully.
 *
 * NOTHING IS FABRICATED. Facts the store does not hold stay absent rather than being invented: no
 * members, no teams, no DMs, no banner, no client, and an owner named only as "You" — a project with
 * an unnamed owner is legible, one attributed to a person who does not exist is a false claim. The
 * stage rooms ARE listed, because on the live path `create_project` opens them in the same
 * transaction, so their presence is the truth on both branches rather than a stub convenience.
 */
export function createdDetail(ref: string, actor?: ReadActor): ProjectDetail | null {
	const record = findCreated(peekBucket(writeOwnerOf(actor)), ref);
	if (!record) return null;
	const setup = createdSetup(ref, actor) ?? record.setup;
	// An instantiated service is its seller's (Decision #427): the creator is its client and reads it.
	const provider = record.provider;
	const you: ProjectParty = { name: "You", avatar: null, handle: null };

	return {
		id: record.id,
		slug: setup.slug,
		title: setup.title,
		// `kind` is derived from `source_blueprint_id`, which only an instantiated blueprint carries.
		kind: provider ? "service" : "project",
		format: setup.format,
		structure: setup.structure,
		sessionKind: setup.format === "session" ? setup.sessionKind : "none",
		status: setup.status,
		typeLabel: TYPE_LABELS[setup.format],
		description: flattenRichText(setup.description).slice(0, 2000),
		viewerRole: provider ? "client" : "owner",
		// The creator IS the client — they commissioned it. This is what routes the dispatcher to the
		// owner's surfaces (a draft's configuration, then the Overview) rather than a prospect's listing.
		viewerIsClient: true,
		viewerCanConfigure: !provider,
		viewerAccess: "owner",
		currency: setup.budget.currency,
		scopeType: actor?.contextType ?? "personal",
		scopeLabel: actor?.contextId ? "Workspace" : "Personal",
		starred: false,
		owner: provider ?? you,
		client: provider ? you : null,
		bannerImage: null,
		members: provider
			? [
				{ id: "provider", party: provider, role: "owner" },
				{ id: "viewer", party: you, role: "client" },
			]
			: [],
		// NO CHANNELS, and that is the honest answer rather than a missing feature.
		//
		// The live path opens each stage's room inside `create_project`, so a live-created project's
		// tree is real and every room in it resolves. Nothing provisions a room on THIS path, so
		// listing one would render a channel the sidebar makes clickable and whose every read — the
		// message page, the board, files, members — answers 404. A control that renders must do
		// something (root CLAUDE.md §3 gate 11); mimicking the live tree's appearance without its
		// substance is worse than differing from it visibly.
		channels: { general: [], stages: [], teams: [], business: [], dms: [] },
		funding: null,
	};
}

/**
 * The ROSTER for an engagement that exists only in the store: the creator as its one member — the
 * client, since they commissioned it — with every management capability, no invitations (the hire
 * overlay folds those on), and the setup's own stages for the picker.
 *
 * Needed because the profile's assignment modal opens on a brief COMPOSED from the setup and the
 * roster, and a project drafted through the profile's own create wizard had a setup and no roster —
 * so the flow the wizard exists for ("create, then bring the seller in") answered "No project found"
 * on the very project it had just made. Same restraint as {@link createdDetail}: no fabricated
 * members, the viewer named "You".
 */
export function createdMemberRoster(ref: string, actor?: ReadActor): MemberRosterPage | null {
	const record = findCreated(peekBucket(writeOwnerOf(actor)), ref);
	if (!record) return null;
	const setup = createdSetup(ref, actor) ?? record.setup;
	const joinedAt = new Date().toISOString();
	// A service's buyer reads its roster; its seller staffs it (Decision #427).
	const manages = !record.provider;
	return {
		scope: "project",
		projectId: setup.slug,
		channelId: null,
		channelName: null,
		channelKind: null,
		stageId: null,
		projectTitle: setup.title,
		format: setup.format,
		members: [{
			id: "viewer",
			party: { name: "You", avatar: null, handle: null },
			email: "",
			role: "client",
			assignment: null,
			presence: "online",
			assignedStages: [],
			openTickets: 0,
			ticketsLabel: "—",
			joinedAt,
			joinedLabel: "Just now",
			isViewer: true,
		}],
		invites: [],
		requests: [],
		session: null,
		stages: [...setup.stages]
			.sort((a, b) => a.order - b.order)
			.map((stage) => ({ id: stage.id, name: stage.name })),
		viewerId: "viewer",
		viewerRole: "client",
		viewerCaps: {
			canManage: manages,
			canInvite: manages,
			canAssign: manages,
			canEditRoles: manages,
			canRemove: manages,
		},
		total: 1,
	};
}

/**
 * The FEED row for an engagement that exists only in the store.
 *
 * Same restraint as {@link createdDetail}: counts that nothing has produced are zero rather than
 * plausible, and the owner is named "You" rather than fabricated. `scopeId` mirrors the READ path's
 * `scopeOf`, which reports the user's own id for a personal engagement — so the lane's scope filter
 * groups a drafted project exactly where it groups a live one.
 */
export function createdSummary(ref: string, actor?: ReadActor): ProjectSummary | null {
	const record = findCreated(peekBucket(writeOwnerOf(actor)), ref);
	if (!record) return null;
	const setup = createdSetup(ref, actor) ?? record.setup;
	if (setup.archivedAt) return null;

	const scopeType = actor?.contextType ?? "personal";
	return {
		id: record.id,
		slug: setup.slug,
		title: setup.title,
		// An instantiated service is its seller's, with the viewer as its client (Decision #427).
		kind: record.provider ? "service" : "project",
		format: setup.format,
		status: setup.status,
		viewerRole: record.provider ? "client" : "owner",
		scopeType,
		scopeId: (scopeType === "personal" ? actor?.userId : actor?.contextId) ?? "",
		scopeLabel: scopeType === "personal" ? "Personal" : "Workspace",
		owner: record.provider ?? { name: "You", avatar: null, handle: null },
		// Nobody is on the other side of a project that was named a moment ago.
		counterparty: null,
		// Client-architected, not instantiated from one of the actor's own services.
		serviceId: null,
		unread: false,
		starred: false,
		// `null` rather than 0 for a format with no stage run at all — the meter is absent, not empty.
		completedStages: setup.stages.length > 0 ? 0 : null,
		totalStages: setup.stages.length > 0 ? setup.stages.length : null,
		activity: null,
		// The record's own creation instant, mirroring the live read's `last_activity_at ?? updated_at`
		// — a drafted project's creation IS its last activity.
		updatedAt: new Date(record.createdAt).toISOString(),
		budgetLabel: setup.budget.amountCents === null ? null : formatCreatedBudget(setup.budget),
	};
}

/**
 * The card's pre-formatted budget.
 *
 * Pre-formatted server-side for the same reason every other label on this row is: a string assembled
 * in the browser is a different string from the one SSR sent, and the two disagreeing is a hydration
 * mismatch on the face of the card.
 */
function formatCreatedBudget(budget: ProjectSetup["budget"]): string | null {
	if (budget.amountCents === null) return null;
	try {
		return new Intl.NumberFormat("en-US", {
			style: "currency",
			currency: budget.currency,
			maximumFractionDigits: 0,
		}).format(toMajorUnits(budget.amountCents, budget.currency) ?? 0);
	} catch {
		// An unknown currency code throws rather than degrading. No label beats a wrong one.
		return null;
	}
}

/** Engagement-format display labels, so the sidebar names a format the way the rest of the app does. */
const TYPE_LABELS: Record<ProjectSetup["format"], string> = {
	pipeline: "Pipeline project",
	one_off: "One-off project",
	session: "Session service",
};

/**
 * Whether this viewer has archived the project — the predicate every stub read filters on.
 *
 * A single named question rather than a `storedArchivedAt(...) !== null` at each call site, because
 * "is it archived" is asked by the feed, the item read and the overview, and three copies of the same
 * comparison is three chances for one of them to keep listing a row the others have dropped.
 *
 * Variadic for the reason {@link storedSetupFor} states: an archive recorded through one identifier
 * has to be visible through the other, or a soft-deleted project stays openable on half its own links.
 */
export function isStoredArchived(actor: ReadActor | undefined, ...keys: string[]): boolean {
	return storedArchivedAt(writeOwnerOf(actor), ...keys) !== null;
}

/**
 * Fold a stored edit over a feed row, and report whether the row still belongs in the feed.
 *
 * Returns `null` for an archived project. The three fields folded are the three the row renders and
 * the setup form can change; everything else on a summary is derived from data this store does not
 * hold.
 */
export function overlaySummary(
	summary: ProjectSummary,
	actor?: ReadActor,
): ProjectSummary | null {
	const stored = storedSetupFor(writeOwnerOf(actor), [summary.id, summary.slug]);
	if (!stored) return summary;
	if (stored.archivedAt) return null;
	const { patch } = stored;
	return {
		...summary,
		title: patch.title ?? summary.title,
		format: patch.format ?? summary.format,
		status: patch.status ?? summary.status,
	};
}

/**
 * Fold stored edits over a whole feed page.
 *
 * `count` is recomputed from what survives rather than carried through: a count that still includes
 * an archived project is the surface telling the reader something is there and then not drawing it.
 * The group buckets are re-counted the same way, for the same reason.
 */
export function overlayFeed(page: ProjectFeedPayload, actor?: ReadActor): ProjectFeedPayload {
	const items: ProjectSummary[] = [];
	for (const item of page.items) {
		const folded = overlaySummary(item, actor);
		if (folded) items.push(folded);
	}

	// Engagements this viewer DRAFTED, newest first, ahead of the corpus. They have no fixture row to
	// fold over, so folding alone would leave a created project absent from the very list the create
	// button sits on — the surface would report success and show nothing.
	const drafted: ProjectSummary[] = [];
	for (const { setup } of storedCreatedProjects(actor)) {
		const row = createdSummary(setup.slug, actor);
		if (row) drafted.push(row);
	}

	if (items.length === page.items.length && drafted.length === 0) return page;
	const next = [...drafted, ...items];
	return {
		...page,
		items: next,
		// Recomputed from what actually survives rather than adjusted by a delta: a count that still
		// includes an archived project, or omits a drafted one, is the surface disagreeing with itself.
		count: next.length,
		groups: page.groups.map((group) => ({
			...group,
			count: next.filter((item) => item.scopeId === group.scopeId).length,
		})),
	};
}

/** Fold a stored edit's identity fields over a derived {@link ProjectOverview}. */
export function overlayOverview(
	overview: ProjectOverview,
	projectKey: string,
	actor?: ReadActor,
): ProjectOverview {
	const stored = storedSetupFor(writeOwnerOf(actor), [overview.id, overview.slug, projectKey]);
	if (!stored) return overview;
	const { patch } = stored;
	return {
		...overview,
		hero: {
			...overview.hero,
			title: patch.title ?? overview.hero.title,
			status: patch.status ?? overview.hero.status,
		},
	};
}

/**
 * Fold the identity fields of a stored edit over a derived {@link ProjectDetail}.
 *
 * Deliberately narrow: title, description and status are the three configuration fields the sidebar
 * actually renders, and they map across without interpretation. The stage TREE is not folded here —
 * a stage's channel, its activity signal and its unread state are derived facts with no counterpart
 * in the setup projection, and inventing them would put a room in the tree that no message can reach
 * (root CLAUDE.md §3 gate 11). New stages surface on the board, where a stage is a column rather than
 * a room.
 */
export function overlayDetail(detail: ProjectDetail, actor?: ReadActor): ProjectDetail {
	const stored = storedSetupFor(writeOwnerOf(actor), [detail.id, detail.slug]);
	if (!stored) return detail;
	const { patch } = stored;
	return {
		...detail,
		title: patch.title ?? detail.title,
		description: patch.description ?? detail.description,
		status: patch.status ?? detail.status,
	};
}

/**
 * Fold stored tickets and stages over a derived {@link BoardPage}.
 *
 * Three things happen, in this order, and the order is what makes a MOVE work rather than merely a
 * rename. Stored cards replace their fixture twin; a card whose stored stage no longer belongs to
 * this board's scope is dropped; and a card the fixture excluded — because it was moved INTO this
 * stage since — is appended. A fold that only replaced in place would leave a moved ticket in its old
 * column on a stage-scoped board and absent from its new one.
 */
export function overlayBoardPage(page: BoardPage, actor?: ReadActor): BoardPage {
	const bucket = peekBucket(writeOwnerOf(actor));
	if (!bucket) return page;
	const stored = bucket.cards.get(page.projectId);
	const deleted = bucket.deletedCards.get(page.projectId);
	const modes = bucket.stageModes.get(page.projectId);
	// Through the resolver, because a board page carries only the routed segment: the alias table is
	// what lets a board opened by slug still see stages added through a save made by uuid.
	const setup = storedSetupFor(writeOwnerOf(actor), [page.projectId])?.patch;
	if (!stored?.size && !setup?.stages?.length && !deleted?.size && !modes?.size) return page;

	// A stage board is addressed by its channel id, and the fixture corpus mints a stage and its room
	// with the SAME id (`stage-N`), which is also what `findBoardPage` matches on. Scope is therefore a
	// stage-id comparison; a card in the New backlog carries no stage and is correctly excluded.
	const inScope = (card: BoardCard): boolean =>
		!deleted?.has(card.id) && (page.scope === "project" || card.stageId === page.channelId);

	const cards: BoardCard[] = [];
	const seen = new Set<string>();
	for (const card of page.cards) {
		seen.add(card.id);
		const resolved = stored?.get(card.id) ?? card;
		if (inScope(resolved)) cards.push(resolved);
	}
	if (stored) {
		for (const [id, card] of stored) {
			if (seen.has(id)) continue;
			if (inScope(card)) cards.push(card);
		}
	}

	const stages = overlayStages(page.stages, setup?.stages, cards).map((stage) => ({
		...stage,
		assignmentMode: modes?.get(stage.id) ?? stage.assignmentMode,
	}));
	// Leaving Manual clears the stage's pins, as `set_stage_assignment_mode` does.
	const routed = cards.map((card) => {
		const stage = stages.find((s) => s.id === card.stageId);
		return card.pinnedTo && stage?.assignmentMode !== "manual"
			? { ...card, pinnedTo: null, pinnedToViewer: false }
			: card;
	});
	return {
		...page,
		cards: routed,
		total: cards.length,
		stages,
		// Recomputed rather than carried: a column list built before a stage was added would render a
		// board whose stage is in the inspector and nowhere on the canvas.
		columns: buildBoardColumns(stages, page.view, page.kind),
	};
}

/**
 * Reconcile the board's stage descriptors against the setup form's stage list.
 *
 * A stage the form renamed or re-priced updates in place; a stage the form ADDED is appended with
 * neutral operational facts, because a stage nobody has staffed has no roster, no routed tickets and
 * no live cap.
 */
function overlayStages(
	current: readonly BoardStageRef[],
	edited: readonly Partial<StageSetup>[] | undefined,
	cards: readonly BoardCard[],
): BoardStageRef[] {
	if (!edited?.length) return [...current];
	const byId = new Map(current.map((stage) => [stage.id, stage]));
	const out: BoardStageRef[] = [];
	edited.forEach((stage, index) => {
		const id = stage.id;
		if (!id) return;
		const existing = byId.get(id);
		const ticketCount = cards.filter((card) => card.stageId === id).length;
		if (existing) {
			out.push({
				...existing,
				name: stage.name ?? existing.name,
				order: stage.order ?? existing.order,
				description: stage.description ?? existing.description,
				unitPriceCents: stage.unitPriceCents !== undefined
					? stage.unitPriceCents
					: existing.unitPriceCents,
				chainReaction: stage.chainReaction ?? existing.chainReaction,
				ticketCount,
			});
			return;
		}
		out.push({
			id,
			// A stage this store invented has no route address: only the database mints one, and it
			// refuses to move it afterwards. Echoing the id keeps the field populated without inventing
			// a `stg-…` shape, so `isSlug` refuses it and nothing links to a URL that resolves nowhere.
			slug: id,
			name: stage.name ?? `Stage ${index + 1}`,
			order: stage.order ?? index,
			status: "draft",
			// A stage with no work on it yet reads draft (PRODUCT_MANAGEMENT §3.4; PM-S3).
			display: { status: "draft", blocked: false },
			locked: false,
			description: stage.description ?? "",
			unitPriceCents: stage.unitPriceCents ?? null,
			members: [],
			ticketCount,
			funding: null,
			assignmentMode: "open_pull",
			maxConcurrentIntensity: null,
			chainReaction: stage.chainReaction ?? CHAIN_REACTION_DEFAULT,
			...CLIENT_STAGE_TERMS,
			// A stage minted from a setup save has no schedule yet; the timeline draws it as an
			// unscheduled lane rather than guessing a week for it.
			startAt: null,
			endAt: null,
			dependsOnStageId: null,
			waitingFor: null,
			opensAt: null,
		});
	});
	// A stage the edit did not mention is still a stage. Dropping it would delete a column because a
	// form section happened not to send it, which is not what a PATCH means.
	for (const stage of current) {
		if (out.some((s) => s.id === stage.id)) continue;
		out.push(stage);
	}
	return out.sort((a, b) => a.order - b.order);
}

/**
 * Append this viewer's sent messages to a derived {@link MessagePage}.
 *
 * Only onto the LATEST page. A sent message is by definition newer than everything in the channel, so
 * folding it into an older page requested by the scroll-up cursor would insert it in the middle of a
 * history it postdates.
 */
export function overlayMessagePage(
	page: MessagePage,
	projectId: string,
	isLatestPage: boolean,
	actor?: ReadActor,
): MessagePage {
	if (!isLatestPage) return page;
	const sent = peekBucket(writeOwnerOf(actor))?.messages.get(channelKey(projectId, page.channelId));
	if (!sent?.length) return page;
	const fresh = sent.filter((message) => !page.messages.some((m) => m.id === message.id));
	if (fresh.length === 0) return page;
	return {
		...page,
		messages: [...page.messages, ...fresh],
		total: page.total + fresh.length,
	};
}

/**
 * Surface this viewer's created submissions on a derived {@link SubmissionListPage}.
 *
 * The units are prepended as ROOT nodes of the tree rather than nested under their stage's submitter
 * branch, and that is a deliberate limit rather than an oversight: the fixture hierarchy is rebuilt
 * from a private node structure on every read, so a stored unit has no stable ancestor to attach to
 * and guessing one would put a submission under the wrong freelancer. A root node is navigable, is
 * truthfully labelled with its stage, and the live path — where a submission has a real parent —
 * removes the question entirely.
 *
 * `activeUnit` is filled when the requested path resolves to one of these units, so the review
 * workspace opens on a submission that was just created rather than reporting nothing there.
 */
/**
 * Fold this viewer's stub-path membership writes onto a derived {@link MemberRosterPage}.
 *
 * Four overlays, in the order they depend on one another, all on the fixture branch only (the live
 * roster reads the real tables):
 *
 *  1. the invitations sent from a seller's profile join the list, newest first;
 *  2. every invitation — fixture or hire — takes its recorded transition: a forced or real answer
 *     (`accepted`/`declined` with its instant and, for an acceptance, the member it produced), a
 *     cancel (the row leaves), or a dismiss (the row leaves, its answer kept);
 *  3. the members an acceptance brought in join the roster, taking a contributor seat on a stage
 *     channel whose stage they were invited to;
 *  4. the members the client removed leave the roster (whole project) or lose the stage they were
 *     unassigned from — disappearing from THAT stage's roster and keeping every other seat — and an
 *     accepted record whose member was removed is retired from the list like a dismissed one.
 *
 * Only a MANAGING viewer sees the invitation list at all, which the fixtures decide by emitting or
 * withholding it; invitations are only ever added where the page already carries a list, so a member
 * who cannot see invitations is not shown their own. Scoping the list to a stage (`invitesForScope`)
 * is the service's job, after this, because a hire may address a stage other than the routed one.
 *
 * `keepDismissed` keeps a dismissed or retired record on the list WITH its `dismissedAt` instead of
 * dropping it. It exists for one reader: the re-invitation cooldown, which counts from a decline
 * whether or not the client has acknowledged it — on the live path that reader queries the table
 * directly and never sees the list's filter, and the stub must not be more forgiving than the
 * database. Every roster render leaves it off.
 */
export function overlayMemberRoster(
	page: MemberRosterPage,
	actor?: ReadActor,
	options: { keepDismissed?: boolean } = {},
): MemberRosterPage {
	const bucket = peekBucket(writeOwnerOf(actor));
	if (!bucket) return page;
	const slug = page.projectId;
	let out = page;

	if (page.viewerCaps.canInvite) {
		const sent = bucket.hires.get(slug) ?? [];
		const fresh = sent.filter((invite) => !page.invites.some((i) => i.id === invite.id));
		const overlays = bucket.invites.get(slug);
		const removed = bucket.removed.get(slug);
		const invites = [...fresh, ...page.invites]
			.map((invite) =>
				applyInviteOverlay(
					invite,
					overlays?.get(invite.id),
					removed,
					options.keepDismissed === true,
				)
			)
			.filter((invite): invite is MemberInvite => invite !== null);
		out = { ...out, invites };
	}

	const joined = bucket.joined.get(slug) ?? [];
	const removed = bucket.removed.get(slug);
	const roles = bucket.roles.get(slug);
	const grants = bucket.ticketManagers.get(slug);
	if (joined.length === 0 && (!removed || removed.size === 0)) {
		return withTicketManagers(withRoleChanges(out, roles), grants);
	}

	const stageChannel = out.scope === "channel" && out.channelKind === "stage";
	const stageNameById = new Map(out.stages.map((stage) => [stage.id, stage.name]));
	const routedStage = (out.stageId ? stageNameById.get(out.stageId) : undefined) ?? out.channelName;
	let members = [...out.members];
	let total = out.total;

	for (const row of joined) {
		if (removed?.get(row.id) === "project") continue;
		const existing = members.findIndex((m) => m.id === row.id);
		if (existing !== -1) {
			// An existing member accepted a stage invitation: the seat joins the stages they hold.
			members[existing] = withStages(members[existing], row.assignedStages);
			continue;
		}
		if (!stageChannel) {
			members.push(row);
			total += 1;
			continue;
		}
		const assignment = stageAssignmentOf(
			row.role,
			!!routedStage && row.assignedStages.includes(routedStage),
		);
		// Joined the project but not this stage: they are not on its roster (Decision #145).
		if (!assignment) continue;
		members.push({ ...row, assignment });
		total += 1;
	}

	if (removed) {
		members = members.flatMap((row) => {
			const mark = removed.get(row.id);
			if (!mark) return [row];
			if (mark === "project") {
				total = Math.max(0, total - 1);
				return [];
			}
			const lostNames = new Set(
				[...mark].map((stageId) => stageNameById.get(stageId)).filter((n): n is string => !!n),
			);
			// Unassigned from the routed stage: they no longer have access to THIS stage's roster.
			if (stageChannel && out.stageId && mark.has(out.stageId)) return [];
			return [{
				...row,
				assignedStages: row.assignedStages.filter((name) => !lostNames.has(name)),
			}];
		});
	}

	return withTicketManagers(withRoleChanges({ ...out, members, total }, roles), grants);
}

/**
 * Fold recorded ticket-management grants onto the roster (Decision #294) — after the role changes,
 * because the grant belongs to an admin/manager seat: a member moved off one carries none, as
 * `projects.set_member_role` clears it on the live path.
 */
function withTicketManagers(
	page: MemberRosterPage,
	grants: ReadonlyMap<string, boolean> | undefined,
): MemberRosterPage {
	const members = page.members.map((row) => {
		const granted = grants?.get(row.id) ?? row.canManageTickets ?? false;
		const canManageTickets = granted && TICKET_MANAGER_ROLES.has(row.role);
		return canManageTickets === (row.canManageTickets ?? false)
			? row
			: { ...row, canManageTickets };
	});
	return { ...page, members };
}

/**
 * Fold recorded role changes onto the roster — last, so a member an acceptance brought in carries
 * the role the client gave them afterwards rather than the one the invitation named. On a stage
 * roster an observer who loses oversight no longer has a relationship to the stage and leaves it.
 */
function withRoleChanges(
	page: MemberRosterPage,
	roles: ReadonlyMap<string, MemberRole> | undefined,
): MemberRosterPage {
	if (!roles?.size) return page;
	const members = page.members.flatMap((row) => {
		const role = roles.get(row.id);
		if (!role || role === row.role) return [row];
		if (row.assignment === null) return [{ ...row, role }];
		const assignment = stageAssignmentOf(role, row.assignment === "contributor");
		return assignment ? [{ ...row, role, assignment }] : [];
	});
	const dropped = page.members.length - members.length;
	return { ...page, members, total: Math.max(0, page.total - dropped) };
}

/** Record a role change — the stub twin of `projects.set_member_role`. Survives a reload. */
export function recordRoleChange(
	owner: string,
	projectId: string,
	memberId: string,
	role: MemberRole,
): void {
	const bucket = bucketFor(owner);
	const byProject = bucket.roles.get(projectId) ?? new Map<string, MemberRole>();
	byProject.set(memberId, role);
	bucket.roles.set(projectId, byProject);
}

/** Record a ticket-management grant — the stub twin of `projects.set_ticket_manager`. */
export function recordTicketManager(
	owner: string,
	projectId: string,
	memberId: string,
	allowed: boolean,
): void {
	const bucket = bucketFor(owner);
	const byProject = bucket.ticketManagers.get(projectId) ?? new Map<string, boolean>();
	byProject.set(memberId, allowed);
	bucket.ticketManagers.set(projectId, byProject);
}

/**
 * One invitation with its stub-path transition folded on, or `null` when it has left the list.
 *
 * A record whose member was REMOVED is retired like a dismissed one (`removed` names the roster row
 * an accepted invitation produced, whether the acceptance was the fixture's or a forced one) — a
 * whole-project removal retires every accepted record for that person, a stage removal only the one
 * addressed to that stage.
 */
function applyInviteOverlay(
	invite: MemberInvite,
	overlay: InviteOverlay | undefined,
	removed: ReadonlyMap<string, "project" | Set<string>> | undefined,
	keepDismissed: boolean,
): MemberInvite | null {
	// A withdrawn offer is gone for every reader: it was never answered, so nothing counts from it.
	if (overlay?.revoked) return null;
	let next: MemberInvite = invite;
	if (overlay?.status === "declined") {
		next = { ...next, status: "declined", declinedAt: overlay.declinedAt ?? null, memberId: null };
	} else if (overlay?.status === "accepted") {
		next = {
			...next,
			status: "accepted",
			acceptedAt: overlay.acceptedAt ?? null,
			memberId: overlay.memberId ?? null,
		};
	}
	let dismissedAt: string | null = overlay?.dismissedAt ?? next.dismissedAt ?? null;
	if (!dismissedAt && next.status === "accepted" && next.memberId && removed) {
		const mark = removed.get(next.memberId);
		if (mark === "project" || (mark && next.stageId && mark.has(next.stageId))) {
			// Retired by the removal — the store records no instant for it, so the retirement is dated
			// to the acceptance it undid rather than invented.
			dismissedAt = next.acceptedAt ?? next.invitedAt;
		}
	}
	if (!dismissedAt) return next;
	return keepDismissed ? { ...next, dismissedAt } : null;
}

export function overlaySubmissionPage(
	page: SubmissionListPage,
	actor?: ReadActor,
): SubmissionListPage {
	const bucket = peekBucket(writeOwnerOf(actor));
	return applyStubReviews(
		overlayCreatedSubmissions(page, bucket?.submissions.get(page.projectId)),
		bucket?.reviews.get(page.projectId),
	);
}

/**
 * Whether `path` addresses one of this viewer's stub-created units: those are root nodes of the
 * overlay, not of the fixture tree, so the fixture read answers `null` (a 404) for them and the
 * service asks here before it does.
 */
export function isStoredSubmissionPath(
	params: Pick<SubmissionListParams, "projectId" | "channelId" | "path">,
	actor?: ReadActor,
): boolean {
	const path = params.path ?? [];
	if (path.length !== 1) return false;
	const created = peekBucket(writeOwnerOf(actor))?.submissions.get(params.projectId) ?? [];
	return created.some((entry) =>
		entry.unit.path[0] === path[0] &&
		(!params.channelId || entry.channelId === null || entry.channelId === params.channelId)
	);
}

/** Prepend this viewer's stub-created units (see {@link overlaySubmissionPage}). */
function overlayCreatedSubmissions(
	page: SubmissionListPage,
	created: readonly StoredSubmission[] | undefined,
): SubmissionListPage {
	if (!created?.length) return page;

	const scoped = created.filter((entry) =>
		page.scope === "project" || entry.channelId === null || entry.channelId === page.channelId
	);
	if (scoped.length === 0) return page;

	const nodes: SubmissionTreeNode[] = scoped
		.filter((entry) => !page.tree.some((node) => node.segment === entry.unit.path[0]))
		.map((entry) => ({
			segment: entry.unit.path[0],
			kind: "unit" as const,
			label: entry.unit.name,
			sublabel: entry.unit.stageName,
			status: entry.unit.status,
			fileCount: entry.unit.fileCount,
			children: [],
		}));

	const active = page.path.length === 1
		? scoped.find((entry) => entry.unit.path[0] === page.path[0])?.unit ?? null
		: null;

	return {
		...page,
		tree: [...nodes, ...page.tree],
		activeUnit: active ?? page.activeUnit,
	};
}

/**
 * Fold recorded review verdicts onto a page. A verdict is keyed by the submission id a review named
 * (`SubmissionUnit.id`): a fixture unit's id is derived from its address
 * ({@link fixtureSubmissionId}), so the walk finds it from the path it has walked, and a stub-created
 * unit's id is its own segment.
 */
function applyStubReviews(
	page: SubmissionListPage,
	verdicts: ReadonlyMap<string, SubmissionStatus> | undefined,
): SubmissionListPage {
	if (!verdicts?.size) return page;
	const walk = (node: SubmissionTreeNode, prefix: readonly string[]): SubmissionTreeNode => {
		const path = [...prefix, node.segment];
		const status = node.kind === "unit"
			? verdicts.get(fixtureSubmissionId(path)) ?? verdicts.get(node.segment)
			: undefined;
		return {
			...node,
			status: status ?? node.status,
			children: node.children.map((child) => walk(child, path)),
		};
	};
	const activeStatus = page.activeUnit ? verdicts.get(page.activeUnit.id) : undefined;
	const reviewStatus = page.review ? verdicts.get(page.review.unit.id) : undefined;
	return {
		...page,
		tree: page.tree.map((node) => walk(node, [])),
		activeUnit: page.activeUnit && activeStatus
			? { ...page.activeUnit, status: activeStatus }
			: page.activeUnit,
		review: page.review && reviewStatus
			? { ...page.review, unit: { ...page.review.unit, status: reviewStatus } }
			: page.review,
	};
}
// #endregion

// #region Stub projections
/**
 * The shapes a stub write returns, built from what the caller sent plus what the corpus already
 * knows.
 *
 * They are PURE — every fixture value they need is passed in — so this module still reads no corpus
 * of its own and the service stays the one place a lookup happens. That matters beyond tidiness:
 * these builders decide what a written row LOOKS like, and a builder that could reach the corpus
 * could also silently disagree with the page the service fetched a moment earlier.
 *
 * The money and capacity figures are recomputed here from the SSOT's own helpers rather than taken
 * from the payload. A price the client sent is a price the client chose, and a ticket whose cost was
 * typed rather than derived is exactly what root CLAUDE.md §8 Decision #64 removed.
 */

/**
 * A monotonic source of ids for rows this process created.
 *
 * Monotonic rather than positional. The obvious alternative — naming a new stage after its index —
 * reuses an id the moment the owner deletes one stage and adds another, and every ticket pointing at
 * the old one silently follows the new one instead. An id is never reclaimed for the life of the
 * process, which is the only guarantee that makes a reference to it safe.
 */
let sequence = 0;

/** Mint an id no row in this process has held before. */
function mintId(prefix: string): string {
	sequence += 1;
	return `${prefix}-${sequence}`;
}

/**
 * Turn the PATCH body into the store's patch shape, resolving each partial row against the base.
 *
 * The wire lets a stage arrive two ways and the difference is entirely in its id: absent or
 * `stage-draft-…` is a CREATE, a known id is an UPDATE. A base row missing from the array is KEPT,
 * after the named ones in its stored order, exactly as the live reconcile keeps it
 * (`reconcileStages`): a PATCH never removes a stage. Removal is its own write,
 * `ProjectBackendService.deleteStage` (PROJECTS ST2).
 *
 * An UPDATE merges over the base row rather than replacing it, so a section that sends only a new
 * price does not blank the scope prose beside it.
 */
export function setupPatchFrom(input: UpdateProject, base: ProjectSetup): ProjectSetupPatch {
	const patch: ProjectSetupPatch = {};
	if (input.title !== undefined) patch.title = input.title;
	if (input.format !== undefined) patch.format = input.format;
	if (input.structure !== undefined) patch.structure = input.structure;
	if (input.sessionKind !== undefined) patch.sessionKind = input.sessionKind;
	if (input.description !== undefined) patch.description = input.description;
	if (input.status !== undefined) patch.status = input.status;
	if (input.budget !== undefined) patch.budget = input.budget;
	if (input.rules !== undefined) patch.rules = input.rules;

	if (input.attachments !== undefined) patch.attachments = input.attachments;

	if (input.stages) {
		const byId = new Map(base.stages.map((stage) => [stage.id, stage]));
		patch.stages = input.stages.map((stage, index) => {
			const existing = stage.id ? byId.get(stage.id) : undefined;
			// The base for a stage the client is CREATING is the SSOT's own blank, so a field added to
			// `StageSetup` arrives here already carrying its intended default rather than being answered
			// with whatever this file happened to guess.
			const base = existing ?? blankStage(mintStageId(), `Stage ${index + 1}`, index);
			// The seat pair is normalised together because "unlimited with a count" is a state the schema
			// forbids and this fold could otherwise construct — a payload that moves only one half must
			// not leave the other describing a different stage.
			const seats = normaliseSeats(
				stage.capacity ?? base.capacity,
				stage.seatCount !== undefined ? stage.seatCount : base.seatCount,
			);
			return {
				...base,
				id: base.id,
				name: stage.name ?? base.name,
				order: index,
				description: stage.description ?? base.description,
				unitPriceCents: stage.unitPriceCents !== undefined
					? stage.unitPriceCents
					: base.unitPriceCents,
				milestone: stage.milestone ?? base.milestone,
				skills: stage.skills ?? base.skills,
				tasks: stage.tasks ?? base.tasks,
				dependency: stage.dependency ?? base.dependency,
				// `!== undefined` and not `??` on all three: `null` is a real answer on the first two
				// ("the one above it", "no fixed date") and `0` is a real answer on the lag, so `??`
				// would silently restore the base value for exactly the edits that clear them.
				startsWithId: stage.startsWithId !== undefined ? stage.startsWithId : base.startsWithId,
				delayDays: stage.delayDays !== undefined ? stage.delayDays : base.delayDays,
				deliveryDate: stage.deliveryDate !== undefined ? stage.deliveryDate : base.deliveryDate,
				capacity: seats.capacity,
				seatCount: seats.seatCount,
				roles: stage.roles ?? base.roles,
				allowedFileKinds: stage.allowedFileKinds ?? base.allowedFileKinds,
				ndaRequired: stage.ndaRequired !== undefined ? stage.ndaRequired : base.ndaRequired,
				chainReaction: stage.chainReaction ?? base.chainReaction,
				// A stage created here is stored, so it gets the address Remove's DELETE names.
				slug: existing ? base.slug : mintSlug("stage"),
			};
		});
		const named = new Set(patch.stages.map((stage) => stage.id));
		for (const kept of base.stages.filter((stage) => !named.has(stage.id))) {
			patch.stages.push({ ...kept, order: patch.stages.length });
		}
		// "The stage above" is stored by id, in the order the save leaves, as the live save stores it
		// (Decision #593): a first stage starts with the project.
		const ordered = patch.stages;
		patch.stages = ordered.map((stage, index) => ({
			...stage,
			...resolveStageStart(
				stage.dependency,
				stage.startsWithId,
				index > 0 ? ordered[index - 1].id : null,
			),
		}));
	}

	if (input.roles) {
		const byId = new Map(base.roles.map((role) => [role.id, role]));
		patch.roles = input.roles.map((role, index) => {
			const existing = role.id ? byId.get(role.id) : undefined;
			return {
				id: existing?.id ?? mintId("role"),
				name: role.name ?? existing?.name ?? `Role ${index + 1}`,
				skills: role.skills ?? existing?.skills ?? [],
				description: role.description ?? existing?.description ?? "",
				budgetCents: role.budgetCents !== undefined
					? role.budgetCents
					: existing?.budgetCents ?? null,
			};
		});
	}

	return patch;
}

/** Mint the server-side id a stub-committed ticket carries. */
export function mintTicketId(): string {
	return mintId("ticket");
}

/**
 * Mint the id a stub-CREATED stage carries.
 *
 * From the same monotonic sequence {@link setupPatchFrom} draws on, which is the whole point: naming
 * a created project's first stage `stage-1` by hand collided with the first id the sequence ever
 * issued, so adding a stage to that project produced two rows sharing one key and
 * {@link overlayStages} folded one onto the other. An id is never reclaimed for the life of the
 * process, and one source is what makes that true across both writers.
 */
export function mintStageId(): string {
	// `stage-new-N`, never `stage-N`: the fixture corpus names its own stages `stage-0…`, and a minted
	// `stage-1` would shadow the fixture's on the board overlay (and take its tickets with it).
	return mintId("stage-new");
}

/** Mint the id a stub-CREATED staffing role carries. See {@link mintStageId}. */
export function mintRoleId(): string {
	return mintId("role");
}

/** Pre-format a due date the way the board does, so a stub card and a fixture card read alike. */
function dueLabelOf(iso: string | null): string | null {
	if (!iso) return null;
	const at = new Date(iso);
	if (Number.isNaN(at.getTime())) return null;
	return at.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Pre-format an update stamp for the card footer. */
function dateLabelOf(now: number): string {
	return new Date(now).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * Resolve the ticket's stage refs against the board's own stages.
 *
 * The unit price is read from the BOARD stage, never from the payload: it is the stage's rate, the
 * client does not own it, and accepting the number they sent would let a ticket be priced at
 * whatever its composer felt like. The per-stage intensity falls back to the ticket's own, which is
 * what "default" means on that control — a stage the owner never overrode tracks the ticket.
 */
function resolveStageRefs(
	refs: readonly TicketStageRef[],
	stages: readonly BoardStageRef[],
	ticketIntensity: TicketIntensity,
): TicketStageRef[] {
	const byId = new Map(stages.map((stage) => [stage.id, stage]));
	return refs.map((ref, index) => {
		const stage = byId.get(ref.stageId);
		// A stage sold at one fixed intensity holds the ticket to it, as the live write does.
		const intensity = stage && stageIntensityLocked(stage)
			? stageDefaultIntensity(stage)
			: ref.intensity ?? ticketIntensity;
		const unitPriceCents = stage?.unitPriceCents ?? null;
		return {
			...ref,
			name: stage?.name ?? ref.name,
			order: index,
			status: stage?.status ?? ref.status,
			intensity,
			dueAt: ref.dueAt ? ref.dueAt.slice(0, 10) : null,
			unitPriceCents,
			costCents: stageCostCents(unitPriceCents, intensity, stage),
		};
	});
}

/**
 * The capacity a ticket consumes, summed across its stages: each stage's Difficulty Multiplier, the
 * CREATE category weighing nothing (Decision #338, ruling P4).
 */
function workloadOf(refs: readonly TicketStageRef[]): number {
	const total = refs.reduce((sum, ref) => sum + workloadIntensity(ref.intensity), 0);
	return Math.round(total * 100) / 100;
}

/**
 * Build the card a committed ticket becomes.
 *
 * `previous` carries the facts a commit does not own. Assignee, escrow, payments, history and
 * submissions are outcomes of work and of money movement, so editing a ticket's brief must not
 * silently clear who claimed it or what has been paid — and a stub that reset them would show the
 * owner an unclaimed, unpaid ticket the moment they fixed a typo in its title. Only the client side
 * commits a ticket, so its funding figure is the whole hold they pay.
 */
export function buildStubCard(
	input: CommitTicket,
	stages: readonly BoardStageRef[],
	previous: BoardCard | undefined,
	id: string,
	now: number,
): BoardCard {
	const refs = resolveStageRefs(input.stages, stages, input.intensity);
	const budgetCents = ticketTotalCents(refs);
	const description = input.description.trim();
	const tasks = input.tasks;
	const escrowHeld = previous?.escrowHeld ?? false;
	const dueDate = ticketDueFromStages(refs) ?? input.dueDate;
	return {
		id,
		// A saved ticket always has an address, so the stub mints one the way the database's trigger
		// would — once, on creation, and never again: an edit keeps the address it was first given.
		slug: previous?.slug ?? mintSlug("ticket"),
		title: input.title,
		description: description.length > 0 ? input.description : null,
		hasDescription: description.length > 0,
		status: input.status,
		stageId: input.stageId,
		assignee: previous?.assignee ?? null,
		owner: previous?.owner ?? null,
		contributors: previous?.contributors ?? [],
		// Escrow is moved by `trg_ticket_escrow_sync` on the live path and by nothing at all here. A
		// stub that flipped these would report money as held that no ledger has a record of.
		claimed: previous?.claimed ?? false,
		claimedAt: previous?.claimedAt ?? null,
		escrowHeld,
		// Funding is bought, not typed. A commit carries what was already paid for; a ticket nobody has
		// bought yet is unpaid, and this stub has no purchase path that could say otherwise.
		paymentScope: previous?.paymentScope ?? "unpaid",
		paidStageIds: previous?.paidStageIds ?? [],
		funding: fixtureFunding({
			status: input.status,
			escrowHeld,
			hasDescription: description.length > 0,
			budgetCents,
			stageId: input.stageId,
			stages: refs,
			paymentScope: previous?.paymentScope ?? "unpaid",
			paidStageIds: previous?.paidStageIds ?? [],
		}, "payer"),
		priority: input.priority,
		intensity: input.intensity,
		workload: workloadOf(refs),
		dueDate,
		dueLabel: dueLabelOf(dueDate),
		budgetCents,
		budgetLabel: budgetCents === null ? null : formatTicketMoney(budgetCents, "USD"),
		currency: "USD",
		activity: previous?.activity ?? null,
		frozen: previous?.frozen ?? false,
		commentCount: previous?.commentCount ?? 0,
		// The stub holds no file rows, so an attached id is counted and a detached one is dropped from the
		// rows it already shows (Decision #679's diff, applied to what is here).
		attachmentCount: Math.max(
			0,
			(previous?.attachmentCount ?? 0) + input.attachIds.length - input.detachIds.length,
		),
		checklistDone: tasks.filter((task) => task.done).length,
		checklistTotal: tasks.length,
		stages: refs,
		tasks: [...tasks],
		attachments: (previous?.attachments ?? []).filter((f) =>
			!input.detachIds.includes(f.assetId ?? f.id)
		),
		history: previous?.history ?? [],
		submissions: previous?.submissions ?? [],
		submissionFiles: previous?.submissionFiles ?? [],
		payments: previous?.payments ?? [],
		unreadCount: previous?.unreadCount ?? 0,
		updatedAt: new Date(now).toISOString(),
		dateLabel: dateLabelOf(now),
		sortOrder: previous?.sortOrder ?? 0,
	};
}

/**
 * Apply a board drag to a card.
 *
 * `sortOrder` is honoured only in the backlog lane, mirroring `fn_ticket_ordering_guard`, which
 * RAISES when it changes anywhere else. The stub keeps the same rule rather than a looser one: a
 * drag that reorders here and is refused live is a drag whose result disappears the day the gate
 * flips, which is the harder bug to find. `viewerIsClient` says whose board it answers, so its funding
 * figure stays the one that side reads.
 */
export function movedStubCard(
	card: BoardCard,
	input: MoveTicket,
	now: number,
	viewerIsClient: boolean,
): BoardCard {
	const moved = { ...card, status: input.status, stageId: input.stageId };
	return {
		...moved,
		funding: fixtureFunding(moved, viewerIsClient ? "payer" : "payee"),
		sortOrder: input.status === "backlog" && input.sortOrder !== null
			? input.sortOrder
			: card.sortOrder,
		updatedAt: new Date(now).toISOString(),
		dateLabel: dateLabelOf(now),
	};
}

/**
 * Apply a self-claim to a card: claimed, held by `assignee`, in the `claimed` status. The escrow flag
 * is left as it was, because the stub moves no money; the funding facts are re-derived from it.
 */
export function claimedStubCard(card: BoardCard, assignee: ProjectParty, now: number): BoardCard {
	const iso = new Date(now).toISOString();
	const claimed: BoardCard = {
		...card,
		status: "claimed",
		claimed: true,
		claimedAt: iso,
		assignee,
		// The claim consumes a pin: it is the pinned freelancer's acceptance (Decision #547).
		pinnedTo: null,
		pinnedToViewer: false,
	};
	return {
		...claimed,
		funding: fixtureFunding(claimed, "payee"),
		updatedAt: iso,
		dateLabel: dateLabelOf(now),
	};
}

/** Pre-format the hover clock the feed reveals, matching the fixture corpus's own formatting. */
function clockLabel(now: number): string {
	return new Date(now).toLocaleTimeString("en-US", {
		hour: "numeric",
		minute: "2-digit",
		hour12: true,
	});
}

/**
 * Build the message a send becomes.
 *
 * The sender is passed in rather than constructed, because the corpus already has an identity for
 * the acting viewer and minting a second one would put two different faces on one person's messages
 * within a single channel.
 *
 * Attachments arrive as `files.items` ids — the bytes went through the upload handshake before this
 * call — and the corpus has no row to resolve them against, so the ids are carried as generic file
 * tiles rather than rendered as images whose dimensions would have to be invented.
 *
 * `replyTo` is resolved by the caller, which owns the refusal for an original it cannot find; this
 * only carries it. The Delta is kept on the same terms the live write keeps it — only while it spells
 * the text being stored — so a stub message and a live one render the same formatting or none.
 */
export function buildStubMessage(
	input: SendProjectMessage,
	sender: MessageSender,
	ordinal: number,
	now: number,
	replyTo: MessageReply | null = null,
): ChatMessage {
	// The memo's upload is its player, not a tile, exactly as the live loader splits it (CAS M18).
	const memoId = input.audio?.attachmentId ?? null;
	const attachments: MessageAttachment[] = [
		...input.attachmentIds.filter((id) => id !== memoId).map((id) => ({
			id,
			mode: "copy" as const,
		})),
		...input.linkedFileIds.map((id) => ({ id, mode: "link" as const })),
	].map(({ id, mode }, index) => ({
		id,
		kind: "file",
		url: `/api/files/${id}`,
		name: `Attachment ${index + 1}`,
		ext: "",
		width: null,
		height: null,
		mode,
	}));
	return {
		id: `sent-${input.channelId}-${ordinal}`,
		type: "user",
		createdAt: new Date(now).toISOString(),
		timeLabel: clockLabel(now),
		dayLabel: "Today",
		sender,
		isOwn: true,
		text: input.text,
		delta: messageDeltaFor(input.delta, input.text),
		replyTo,
		attachments,
		audio: input.audio ? memoAudioOf(`/api/files/${input.audio.attachmentId}`, input.audio) : null,
		system: null,
		reactions: [],
		pinned: false,
		favorited: false,
	};
}

/**
 * Build the unit a created submission becomes.
 *
 * `status` follows `submit` exactly: a draft is editable and makes no delivery claim, while
 * `pending_review` starts the reviewer's clock. Conflating the two would tell a client that work is
 * waiting on them which the freelancer has not finished.
 */
export function buildStubSubmissionUnit(
	input: CreateSubmission,
	submitter: MessageSender,
	stageName: string | null,
	ordinal: number,
	now: number,
): SubmissionUnit {
	return {
		// A stub-created unit is a root node of the overlay, so its id and its one segment coincide.
		id: `submission-${ordinal}`,
		path: [`submission-${ordinal}`],
		name: input.title,
		kind: input.ticketId ? "ticket" : "custom",
		status: input.submit ? "pending_review" : "draft",
		submitter,
		stageId: input.stageId,
		stageName,
		ticketId: input.ticketId,
		ticketTitle: null,
		createdAt: new Date(now).toISOString(),
		dateLabel: dateLabelOf(now),
		fileCount: input.fileIds.length,
		noteCount: 0,
		paidRevision: false,
	};
}
// #endregion
