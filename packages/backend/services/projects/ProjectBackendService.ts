import { isSlug, mintSlug } from "@projective/types/slugs";
import { SLUG_MAX_ATTEMPTS } from "../../core/slug-retry.ts";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { isProjectsBackendLive } from "../../core/supabase.ts";
import { refuseFixtures } from "../../core/fixture-road.ts";
import {
	cachedRead,
	cacheKey,
	invalidatePrefix,
	projectsReadCache,
	tenantPrefix,
} from "../../core/cache.ts";
import { ANONYMOUS_READER, canReadLive, type ReadActor, tenantOf } from "../read-actor.ts";
import {
	boardSweepDue,
	personVersion,
	projectVersion,
	touchPerson,
	touchProjects,
	touchProjectsOf,
} from "./freshness.ts";
import { projectsDb, resolveProjectRef } from "./live-support.ts";
import { countRefusal, screenSend, sendIsProtected } from "../messaging/send-screen.ts";
import { intakeAnswerFields, screenSurface, writeMaskScope } from "../messaging/surface-screen.ts";
import { fetchProjectBySlug, fetchProjectRows, scopesFromRows } from "./live-queries.ts";
import { fetchBoardPage, fetchTicketLocation } from "./live-board.ts";
import { fetchLinkSources, fetchProvenance } from "./live-links.ts";
import {
	CHAIN_REACTION_DEFAULT,
	isWorkLockedStatus,
	isWorkStatus,
	type LinkSources,
	NO_LINK_SOURCES,
	type ProjectProvenance,
} from "@projective/types/projects";
import { fetchProjectDetail } from "./live-detail.ts";
import { fetchFilePage } from "./live-files.ts";
import {
	fetchDeclinedInvitations,
	fetchMemberRoster as fetchLiveMemberRoster,
} from "./live-members.ts";
import {
	applyInviteAction,
	fetchSentInvitations,
	forceInviteDecision,
	insertInvitations,
	previewRemoveMemberRow,
	removeMemberRow,
} from "./live-invites.ts";
import { serverEnv } from "../../core/env.ts";
import { SlidingWindowLimiter } from "../../core/rate-limit.ts";
import { fetchChannelMessagePage } from "./live-messages.ts";
import { fetchSubmissionPage } from "./live-submissions.ts";
import {
	createStageRow,
	issueInvitation,
	type MintedStage,
	readIssuedInvitations,
	resolveInviteTarget,
	setMemberRoleRow,
	setTicketManagerRow,
} from "./live-membership.ts";
import { EmailInvitationService } from "./EmailInvitationService.ts";
import { fetchProjectOverview } from "./live-overview.ts";
import { fundingAskOf, rollupFundingState } from "../finance/funding-state.ts";
import { moneyWritesLive, moneyWritesOff } from "../finance/money-gate.ts";
import {
	applyProjectUpdate,
	archiveProjectRow,
	commitTicketRow,
	deleteSetupStage,
	fetchProjectSetup,
	insertProject,
	insertSubmission,
	moveTicketRow,
	type WriteOutcome,
	type WriteRefusal,
} from "./live-writes.ts";
import {
	lockStateOf,
	onboardingLockRefusal,
	staleSetupRefusal,
	touchesLockableFields,
} from "./live-writes.ts";
import { isStaleBearer } from "./stale-bearer.ts";
import {
	assignTicketRow,
	CLAIM_REFUSAL,
	claimTicketRow,
	declineTicketPinRow,
	PIN_REFUSAL,
	setStageAssignmentModeRow,
} from "./live-claim.ts";
import { DELETE_REFUSAL, deleteTicketRow } from "./live-ticket-delete.ts";
import {
	answerWorkloadReportRow,
	fileWorkloadReportRow,
	WORKLOAD_REPORT_REFUSAL,
} from "./live-workload-report.ts";
import { answerDueDateRow, DUE_DATE_REFUSAL, proposeDueDateRow } from "./live-due-date.ts";
import {
	answersDueDateProposal,
	canProposeDueDate,
	cardMoveFlags,
	type ViewerMoveAuthority,
} from "./live-move-authority.ts";
import {
	type AnswerWorkloadReport,
	canAnswerWorkloadReport,
	canFileWorkloadReport,
	type FileWorkloadReport,
	formatIntensity,
	raisesWorkload,
	resumedTicketStatus,
	WORKLOAD_REPORT_WINDOW_HOURS,
} from "@projective/types/projects";
import {
	applyOnboardingSim,
	effectiveOnboardingSim,
	findProjectSetup,
} from "./setup-fixtures.ts";
import { findProjectOverview } from "./overview-fixtures.ts";
import {
	appendHireInvites,
	appendSubmission,
	buildStubCard,
	buildStubSubmissionUnit,
	claimedStubCard,
	createdDetail,
	createdMemberRoster,
	createdSummary,
	hireInviteCount,
	isStoredArchived,
	isStoredSubmissionPath,
	mergeSetupPatch,
	mintStageId,
	mintTicketId,
	movedStubCard,
	overlayBoardPage,
	overlayDetail,
	overlayFeed,
	overlayMemberRoster,
	overlayMessagePage,
	overlayOverview,
	overlaySetup,
	overlaySubmissionPage,
	overlaySummary,
	putTicketCard,
	recordApplicationSeat,
	recordCreatedProject,
	recordInviteAction,
	recordInviteDecision,
	recordMemberRemoval,
	recordProjectArchive,
	recordRoleChange,
	recordStageMode,
	recordTicketDeletion,
	recordTicketManager,
	setupPatchFrom,
	storedCreatedProject,
	storedTicketCard,
	storedTicketProjectBySlug,
	stubSlugTaken,
	submissionCount,
	submitStoredSubmission,
	writeOwnerOf,
} from "./write-store.ts";
import {
	findProject,
	getFeed,
	getFeedFrom,
	groupFeed,
	incomingCount,
	incomingCountFrom,
	scopeOptions,
	scopeOptionsFrom,
	serviceOptions,
	withResolvableScope,
} from "./query.ts";
import { findProjectDetail } from "./detail-fixtures.ts";
import { findMessagePage, viewerSenderFor } from "./messages-fixtures.ts";
import { overlayStubMessageChanges } from "../messaging/edit-store.ts";
import { findFilePage } from "./files-fixtures.ts";
import { findSubmissionPage } from "./submissions-fixtures.ts";
import { BOARD_FIXTURE_NOW, findBoardPage, findTicketProjectSlug } from "./board-fixtures.ts";
import { findFixtureRequest, findMemberRoster } from "./members-fixtures.ts";
import { findStubLinkRequest, stubLinkRequests } from "./invite-link-store.ts";
import { archiveDraft, getDraft, instantiateDraft, sweepStaleDrafts } from "./draft-store.ts";
import { reembedInBackground } from "../search/embedding-sync.ts";
import {
	approveStageRow,
	cancelProjectRow,
	completeProjectRow,
	contestFairExitRow,
	copyDeliverablesRow,
	exitStageRow,
	exitTicketRow,
	fairExitMessage,
	openStageRow,
	previewFairExitRow,
	previewProjectCancelRow,
	previewProjectCompleteRow,
	previewTicketFairExitRow,
	projectCancelledMessage,
	projectCompletedMessage,
	projectReopenedMessage,
	readFairExitStateRow,
	reopenProjectRow,
	requestPaidRevisionRow,
	reviewSubmissionRow,
	ticketExitedMessage,
} from "./live-settlement.ts";
import { recordStubReview } from "./write-store.ts";
import type {
	ApproveStage,
	CancelProject,
	CancelStageFairExit,
	CancelTicketFairExit,
	CompleteProject,
	ContestFairExit,
	CopyDeliverables,
	CopyDeliverablesResult,
	FairExitContested,
	FairExitPreview,
	FairExitState,
	OpenStage,
	PaidRevisionRaised,
	PreviewProjectCancel,
	PreviewProjectComplete,
	PreviewStageFairExit,
	PreviewTicketFairExit,
	ProjectCancelled,
	ProjectCancelPreview,
	ProjectCompleted,
	ProjectCompletePreview,
	ProjectReopened,
	ReadFairExitState,
	ReopenProject,
	RequestPaidRevision,
	ReviewSubmission,
	StageApproved,
	StageExited,
	StageOpened,
	SubmissionReviewed,
	TicketExited,
	TicketFairExitPreview,
} from "@projective/types/projects";
import {
	type AssignTicket,
	claimEstimateRefusal,
	type ClaimTicket,
	composeWorkspace,
	contractPublishBlocker,
	type DeclineTicketPin,
	cardHistoryFacts,
	type DeleteStage,
	type DeleteStageResult,
	type DeleteTicket,
	type DeleteTicketResult,
	isPinnable,
	isSelfClaimable,
	NEW_LANE_REFUSAL_MESSAGE,
	type ProjectWorkspace,
	SERVICE_STAGE_REFUSAL_MESSAGE,
	type SetStageAssignmentMode,
	STAGE_NOT_INCLUDED_MESSAGE,
	STALE_MOVE_MESSAGE,
	TICKET_MANAGER_ROLES,
	ticketDueFromStages,
	ticketHasHistory,
	ticketIncludesStage,
	ticketLeavesStage,
	ticketTermsLocked,
	ticketMoveRefusal,
	UNCLAIMED_WORK_MESSAGE,
	type WorkspaceViewer,
} from "@projective/types/projects";
import type { DueDateAction } from "@projective/types/projects";

import { resolveListing } from "../explore/listing-source.ts";
import { type BlueprintRow, invalidateCatalog } from "../explore/live-catalog.ts";
import { archiveServiceDraftRow, instantiateBlueprintRow } from "./live-instantiate.ts";
import { BlueprintStageSchema } from "@projective/types/explore";
import type {
	ArchiveDraftInput,
	InstantiateServiceInput,
	IntakeAnswers,
	PipelineDraft,
} from "@projective/types/services";
import {
	activeInviteCooldown,
	blankStage,
	buildHireBrief,
	buildProjectTimeline,
	cooldownMessage,
	CREATED_PUBLISH_VISIBILITY,
	createFormatToColumns,
	DEFAULT_PROJECT_BUDGET,
	DEFAULT_PROJECT_RULES,
	HIRE_RATE_LIMIT,
	HIRE_RATE_LIMIT_MESSAGE,
	hireForCreatedProject,
	hireInvitationRefusal,
	inviteActionFor,
	invitesForScope,
	isStaleSetupWrite,
	memberStagePicture,
	NO_REMOVAL_IMPACT,
	providerScopedPage,
	isTaskProject,
	reconcileSetup,
	requestsForScope,
	resolveHireOffer,
	stageInviteAsHire,
	stageInviteRefusal,
} from "@projective/types/projects";
import { intakeRefusal, normaliseIntakeAnswers } from "@projective/types/services";
import { plainTextToHtml, sanitizeRichText } from "@projective/types/richtext";
import { isSettlementCurrency, PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { allowanceRefusal } from "./apply-gate.ts";
import {
	AllowanceAccessError,
	readProposalAllowance,
	recordProposalDenial,
	stubConsumeAllowance,
	stubRefundAllowance,
} from "../finance/proposal-allowance.ts";
import type { EntityView, ServiceItem } from "@projective/types/explore";
import { ProfileBackendService } from "../profile/ProfileBackendService.ts";
import { MessagingBackendService } from "../messaging/MessagingBackendService.ts";
import {
	dmConversationId,
	projectChatRef,
	sendInputOf,
	type SentMessage,
	threadChatRef,
} from "@projective/types/messaging";
import { maskPii } from "@projective/types/comms";
import {
	acceptApplicationLive,
	applyLive,
	listMyApplicationsLive,
	rejectApplicationLive,
	respondLive,
	withdrawApplicationLive,
} from "./live-applications.ts";
import {
	hasOpenStubApplication,
	listStubApplications,
	recordRequestDecision,
	recordStubApplication,
	requestDecisionOf,
	stubApplicationStatus,
	withdrawStubApplication,
} from "./request-store.ts";
import type {
	AcceptApplication,
	ApplicationAccepted,
	ApplicationRejected,
	ApplicationWithdrawn,
	ApplyToProject,
	SentApplication,
	SentApplicationsQuery,
	WithdrawApplication,
	InvitationAnswered,
	MemberRequest,
	ProjectApplication,
	RejectApplication,
	RespondToInvitation,
} from "@projective/types/projects";
import { recipientAddress } from "@projective/types/invites";
import type {
	ArchiveProject,
	AssignableMemberRole,
	BoardCard,
	BoardListParams,
	BoardPage,
	BoardStageRef,
	CommitTicket,
	CreatedInvitation,
	CreatedProject,
	CreatedStage,
	CreateProject,
	CreateStageInput,
	CreateSubmission,
	FileListPage,
	FileListParams,
	HireBrief,
	HireInvitation,
	HireOffer,
	InviteActionInput,
	InviteDecisionInput,
	InviteProjectMemberInput,
	InviteRefusal,
	InvitesSent,
	MemberInvite,
	MemberRoleChanged,
	MemberRosterPage,
	MemberRosterParams,
	MessagePage,
	MessagePageParams,
	MoveTicket,
	ProjectDetail,
	ProjectFeedParams,
	ProjectFeedPayload,
	ProjectMemberRow,
	ProjectOverview,
	ProjectSetup,
	ProjectSummary,
	RemoveMemberInput,
	RemovalPreview,
	RemoveMemberResult,
	SendProjectMessage,
	SentInvitesPage,
	StageInviteInput,
	SubmissionListPage,
	SubmissionListParams,
	SubmissionUnit,
	TicketManagerChanged,
	TimelineListParams,
	TimelinePage,
	UpdateProject,
} from "@projective/types/projects";
import { checkIntakeFiles } from "../files/intake-answers.ts";

/**
 * ProjectBackendService — the FAT server-side service behind the `/projects` middle-nav feed.
 *
 * It owns the multi-tenant feed query: scope resolution, role/format/status/kind facet filtering,
 * the sticky quick-filters, the client-by-service filter, sorting, and context grouping — plus the
 * scope + service option matrices the filter panel renders. Thin routes under
 * `apps/web/routes/api/projects/*` do only HTTP parsing + Zod validation, then delegate here and map
 * the returned {@link ServiceResult} to a `Response`; the `/projects` route calls these directly for
 * SSR first paint. Islands never reach this — they `fetch` the routes via the thin
 * `ProjectSidebarService`.
 *
 * **Three roads, decided by the gate alone (PRD-B1).** With `PROJECTS_BACKEND_LIVE` off (see
 * {@link isProjectsBackendLive}) the service answers from the in-memory fixtures and the stub store.
 * With it on, every read answers from Postgres under the caller's JWT, or refuses: a caller with no
 * access token is a `401`, a query that throws is a `503`, and a row the database withholds is a
 * `404`. The fixture corpus is never the answer while the gate is on — a database hiccup or a lapsed
 * session must not show a real person someone else's invented projects as their own. Writes keep the
 * same rule through {@link liveWrite}.
 */

/** Compose the feed payload from the pure selectors — the fixture road only. */
function buildFeed(params: ProjectFeedParams): ProjectFeedPayload {
	const items = getFeed(params);
	return {
		count: items.length,
		incomingCount: incomingCount(params),
		items,
		groups: groupFeed(items),
		scopes: scopeOptions(params.view),
		services: serviceOptions(),
	};
}

/**
 * Compose the feed payload from LIVE rows.
 *
 * The same selectors as {@link buildFeed}, applied to rows from Postgres instead of to the fixture
 * corpus — so the feed's meaning (what `priority` sorts by, what the involvement quick-filters
 * select, what a group is) is defined in exactly one place regardless of where the rows came from.
 *
 * `services` is empty rather than fixture-derived: the provider-service list comes from
 * `marketplace.service_blueprints`, a schema `supabase/config.toml` does NOT expose to PostgREST, so
 * there is no live source for it. An empty list renders as "no service filter available", which is
 * true; the fixture list would render as a filter that selects nothing.
 */
function buildLiveFeed(
	rows: readonly ProjectSummary[],
	params: ProjectFeedParams,
): ProjectFeedPayload {
	const items = getFeedFrom(rows, params);
	return {
		count: items.length,
		incomingCount: incomingCountFrom(rows, params),
		items,
		groups: groupFeed(items),
		scopes: scopeOptionsFrom(rows, scopesFromRows(rows), params.view),
		services: [],
	};
}

/**
 * The outbound-invitation ceiling, per acting identity (`HIRE_RATE_LIMIT`: 10 sends per sliding 10
 * minutes). In-process — the same lifetime as the write-store the invitations land in — and reset
 * with it by tests.
 */
export const hireLimiter = new SlidingWindowLimiter(HIRE_RATE_LIMIT);

/** The feed query "every open engagement I own, across every workspace" — the Add-to-project rows. */
const OPEN_OWNED_FEED: ProjectFeedParams = {
	q: "",
	view: "projects",
	involvement: "owner",
	sort: "recent",
	dir: "desc",
	scope: "global",
	scopeType: null,
	scopeId: "",
	workspaces: [],
	roles: [],
	formats: [],
	kinds: [],
	statuses: ["draft", "active", "on_hold"],
	quick: [],
	requests: [],
	serviceId: "",
};

// #region Live roads
/**
 * Record that a live call failed. The caller answers with a refusal, never the fixtures (PRD-B1).
 *
 * Warned rather than swallowed: a permanently broken live path must not be indistinguishable from a
 * working one in the log, while the person in front of it is told plainly that it failed.
 */
function liveFailed(method: string, error: unknown): void {
	const reason = error instanceof Error ? error.message : String(error);
	console.warn(`[ProjectBackendService.${method}] live call failed: ${reason}`);
}

/**
 * The live backend is on, but this request carries no identity Postgres can check: a guest, or a
 * session whose access token lapsed and has not been refreshed. A `401` lets `apiFetch` renew the
 * session and retry; the fixture corpus would show a real person invented projects as theirs.
 */
function sessionRequired<T>(): ServiceResult<T> {
	return fail<T>(401, {
		message: "Your session has expired — sign in again to see your projects.",
	});
}

/** The live backend is on, but the database could not answer this read. */
function liveUnavailable<T>(): ServiceResult<T> {
	return fail<T>(503, { message: "Your projects can't be loaded right now — please try again." });
}

/**
 * The refusal for a live read that THREW: {@link sessionRequired} when PostgREST refused the bearer
 * as expired or unverifiable ({@link isStaleBearer}), else {@link liveUnavailable}.
 *
 * A refused bearer is the session's fault, not the database's. Its `401` re-arms `apiFetch`'s
 * refresh and lets a page offer "Sign in again" (PRD-B8); a `503` would promise a retry that can
 * never succeed.
 */
function liveRefusal<T>(error: unknown): ServiceResult<T> {
	const reason = error instanceof Error ? error.message : String(error);
	return isStaleBearer(reason) ? sessionRequired<T>() : liveUnavailable<T>();
}

/**
 * Which road a gated read took, and what it found there.
 *
 *  - `off` — the gate is off (`dev:mock`, tests): the fixture branch answers. The ONLY road it may.
 *  - `live` — the database answered. `value: null` means it was asked and said no — a real 404 the
 *    caller must not paper over with a fabricated fixture.
 *  - `refused` — the gate is on and the database was not, or could not be, asked: a `401` for a
 *    caller with no token, a `503` for a query that threw. The caller returns `result` as is.
 */
type LiveRead<T> =
	| { road: "off" }
	| { road: "live"; value: T | null }
	| { road: "refused"; result: ServiceResult<never> };

/**
 * The gate check every hand-written live read in this service shares: `off`, a refusal, or the
 * credential to read with. For the reads whose live branch is not one cached query.
 */
function liveGate(
	actor: ReadActor | undefined,
): { road: "off" } | { road: "refused"; result: ServiceResult<never> } | {
	road: "live";
	actor: ReadActor & { accessToken: string };
} {
	if (!isProjectsBackendLive()) {
		const closed = refuseFixtures("projects");
		return closed ? { road: "refused", result: closed } : { road: "off" };
	}
	if (!actor || !canReadLive(actor)) return { road: "refused", result: sessionRequired() };
	return { road: "live", actor };
}
// #endregion

/**
 * Narrow a roster's invitation and request queues to the routed stage — `invitesForScope` and
 * `requestsForScope`, applied ONCE here for both branches so the fixture roster, the live roster and
 * the stub overlay all answer a stage page with the same rule: in a stage channel only the records
 * addressed to THAT stage; in project scope every one; dismissed invitations nowhere.
 */
function scopeInvites(page: MemberRosterPage): MemberRosterPage {
	const invites = invitesForScope(page.invites, page.stageId);
	const requests = requestsForScope(page.requests, page.stageId);
	return invites.length === page.invites.length && requests.length === page.requests.length
		? page
		: { ...page, invites, requests };
}

/**
 * The roster row an accepted APPLICATION seats on the stub roster — the applicant as they applied,
 * holding the stage they applied to, with every count at zero. The id follows the fixture cast's
 * `{slug}-mem-{handle}` minting so a later read resolves the same row.
 */
function stubSeatFromRequest(
	projectId: string,
	request: MemberRequest,
	nowMs: number,
): ProjectMemberRow {
	const d = new Date(nowMs);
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
	return {
		id: `${projectId}-mem-${request.applicant.handle ?? request.id}`,
		party: request.applicant,
		email: "",
		role: "freelancer",
		assignment: null,
		presence: "offline",
		assignedStages: request.stageName ? [request.stageName] : [],
		openTickets: 0,
		ticketsLabel: "—",
		joinedAt: d.toISOString(),
		joinedLabel: `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`,
		isViewer: false,
		impact: NO_REMOVAL_IMPACT,
	};
}

/**
 * The roster row a forced acceptance seats on the STUB roster.
 *
 * Built from the invitation alone — the person's handle (or the address they were invited at), the
 * role the invitation promised, the stage it named — with every count at zero: they have only just
 * joined, so there is nothing to attribute to them yet and nothing a removal would touch. The id is
 * minted the way `members-fixtures.ts` mints a cast member's (`{slug}-mem-{handle}`), so a fixture
 * accepted invitation that already names its member resolves to the same row rather than a twin.
 */
function stubJoinedMember(
	page: MemberRosterPage,
	invite: MemberInvite,
	nowMs: number,
): ProjectMemberRow {
	const bare = invite.handle?.replace(/^@+/, "") ?? null;
	const local = invite.email.includes("@") && !invite.email.startsWith("@")
		? invite.email.split("@")[0]
		: null;
	const seed = bare ?? local ?? invite.id;
	const name = bare
		? bare.split(/[-_.]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(" ")
		: local
		? local.split(/[-_.]+/).filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(" ")
		: "New member";
	const joinedAt = new Date(nowMs).toISOString();
	const d = new Date(nowMs);
	const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
	return {
		id: `${page.projectId}-mem-${seed}`,
		party: { name, avatar: null, handle: bare },
		email: local ? invite.email : "",
		role: invite.role,
		assignment: null,
		presence: "offline",
		assignedStages: invite.stageName ? [invite.stageName] : [],
		openTickets: 0,
		ticketsLabel: "—",
		joinedAt,
		joinedLabel: `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`,
		isViewer: false,
		impact: NO_REMOVAL_IMPACT,
	};
}

/**
 * Run a cached live read, and say which {@link LiveRead} road it took.
 *
 * Eleven methods share this shape exactly, and writing it out eleven times is eleven chances for one
 * of them to forget the actor check, the cache key, or the try/catch. With the gate on, the answer
 * is the database's or a refusal, never "use the fixtures": a caller with no token is a `401`
 * before any query, and a query that throws is a `503` (PRD-B1). Only `{ road: "off" }` lets the
 * fixture branch run.
 */
async function liveRead<T>(
	method: string,
	actor: ReadActor | undefined,
	namespace: string,
	key: unknown,
	run: (actor: ReadActor & { accessToken: string }) => Promise<T | null>,
	/**
	 * The `prj-` slug the answer belongs to. Its version joins the key (`freshness.ts`), so a write
	 * by any party to that project re-keys this read in every tenant and isolate (ST6).
	 */
	project?: string,
	/**
	 * Whether a pure SQL job (which cannot bump the version) is due on this answer. While it is, the
	 * read goes around the cache: the answer is the database's and is not kept.
	 */
	around?: (value: T, actor: ReadActor & { accessToken: string }) => Promise<boolean>,
): Promise<LiveRead<T>> {
	const gate = liveGate(actor);
	if (gate.road !== "live") return gate;
	try {
		// Version first, query second: a write that commits during the query bumps past this key.
		const v = project === undefined ? undefined : await projectVersion(project);
		const cacheId = cacheKey(tenantOf(gate.actor), namespace, v === undefined ? key : { key, v });
		let fresh = false;
		const compute = () => {
			fresh = true;
			return run(gate.actor);
		};
		let value = await cachedRead(projectsReadCache, cacheId, compute);
		if (value !== null && around && await around(value, gate.actor)) {
			projectsReadCache.delete(cacheId);
			if (!fresh) value = await compute();
		}
		return { road: "live", value };
	} catch (error) {
		liveFailed(method, error);
		return { road: "refused", result: liveRefusal(error) };
	}
}

/**
 * The versions of every project a feed lists, as one comparable string.
 *
 * shortcut: read after the rows, so a write that commits and bumps while the rows are being read is
 * stored under its new version and served until the TTL; read the previous entry's versions first if
 * that window ever shows.
 */
async function versionsOf(rows: readonly ProjectSummary[]): Promise<string> {
	return (await Promise.all(rows.map((row) => projectVersion(row.slug)))).join(",");
}

// #region Write plumbing
/**
 * Evict this tenant's cached reads.
 *
 * Called after EVERY successful write, before the result is returned. Without it the GET that
 * follows a mutation is served the pre-mutation entry for the whole cache TTL, and the change looks
 * lost while the database is perfectly correct — a failure nothing in the write path can be blamed
 * for, because the statement committed, the service returned `ok`, and the row is right.
 *
 * The whole tenant prefix rather than the one namespace that changed: moving a ticket alters the
 * board, the detail projection's stage counts, the setup ladder's staffing step and the feed row's
 * progress meter, and a list of namespaces maintained by hand at each call site is a list one write
 * eventually forgets to extend.
 */
function invalidateProjects(actor: ReadActor): void {
	invalidatePrefix(projectsReadCache, tenantPrefix(tenantOf(actor)));
}

/**
 * Evict every cached read of ANOTHER person, in every workspace they read from — the seller, when a
 * buyer's instantiation hands them a new engagement to own (Decision #427). Their feed's version is
 * bumped too, which reaches every other isolate (ST6).
 */
async function invalidateUserProjects(userId: string): Promise<void> {
	if (userId.length === 0) return;
	invalidatePrefix(projectsReadCache, `${userId}\u0000`);
	await touchPerson(userId);
}

/**
 * The refusal a write returns when nobody is signed in.
 *
 * A write genuinely needs an identity, even with the gate off, where the reads answer a guest from
 * the fixture corpus. This is the service's own guard and not an authorisation decision: RLS remains the real
 * gate (root CLAUDE.md §6), and no capability is checked here, because the Dev Context Switcher's
 * simulated persona never reaches the server and a capability bounce would fire on it
 * (Decision #53(b)).
 */
function requireIdentity<T>(actor: ReadActor, action: string): ServiceResult<T> | null {
	if (actor.userId.length > 0) return null;
	return fail<T>(401, { message: `Sign in to ${action}.` });
}

/**
 * The proposal allowance's pre-flight gate: `null` when the application may proceed, else the `422`
 * (or `403`) that refuses it before anything is written.
 *
 * It reads the SAME subject the application will be metered against — the team named on the request,
 * else the person — through `finance.get_proposal_allowance`, and refuses only what that status says
 * refuses: eligibility always, the meters only while `proposal_allowance_enforced` is on (Decision
 * #58's fail-open switch; #154) — and a team's eligibility (`missing_permission`, `team_not_active`,
 * `team_too_small`, Decision #228 (E)) never waits on the switch. A refusal here happens before the
 * insert, so the metering trigger never runs, and the gate records `entitlement.denied` itself.
 *
 * A read that FAILS lets the application through: the insert trigger still meters it, and still
 * refuses it when enforcement is on, so a flaky read never strands an applicant who has headroom.
 */
async function proposalGate<T>(
	actor: ReadActor,
	teamId: string | null,
	project: string,
): Promise<ServiceResult<T> | null> {
	let status;
	try {
		status = await readProposalAllowance(actor, teamId);
	} catch (error) {
		if (error instanceof AllowanceAccessError) {
			return fail<T>(403, { message: error.message, errors: { teamId: "not_permitted" } });
		}
		console.warn("[ProjectBackendService.apply] allowance pre-flight unavailable:", error);
		return null;
	}
	const refusal = allowanceRefusal<T>(status);
	if (refusal && status.blockReason) {
		void recordProposalDenial(actor, status.blockReason, teamId, project);
	}
	return refusal;
}

/** The uniform 404 for a slug or id that resolved to nothing the viewer can see. */
function noSuchProject<T>(id: string): ServiceResult<T> {
	return fail<T>(404, { message: `No project found for "${id}".` });
}

/**
 * The 404 for a view the engagement's type does not answer — a Task's timeline (Decision #338,
 * ruling P7). `details.code` is `view_absent`, so a caller can tell it from a project it cannot see.
 */
function timelineAbsent<T>(): ServiceResult<T> {
	return fail<T>(404, {
		message: "A Task has no timeline.",
		details: { code: "view_absent" },
	});
}

// #region Delete or archive (PM-WP4b)
/**
 * A stub card stamped with the server's Delete / Archive answer: `projects.fn_ticket_has_history`'s TS
 * mirror over the card's own facts. The live read stamps it from `projects.ticket_deletability`.
 */
function withCardDeletability(card: BoardCard): BoardCard {
	return { ...card, deletable: !ticketHasHistory(cardHistoryFacts(card)) };
}

// #region Workload report (PM-WP5a)
/**
 * A stub card stamped with the viewer's workload-report flags through the doors' own predicates
 * (`canFileWorkloadReport`, `canAnswerWorkloadReport`): the live read stamps the same flags from the
 * database. The stub knows the viewer only by side, so a provider viewer works the assigned cards they
 * can see and is the one who reported them, and a client viewer holds review authority.
 */
function stubWorkloadFlags(card: BoardCard, viewerIsClient: boolean): BoardCard {
	const viewerIsAssignee = !viewerIsClient && card.assignee !== null;
	const report = card.workloadReport ?? null;
	return {
		...card,
		canReportWorkload: canFileWorkloadReport({
			viewerIsAssignee,
			status: card.status,
			openReport: report?.status === "open",
		}),
		workloadReport: report && {
			...report,
			viewerIsReporter: viewerIsAssignee,
			viewerCanAnswer: canAnswerWorkloadReport({
				viewerReviews: viewerIsClient,
				viewerIsReporter: viewerIsAssignee,
				viewerIsAssignee,
				reportStatus: report.status,
				ticketStatus: card.status,
			}),
		},
	};
}

/**
 * The stub's stand-in for the viewer's move authority (PM-WP6): the fixture road has no database to ask,
 * so the client side reads as the project's manager and a provider as nobody but the card's assignee —
 * the same two personas the stub's other flags assume.
 */
function stubMoveAuthority(viewerIsClient: boolean): ViewerMoveAuthority {
	return { isAdmin: false, isReviewer: viewerIsClient, isTicketManager: false, canManageProjects: viewerIsClient };
}

/** The stub ids against a card: a provider is taken to be its assignee, as elsewhere here. */
function stubViewerId(card: BoardCard, viewerIsClient: boolean): string {
	return !viewerIsClient && card.assignee ? "stub-assignee" : "stub-viewer";
}

/**
 * A stub card's move and due-date flags, through the same pure rule the live read stamps them with
 * ({@link cardMoveFlags}; stub parity).
 */
function stubMoveFlags(card: BoardCard, viewerIsClient: boolean): BoardCard {
	const authority = stubMoveAuthority(viewerIsClient);
	const viewerId = stubViewerId(card, viewerIsClient);
	const assigneeId = card.assignee ? "stub-assignee" : null;
	const proposal = card.dueDateProposal ?? null;
	return {
		...card,
		...cardMoveFlags({ assigneeId, status: card.status }, viewerId, authority),
		canProposeDueDate: canProposeDueDate(
			{ assigneeId, status: card.status, proposalWaiting: proposal !== null },
			viewerId,
			authority,
		),
		dueDateProposal: proposal && {
			...proposal,
			viewerAnswers: answersDueDateProposal(
				{ proposedBy: proposal.side === "freelancer" ? assigneeId : "stub-client" },
				{ assigneeId },
				viewerId,
				authority,
			),
		},
	};
}

/** Every card of a stub board page stamped by {@link stubWorkloadFlags} and {@link stubMoveFlags}. */
function withStubWorkloadFlags<P extends { cards: BoardCard[]; viewerIsClient: boolean }>(
	page: P,
): P {
	return {
		...page,
		cards: page.cards.map((card) =>
			stubMoveFlags(stubWorkloadFlags(card, page.viewerIsClient), page.viewerIsClient)
		),
	};
}
// #endregion

/** Every card of a stub board page stamped by {@link withCardDeletability}. */
function withStubDeletability<P extends { cards: BoardCard[] }>(page: P): P {
	return { ...page, cards: page.cards.map(withCardDeletability) };
}

/**
 * The stub's answers to what the live read asks the database (O·WP6): each card's `claimable`, the
 * open rule ({@link isSelfClaimable}) on a stage the provider viewer is seated on — the fixtures carry
 * no held load, so no cap — and what the page asks the client to pay ({@link fundingAskOf}), summed
 * after the overlay so a stub write moves it.
 */
function withStubClaimAndAsk(page: BoardPage): BoardPage {
	const seated = new Set(page.viewerStageIds);
	const stages = new Map(page.stages.map((stage) => [stage.id, stage]));
	const cards = page.cards.map((card) => ({
		...card,
		claimable: !page.viewerIsClient && !card.frozen && card.stageId !== null &&
			seated.has(card.stageId) && isSelfClaimable(card, stages.get(card.stageId)),
	}));
	return { ...page, cards, fundingAsk: fundingAskOf(cards) };
}

/**
 * What the stub's Delete reports — the door's shape. A stub card carries no escrow ledger, so an
 * archive reports no figures; the board names the rule instead (DeleteTicketDialog).
 */
function stubDeleteResult(ticketId: string, card: BoardCard): DeleteTicketResult {
	const deleted = card.deletable === true;
	return {
		ticketId,
		outcome: deleted ? "deleted" : "archived",
		settlement: deleted
			? null
			: card.escrowHeld
			? (isWorkStatus(card.status) && card.status !== "claimed" ? "fair_exit" : "refund")
			: "nothing_held",
		refundedMinor: 0,
		paidMinor: 0,
		currency: deleted ? null : card.currency,
		floorTier: null,
		endsAt: null,
	};
}

/** The toast after Delete: what happened to the ticket, and to its money. */
function deleteTicketMessage(result: DeleteTicketResult): string {
	if (result.outcome === "deleted") return "Ticket deleted.";
	if (result.settlement === "refund") return "Ticket archived. Its escrow is back in your wallet.";
	if (result.settlement === "fair_exit") {
		return "Ticket archived. Its escrow settles at its Fair Exit floor when the contest window closes.";
	}
	return "Ticket archived. Its history is kept.";
}
// #endregion

/**
 * The no-hold-no-work gate (`trg_ticket_escrow_sync`, Decision #165), mirrored so the stub refuses
 * what the database refuses: entering work from outside it needs a held escrow.
 */
function needsFunding<T>(from: string | null, to: string, escrowHeld: boolean): ServiceResult<T> | null {
	if (escrowHeld || !isWorkStatus(to) || (from !== null && isWorkStatus(from))) return null;
	return fail<T>(402, {
		message: "Needs funding — work can't start on this ticket until its escrow is held.",
		errors: { status: "needs_funding" },
	});
}

/**
 * The claim gate beside it (`trg_ticket_escrow_sync`, Decision #466), mirrored the same way: entering
 * work from outside it also needs somebody holding the ticket, since a funded ticket nobody holds is
 * prepaid, with no payee, and only a claim starts it. A personal project carries no money, and the
 * database skips both gates for it.
 */
function unclaimedWork<T>(
	from: string | null,
	to: string,
	claimed: boolean,
	personal: boolean,
): ServiceResult<T> | null {
	if (claimed || personal || !isWorkStatus(to) || (from !== null && isWorkStatus(from))) {
		return null;
	}
	return fail<T>(422, { message: UNCLAIMED_WORK_MESSAGE, errors: { status: "not_allowed" } });
}

/**
 * The thing a write could not find, named for the reader.
 *
 * A write's `null` outcome means "the subject did not resolve", and the subject is not always a
 * project: sending a message resolves a CHANNEL, moving a ticket resolves a TICKET, filing a
 * submission resolves a STAGE. Reporting all four as "No project found for <a channel uuid>" is wrong
 * on both counts — the id is not a project's and the project is usually right there and readable.
 */
function notFound<T>(noun: string, id: string): ServiceResult<T> {
	return fail<T>(404, { message: `No ${noun} found for "${id}".` });
}

/** What a sent hire answers with. */
export interface HireSent {
	invites: MemberInvite[];
	total: number;
	placeholder: boolean;
	/** The DM the intro opened (or was posted into); null with no intro, or when it could not be posted. */
	conversationId: string | null;
}

function recordStubHireInvites(
	owner: string,
	brief: HireBrief,
	handle: string,
	offer: HireOffer,
): MemberInvite[] {
	const at = new Date().toISOString();
	const base = hireInviteCount(owner, brief.projectId);
	const stageOf = new Map(brief.stages.map((s) => [s.id, s]));
	const targets = brief.pricingModel === "task"
		? [{ stage: null as HireBrief["stages"][number] | null }]
		: offer.stages.map((line) => ({ stage: stageOf.get(line.stageId) ?? null }));
	const invites: MemberInvite[] = targets.map(({ stage }, i) => ({
		id: `${brief.projectId}-hire-${base + i + 1}`,
		email: `@${handle}`,
		handle: `@${handle}`,
		role: "freelancer",
		stageId: stage?.id ?? null,
		stageName: stage?.name ?? null,
		invitedBy: "You",
		invitedAt: at,
		invitedLabel: "Just now",
		status: "pending",
		// A staged assignment on an unpublished project: attached now, priced at publish.
		placeholder: offer.placeholder || undefined,
	}));
	appendHireInvites(owner, brief.projectId, invites);
	return invites;
}

// #region Membership-write helpers
/** The 429 the outbound-invitation ceiling answers with, carrying the instant it reopens. */
function rateLimitRefusal(retryAfterMs: number): WriteRefusal {
	return {
		status: 429,
		message: HIRE_RATE_LIMIT_MESSAGE,
		errors: { form: "rate_limited" },
		details: { retryAt: new Date(Date.now() + retryAfterMs).toISOString() },
	};
}

function rateLimited<T>(retryAfterMs: number): ServiceResult<T> {
	return refused<T>(rateLimitRefusal(retryAfterMs));
}

/** The machine code a refusal pins to its control — its first field error, or `refused`. */
function refusalCode(refusal: WriteRefusal): string {
	const first = refusal.errors ? Object.values(refusal.errors)[0] : undefined;
	return first ?? "refused";
}

/** "Invitation sent." · "3 invitations sent. 1 could not be sent." */
function invitesSentMessage(sent: InvitesSent): string {
	const n = sent.invites.length;
	const head = n === 1 ? "Invitation sent." : `${n} invitations sent.`;
	const r = sent.refused.length;
	return r === 0 ? head : `${head} ${r} could not be sent.`;
}

/**
 * A stage as the board projects it, for the one case the post-write re-read could not find it. The id
 * is echoed as the slug — NOT a `stg-…` shape — so `isSlug` refuses it and nothing links to an address
 * that has not been read back yet.
 */
function draftStageRef(id: string, input: CreateStageInput, order: number): BoardStageRef {
	return {
		id,
		slug: id,
		name: input.name,
		order,
		status: "draft",
		// A stage with no work on it yet reads draft (PRODUCT_MANAGEMENT §3.4; PM-S3).
		display: { status: "draft", blocked: false },
		locked: false,
		description: input.description,
		unitPriceCents: input.unitPriceCents,
		createCategory: input.createCategory,
		members: [],
		ticketCount: 0,
		funding: null,
		assignmentMode: "open_pull",
		maxConcurrentIntensity: null,
		chainReaction: CHAIN_REACTION_DEFAULT,
		defaultIntensity: "standard",
		intensityLocked: false,
		lowPriceCents: null,
		highPriceCents: null,
		startAt: null,
		endAt: null,
		dependsOnStageId: null,
		waitingFor: null,
		opensAt: null,
	};
}

/**
 * Why the STUB path will not issue an invitation to `address`, or `null` — the rules the database
 * enforces on the live path (the ceiling, the 48-day decline cooldown, a duplicate open offer, a
 * person already on the project), stated in the same words so the two branches refuse identically.
 */
function stubInviteRefusal(
	page: MemberRosterPage,
	history: readonly MemberInvite[],
	address: string,
	stageId: string | null,
	nowMs: number,
	owner: string,
): { status: number; message: string; code: string } | null {
	if (!hireLimiter.peek(owner).allowed) {
		return { status: 429, message: HIRE_RATE_LIMIT_MESSAGE, code: "rate_limited" };
	}
	const bare = address.startsWith("@") ? address.slice(1) : null;
	if (bare) {
		const until = activeInviteCooldown(history, bare, nowMs);
		if (until) return { status: 422, message: cooldownMessage(until), code: "cooldown" };
		const onRoster = page.members.some((m) =>
			(m.party.handle ?? "").replace(/^@+/, "").toLowerCase() === bare
		);
		if (onRoster && stageId === null) {
			return { status: 409, message: "This person is already on the project.", code: "duplicate" };
		}
	}
	const open = page.invites.some((invite) =>
		invite.status === "pending" && (invite.stageId ?? null) === stageId &&
		(invite.email.toLowerCase() === address || (invite.handle ?? "").toLowerCase() === address)
	);
	if (open) {
		return {
			status: 409,
			message: "An invitation to this person for this stage is already pending.",
			code: "duplicate",
		};
	}
	return null;
}
// #endregion

/**
 * Post a request's opening message into the pair's DM (`MessagingBackendService.requestMessage`).
 * The request itself is already recorded and the other side already notified, so a failure here costs
 * only the DM: it is logged and answered `null`, never reported as a failed hire or application.
 */
async function postIntro(
	recipientUserId: string,
	body: string,
	projectId: string,
	actor: ReadActor,
): Promise<string | null> {
	try {
		const posted = await MessagingBackendService.requestMessage(
			recipientUserId,
			body,
			projectId,
			actor,
		);
		// The conversation's address, never its uuid (Decision #88).
		return posted?.threadRef ?? null;
	} catch (error) {
		liveFailed("postIntro", error);
		return null;
	}
}

/**
 * Tier 1 on a request's intro — an invitation's message or an application's cover note, which the
 * request row stores and `comms.send_request_message` posts as the pair's opening DM, both masked by
 * Tier 2 while the project is protected (Decision #147; T&S P1d). A contact detail is refused here,
 * before anything is recorded or counted against the hire ceiling, with the send door's `422`
 * (`send-screen.ts`) on the form's `message` field, and counted on the `request` surface. Live only:
 * the fixture backend masks the stored note instead.
 */
async function screenIntro<T>(
	actor: ReadActor,
	projectSlug: string,
	text: string,
): Promise<ServiceResult<T> | null> {
	if (!isProjectsBackendLive() || !canReadLive(actor)) return null;
	const refusal = await screenSend(text, {
		async phase() {
			const project = await resolveProjectRef<{ id: string }>(projectsDb(actor), "id", projectSlug);
			return project ? await sendIsProtected(actor, "request", project.id) : false;
		},
		count: (categories) => countRefusal(actor, "request", categories),
	});
	if (!refusal) return null;
	return refused<T>({ ...refusal, errors: { message: refusal.errors?.text ?? "contact_details" } });
}

/**
 * Tier 1 on a hire's answers to the freelancer's own intake (T&S P2c; PRD-D21): the client's words,
 * which the invitation row stores for the freelancer and Tier 2 masks as the project's surfaces are
 * (`projects.tg_mask_invitation_message`). A detail Tier 2 would mask is refused before anything is
 * recorded, a `422` on `answers.<fieldId>`, counted on the `request` surface. Live only.
 */
async function screenHireAnswers<T>(
	actor: ReadActor,
	projectSlug: string,
	answers: IntakeAnswers,
): Promise<ServiceResult<T> | null> {
	if (!isProjectsBackendLive() || !canReadLive(actor)) return null;
	const refusal = await screenSurface(intakeAnswerFields(answers), {
		async scope() {
			const project = await resolveProjectRef<{ id: string }>(projectsDb(actor), "id", projectSlug);
			if (!project) throw new Error("projects.projects: no such project for the caller");
			return await writeMaskScope(actor, "project", project.id);
		},
		count: (categories) => countRefusal(actor, "request", categories),
	});
	return refusal ? refused<T>(refusal) : null;
}

/** Map a {@link WriteRefusal} onto the service envelope, preserving the database's own wording. */
function refused<T>(refusal: WriteRefusal): ServiceResult<T> {
	return fail<T>(refusal.status, {
		message: refusal.message,
		errors: refusal.errors,
		details: refusal.details,
	});
}

/**
 * Run a live write, or return `undefined` to mean "the caller should use the stub store".
 *
 * The mirror of {@link liveRead} with one deliberate asymmetry: a live read that throws falls back
 * to the fixtures, and a live WRITE that throws must not. Falling back would run the stub, store the
 * change in memory and answer `ok` for a mutation Postgres never accepted — reporting a save that
 * did not happen, which is the one outcome worse than reporting a failure. So a thrown live write
 * surfaces as a `502` and the caller is told to try again.
 *
 * The same rule FAILS CLOSED on identity: with the live backend on, a caller who has a user id but no
 * access token (an expired or half-refreshed session) gets a `401`, never the stub store. Every write
 * already passed `requireIdentity`, so the only thing missing is the credential RLS needs — and
 * answering from memory would be the silent fallback this function exists to prevent.
 */
async function liveWrite<T>(
	method: string,
	actor: ReadActor,
	subject: string,
	message: string | ((data: T) => string),
	run: (actor: ReadActor & { accessToken: string }) => Promise<WriteOutcome<T>>,
	/** What `subject` names — see {@link notFound}. Defaults to a project, which most writes resolve. */
	noun = "project",
	/**
	 * The `prj-` slug of the project the write changes, bumped once it commits so every other party's
	 * next read misses (ST6). Defaults to `subject` when that is a project slug.
	 */
	project: string | null = isSlug(subject, "project") ? subject : null,
): Promise<ServiceResult<T> | undefined> {
	if (!isProjectsBackendLive()) return refuseFixtures("projects") ?? undefined;
	if (!canReadLive(actor)) {
		return fail<T>(401, { message: "Your session has expired — sign in again to save this." });
	}
	try {
		const outcome = await run(actor);
		if (outcome === null) return notFound<T>(noun, subject);
		if ("refusal" in outcome) return refused<T>(outcome.refusal);
		invalidateProjects(actor);
		await touchProjects([project]);
		return ok(outcome.data, {
			message: typeof message === "function" ? message(outcome.data) : message,
		});
	} catch (error) {
		liveFailed(method, error);
		return fail<T>(502, { message: "That change could not be saved — please try again." });
	}
}

// #region Create plumbing
/**
 * Mint an unused project slug for the STUB path.
 *
 * The title is not a parameter, and that is the change rather than an omission. This used to slugify
 * the title and append a random disambiguator, which had to solve three problems that only exist
 * because a title was involved at all — an empty result from a title of pure punctuation or a
 * non-Latin script, a near-certain collision between two people naming a project "Website refresh",
 * and a suffix that had to stay inside the shape CHECK. An opaque slug has none of them, and it fixes
 * the one the old shape could not: a title-derived address dies on the first rename.
 *
 * `taken` is the stub path's own uniqueness check, and it exists only here. On the live path
 * uniqueness belongs to the unique index, and `insertWithSlugRetry` re-mints against the write that
 * was actually refused — a pre-check there would be a round trip whose answer is stale before the
 * insert runs.
 *
 * A handful of attempts is generous for 50 bits against an in-memory store measured in dozens of
 * rows; if every one collides, something other than luck is wrong and the last candidate is returned
 * so the caller sees the real failure rather than an infinite loop.
 */
function mintProjectSlug(taken: (slug: string) => boolean): string {
	let candidate = mintSlug("project");
	for (let attempt = 1; attempt < SLUG_MAX_ATTEMPTS && taken(candidate); attempt++) {
		candidate = mintSlug("project");
	}
	return candidate;
}

/**
 * The projection a stub-created draft is stored and read back as.
 *
 * Built through `reconcileSetup`, so the ladder, the percentage and the Preview gate a freshly minted
 * project reports are computed by the SAME function that computes them for a fixture and for a live
 * row — a create that seeded its own completeness would be a second implementation of the one rule
 * this domain has been careful to keep single.
 *
 * The one root stage mirrors what {@link insertProject} provisions on the live path, so the two
 * branches do not disagree about what a new project contains: the stage carries the baseline on
 * both formats, and only a one-off's baseline is also the PROJECT budget.
 */
function buildCreatedSetup(input: CreateProject, slug: string): ProjectSetup {
	const id = crypto.randomUUID();
	const stageName = input.format === "one_off" ? "Delivery" : "Stage 1";
	// The one mapping from the wizard's choice onto the stored pair — the same function the setup
	// form and the live insert use, so "Task" is minted as the structure they both read back.
	const columns = createFormatToColumns(input.format, input.hasStages);
	return reconcileSetup({
		id,
		slug,
		title: input.title.trim(),
		format: columns.format,
		structure: columns.structure,
		sessionKind: "none",
		status: "draft",
		archivedAt: null,
		// The wizard's one-line brief, as the escaped paragraph the rich-text column stores; empty
		// stays empty so an unwritten brief does not tick the description step off.
		description: plainTextToHtml(input.description),
		attachments: [],
		budget: {
			...DEFAULT_PROJECT_BUDGET,
			currency: input.currency,
			// Only a one-off's baseline is a project TOTAL. A pipeline's is a rate, and writing a rate
			// into the budget would tick the pricing ladder step off against a number that means
			// something else — the same distinction `insertProject` draws against the column.
			amountCents: input.format === "one_off" ? input.baselineAmountCents : null,
		},
		// `rules.visibility` is the publish INTENT, stored on its own column — a different fact from
		// `liveVisibility`, which `reconcileSetup` derives below and which stays `unlisted` for as long
		// as this is a draft. The two-column model is documented on `ProjectRulesSchema.visibility`; the
		// point here is only that stating `public` on a project one statement old publishes nothing.
		rules: { ...DEFAULT_PROJECT_RULES, visibility: CREATED_PUBLISH_VISIBILITY },
		stages: [{
			...blankStage(`${id}-stage-1`, stageName, 0),
			unitPriceCents: input.baselineAmountCents,
		}],
		roles: [],
		// The creator is the client. Nothing else could be true of a project one statement old.
		viewerIsClient: true,
	});
}

function refusedInvitation(handle: string, message: string | undefined): CreatedInvitation {
	return {
		handle,
		outcome: "refused",
		message: (message ?? "They could not be invited.").slice(0, 400),
	};
}

/**
 * The setup projection of a pipeline instantiated from a listing — what "Add to projects" mints.
 *
 * The draft store remembers the DRAFT (its slug, its source listing, whether it has been funded);
 * this is the same project as every other read sees it, so the feed lists it, the lane resolves it,
 * the setup page opens it and the profile's Add-to-project menu offers it — the reads a Quick-Init
 * draft already gets. Without it the board the buyer is sent to renders beside a lane reading
 * "Project not found", which is a project that exists for one read and not the next.
 *
 * Stages copy the blueprint's: name, brief, required skills, and the stage's STANDARD per-ticket
 * price in minor units (`BlueprintStage.priceCents`, else the listing's `ticket_price_cents`, else
 * unpriced) — the figure `marketplace.instantiate_service_blueprint` copies, so the stub and the live
 * draft price the same board. Not the page's range floor: that is the Low (0.75×) end of the intensity
 * price band the card prints, and escrowing it would hold three quarters of the seller's price.
 */
function buildInstantiatedSetup(
	item: ServiceItem,
	view: EntityView,
	blueprint: BlueprintRow | undefined,
	draft: { slug: string; title: string },
): ProjectSetup {
	const id = crypto.randomUUID();
	const currency = item.currency ?? "USD";
	const columns = createFormatToColumns("pipeline", true);
	const template = Array.isArray(blueprint?.stage_template) ? blueprint.stage_template : [];
	const standardPrice = (index: number): number | null => {
		const parsed = BlueprintStageSchema.safeParse(template[index]);
		return (parsed.success ? parsed.data.priceCents : undefined) ??
			blueprint?.ticket_price_cents ?? null;
	};
	const stages = (view.service?.stages ?? []).map((stage, index) => ({
		...blankStage(`${id}-stage-${index + 1}`, stage.name, index),
		description: plainTextToHtml(stage.description),
		unitPriceCents: standardPrice(index),
		skills: stage.skills.map((skill) => skill.label),
	}));
	return reconcileSetup({
		id,
		slug: draft.slug,
		title: draft.title,
		format: columns.format,
		structure: columns.structure,
		sessionKind: "none",
		status: "draft",
		archivedAt: null,
		description: plainTextToHtml(item.summary),
		attachments: [],
		budget: { ...DEFAULT_PROJECT_BUDGET, currency, amountCents: null },
		rules: { ...DEFAULT_PROJECT_RULES, visibility: CREATED_PUBLISH_VISIBILITY },
		stages: stages.length > 0 ? stages : [blankStage(`${id}-stage-1`, "Stage 1", 0)],
		roles: [],
		// The seller owns and configures what the buyer instantiated (Decision #427); the buyer reads it.
		viewerIsClient: false,
		kind: "service",
	});
}

/** The write-store owner an instantiation belongs to — the draft store's own `(user, workspace)` scope. */
function draftWriteOwner(actor: { userId: string | null }, workspaceId: string | null): string {
	return writeOwnerOf({
		userId: actor.userId ?? "",
		contextId: workspaceId ?? actor.userId ?? "",
		contextType: workspaceId ? "team" : "personal",
	});
}
// #endregion

// #region Settlement plumbing
/**
 * The refusal a settlement write returns before it runs, or `null` to proceed.
 *
 * Beyond {@link requireIdentity}, this closes the one path by which a money-moving write could reach
 * the stub with the live gate ON: a signed-in caller whose access token has lapsed fails
 * `canReadLive`, and `liveWrite` would answer `undefined` — "use the stub" — recording an approval
 * Postgres never saw. A 401 instead lets `apiFetch` refresh the session and retry the real write.
 */
function settlementDenied<T>(actor: ReadActor, action: string): ServiceResult<T> | null {
	const anonymous = requireIdentity<T>(actor, action);
	if (anonymous) return anonymous;
	if (isProjectsBackendLive() && !canReadLive(actor)) {
		return fail<T>(401, { message: "Your session expired. Sign in again to continue." });
	}
	return null;
}

/**
 * The money switch for a settlement step that moves money (PRD-B7, the owner's ruling on Decision
 * #497 (a), Decision #734): `null` to go on, else the money gate's own `503` (`MONEY_WRITES_OFF`,
 * `details.code = "money_writes_off"`, `services/finance/money-gate.ts`) while `FINANCE_BACKEND_LIVE`
 * is off. Each step asks it right after {@link settlementDenied}, so the order is SA §Integration
 * Blueprints 1.2's: signed in (401), then the switch (503), then the step's own checks and its door. A
 * refused step sends no request and changes nothing.
 *
 * The fixture road (`PROJECTS_BACKEND_LIVE` off) is not refused: its stub moves no money and says so
 * ("simulated — no escrow moved"). `settlement-money-gate.gate.test.ts` fails when a door that moves
 * money is called from a step that does not ask this first.
 */
function moneyStepRefused<T>(): ServiceResult<T> | null {
	if (!isProjectsBackendLive()) return null;
	return moneyWritesLive() ? null : moneyWritesOff<T>();
}
// #endregion

export class ProjectBackendService {
	/**
	 * The context-scoped `/projects` feed: matched engagement rows, context groups, and the scope +
	 * service option matrices for the filter panel.
	 */
	static async list(
		params: ProjectFeedParams,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectFeedPayload>> {
		const gate = liveGate(actor);
		if (gate.road === "off") {
			// The fixture road: drop a phantom scope pin (a real auth contextId matches no fixture
			// workspace) so the lane shows the acting account's feed instead of stranding empty. See
			// {@link withResolvableScope}. This covers BOTH the SSR first paint and the thin
			// `/api/projects/list` refetch (a stale cached scopeId), the single chokepoint they share.
			return ok(overlayFeed(buildFeed(withResolvableScope(params)), actor));
		}
		// The gate is on: a caller with no token is refused, never handed the fixture feed. `anon`
		// holds no USAGE on the `projects` schema, so there is no guest feed to read either.
		if (gate.road === "refused") return gate.result;
		try {
			// The ROWS are cached, not the composed payload: the filter/sort facets change on every
			// keystroke of the lane's search, and caching per-facet-combination would miss constantly
			// while holding many near-identical copies of one tenant's projects.
			// Keyed by the viewer's feed version (a project handed to them), and checked against the
			// version of every project it lists (a write to one of them) — ST6.
			const key = cacheKey(tenantOf(gate.actor), "projects.rows", {
				v: await personVersion(gate.actor.userId),
			});
			const read = () =>
				cachedRead(projectsReadCache, key, async () => {
					const rows = await fetchProjectRows(gate.actor);
					return { rows, versions: await versionsOf(rows) };
				});
			let held = await read();
			if (held.versions !== await versionsOf(held.rows)) {
				projectsReadCache.delete(key);
				held = await read();
			}
			return ok(buildLiveFeed(held.rows, params));
		} catch (error) {
			liveFailed("list", error);
			return liveRefusal(error);
		}
	}

	/** Look up a single engagement by slug — backs deep-link prefetch / row focus. */
	static async item(
		slug: string,
		actor: ReadActor,
	): Promise<ServiceResult<{ item: ProjectSummary }>> {
		const live = await liveRead(
			"item",
			actor,
			"projects.item",
			{ slug },
			(a) => fetchProjectBySlug(a, slug),
			slug,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			// A live miss is a real 404 — the slug does not exist, or RLS withholds it. Falling
			// through to the fixtures would answer a genuine "no" with a fabricated "yes".
			if (live.value) return ok({ item: live.value });
			return fail(404, { message: `No project found for slug "${slug}".` });
		}
		const drafted = createdSummary(slug, actor);
		if (drafted) return ok({ item: drafted });

		const found = findProject(slug);
		if (!found) return fail(404, { message: `No project found for slug "${slug}".` });
		// The same overlay the feed takes. Without it a rename made on the setup surface was visible
		// there and stale on the card beside it, and an archived project answered as though it were
		// live — `overlaySummary` returns null for one, which is a 404 here.
		const item = overlaySummary(found, actor);
		if (!item) return fail(404, { message: `No project found for slug "${slug}".` });
		return ok({ item });
	}

	/**
	 * The deep single-engagement projection behind the Project Details sidebar
	 * (`/projects/[projectId]`): the contextual header, core view links data, member roster, and the
	 * four-group communication channel tree. SSR calls this directly for first paint; the sidebar
	 * island refines via the thin route.
	 *
	 * **Live behind `PROJECTS_BACKEND_LIVE`.** The contradiction below is now RESOLVED in the
	 * mapping layer rather than blocking the read; it is kept because it is why certain fields are
	 * neutral rather than absent:
	 * `projects.project_stages.status` is the 8-member `stage_status` enum (open/assigned/in_progress/
	 * submitted/approved/revisions/paid/cancelled) while `StageChannel.status` reuses the 5-member
	 * `ProjectStatus` (draft/active/on_hold/completed/cancelled). The ONLY member they share is
	 * `cancelled`, so every live stage would land on a value the projection cannot express, and
	 * `stageLocked(stage) = stage.status !== "draft"` is written against a value the database can
	 * never produce. A mapping table is a decision about what a stage MEANS, not a cast.
	 */
	static async detail(
		slug: string,
		actor?: ReadActor,
	): Promise<ServiceResult<{ detail: ProjectDetail }>> {
		const live = await liveRead(
			"detail",
			actor,
			"projects.detail",
			{ slug },
			(a) => fetchProjectDetail(a, slug),
			slug,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) return fail(404, { message: `No project found for slug "${slug}".` });
			return ok({ detail: live.value });
		}
		// A project this viewer DRAFTED has no fixture underneath it. Asked first, because this is the
		// read the `/projects/[projectId]` role dispatcher branches on: a null detail defaults
		// `viewerIsClient` to false and sends the creator to the member dashboard, which then renders
		// "Project not found" over a project that was created perfectly well.
		const created = createdDetail(slug, actor);
		if (created) return ok({ detail: created });

		const detail = findProjectDetail(slug);
		if (!detail) {
			return fail(404, { message: `No project found for slug "${slug}".` });
		}
		// The fixture board is already provider-scoped, so this rolls up what this viewer may see.
		const board = findBoardPage({ projectId: slug, view: "stages" });
		const cards = board ? overlayBoardPage(board, actor).cards : [];
		const funding = rollupFundingState(cards.flatMap((c) => (c.funding ? [c.funding] : [])));
		return ok({ detail: { ...overlayDetail(detail, actor), funding } });
	}

	/**
	 * A page of a channel's conversation (`/projects/[projectId]/[channelId]/chat`): the message feed
	 * behind the bottom-anchored, virtualized chat view. Bottom-anchored history — `before` unset yields
	 * the latest page, a `before` cursor yields the strictly-older page (the scroll-up load). Also carries
	 * the sticky pinned set + the viewer's pin capability. SSR calls this directly for first paint; the
	 * feed island refines / paginates via the thin `MessagesService`.
	 *
	 * **Live behind `PROJECTS_BACKEND_LIVE`.** The contradiction below is now RESOLVED in the
	 * mapping layer rather than blocking the read; it is kept because it is why certain fields are
	 * neutral rather than absent:
	 * `comms.project_messages` IS readable (it has a real SELECT policy), but the projection is not
	 * reachable: `comms.message_attachments` is polymorphic with NO foreign key on `message_id`, so
	 * PostgREST cannot embed it (it needs its own keyed query); and a project channel has NO
	 * per-viewer read watermark anywhere, so `unread` has no backing. The pins/reactions/favourites
	 * tables are no longer a blocker — they had RLS switched off entirely and now carry policies.
	 * Separately, `trg_mask_message_pii` may have rewritten the body in place with no field on
	 * `ChatMessage` to disclose that it did.
	 */
	static async messages(
		params: MessagePageParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: MessagePage }>> {
		// A `cht-` segment is a thread seen through the project (`/projects/prj-…/cht-…`, Decision #339
		// ruling N1): the same history `/messages` reads, from the same service.
		if (isSlug(params.channelId, "thread")) {
			return await MessagingBackendService.messages(
				{ conversationId: params.channelId, before: params.before, limit: params.limit },
				actor ?? ANONYMOUS_READER,
			);
		}
		const live = await liveRead(
			"messages",
			actor,
			"projects.messages",
			params,
			(a) => fetchChannelMessagePage(a, params),
			params.projectId,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) return fail(404, { message: "No such project channel." });
			return ok({ page: live.value });
		}
		const page = findMessagePage(params);
		if (!page) return fail(404, { message: "No such project channel." });
		// Only the LATEST page takes the fold. A sent message postdates the whole channel, so folding
		// it into an older page fetched by the scroll-up cursor would insert it into history it comes
		// after — and the feed would then render the same message twice on the way back down.
		// The viewer's own edits and deletes fold over it too, on every page (PROJECTS CH1).
		const folded = overlayMessagePage(page, params.projectId, !params.before, actor);
		return ok({ page: overlayStubMessageChanges(folded, actor ?? ANONYMOUS_READER) });
	}

	/**
	 * A page of files for the File Explorer — the attachments shared across a project's channels
	 * (`/projects/[projectId]/files`) or one channel (`/projects/[projectId]/[channelId]/files`).
	 * `channelId` unset/null selects the whole project (all channels, plus the channel index the tree
	 * navigator renders); set narrows to that channel. The page is already sorted + filtered + cursor-
	 * paged for the virtualized grid/list. SSR calls this directly for first paint; the explorer island
	 * refines (sort/filter/scroll-load) via the thin `FilesService`.
	 *
	 * **Live behind `PROJECTS_BACKEND_LIVE`.** The contradiction below is now RESOLVED in the
	 * mapping layer rather than blocking the read; it is kept because it is why certain fields are
	 * neutral rather than absent:
	 * `FileItem` is a NARROWING of `AssetItemSchema` that re-mandates `channelId`/`channelName`/
	 * `channelKind`/`messageId`/`messageText`/`sender` as non-null `min(1)`, and `comms.channel_files`
	 * has no `message_id` column at all — so a channel-level file can satisfy the broader `AssetItem`
	 * and can NEVER satisfy `FileItem`. Constructing one also needs the required 28-member
	 * `FileCategory` and fifteen hub facets that no column supplies.
	 */
	static async files(
		params: FileListParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: FileListPage }>> {
		const live = await liveRead(
			"files",
			actor,
			"projects.files",
			params,
			(a) => fetchFilePage(a, params),
			params.projectId,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) {
				return fail(404, { message: `No project found for id "${params.projectId}".` });
			}
			return ok({ page: live.value });
		}
		const page = findFilePage(params);
		if (!page) {
			return fail(404, { message: `No project found for id "${params.projectId}".` });
		}
		return ok({ page });
	}

	/**
	 * A page of the Submissions explorer — the deliverable hierarchy a client reviews, scoped to one
	 * channel (`/projects/[projectId]/[channelId]/submissions/…`) or the whole project (Stages as tree
	 * roots, `/projects/[projectId]/submissions/…`). Returns the navigation tree, the files under the
	 * requested `path` (already sorted + filtered + cursor-paged), the breadcrumb trail, and — when the
	 * path resolves to a submission unit — the review projection the review workspace modal renders. SSR
	 * calls this directly for first paint; the explorer island refines / navigates via the thin
	 * `SubmissionsService`.
	 *
	 * **Live behind `PROJECTS_BACKEND_LIVE`.** The contradiction below is now RESOLVED in the
	 * mapping layer rather than blocking the read; it is kept because it is why certain fields are
	 * neutral rather than absent:
	 * A hard spelling mismatch: Zod `SubmissionStatus` has `revision_requested` (singular) while the
	 * CHECK on `projects.stage_submissions.status` writes `revisions_requested` (plural). Every
	 * revision row would fail Zod parse. Compounding it, the column is NULLABLE and a SQL CHECK is
	 * NULL-tolerant, so an explicit NULL is storable, passes the constraint, and fails the required
	 * Zod field. Reconciling the two spellings is a data decision.
	 */
	static async submissions(
		params: SubmissionListParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: SubmissionListPage }>> {
		const live = await liveRead(
			"submissions",
			actor,
			"projects.submissions",
			params,
			(a) => fetchSubmissionPage(a, params),
			params.projectId,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) {
				return fail(404, { message: `No project found for id "${params.projectId}".` });
			}
			return ok({ page: live.value });
		}
		// A path that does not resolve whole is a 404, as live; a viewer's own stub-created unit is a
		// root node of the overlay rather than of the fixture tree, so it resolves against the root.
		let page = findSubmissionPage(params);
		if (!page && isStoredSubmissionPath(params, actor)) {
			const root = findSubmissionPage({ ...params, path: [] });
			page = root ? { ...root, path: [...(params.path ?? [])] } : null;
		}
		if (!page) {
			return fail(404, { message: `No project found for id "${params.projectId}".` });
		}
		return ok({ page: overlaySubmissionPage(page, actor) });
	}

	/**
	 * The Kanban board — the project-level pipeline (`/projects/[projectId]/board`, columns = New + the
	 * Stages + Completed) or a stage-level Tasks board (`/projects/[projectId]/[channelId]/tasks`, columns
	 * = the ticket-status lanes). Returns the columns, the ticket cards (already filtered), the stage list
	 * (for the ticket modal + Stages/Status toggle), and the viewer capability flags that gate client-only
	 * moves + creation. SSR calls this directly for first paint; the board island refines (search/filter/
	 * view) via the thin `BoardService`.
	 *
	 * **Live behind `PROJECTS_BACKEND_LIVE`.** The contradiction below is now RESOLVED in the
	 * mapping layer rather than blocking the read; it is kept because it is why certain fields are
	 * neutral rather than absent:
	 * `TicketPaymentEntry` needs the `finance` schema, on which `authenticated`
	 * holds no USAGE. And `BoardListParams` has no cursor at all, so a live board would serialise
	 * every ticket's full attachment/history/submission/payment graph in one unpaged response.
	 */
	static async board(
		params: BoardListParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: BoardPage }>> {
		const live = await liveRead(
			"board",
			actor,
			"projects.board",
			params,
			(a) => fetchBoardPage(a, params),
			params.projectId,
			(page, a) => boardSweepDue(page.cards, a.accessToken),
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) {
				return fail(404, { message: `No project found for id "${params.projectId}".` });
			}
			return ok({ page: live.value });
		}
		const page = findBoardPage(params);
		if (!page) {
			return fail(404, { message: `No project found for id "${params.projectId}".` });
		}
		// Scoped AFTER the overlay: the fixture read already withheld what a provider may not see, but
		// the overlay can add stub-written cards, and those go through the same rule. Idempotent, so a
		// second pass over an already-filtered page costs nothing and hides nothing extra.
		const scoped = withStubClaimAndAsk(withStubWorkloadFlags(
			withStubDeletability(providerScopedPage(overlayBoardPage(page, actor))),
		));
		// The same overlaid rule the ticket commit refuses a due date by, so the modal never offers one
		// the save would turn down.
		const base = findProjectSetup(params.projectId);
		const rules = base ? overlaySetup(base, actor).rules : null;
		return ok({ page: { ...scoped, dueDatesEnabled: rules ? rules.allowDeadlineBonuses : true } });
	}

	/**
	 * One ticket by its `tkt-…` slug — the `?tkv=` deep link's read — with the board it belongs to.
	 *
	 * A LOCATION lookup followed by the ordinary {@link board} read, and deliberately not a second
	 * card assembler: the modal needs the engagement's stages, roster, workspace and every sibling
	 * card beside the ticket itself, and a card composed on its own here would be a second answer to
	 * what a ticket costs (the Decision #66 rule, one arithmetic path). Routing through `board` also
	 * means the deep link inherits the board's cache entry, its stub overlay and — the part that
	 * matters — its provider scoping, so the access decision is made ONCE, by the read every other
	 * ticket surface already trusts.
	 *
	 * The access decision itself: on the live path RLS on `projects.tickets` answers the location
	 * lookup, and `fetchBoardPage` re-applies the participant filter; on the stub path
	 * {@link providerScopedPage} withholds what a provider may not see. In both, a ticket the viewer
	 * may not open is simply ABSENT from the page — and absent is reported with the same words as
	 * non-existent, because a deep link is pasted from anywhere and the difference would let anyone
	 * probe which addresses are real.
	 *
	 * A malformed slug is refused before any read: the shape says it cannot address a ticket, and a
	 * query for it would be a query matching nothing forever (the Decision #85 trap).
	 */
	static async ticket(
		slug: string,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: BoardPage; card: BoardCard }>> {
		const notFound = () =>
			fail<{ page: BoardPage; card: BoardCard }>(404, {
				message: "That ticket could not be found, or you do not have access to it.",
			});
		if (!isSlug(slug, "ticket")) return notFound();

		let projectSlug: string | null;
		const live = await liveRead(
			"ticket",
			actor,
			"projects.ticket",
			{ slug },
			(a) => fetchTicketLocation(a, slug),
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) return notFound();
			projectSlug = live.value.projectSlug;
		} else {
			// The stub store first: a ticket created through the stub path exists nowhere in the fixture
			// corpus, and a corpus walk that ran first would spend its whole cost to say "not here".
			projectSlug = storedTicketProjectBySlug(writeOwnerOf(actor), slug) ??
				findTicketProjectSlug(slug);
		}
		if (!projectSlug) return notFound();

		const board = await ProjectBackendService.board(
			{ projectId: projectSlug, view: "stages" },
			actor,
		);
		if (!board.ok || !board.data) return notFound();
		const card = board.data.page.cards.find((c) => c.slug === slug);
		if (!card) return notFound();
		return ok({ page: board.data.page, card });
	}

	/**
	 * The Timeline / Gantt read — `/projects/[projectId]/timeline` for the whole engagement, or one
	 * stage's schedule when `channelId` is set.
	 *
	 * A PROJECTION over {@link board}, not a second read: the same live query (and the same cache
	 * entry) or the same fixture page, laid onto a time axis by the SSOT's `buildProjectTimeline`.
	 * The instant it is built at is the server's clock on the live path and the fixture corpus's
	 * pinned clock on the stub path, because the fixtures' due dates were placed relative to THAT
	 * instant and a "today" rule drawn from the real clock would put every one of them years in the
	 * past. The display timezone is left `null` for the viewer's own zone to govern — the server has
	 * no better answer than the browser does.
	 *
	 * A Task has no timeline (one bar on one lane; its pages answer `303`), so its read is a `404`
	 * with `details.code` `view_absent`: the view does not exist on this type, which is a different
	 * fact from a project that does not exist (Decision #338, ruling P7).
	 */
	static async timeline(
		params: TimelineListParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: TimelinePage }>> {
		const boardParams: BoardListParams = {
			projectId: params.projectId,
			channelId: params.channelId ?? null,
			view: "stages",
		};
		const live = await liveRead(
			"timeline",
			actor,
			"projects.board",
			boardParams,
			(a) => fetchBoardPage(a, boardParams),
			boardParams.projectId,
			(page, a) => boardSweepDue(page.cards, a.accessToken),
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) {
				return fail(404, { message: `No project found for id "${params.projectId}".` });
			}
			if (isTaskProject(live.value.format, live.value.structure)) return timelineAbsent();
			return ok({
				page: buildProjectTimeline(live.value, { nowMs: Date.now(), timezone: null }),
			});
		}
		const board = findBoardPage(boardParams);
		if (!board) {
			return fail(404, { message: `No project found for id "${params.projectId}".` });
		}
		if (isTaskProject(board.format, board.structure)) return timelineAbsent();
		const page = buildProjectTimeline(providerScopedPage(overlayBoardPage(board, actor)), {
			nowMs: BOARD_FIXTURE_NOW,
			timezone: null,
		});
		return ok({ page });
	}

	/**
	 * The Members roster — the participants with access to the whole project
	 * (`/projects/[projectId]/members`) or one channel/stage (`/projects/[projectId]/[channelId]/members`),
	 * with their role, stage assignment (contributor/observer), presence, workload, contact + join date,
	 * the pending-invitation queue, and the viewer capability flags that gate the client/admin/manager
	 * management actions. Also honours the DEV-ONLY simulation hints (`simViewer`/`simProjectType`/
	 * `simPendingInvites`) so the surface can be exercised across every role/type/invite state. SSR calls
	 * this directly for first paint; the roster island refines / re-simulates via the thin `MembersService`.
	 *
	 * **Live behind `PROJECTS_BACKEND_LIVE`.** The contradiction below is now RESOLVED in the
	 * mapping layer rather than blocking the read; it is kept because it is why certain fields are
	 * neutral rather than absent:
	 * There is no presence column in either schema, so `MemberPresence` — which is required, not
	 * nullable — has no source. `InviteStatus` is `(pending, expired)` while the DB CHECK on
	 * `projects.project_invitations.role` allows `('pending','accepted','expired','revoked')`, so two
	 * storable values fail parse. `projects.project_participants.role` is unconstrained free text
	 * whose only written value is `'assignee'` — not a member of `ProjectViewerRole` at all. And
	 * `ProjectMemberRow.email` has no column on `org.users_public`.
	 */
	static async members(
		params: MemberRosterParams,
		actor?: ReadActor,
	): Promise<ServiceResult<{ page: MemberRosterPage }>> {
		const live = await liveRead(
			"members",
			actor,
			"projects.members",
			params,
			(a) => fetchLiveMemberRoster(a, params),
			params.projectId,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) {
				return fail(404, { message: `No project found for id "${params.projectId}".` });
			}
			return ok({ page: scopeInvites(live.value) });
		}
		// A project this viewer drafted in the stub store has no fixture roster; it answers with its
		// creator as the sole member, so the profile's assignment modal can open on it.
		const page = findMemberRoster(params) ??
			(params.channelId ? null : createdMemberRoster(params.projectId, actor));
		if (!page) {
			return fail(404, { message: `No project found for id "${params.projectId}".` });
		}
		// Invitations sent from a seller's profile, and every stub-path transition on them, fold onto
		// the list (fixture branch only) BEFORE the stage scoping — a hire may address another stage. A
		// request the stub has already answered is history, not a queue entry. Requests filed through a
		// stage's invite link join the queue a managing viewer sees (Decision #145).
		const overlaid = overlayMemberRoster(page, actor);
		const linked = overlaid.viewerCaps.canInvite ? stubLinkRequests(overlaid.projectId) : [];
		const open = [...linked, ...overlaid.requests].filter((request) =>
			requestDecisionOf(request.id) === null
		);
		return ok({ page: scopeInvites({ ...overlaid, requests: open }) });
	}

	/**
	 * The client's act on one invitation they sent: `cancel` an open offer, or `dismiss` an answered
	 * or lapsed record. Which act a row admits is `inviteActionFor`'s decision, re-checked here so the
	 * list and the write cannot disagree — a stale client that rendered Dismiss on a row the invitee
	 * has since accepted is refused, not obeyed.
	 *
	 * Live: `projects.act_on_invitation`, open to the owner, an admin or a manager (`live-invites.ts`).
	 * Stub: an overlay in the write store, so the change survives a reload exactly as a live one would.
	 */
	static async inviteAction(
		input: InviteActionInput,
		actor: ReadActor,
	): Promise<ServiceResult<{ inviteId: string; action: InviteActionInput["action"] }>> {
		const denied = requireIdentity<{ inviteId: string; action: InviteActionInput["action"] }>(
			actor,
			"manage invitations",
		);
		if (denied) return denied;
		const done = { inviteId: input.inviteId, action: input.action };
		const message = input.action === "cancel" ? "Invitation cancelled." : "Invitation dismissed.";

		const live = await liveWrite(
			"inviteAction",
			actor,
			input.inviteId,
			message,
			async (a) => {
				const outcome = await applyInviteAction(a, input);
				if (outcome === null) return null;
				if ("refusal" in outcome) return outcome;
				return { data: done };
			},
			"invitation",
			input.projectId,
		);
		if (live !== undefined) return live;

		const located = this.stubInvite(input.projectId, input.inviteId, actor);
		if (!located) return notFound("invitation", input.inviteId);
		const admitted = inviteActionFor(located.invite.status);
		if (admitted !== input.action) {
			return fail(409, {
				message: input.action === "cancel"
					? `This invitation has already been ${located.invite.status}; it can no longer be cancelled.`
					: "An open invitation is cancelled, not dismissed.",
				errors: { inviteId: input.action === "cancel" ? "not_pending" : "still_pending" },
			});
		}
		recordInviteAction(writeOwnerOf(actor), located.page.projectId, input.inviteId, input.action);
		invalidateProjects(actor);
		return ok(done, { message });
	}

	/**
	 * FORCE an invitee's answer — the Dev Tools Invites window's Accept / Reject, so an invite flow can
	 * be walked through every state without a second account.
	 *
	 * Gated twice, on the SERVER's word: `DENO_ENV` must say development (a request cannot assert its
	 * way past this — a forced acceptance that shipped to production would be a client granting itself
	 * a seat on a stranger's project), and the caller must OWN the invitation. The live path then runs
	 * `projects.fn_apply_invitation_decision` through the service role — the ONE implementation of an
	 * acceptance, the body the invitee's own RPC runs — so the rows written are the rows a real answer
	 * writes. The stub path records the same transition in the write store and, on an acceptance, seats
	 * the invitee on the roster.
	 */
	static async decideInvite(
		input: InviteDecisionInput,
		actor: ReadActor,
	): Promise<ServiceResult<{ invite: MemberInvite | null }>> {
		if (serverEnv().appEnv !== "development") {
			return fail(404, { message: "Not found." });
		}
		const denied = requireIdentity<{ invite: MemberInvite | null }>(actor, "manage invitations");
		if (denied) return denied;
		const message = input.decision === "accept"
			? "Invitation accepted on the invitee's behalf."
			: "Invitation declined on the invitee's behalf.";

		const live = await liveWrite(
			"decideInvite",
			actor,
			input.inviteId,
			message,
			async (a) => {
				const outcome = await forceInviteDecision(a, input);
				if (outcome === null) return null;
				if ("refusal" in outcome) return outcome;
				return { data: { invite: outcome.data } };
			},
			"invitation",
			input.projectId,
		);
		if (live !== undefined) return live;

		const located = this.stubInvite(input.projectId, input.inviteId, actor);
		if (!located) return notFound("invitation", input.inviteId);
		if (located.invite.status !== "pending") {
			return fail(409, {
				message: `This invitation has already been ${located.invite.status}.`,
				errors: { inviteId: "not_pending" },
			});
		}
		const owner = writeOwnerOf(actor);
		const now = Date.now();
		const joined = input.decision === "accept"
			? stubJoinedMember(located.page, located.invite, now)
			: null;
		recordInviteDecision(owner, located.page.projectId, input.inviteId, input.decision, joined, now);
		invalidateProjects(actor);
		const after = this.stubInvite(input.projectId, input.inviteId, actor);
		return ok({ invite: after?.invite ?? null }, { message });
	}

	/**
	 * Remove an active participant from the engagement, or unassign them from one stage — the action
	 * an ACCEPTED invitation's row and a member's own kebab both offer.
	 *
	 * The consequences are `PRODUCT_SPEC.md` §Freelancer Removal Mid-Ticket, APPLIED on the live path by
	 * `projects.remove_project_member` (escrow to the freelancer, tickets back to New, assignments
	 * released, the participant row gone on a whole-project removal) and reported back as the counts
	 * it touched. The stub path records the removal in the write store and reports the counts the
	 * roster row already carried, since it has no tickets to move.
	 */
	static async removeMember(
		input: RemoveMemberInput,
		actor: ReadActor,
	): Promise<ServiceResult<RemoveMemberResult>> {
		const denied = requireIdentity<RemoveMemberResult>(actor, "manage members");
		if (denied) return denied;
		const message = input.stageId ? "Unassigned from the stage." : "Removed from the project.";

		const live = await liveWrite(
			"removeMember",
			actor,
			input.memberId,
			message,
			(a) => removeMemberRow(a, input),
			"member",
			input.projectId,
		);
		if (live !== undefined) return live;

		const page = this.stubRoster(input.projectId, actor);
		if (!page) return noSuchProject(input.projectId);
		const row = page.members.find((m) => m.id === input.memberId);
		if (!row) return notFound("member", input.memberId);
		if (row.isViewer) {
			return fail(409, { message: "You cannot remove yourself.", errors: { memberId: "self" } });
		}
		if (row.role === "owner" || row.role === "client") {
			return fail(409, {
				message: "The client side of the engagement cannot be removed here.",
				errors: { memberId: "client_side" },
			});
		}
		if (input.stageId && !page.stages.some((stage) => stage.id === input.stageId)) {
			return fail(422, {
				message: "That stage is not part of this project.",
				errors: { stageId: "unknown_stage" },
			});
		}
		recordMemberRemoval(writeOwnerOf(actor), page.projectId, row.id, input.stageId);
		invalidateProjects(actor);
		return ok(
			{
				memberId: row.id,
				removedFrom: input.stageId ? "stage" : "project",
				impact: row.impact ?? NO_REMOVAL_IMPACT,
			},
			{ message },
		);
	}

	/**
	 * What removing a participant would do to each ticket they hold in scope, read before the client
	 * confirms (RemoveMemberDialog; PRODUCT_SPEC §Freelancer Removal Mid-Ticket; PM-WP4b). Live, the one
	 * plan the door applies (`projects.preview_remove_project_member` over `fn_ticket_exit_plan`), under
	 * the caller's JWT and the door's own authority. The stub carries no escrow ledger, so it answers
	 * with no tickets and the dialog states the rule from the roster's counts. Moves nothing.
	 */
	static async previewRemoveMember(
		input: RemoveMemberInput,
		actor: ReadActor,
	): Promise<ServiceResult<RemovalPreview>> {
		const denied = requireIdentity<RemovalPreview>(actor, "manage members");
		if (denied) return denied;
		const live = await liveWrite(
			"previewRemoveMember",
			actor,
			input.memberId,
			"",
			(a) => previewRemoveMemberRow(a, input),
			"member",
			null,
		);
		if (live !== undefined) return live;

		const page = this.stubRoster(input.projectId, actor);
		if (!page) return noSuchProject(input.projectId);
		const row = page.members.find((m) => m.id === input.memberId);
		if (!row) return notFound("member", input.memberId);
		return ok({
			memberId: row.id,
			removedFrom: input.stageId ? "stage" : "project",
			tickets: [],
			refundedMinor: 0,
			paidMinor: 0,
			currency: null,
			contestHours: 48,
			blocked: false,
		});
	}

	/**
	 * Every invitation the caller has sent, grouped by project — the Dev Tools Invites window's read.
	 * Development-only on the server, like `decideInvite`, because it exists to feed a forcing control
	 * that must not exist anywhere else.
	 */
	static async sentInvites(actor: ReadActor): Promise<ServiceResult<{ page: SentInvitesPage }>> {
		if (serverEnv().appEnv !== "development") {
			return fail(404, { message: "Not found." });
		}
		const denied = requireIdentity<{ page: SentInvitesPage }>(actor, "see your invitations");
		if (denied) return denied;

		const gate = liveGate(actor);
		if (gate.road === "refused") return gate.result;
		if (gate.road === "live") {
			try {
				return ok({ page: await fetchSentInvitations(gate.actor) });
			} catch (error) {
				liveFailed("sentInvites", error);
				return fail(503, { message: "Your invitations could not be read — please try again." });
			}
		}

		const feed = await this.list(OPEN_OWNED_FEED, actor);
		if (!feed.ok || !feed.data) return fail(feed.status, { message: feed.message });
		const projects: SentInvitesPage["projects"] = [];
		let total = 0;
		for (const row of feed.data.items) {
			const page = this.stubRoster(row.slug, actor);
			if (!page) continue;
			const invites = invitesForScope(page.invites, null);
			total += invites.length;
			projects.push({ id: row.slug, title: row.title, status: row.status, invites });
		}
		return ok({ page: { projects, total } });
	}

	/** The stub roster for a project slug, with every write-store overlay applied, or `null`. */
	private static stubRoster(projectId: string, actor: ReadActor): MemberRosterPage | null {
		const page = findMemberRoster({ projectId }) ?? createdMemberRoster(projectId, actor);
		return page ? overlayMemberRoster(page, actor) : null;
	}

	/** One invitation on the stub roster, located by id, or `null` when the project or row is not there. */
	private static stubInvite(
		projectId: string,
		inviteId: string,
		actor: ReadActor,
	): { page: MemberRosterPage; invite: MemberInvite } | null {
		const page = this.stubRoster(projectId, actor);
		if (!page) return null;
		const invite = page.invites.find((row) => row.id === inviteId);
		return invite ? { page, invite } : null;
	}

	/**
	 * The brief a client's profile-side "Hire" invitation modal opens on — a COMPOSITION of the two
	 * reads the owner already has ({@link setup} for the stages and their prices, {@link members} for
	 * the roster), assembled by the SSOT's `buildHireBrief` so the modal cannot disagree with either
	 * surface about what a stage costs or who is on it. No fourth read of the project exists for it.
	 *
	 * A viewer who is not the client of the engagement gets a 404 from the setup read (it is the
	 * owner's projection), which is the right answer: there is nothing here for them to hire into.
	 *
	 * `handle` names the seller the brief is FOR, so it carries their re-invitation cooldown
	 * (`cooldownUntil`) — from the roster's declined invitations on the stub branch, from ONE
	 * `project_invitations` read on the live one. Absent, the brief carries none.
	 */
	static async hireBrief(
		slug: string,
		actor: ReadActor,
		handle?: string,
	): Promise<ServiceResult<{ brief: HireBrief }>> {
		const denied = requireIdentity<{ brief: HireBrief }>(actor, "invite someone to a project");
		if (denied) return denied;
		const [setupRead, rosterRead] = await Promise.all([
			this.setup(slug, actor),
			this.members({ projectId: slug }, actor),
		]);
		if (!setupRead.ok || !setupRead.data) {
			return fail(setupRead.status, { message: setupRead.message });
		}
		if (!rosterRead.ok || !rosterRead.data) {
			return fail(rosterRead.status, { message: rosterRead.message });
		}
		const setup = setupRead.data.setup;
		if (setup.archivedAt) {
			return fail(409, { message: "This project is archived — nobody can be invited to it." });
		}
		const bare = handle?.replace(/^@+/, "") ?? "";
		const brief = buildHireBrief(
			setup,
			rosterRead.data.page,
			bare ? { handle: bare } : undefined,
		);
		if (bare && brief.cooldownUntil === null) {
			// The live queue is the same rows, but the roster read may have withheld the queue from a
			// non-managing viewer; the dedicated read answers for the inviter regardless.
			const cooldowns = await this.hireCooldowns(bare, actor);
			brief.cooldownUntil = cooldowns.data?.[brief.projectId] ?? null;
		}
		return ok({ brief });
	}

	/**
	 * Every ACTIVE re-invitation cooldown this viewer is under for one seller, keyed by project slug —
	 * the read behind the profile's Add-to-project rows, which disable a locked project and print the
	 * date it reopens. One query on the live branch ({@link fetchDeclinedInvitations}); on the stub
	 * branch the declined invitations in each open project's roster, through the SAME
	 * `activeInviteCooldown` the brief and the write use. A guest has sent nothing and gets `{}`. With
	 * the gate on, a lapsed session is a `401`, and an unreachable database answers `{}` from
	 * {@link fetchDeclinedInvitations}' own degrade (the write re-checks the cooldown in SQL); callers
	 * degrade to no cooldowns. Never the fixture roster's declines.
	 */
	static async hireCooldowns(
		handle: string,
		actor: ReadActor,
	): Promise<ServiceResult<Record<string, string>>> {
		if (!actor.userId) return ok({});
		const bare = handle.replace(/^@+/, "");
		if (!bare) return ok({});
		const nowMs = Date.now();

		const live = await liveRead(
			"hireCooldowns",
			actor,
			"projects.hireCooldowns",
			{ handle: bare },
			(a) => fetchDeclinedInvitations(a, bare),
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			const out: Record<string, string> = {};
			for (const [slug, declines] of Object.entries(live.value ?? {})) {
				const until = activeInviteCooldown(
					declines.map((d) => ({
						status: "declined" as const,
						declinedAt: d.declinedAt,
						handle: bare,
					})),
					bare,
					nowMs,
				);
				if (until) out[slug] = until;
			}
			return ok(out);
		}

		const feed = await this.list(OPEN_OWNED_FEED, actor);
		if (!feed.ok || !feed.data) return fail(feed.status, { message: feed.message });
		const out: Record<string, string> = {};
		for (const row of feed.data.items) {
			const page = findMemberRoster({ projectId: row.slug }) ??
				createdMemberRoster(row.slug, actor);
			if (!page) continue;
			// DISMISSED declines included: a client who acknowledged a refusal still waits out its
			// cooldown, exactly as the live read — which queries the table, not the list — makes them.
			const until = activeInviteCooldown(
				overlayMemberRoster(page, actor, { keepDismissed: true }).invites,
				bare,
				nowMs,
			);
			if (until) out[row.slug] = until;
		}
		return ok(out);
	}

	/**
	 * Invite a seller into a project from their profile — the Hire flow's WRITE.
	 *
	 * Validated against the brief the modal rendered from, through the SAME `hireInvitationRefusal`
	 * the modal used to gate its Send control, so nothing the form let through is refused for a rule
	 * it did not know. One pending invitation is recorded PER SELECTED STAGE (or one whole-project
	 * invitation for a task-priced engagement), because that is the grain `projects.project_invitations`
	 * stores — one row, one stage.
	 *
	 * **Persistence is the per-process store on BOTH sides of the gate, deliberately.** The live table
	 * addresses an invitee by `target_email`, which the inviter cannot resolve for another user under
	 * RLS (`org.user_emails` is own-rows-only), and it carries neither the offered compensation nor the
	 * intro message. Inserting a row that drops two of the three things the client just typed would be
	 * reporting a success the database did not record; the honest path is to keep the whole offer here
	 * until the table can hold it. The invitation still reaches the seller as a message: the intro text
	 * and the offer are what the conversation the two already share is for, and the modal opens it.
	 */
	static async hire(
		input: HireInvitation,
		actor: ReadActor,
	): Promise<ServiceResult<HireSent>> {
		const denied = requireIdentity<HireSent>(actor, "invite someone to a project");
		if (denied) return denied;
		const handle = input.handle.replace(/^@/, "");

		/*
		 * The anti-spam ceiling, checked BEFORE the brief is read: a caller at the limit must not be able
		 * to spend the server's reads finding that out, and PEEKED rather than taken — the send counts
		 * only once it has actually been accepted below, so a refused offer (a wrong stage, a cooldown)
		 * does not eat into the allowance of the corrected one.
		 */
		const owner = writeOwnerOf(actor);
		const ceiling = hireLimiter.peek(owner);
		if (!ceiling.allowed) {
			return fail(429, {
				message: HIRE_RATE_LIMIT_MESSAGE,
				errors: { form: "rate_limited" },
				details: { retryAt: new Date(Date.now() + ceiling.retryAfterMs).toISOString() },
			});
		}

		const briefRead = await this.hireBrief(input.projectId, actor, handle);
		if (!briefRead.ok || !briefRead.data) {
			return fail(briefRead.status, { message: briefRead.message });
		}
		const brief = briefRead.data.brief;
		// The cooldown rides the brief (`cooldownUntil`), so the refusal below names the date it lifts —
		// and carries the exact instant, so a client can show it in the reader's own zone.
		const refusal = hireInvitationRefusal(brief, input);
		if (refusal) {
			return fail(422, {
				message: refusal.message,
				errors: refusal.errors,
				details: refusal.errors.projectId === "cooldown"
					? { reopensAt: brief.cooldownUntil ?? null }
					: undefined,
			});
		}

		/*
		 * The SELLER's own intake, held by the same rule the modal ran.
		 *
		 * A seller who asks three questions before joining a project is owed three answers whether or
		 * not the client's page honoured the marks; the profile read is what the modal rendered from, so
		 * the list checked here is the list the client saw. An unresolvable seller is a 404 rather than
		 * an unchecked invitation — there is nobody to invite.
		 */
		const sellerRead = await ProfileBackendService.overview(`@${handle}`, actor);
		if (!sellerRead.ok || !sellerRead.data) {
			return fail(404, { message: `No profile found for "@${handle}".` });
		}
		const intake = sellerRead.data.profile.hireIntake ?? [];
		let answers = normaliseIntakeAnswers(intake, input.answers);
		const intakeBlock = intakeRefusal(intake, answers);
		if (intakeBlock) {
			return fail(422, {
				message: intakeBlock.message,
				errors: { [`answers.${intakeBlock.fieldId}`]: intakeBlock.code },
			});
		}
		// A file answer must be the buyer's own finished upload (SC13, #639 (1)); its name becomes the file's.
		const filed = await checkIntakeFiles(actor.accessToken, actor.userId, intake, answers);
		if (!filed.ok) {
			return fail(422, {
				message: filed.refusal.message,
				errors: { [`answers.${filed.refusal.fieldId}`]: filed.refusal.code },
			});
		}
		answers = filed.answers;

		const screened = await screenIntro<HireSent>(actor, input.projectId, input.message) ??
			await screenHireAnswers<HireSent>(actor, input.projectId, answers);
		if (screened) return screened;

		// Everything about the offer is acceptable: NOW the send counts against the ceiling. Two
		// checks rather than one `take` up front, so the race a `peek` leaves (a burst that passes the
		// peek together) still resolves to exactly `max` accepted sends.
		const taken = hireLimiter.take(owner);
		if (!taken.allowed) {
			return fail(429, {
				message: HIRE_RATE_LIMIT_MESSAGE,
				errors: { form: "rate_limited" },
				details: { retryAt: new Date(Date.now() + taken.retryAfterMs).toISOString() },
			});
		}

		// The terms as they will be RECORDED — the project's configured rates, or a placeholder on a
		// draft that has none yet. Resolved by the SSOT, never summed here.
		const offer = resolveHireOffer(brief, input);
		const sentMessage = offer.placeholder ? "Assignment staged." : "Invitation sent.";

		// LIVE: one `projects.invite_to_project` call per stage, each committing the row and routing the
		// `stage.invite` notification to the invitee through `comms.fn_notify` — the recipient's channel,
		// quiet-hours, mute and digest preferences are the router's to honour, in one transaction with the
		// row. The RPC re-derives `placeholder` and re-checks the cooldown; a refusal there is the
		// database's own sentence, passed through. A thrown live write is a 502, never a fall-through to
		// the stub (`liveWrite`): an invitation recorded in memory over a database that refused it would
		// be a send that never happened reported as one that did.
		const intro = input.message.trim();
		const live = await liveWrite<HireSent>(
			"hire",
			actor,
			input.projectId,
			sentMessage,
			async (a) => {
				const outcome = await insertInvitations(a, input, offer);
				if (outcome === null) return null;
				if ("refusal" in outcome) return outcome;
				return {
					data: {
						invites: outcome.data.invites,
						total: offer.totalCents ?? 0,
						placeholder: offer.placeholder,
						conversationId: intro
							? await postIntro(outcome.data.targetUserId, intro, outcome.data.projectId, a)
							: null,
					},
				};
			},
		);
		if (live !== undefined) {
			return live.ok ? { ...live, status: 201 } : live;
		}

		const invites = recordStubHireInvites(owner, brief, handle, offer);
		invalidateProjects(actor);
		// The stub twin of the request message: the intro lands in the pair's DM in the viewer's store.
		let conversationId: string | null = null;
		if (intro) {
			const sent = await MessagingBackendService.sendMessage(
				actor,
				threadChatRef(dmConversationId(handle)),
				{
					text: intro,
					delta: null,
					replyToId: null,
					attachmentIds: [],
					linkedFileIds: [],
					audio: null,
				},
			);
			conversationId = sent.ok ? dmConversationId(handle) : null;
		}
		return ok(
			{ invites, total: offer.totalCents ?? 0, placeholder: offer.placeholder, conversationId },
			{ message: sentMessage, status: 201 },
		);
	}

	/**
	 * Invite a member already on the roster onto further stages — `POST /api/projects/members/stage-invite`.
	 * One pending invitation per stage at the stage's configured terms, through the same brief, refusal
	 * rule and `projects.invite_to_project` RPC the profile hire uses; the freelancer accepts or declines
	 * each. No intro message and no seller intake, because the member already joined once.
	 */
	static async inviteMemberToStages(
		input: StageInviteInput,
		actor: ReadActor,
	): Promise<ServiceResult<{ invites: MemberInvite[] }>> {
		const denied = requireIdentity<{ invites: MemberInvite[] }>(actor, "invite someone to a stage");
		if (denied) return denied;
		const handle = input.handle.replace(/^@+/, "");

		const [briefRead, rosterRead] = await Promise.all([
			this.hireBrief(input.projectId, actor, handle),
			this.members({ projectId: input.projectId }, actor),
		]);
		if (!briefRead.ok || !briefRead.data) {
			return fail(briefRead.status, { message: briefRead.message });
		}
		if (!rosterRead.ok || !rosterRead.data) {
			return fail(rosterRead.status, { message: rosterRead.message });
		}
		const brief = briefRead.data.brief;
		const roster = rosterRead.data.page;
		const member = roster.members.find((m) =>
			(m.party.handle ?? "").replace(/^@+/, "").toLowerCase() === handle.toLowerCase()
		);
		const pending = new Set(
			member
				? memberStagePicture(member, roster.stages, roster.invites).pending.map((p) => p.stage.id)
				: [],
		);
		const refusal = stageInviteRefusal(brief, input, pending);
		if (refusal) return fail(422, { message: refusal.message, errors: refusal.errors });

		const hire = stageInviteAsHire(input);
		const offer = resolveHireOffer(brief, hire);
		const sentMessage = input.stageIds.length === 1
			? "Stage invitation sent."
			: "Stage invitations sent.";

		const live = await liveWrite<{ invites: MemberInvite[] }>(
			"inviteMemberToStages",
			actor,
			input.projectId,
			sentMessage,
			async (a) => {
				const outcome = await insertInvitations(a, hire, offer);
				if (outcome === null || "refusal" in outcome) return outcome;
				return { data: { invites: outcome.data.invites } };
			},
		);
		if (live !== undefined) return live.ok ? { ...live, status: 201 } : live;

		const invites = recordStubHireInvites(writeOwnerOf(actor), brief, handle, offer);
		invalidateProjects(actor);
		return ok({ invites }, { message: sentMessage, status: 201 });
	}

	// #region Stage & membership writes
	/**
	 * Append a stage — `POST /api/projects/[id]/stages`, the one write behind "Create stage" on the
	 * Board, the Timeline and the lane's Stages group.
	 *
	 * Live: `projects.create_stage` (owner-only, appended after the last `sort_order`, column defaults,
	 * its General room opened in the same transaction), then the stage is READ BACK through the board
	 * read so the caller receives it exactly as a reload will project it — its minted `stg-…` slug,
	 * status and lock included — rather than a second rendering assembled here.
	 *
	 * Stub: the stage is appended to the stored setup patch, the same store a setup save writes and the
	 * stub board, timeline and lane already fold, so it survives a reload in `dev:mock` too.
	 */
	static async createStage(
		slug: string,
		input: CreateStageInput,
		actor: ReadActor,
	): Promise<ServiceResult<CreatedStage>> {
		const denied = requireIdentity<CreatedStage>(actor, "add a stage");
		if (denied) return denied;
		const message = "Stage created.";

		const live = await liveWrite<MintedStage>(
			"createStage",
			actor,
			slug,
			message,
			(a) => createStageRow(a, slug, input),
		);
		if (live !== undefined) {
			if (!live.ok || !live.data) {
				return fail(live.status, {
					message: live.message,
					errors: live.errors,
					details: live.details,
				});
			}
			const stageId = live.data.stageId;
			const read = await this.createdBoardStage(slug, actor, (s) => s.id === stageId);
			return ok(
				{ stage: read ?? draftStageRef(stageId, input, 0) },
				{ message, status: 201 },
			);
		}

		const owner = writeOwnerOf(actor);
		const base = storedCreatedProject(owner, slug) ?? findProjectSetup(slug);
		if (!base) return noSuchProject(slug);
		const current = overlaySetup(base, actor);
		if (current.archivedAt) {
			return fail(409, { message: "This project is archived — no stage can be added to it." });
		}
		// `create_stage`'s authorship rule (Decision #421): a service's client adds no stage. The setup's
		// `viewerIsClient` is the configuring side, which on a service is its seller (Decision #427).
		if (current.kind === "service" && !current.viewerIsClient) {
			return fail(403, {
				message: SERVICE_STAGE_REFUSAL_MESSAGE,
				errors: { name: "not_permitted" },
			});
		}
		// What the BOARD held before the write, which is what "the new stage" is measured against — a
		// fixture's setup list and its board list are not always the same ids (Decision #139 flag (d)).
		const prior = await this.board({ projectId: slug, channelId: null, view: "stages" }, actor);
		const before = new Set(
			(prior.ok && prior.data ? prior.data.page.stages : current.stages).map((stage) => stage.id),
		);
		const patch: UpdateProject = {
			stages: [
				// Every existing stage by id alone: `setupPatchFrom` keeps each as stored and re-numbers
				// the order, so the new stage lands last without touching anything it did not name.
				...current.stages.map((stage) => ({ id: stage.id })),
				{
					name: input.name,
					description: input.description ? plainTextToHtml(input.description) : "",
					// A personal project carries no money, as `trg_stages_personal_money_guard` rules live.
					unitPriceCents: current.personal ? null : input.unitPriceCents,
				},
			],
		};
		mergeSetupPatch(owner, base, setupPatchFrom(patch, current));
		invalidateProjects(actor);
		const read = await this.createdBoardStage(slug, actor, (s) => !before.has(s.id));
		const stage = read ?? draftStageRef(mintStageId(), input, current.stages.length);
		// The board card prints the plain brief; the stored copy is the setup surface's rich text. The
		// stub's setup store holds no CREATE category, so the answer carries the one this create named.
		return ok(
			{ stage: { ...stage, description: input.description, createCategory: input.createCategory } },
			{ message, status: 201 },
		);
	}

	/** The project board's stage that `match` selects, or `null` when the re-read could not find it. */
	private static async createdBoardStage(
		slug: string,
		actor: ReadActor,
		match: (stage: BoardStageRef) => boolean,
	): Promise<BoardStageRef | null> {
		const read = await this.board({ projectId: slug, channelId: null, view: "stages" }, actor);
		return read.ok && read.data ? read.data.page.stages.find(match) ?? null : null;
	}

	/**
	 * Invite people to the engagement (or one stage of it) — `POST /api/projects/[id]/invites`, the
	 * Members tab's Invite modal.
	 *
	 * Each address is one invitation, sent in order: an `@handle` through `invite_to_project`
	 * (identity-addressed, answered in-app, the 48-day decline cooldown enforced in the database), an
	 * email through `invite_by_email` (kept email-addressed, so the inviter never learns whose account
	 * an address belongs to). Both notify the invitee with `stage.invite` in the same transaction.
	 *
	 * The outbound ceiling is the Hire flow's (`HIRE_RATE_LIMIT`, 10 per sliding 10 minutes, keyed by
	 * the acting identity) — one allowance, whichever surface spends it. Peeked before each address and
	 * taken only once the database accepted it, so a refused address does not cost the next one.
	 *
	 * A refusal on one address does not unsend the others: the answer lists what was issued and what
	 * was refused, each with the database's own sentence. Only when NOTHING was issued is the whole
	 * send a failure, carrying the first refusal's status.
	 */
	static async inviteMember(
		slug: string,
		input: InviteProjectMemberInput,
		actor: ReadActor,
	): Promise<ServiceResult<InvitesSent>> {
		const denied = requireIdentity<InvitesSent>(actor, "invite someone to a project");
		if (denied) return denied;
		const owner = writeOwnerOf(actor);
		const ceiling = hireLimiter.peek(owner);
		if (!ceiling.allowed) return rateLimited(ceiling.retryAfterMs);

		const live = await liveWrite<InvitesSent>(
			"inviteMember",
			actor,
			slug,
			"Invitations sent.",
			async (a) => {
				const target = await resolveInviteTarget(a, slug);
				if (!target) return null;
				const issued: string[] = [];
				const refused: InviteRefusal[] = [];
				let first: WriteRefusal | null = null;
				for (const recipient of input.recipients) {
					const address = recipientAddress(recipient);
					const slot = hireLimiter.peek(owner);
					if (!slot.allowed) {
						first ??= rateLimitRefusal(slot.retryAfterMs);
						refused.push({ address, message: HIRE_RATE_LIMIT_MESSAGE, code: "rate_limited" });
						continue;
					}
					const outcome = await issueInvitation(
						a,
						target,
						address,
						recipient.roleId as AssignableMemberRole,
						input.stageId,
					);
					if ("refusal" in outcome) {
						first ??= outcome.refusal;
						refused.push({
							address,
							message: outcome.refusal.message,
							code: refusalCode(outcome.refusal),
						});
						continue;
					}
					hireLimiter.take(owner);
					issued.push(outcome.data);
				}
				if (issued.length === 0 && first) return { refusal: first };
				return { data: { invites: await readIssuedInvitations(a, target, issued), refused } };
			},
		);
		if (live !== undefined) {
			if (!live.ok || !live.data) return live;
			// An address with no verified account is owed its invitation email (PROJECTS NO1).
			if (input.recipients.some((recipient) => !recipientAddress(recipient).startsWith("@"))) {
				await EmailInvitationService.sendDue();
			}
			return ok(live.data, { message: invitesSentMessage(live.data), status: 201 });
		}

		const page = this.stubRoster(slug, actor);
		if (!page) return noSuchProject(slug);
		const stage = input.stageId ? page.stages.find((s) => s.id === input.stageId) ?? null : null;
		if (input.stageId && !stage) {
			return fail(422, {
				message: "That stage is not part of this project.",
				errors: { stageId: "unknown_stage" },
			});
		}
		// The cooldown counts from a decline whether or not the client dismissed it, as the database does.
		const history = overlayMemberRoster(
			findMemberRoster({ projectId: slug }) ?? createdMemberRoster(slug, actor) ?? page,
			actor,
			{ keepDismissed: true },
		).invites;
		const nowMs = Date.now();
		const base = hireInviteCount(owner, page.projectId);
		const sent: MemberInvite[] = [];
		const refused: InviteRefusal[] = [];
		let first: { status: number; message: string; code: string } | null = null;
		for (const recipient of input.recipients) {
			const address = recipientAddress(recipient);
			const refusal = stubInviteRefusal(page, history, address, input.stageId, nowMs, owner);
			if (refusal) {
				first ??= refusal;
				refused.push({ address, message: refusal.message, code: refusal.code });
				continue;
			}
			hireLimiter.take(owner);
			const handle = address.startsWith("@") ? address : null;
			sent.push({
				// Its own `-sent-` namespace: the fixture corpus mints `{slug}-inv-N` and the Hire flow
				// `{slug}-hire-N`, and an id that collides with either is folded away as already present.
				id: `${page.projectId}-sent-${base + sent.length + 1}`,
				email: address,
				handle,
				role: recipient.roleId as AssignableMemberRole,
				stageId: stage?.id ?? null,
				stageName: stage?.name ?? null,
				invitedBy: "You",
				invitedAt: new Date(nowMs).toISOString(),
				invitedLabel: "Just now",
				status: "pending",
			});
		}
		if (sent.length === 0 && first) {
			return fail(first.status, { message: first.message, errors: { recipients: first.code } });
		}
		appendHireInvites(owner, page.projectId, sent);
		invalidateProjects(actor);
		const data = { invites: sent, refused };
		return ok(data, { message: invitesSentMessage(data), status: 201 });
	}

	/**
	 * The project's invitation queue — `GET /api/projects/[id]/invites`. The roster read's own queue,
	 * so the list a managing viewer sees here and in the Invitations section is one read; a viewer the
	 * roster withholds the queue from gets an empty list rather than a different answer.
	 */
	static async listInvites(
		slug: string,
		actor: ReadActor,
	): Promise<ServiceResult<{ invites: MemberInvite[] }>> {
		const read = await this.members({ projectId: slug }, actor);
		if (!read.ok || !read.data) return fail(read.status, { message: read.message });
		return ok({ invites: read.data.page.invites });
	}

	/**
	 * Change one participant's role — `PATCH /api/projects/[id]/members/[memberId]/role`, the Members
	 * tab's Change role dialog.
	 *
	 * Live: `projects.set_member_role` — review authority (the owner, or a client-business member), the
	 * caller's own row and the owner seat refused, `freelancer` stored as the `assignee` an accepted
	 * invitation writes, and the change audited in `security.audit_logs` in the same transaction. A
	 * role is a permission label only: no seat, ticket or escrow moves (that is `removeMember`).
	 */
	static async updateMemberRole(
		slug: string,
		memberId: string,
		role: AssignableMemberRole,
		actor: ReadActor,
	): Promise<ServiceResult<MemberRoleChanged>> {
		const denied = requireIdentity<MemberRoleChanged>(actor, "change a member's role");
		if (denied) return denied;

		const live = await liveWrite<MemberRoleChanged>(
			"updateMemberRole",
			actor,
			memberId,
			"Role updated.",
			async (a) => {
				const outcome = await setMemberRoleRow(a, slug, memberId, role);
				if (outcome === null || "refusal" in outcome) return outcome;
				return { data: { memberId, role: outcome.data.role, changed: outcome.data.changed } };
			},
			"member",
			slug,
		);
		if (live !== undefined) return live;

		const page = this.stubRoster(slug, actor);
		if (!page) return noSuchProject(slug);
		const row = page.members.find((m) => m.id === memberId);
		if (!row) return notFound("member", memberId);
		if (row.isViewer) {
			return fail(422, {
				message: "You cannot change your own role.",
				errors: { role: "not_allowed" },
			});
		}
		if (row.role === "owner" || row.role === "client") {
			return fail(409, {
				message: "The client side of the engagement has no role to change.",
				errors: { memberId: "client_side" },
			});
		}
		const changed = row.role !== role;
		if (changed) {
			recordRoleChange(writeOwnerOf(actor), page.projectId, memberId, role);
			invalidateProjects(actor);
		}
		return ok({ memberId, role, changed }, { message: "Role updated." });
	}

	/**
	 * Let a delegated project manager compose and edit tickets for the business client, or stop them —
	 * `PATCH /api/projects/[id]/members/[memberId]/tickets`, the Members tab's row action (Decision #294).
	 *
	 * Live: `projects.set_ticket_manager` — review authority and the `hire` capability, a business
	 * client's engagement only, an `admin` / `manager` person seat only, never the caller's own, never on
	 * a closed project; audited in the same transaction. What the grant reaches is the database's rule
	 * (`fn_ticket_immutability_guard`): unclaimed tickets' content, never a hire, a move or a payment.
	 */
	static async updateTicketManager(
		slug: string,
		memberId: string,
		allowed: boolean,
		actor: ReadActor,
	): Promise<ServiceResult<TicketManagerChanged>> {
		const denied = requireIdentity<TicketManagerChanged>(actor, "change who manages tickets");
		if (denied) return denied;

		const message = allowed ? "They can now manage tickets." : "They no longer manage tickets.";
		const live = await liveWrite<TicketManagerChanged>(
			"updateTicketManager",
			actor,
			memberId,
			message,
			async (a) => {
				const outcome = await setTicketManagerRow(a, slug, memberId, allowed);
				if (outcome === null || "refusal" in outcome) return outcome;
				return {
					data: {
						memberId,
						canManageTickets: outcome.data.can_manage_tickets,
						changed: outcome.data.changed,
					},
				};
			},
			"member",
			slug,
		);
		if (live !== undefined) return live;

		// The stub cannot tell a business client from an individual one (no fixture is billed to a
		// business — the Dev Context Switcher's "Paying client" axis is a read-side simulation), so it
		// enforces the seat rules and leaves the business rule to the database.
		const page = this.stubRoster(slug, actor);
		if (!page) return noSuchProject(slug);
		const row = page.members.find((m) => m.id === memberId);
		if (!row) return notFound("member", memberId);
		if (row.isViewer) {
			return fail(422, {
				message: "You cannot change your own ticket permission.",
				errors: { allowed: "not_allowed" },
			});
		}
		if (allowed && !TICKET_MANAGER_ROLES.has(row.role)) {
			return fail(422, {
				message: "Make this member a project admin or manager before letting them manage tickets.",
				errors: { allowed: "not_allowed" },
			});
		}
		const changed = (row.canManageTickets ?? false) !== allowed;
		if (changed) {
			recordTicketManager(writeOwnerOf(actor), page.projectId, memberId, allowed);
			invalidateProjects(actor);
		}
		return ok({ memberId, canManageTickets: allowed, changed }, { message });
	}
	// #endregion

	/**
	 * A freelancer applies to a stage (optionally one of its staffing roles) of a live project —
	 * `POST /api/projects/apply`, the inbound half of the handshake. The application is recorded
	 * `pending` and the owner notified (`application.received`) by `projects.apply_to_project`; a
	 * cover note is then posted as the opening message of the request, in the owner's Requests folder.
	 */
	static async apply(
		input: ApplyToProject,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectApplication>> {
		const denied = requireIdentity<ProjectApplication>(actor, "apply to a project");
		if (denied) return denied;
		// The allowance pre-flight below reads under the caller's token. With the gate on and none,
		// the answer is a 401 here, as {@link liveWrite} would give — not a gate run against nothing.
		if (liveGate(actor).road === "refused") {
			return fail(401, { message: "Your session has expired — sign in again to send this." });
		}
		const note = input.message.trim();

		const gated = await proposalGate<ProjectApplication>(actor, input.teamId, input.projectId);
		if (gated) return gated;
		const screened = await screenIntro<ProjectApplication>(actor, input.projectId, note);
		if (screened) return screened;

		const live = await liveWrite<ProjectApplication>(
			"apply",
			actor,
			input.projectId,
			"Application sent.",
			async (a) => {
				const outcome = await applyLive(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				const row = outcome.data;
				return {
					data: {
						id: row.id,
						projectId: row.projectSlug,
						stageId: row.stageId,
						roleId: row.roleId,
						applicantType: row.applicantType ?? (input.teamId ? "team" : "freelancer"),
						teamId: row.teamId ?? input.teamId,
						status: "pending",
						message: row.message,
						conversationId: note ? await postIntro(row.ownerUserId, note, row.projectId, a) : null,
					},
				};
			},
		);
		if (live !== undefined) return live.ok ? { ...live, status: 201 } : live;

		const project = findProject(input.projectId);
		if (!project) return fail(404, { message: `No project found for "${input.projectId}".` });
		if (hasOpenStubApplication(actor, project.slug, input.stageId, input.roleId)) {
			return fail(409, {
				message: "You already have a pending application here.",
				errors: { stageId: "duplicate" },
			});
		}
		const masked = note ? maskPii(note).masked : null;
		const row = recordStubApplication(
			actor,
			{
				projectId: project.slug,
				stageId: input.stageId,
				roleId: input.roleId,
				teamId: input.teamId,
				message: masked,
			},
			Date.now(),
		);
		// The fixture twin of `trg_meter_application_allowance`: meter it, never refuse it here.
		stubConsumeAllowance(actor, input.teamId);
		return ok(
			{
				id: row.id,
				projectId: project.slug,
				stageId: row.stageId,
				roleId: row.roleId,
				applicantType: input.teamId ? "team" : "freelancer",
				teamId: input.teamId,
				status: "pending",
				message: masked,
				conversationId: null,
			},
			{ message: "Application sent.", status: 201 },
		);
	}

	/**
	 * The applicant takes a pending proposal back (`POST /api/projects/applications/withdraw`) through
	 * `projects.withdraw_application`. The status flip refunds one weekly proposal unit in the same
	 * transaction; the anti-burst buffer token is not returned (an apply → withdraw loop must not be a
	 * way to notify a client without limit).
	 */
	static async withdrawApplication(
		input: WithdrawApplication,
		actor: ReadActor,
	): Promise<ServiceResult<ApplicationWithdrawn>> {
		const denied = requireIdentity<ApplicationWithdrawn>(actor, "withdraw a proposal");
		if (denied) return denied;
		const message = "Proposal withdrawn — 1 proposal returned to this week's allowance.";

		const live = await liveWrite<ApplicationWithdrawn>(
			"withdrawApplication",
			actor,
			input.applicationId,
			message,
			async (a) => {
				const outcome = await withdrawApplicationLive(a, input.applicationId);
				if (outcome && !("refusal" in outcome)) {
					await touchProjectsOf(projectsDb(a), { applicationIds: [input.applicationId] });
				}
				return outcome;
			},
			"application",
		);
		if (live !== undefined) return live;

		const row = withdrawStubApplication(actor, input.applicationId);
		if (row === null) return notFound("application", input.applicationId);
		if (row === "not_pending") {
			return fail(409, {
				message: "Only a pending application can be withdrawn.",
				errors: { applicationId: "answered" },
			});
		}
		stubRefundAllowance(actor, row.teamId);
		return ok({ id: row.id, status: "withdrawn", refunded: 1 }, { message });
	}

	/**
	 * The proposals the viewer has sent — and those filed for a team they belong to — newest first
	 * (`GET /api/projects/applications/mine`), optionally narrowed to one project and to one team: the
	 * listing page asks it "have I applied here?", `/projects` lists them all, and a team console's
	 * Proposals view lists the team's. Never cached: a withdrawal must show on the next read.
	 */
	static async sentApplications(
		query: SentApplicationsQuery,
		actor: ReadActor,
	): Promise<ServiceResult<SentApplication[]>> {
		const denied = requireIdentity<SentApplication[]>(actor, "see your proposals");
		if (denied) return denied;

		if (isProjectsBackendLive()) {
			if (!canReadLive(actor)) {
				return fail(401, {
					message: "Your session has expired — sign in again to see your proposals.",
				});
			}
			try {
				return ok(
					await listMyApplicationsLive(actor, query.project ?? null, query.team ?? null),
				);
			} catch (error) {
				liveFailed("sentApplications", error);
				return fail(503, { message: "We couldn't load your proposals just now." });
			}
		}
		const closed = refuseFixtures("projects");
		if (closed) return closed;

		const stubRows = listStubApplications(actor, query.project, query.team);
		return ok(stubRows.map((row): SentApplication => {
			const status = stubApplicationStatus(row.id);
			return {
				id: row.id,
				status,
				applicantType: row.teamId ? "team" : "freelancer",
				teamId: row.teamId,
				teamName: null,
				canWithdraw: status === "pending",
				projectSlug: row.projectId,
				projectTitle: findProject(row.projectId)?.title ?? row.projectId,
				stageSlug: row.stageId,
				stageName: null,
				roleTitle: null,
				createdAt: row.createdAt,
			};
		}));
	}

	/**
	 * The invitee answers a request: every invitation named is accepted or declined through
	 * `projects.respond_to_project_invitation` (`POST /api/projects/invites/respond`). A multi-stage
	 * hire is one request to the person receiving it, so the drawer answers its invitations together;
	 * they are answered in sequence and the first refusal stops the rest, reported as such.
	 */
	static async respondToInvitations(
		input: RespondToInvitation,
		actor: ReadActor,
	): Promise<ServiceResult<InvitationAnswered>> {
		const denied = requireIdentity<InvitationAnswered>(actor, "answer an invitation");
		if (denied) return denied;
		const verb = input.accept ? "accepted" : "declined";

		const live = await liveWrite<InvitationAnswered>(
			"respondToInvitations",
			actor,
			input.invitationIds[0],
			input.accept ? "Request accepted." : "Request declined.",
			async (a) => {
				const answered: InvitationAnswered["answered"] = [];
				for (const id of input.invitationIds) {
					const outcome = await respondLive(a, id, input.accept);
					if (outcome === null || "refusal" in outcome) {
						if (answered.length === 0) return outcome;
						break;
					}
					answered.push(outcome.data);
				}
				await touchProjectsOf(projectsDb(a), { invitationIds: answered.map((x) => x.id) });
				return { data: { answered } };
			},
			"invitation",
		);
		if (live !== undefined) return live;

		for (const id of input.invitationIds) recordRequestDecision(id, verb);
		return ok(
			{ answered: input.invitationIds.map((id) => ({ id, status: verb })) },
			{ message: input.accept ? "Request accepted." : "Request declined." },
		);
	}

	/**
	 * The client confirms an applicant's seat (`POST /api/projects/applications/accept`) through
	 * `projects.assign_from_application` — conflict-guarded against double-booking, and the applicant
	 * is told with `application.accepted`. The answer names where the seat is funded.
	 */
	static async acceptApplication(
		input: AcceptApplication,
		actor: ReadActor,
	): Promise<ServiceResult<ApplicationAccepted>> {
		const denied = requireIdentity<ApplicationAccepted>(actor, "confirm a seat");
		if (denied) return denied;
		const done: ApplicationAccepted = {
			id: input.applicationId,
			status: "accepted",
			fundHref: "/wallet#upcoming",
		};

		const live = await liveWrite<ApplicationAccepted>(
			"acceptApplication",
			actor,
			input.applicationId,
			"Seat confirmed.",
			async (a) => {
				const outcome = await acceptApplicationLive(a, input.applicationId);
				if (outcome === null || "refusal" in outcome) return outcome;
				await touchProjectsOf(projectsDb(a), { applicationIds: [input.applicationId] });
				return { data: done };
			},
			"application",
		);
		if (live !== undefined) return live;

		// A fixture request seats its applicant on the stub roster, as `assign_from_application` enrols
		// them as a participant on the live one; any other id is a request the drawer answered.
		const fixture = findFixtureRequest(input.applicationId) ??
			findStubLinkRequest(input.applicationId);
		if (fixture && requestDecisionOf(input.applicationId) === null) {
			recordApplicationSeat(
				writeOwnerOf(actor),
				fixture.projectId,
				stubSeatFromRequest(fixture.projectId, fixture.request, Date.now()),
			);
		}
		recordRequestDecision(input.applicationId, "accepted");
		return ok(done, { message: "Seat confirmed." });
	}

	/**
	 * The client declines an applicant (`POST /api/projects/applications/reject`) through
	 * `projects.reject_application` — the application becomes `rejected` and the applicant is told
	 * with `application.declined`. Nothing else moves: no seat was taken, so nothing is released.
	 */
	static async rejectApplication(
		input: RejectApplication,
		actor: ReadActor,
	): Promise<ServiceResult<ApplicationRejected>> {
		const denied = requireIdentity<ApplicationRejected>(actor, "decline an applicant");
		if (denied) return denied;
		const done: ApplicationRejected = { id: input.applicationId, status: "rejected" };

		const live = await liveWrite<ApplicationRejected>(
			"rejectApplication",
			actor,
			input.applicationId,
			"Application declined.",
			async (a) => {
				const outcome = await rejectApplicationLive(a, input.applicationId);
				if (outcome === null || "refusal" in outcome) return outcome;
				await touchProjectsOf(projectsDb(a), { applicationIds: [input.applicationId] });
				return { data: done };
			},
			"application",
		);
		if (live !== undefined) return live;

		if (requestDecisionOf(input.applicationId) !== null) {
			return fail(409, {
				message: "This application has already been answered.",
				errors: { applicationId: "answered" },
			});
		}
		recordRequestDecision(input.applicationId, "declined");
		return ok(done, { message: "Application declined." });
	}

	/**
	 * The owner's editable configuration for one engagement, plus its derived setup ladder — the
	 * Details half of `/projects/[projectId]` and the progress bar in its header band.
	 *
	 * `steps`, `completeness` and `previewReady` are computed by `reconcileSetup` on both sides of
	 * the gate, so the bar the owner reads and the gate that unlocks Preview can never disagree about
	 * the same project. They are never accepted from a client (root CLAUDE.md §6).
	 */
	static async setup(
		slug: string,
		actor: ReadActor,
		/**
		 * A DEV-ONLY onboarding simulation from the Context Switcher — the raw `sim` query value, or
		 * absent. An unrecognised value is treated as no simulation.
		 *
		 * Deliberately not applied to the live branch below. It decides what a client may still edit,
		 * and a switch on somebody's own machine must not be able to tell a real database that a real
		 * freelancer does or does not exist. `effectiveOnboardingSim` discards it outside development
		 * as a second line, so a stray query param on a deployed instance changes nothing.
		 */
		sim?: string | null,
	): Promise<ServiceResult<{ setup: ProjectSetup }>> {
		const live = await liveRead(
			"setup",
			actor,
			"projects.setup",
			{ slug },
			(a) => fetchProjectSetup(a, slug),
			slug,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) return noSuchProject(slug);
			return ok({ setup: live.value });
		}
		// A project this viewer minted through the stub create has no fixture underneath it, so it is
		// resolved before the corpus is consulted. Without this branch the Quick-Init modal navigates to
		// a real id and lands on a 404 — a create that reported success and produced nothing openable.
		const simulate = effectiveOnboardingSim(sim);
		const created = storedCreatedProject(writeOwnerOf(actor), slug);
		if (created) {
			return ok({ setup: applyOnboardingSim(overlaySetup(created, actor), simulate) });
		}

		const setup = findProjectSetup(slug);
		if (!setup) return noSuchProject(slug);
		return ok({ setup: applyOnboardingSim(overlaySetup(setup, actor), simulate) });
	}

	/**
	 * The member dashboard for one engagement — the half of `/projects/[projectId]` a viewer who is
	 * not the client sees: the hero, recent updates, channel quick-entries, their own assignments and
	 * their own money position.
	 *
	 * The finance block is VIEWER-PERTINENT and server-computed. It answers what this person is owed
	 * on this project and never what the project is worth, and every figure arrives as a `MoneyView`
	 * so the client renders a string rather than totalling anything itself.
	 */
	static async overview(
		slug: string,
		actor: ReadActor,
	): Promise<ServiceResult<{ overview: ProjectOverview }>> {
		const live = await liveRead(
			"overview",
			actor,
			"projects.overview",
			{ slug },
			(a) => fetchProjectOverview(a, slug),
			slug,
		);
		if (live.road === "refused") return live.result;
		if (live.road === "live") {
			if (!live.value) return noSuchProject(slug);
			return ok({ overview: live.value });
		}
		const found = findProjectOverview(slug);
		if (!found) return noSuchProject(slug);
		// Every identifier the project answers to, because an archive recorded through one address must
		// hide it through the other — otherwise a soft-deleted project stays openable on half its links.
		if (isStoredArchived(actor, found.id, found.slug, slug)) return noSuchProject(slug);
		return ok({ overview: overlayOverview(found, slug, actor) });
	}

	/**
	 * The engagement's Overview — `/projects/[slug]` for the owner and every participant (Decision
	 * #144): the base {@link overview} plus "Needs you", the stage run and the people.
	 *
	 * COMPOSED from reads this service already answers on both branches rather than queried afresh:
	 * the overview, the board (the run, every ticket's state, the claimable tickets), the roster (people
	 * and open applications), the setup (the brief for everyone; prices for the owner alone) and, for a
	 * participant, their own submissions. The composition is
	 * the pure `composeWorkspace`, so the live path and the stub path cannot disagree about what a
	 * "submission waiting for review" or a "stage that needs a price" is.
	 *
	 * The base read is the gate: its miss is this read's miss. Every other source degrades on its own —
	 * a board or roster that fails arrives as `null`, and that part of the page reads as unknown rather
	 * than as a confident zero. Kept separate from {@link overview} so a link preview and
	 * `/api/projects/overview`, which need the hero alone, do not pay for three more reads.
	 */
	static async workspace(
		slug: string,
		actor: ReadActor,
		viewer: WorkspaceViewer,
	): Promise<ServiceResult<{ workspace: ProjectWorkspace }>> {
		const base = await ProjectBackendService.overview(slug, actor);
		if (!base.ok || !base.data) {
			return fail(base.status || 404, {
				message: base.message ?? `No project found for "${slug}".`,
			});
		}

		// The setup is read for every viewer because the brief is composed from it; the composition reads
		// its prices for the owner only. A participant's own submissions feed their work signals.
		const [board, roster, setup, submissions] = await Promise.all([
			ProjectBackendService.board({ projectId: slug }, actor),
			ProjectBackendService.members({ projectId: slug }, actor),
			ProjectBackendService.setup(slug, actor),
			viewer === "participant"
				? ProjectBackendService.submissions({ projectId: slug, asFreelancer: true }, actor)
				: Promise.resolve(null),
		]);

		return ok({
			workspace: composeWorkspace(base.data.overview, {
				viewer,
				board: board.ok && board.data ? board.data.page : null,
				roster: roster.ok && roster.data ? roster.data.page : null,
				setup: setup.ok && setup.data ? setup.data.setup : null,
				submissions: submissions && submissions.ok && submissions.data ? submissions.data.page : null,
			}),
		});
	}

	/**
	 * Save the setup form — the PUT/PATCH behind the Details surface.
	 *
	 * Returns the RE-DERIVED configuration rather than echoing the payload, because the ladder and
	 * the percentage are functions of what is now stored: echoing would report a completeness the
	 * project does not have, and the footer's dirty state is measured against this response
	 * (Decision #61), so an echo would also leave the form permanently dirty after a successful save.
	 */
	static async updateProject(
		slug: string,
		input: UpdateProject,
		actor: ReadActor,
		/**
		 * Whether this is a FULL replace (`PUT`) rather than a merge (`PATCH`).
		 *
		 * It decides one thing and it is the destructive one: whether a stage or role the payload does
		 * not mention is DELETED. A PATCH sends the section that changed, so treating an absent stage
		 * as a removal turns a title-only save into a pipeline wipe — and deleting a stage releases its
		 * escrow. Only a caller who said "here is the whole resource" gets that.
		 */
		replace = false,
		/**
		 * The same DEV-ONLY simulation the read takes, and it has to be here or the two halves
		 * disagree: the form would draw a lock the write then allowed, or refuse a field the form left
		 * open. Ignored on the live branch and outside development, exactly as on the read.
		 */
		sim?: string | null,
	): Promise<ServiceResult<{ setup: ProjectSetup }>> {
		const denied = requireIdentity<{ setup: ProjectSetup }>(actor, "edit this project");
		if (denied) return denied;
		// A save that names no version cannot be told from one made from a stale copy (ST1).
		if (!input.expectedUpdatedAt) {
			return fail(428, {
				message: "This page is out of date. Reload it, then make your change again.",
				errors: { form: "version_required" },
			});
		}
		const expected = input.expectedUpdatedAt;

		const live = await liveWrite<{ setup: ProjectSetup }>(
			"updateProject",
			actor,
			slug,
			"Project saved.",
			async (a) => {
				const outcome = await applyProjectUpdate(a, slug, input, replace);
				if (outcome === null || "refusal" in outcome) return outcome;
				return { data: { setup: outcome.data } };
			},
		);
		if (live?.ok && live.data) {
			invalidateCatalog();
			reembedInBackground([live.data.setup.slug], "a project save");
		}
		if (live) return live;

		const owner = writeOwnerOf(actor);
		// A stub-created draft has no fixture underneath it, so it is resolved first — without this the
		// Quick-Init draft the owner just landed on would refuse its own first save with a 404.
		const base = storedCreatedProject(owner, slug) ?? findProjectSetup(slug);
		if (!base) return noSuchProject(slug);
		// The CURRENT stored configuration — the fixture plus every edit this process has accumulated —
		// not the bare fixture. It is what `setupPatchFrom` diffs against, and it is what the locks must
		// be judged against too: a rule evaluated on a stale base would freeze a price the owner had
		// already legitimately changed a moment earlier.
		// Simulated the same way the read simulated it, so the locks the form is drawing and the locks
		// this guard applies are computed from one projection rather than two.
		const simulate = effectiveOnboardingSim(sim);
		const current = applyOnboardingSim(overlaySetup(base, actor), simulate);
		// The same guard the live path runs, on the same rule, from the same module. A second
		// implementation here would let the two paths disagree about what is frozen — and since this is
		// the path that runs with the backend gate off, the disagreement would be the default.
		if (touchesLockableFields(input)) {
			const locked = onboardingLockRefusal(input, lockStateOf(current));
			if (locked) {
				return fail(locked.status, { message: locked.message, errors: locked.errors });
			}
		}
		// The live path's version op, at the same point: after the locks, before anything is stored.
		if (isStaleSetupWrite(expected, current.updatedAt)) {
			return refused(staleSetupRefusal(current.updatedAt));
		}
		// The live path's contract guard (Decision #671): a custom contract publishes only with its PDF.
		if (input.status === "active" && current.status === "draft") {
			const blocker = contractPublishBlocker({ ...current.rules, ...(input.rules ?? {}) });
			if (blocker) return fail(422, { message: blocker, errors: { contract: "contract_missing" } });
		}
		// Keyed by the project's own identity rather than by the routed segment: the same project reached
		// through its slug and through its uuid must accumulate ONE set of edits, not two. The version
		// moves on with every save, and strictly, so two saves in one millisecond are two versions.
		let merged = mergeSetupPatch(owner, base, {
			...setupPatchFrom(input, current),
			updatedAt: new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString(),
		});
		// The live path's `sanitize_single_room_topology`, for the stub: a Task keeps its root stage
		// only. The stub has no messages, files or money, so nothing here would ever be archived — the
		// stages a previous shape left behind are simply dropped from the stored configuration.
		const next = reconcileSetup(base, merged);
		if (isTaskProject(next.format, next.structure) && next.stages.length > 1) {
			const root = [...next.stages].sort((a, b) => a.order - b.order)[0];
			merged = mergeSetupPatch(owner, base, { stages: [root] });
		}
		invalidateProjects(actor);
		// The response is simulated too, and it has to be: the form adopts what comes back as its new
		// clean baseline, so an unsimulated response would silently drop the simulation on the first
		// save and flip every lock back mid-session — with nothing to say why.
		return ok(
			{ setup: applyOnboardingSim(reconcileSetup(base, merged), simulate) },
			{ message: "Project saved." },
		);
	}

	/**
	 * Remove one saved stage from the setup form — `DELETE /api/projects/:id/stages/:stageId`
	 * (PROJECTS ST2).
	 *
	 * Live: `projects.delete_stage` hard-deletes a stage nobody claimed, funded or submitted against and
	 * refuses any other 409 before anything moves (Decision #338 P2 (b)). Stub: the same refusal, read
	 * from the stage's own `removable` flag — the one the form drew — and the stage dropped from the
	 * stored configuration as the door drops it, siblings that waited for it freed. Answers with the
	 * stage's slug; a later PATCH that omits the stage is then simply true.
	 */
	static async deleteStage(
		input: DeleteStage,
		actor: ReadActor,
		/** The DEV-ONLY simulation the setup read took, so the stub refuses what the form drew locked. */
		sim?: string | null,
	): Promise<ServiceResult<DeleteStageResult>> {
		const denied = requireIdentity<DeleteStageResult>(actor, "remove a stage");
		if (denied) return denied;
		const messageOf = (r: DeleteStageResult) =>
			r.outcome === "archived"
				? "Stage archived. Its tickets are settled and its history is kept."
				: "Stage removed.";

		const live = await liveWrite<DeleteStageResult>(
			"deleteStage",
			actor,
			input.projectId,
			messageOf,
			(a) => deleteSetupStage(a, input.projectId, input.stageId),
		);
		if (live) return live;

		const owner = writeOwnerOf(actor);
		const base = storedCreatedProject(owner, input.projectId) ?? findProjectSetup(input.projectId);
		if (!base) return noSuchProject(input.projectId);
		const stored = overlaySetup(base, actor);
		const stage = applyOnboardingSim(stored, effectiveOnboardingSim(sim)).stages
			.find((s) => s.slug === input.stageId);
		if (!stage) return fail(404, { message: "This project has no such stage." });
		if (!stored.viewerIsClient) {
			return fail(403, { message: "Only the side that configures this project may delete a stage." });
		}
		// A touched stage is archived rather than deleted (PM-WP4b); either way it leaves the setup. The
		// stub carries no escrow ledger, so an archive reports no figures.
		mergeSetupPatch(owner, base, {
			stages: stored.stages.filter((s) => s.id !== stage.id).map((s, order) => ({
				...s,
				order,
				startsWithId: s.startsWithId === stage.id ? null : s.startsWithId,
			})),
		});
		invalidateProjects(actor);
		const result: DeleteStageResult = {
			stageId: input.stageId,
			outcome: stage.removable ? "deleted" : "archived",
			ticketsClosed: 0,
			refundedMinor: 0,
			paidMinor: 0,
			currency: null,
		};
		return ok(result, { message: messageOf(result) });
	}

	/**
	 * Archive an engagement — the DELETE, which is a soft archive and never a row removal
	 * (root CLAUDE.md §5).
	 *
	 * Idempotent: archiving an already-archived project returns the ORIGINAL instant rather than
	 * restamping it, so a double-press or a retry after an unseen timeout cannot rewrite when the
	 * decision was taken.
	 */
	static async archiveProject(
		slug: string,
		input: ArchiveProject,
		actor: ReadActor,
	): Promise<ServiceResult<{ slug: string; archivedAt: string }>> {
		type Archived = { slug: string; archivedAt: string };
		const denied = requireIdentity<Archived>(actor, "archive this project");
		if (denied) return denied;

		const live = await liveWrite<Archived>(
			"archiveProject",
			actor,
			slug,
			"Project archived.",
			(a) => archiveProjectRow(a, slug, input),
		);
		if (live?.ok) invalidateCatalog();
		if (live) return live;

		const owner = writeOwnerOf(actor);
		const target = storedCreatedProject(owner, slug) ?? findProjectSetup(slug);
		if (!target) return noSuchProject(slug);
		const archivedAt = recordProjectArchive(owner, target, new Date().toISOString());
		invalidateProjects(actor);
		return ok({ slug: target.slug, archivedAt }, { message: "Project archived." });
	}

	/**
	 * Create or update one ticket, and return the card the board renders.
	 *
	 * The returned `id` is always SERVER-minted. The composer sends its own optimistic id so the
	 * answer can be reconciled against the card it spliced in, and echoing that id back would leave
	 * the board holding a key no later write could address.
	 *
	 * Two of `projects.tickets`' eleven triggers are mirrored here so the stub refuses exactly what
	 * the database refuses. A rule enforced on only one side of the gate is a rule whose violations
	 * appear the day the gate flips, in a save that was working the day before.
	 *
	 * The description and every stage brief are HTML the other party reads, so both paths store them
	 * only as `sanitizeRichText` rebuilt them.
	 */
	static async commitTicket(
		raw: CommitTicket,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const input: CommitTicket = {
			...raw,
			description: sanitizeRichText(raw.description),
			stages: raw.stages.map((s) => ({ ...s, brief: sanitizeRichText(s.brief) })),
		};
		const denied = requireIdentity<{ card: BoardCard }>(actor, "save a ticket");
		if (denied) return denied;

		const live = await liveWrite<{ card: BoardCard }>(
			"commitTicket",
			actor,
			input.projectId,
			"Ticket saved.",
			async (a) => {
				const outcome = await commitTicketRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				// Evicted the moment the row lands, not after the read-back. The ticket exists from here
				// on whatever happens next, so a re-read that fails must still leave the cache holding
				// nothing rather than the board as it was before the ticket was created.
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === outcome.data);
				// The board is re-read rather than a second card assembled here: composing one needs the
				// ticket's history, submissions, attachments and money trail, and a second assembler is a
				// second answer to what a ticket costs.
				if (!card) return { refusal: { status: 502, message: "Ticket saved but not readable." } };
				return { data: { card } };
			},
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const page = overlayBoardPage(board, actor);
		// Overlaid, like its sibling reads. The base fixture has `allowDeadlineBonuses: false`, so
		// reading it raw meant an owner could turn deadline bonuses on, see the toggle stay on, and have
		// every due date refused anyway — the write they had just made was invisible to the check.
		const base = findProjectSetup(input.projectId);
		const setup = base ? overlaySetup(base, actor) : null;

		// `fn_enforce_ticket_due_date` RAISES when a due date is set on a project that has not agreed
		// to deadline bonus terms — the ticket's own, or the latest of its stages'. Refusing with the
		// reason is the difference between a form the owner can correct and a save that aborts with
		// nothing to act on.
		if ((ticketDueFromStages(input.stages) ?? input.dueDate) && setup && !setup.rules.allowDeadlineBonuses) {
			return fail(422, {
				message: "Turn on deadline bonuses for this project before setting a ticket due date.",
				errors: { dueDate: "deadline_bonuses_disabled" },
			});
		}
		// `fn_enforce_ticket_checkout_desc` RAISES on entering `claimed`/`in_progress` with an empty
		// description — the purchasing gate (PRODUCT_SPEC §Creation & Purchasing Gate), enforced in the
		// database as well as in the composer.
		const claiming = isWorkLockedStatus(input.status);
		if (claiming && input.description.trim().length === 0) {
			return fail(422, {
				message: "Describe the work before it can be claimed.",
				errors: { description: "description_required" },
			});
		}

		const owner = writeOwnerOf(actor);
		const existing = storedTicketCard(owner, input.projectId, input.clientId) ??
			page.cards.find((card) => card.id === input.clientId);
		// The terms lock (Decision #291): once anyone holds the ticket its title, brief and stages are
		// frozen, as the database's content guard freezes them.
		if (existing && ticketTermsLocked(existing)) {
			const stageIds = (refs: readonly { stageId: string }[]) =>
				refs.map((ref) => ref.stageId).join("|");
			const changed = input.title !== existing.title ||
				input.description.trim() !== (existing.description ?? "").trim() ||
				stageIds(input.stages) !== stageIds(existing.stages);
			if (changed) {
				return fail(403, {
					message:
						"This ticket has been claimed by a freelancer; its content is locked to the client.",
					errors: { title: "not_permitted" },
				});
			}
		}
		// A new ticket is inserted in `backlog` and then moved, exactly as the live path does.
		const unfunded = needsFunding<{ card: BoardCard }>(
			existing?.status ?? "backlog",
			input.status,
			existing?.escrowHeld ?? false,
		);
		if (unfunded) return unfunded;
		const unclaimed = unclaimedWork<{ card: BoardCard }>(
			existing?.status ?? "backlog",
			input.status,
			existing?.claimed ?? false,
			existing?.personal ?? false,
		);
		if (unclaimed) return unclaimed;
		const id = existing?.id ?? mintTicketId();
		const card = buildStubCard(input, page.stages, existing, id, Date.now());
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message: "Ticket saved." });
	}

	/**
	 * Move one ticket between board columns.
	 *
	 * The live path goes through `projects.move_ticket` and NEVER a status column write, because
	 * `trg_ticket_escrow_sync` fires on one: a plain `UPDATE ... SET status = 'completed'` releases
	 * escrow to the freelancer. Status is a money-moving column, and `move_ticket` is where the
	 * delivery-authority check and the audit row live.
	 *
	 * The stub moves the card and moves no money. Nothing here may flip `escrowHeld` or write a
	 * payment line, because a ledger with no transaction behind it is worse than no ledger.
	 */
	static async moveTicket(
		input: MoveTicket,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "move a ticket");
		if (denied) return denied;

		const live = await liveWrite<{ card: BoardCard }>(
			"moveTicket",
			actor,
			input.ticketId,
			"Ticket moved.",
			async (a) => {
				const outcome = await moveTicketRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				// The move has committed — and it may have released escrow through
				// `trg_ticket_escrow_sync`. Evict before the read-back so a failed re-read cannot leave a
				// board cached in the column the ticket has already left.
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === outcome.data);
				if (!card) return { refusal: { status: 502, message: "Ticket moved but not readable." } };
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const current = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!current) return fail(404, { message: "That ticket is no longer on this board." });
		// `move_ticket`'s optimistic check: a move made against a reading someone has since changed.
		if (
			input.expectedUpdatedAt &&
			Date.parse(input.expectedUpdatedAt) !== Date.parse(current.updatedAt)
		) {
			return fail(409, { message: STALE_MOVE_MESSAGE, errors: { ticket: "stale" } });
		}
		// `projects.fn_assert_ticket_move`'s rule, through its pure mirror (PM-WP6; stub parity).
		const moveRefusal = ticketMoveRefusal({
			viewer: {
				...stubMoveAuthority(page.viewerIsClient),
				isAssignee: !page.viewerIsClient && current.assignee !== null,
			},
			ticket: { assigned: current.assignee !== null, status: current.status },
			move: { toStatus: input.status, stageChange: input.stageId !== current.stageId },
		});
		if (moveRefusal) {
			return fail(403, { message: moveRefusal, errors: { status: "not_permitted" } });
		}
		const unfunded = needsFunding<{ card: BoardCard }>(current.status, input.status, current.escrowHeld);
		if (unfunded) return unfunded;
		const unclaimed = unclaimedWork<{ card: BoardCard }>(
			current.status,
			input.status,
			current.claimed,
			current.personal ?? false,
		);
		if (unclaimed) return unclaimed;
		// `move_ticket`'s New lane (Decision #421): claimed work keeps its stage.
		const leavesStage = input.status === "backlog" && input.stageId === null &&
			current.stageId !== null;
		if (leavesStage && !ticketLeavesStage(current)) {
			return fail(422, {
				message: NEW_LANE_REFUSAL_MESSAGE,
				errors: { status: "not_allowed" },
			});
		}
		// `move_ticket`'s stage list (Decision #428): a ticket enters only the stages it lists.
		if (input.stageId !== null && !ticketIncludesStage(current, input.stageId)) {
			return fail(422, {
				message: STAGE_NOT_INCLUDED_MESSAGE,
				errors: { stageId: "not_allowed" },
			});
		}

		const card = movedStubCard(current, input, Date.now(), page.viewerIsClient);
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message: "Ticket moved." });
	}

	/**
	 * A freelancer self-claims one `open_pull` ticket.
	 *
	 * The live path is `projects.claim_ticket` in the caller's JWT and never `move_ticket`: only the
	 * claim sets an assignee, which is what lets `trg_ticket_escrow_sync` hold (or bind a prepaid)
	 * escrow. Capacity, payout readiness and the hold are the database's; {@link claimRefusal} words
	 * each refusal. The stub mirrors the board-visible rules and moves no money.
	 */
	static async claimTicket(
		input: ClaimTicket,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "claim a ticket");
		if (denied) return denied;
		// An estimate must fall after the claim (#597 (B)): refused alike live and in the stub.
		if (claimEstimateRefusal(input.estimatedDeliveryAt, Date.now())) {
			return refused(CLAIM_REFUSAL.estimateTooEarly);
		}

		const live = await liveWrite<{ card: BoardCard }>(
			"claimTicket",
			actor,
			input.ticketId,
			"Ticket claimed — it's yours.",
			async (a) => {
				const outcome = await claimTicketRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === outcome.data);
				if (!card) return { refusal: { status: 502, message: "Ticket claimed but not readable." } };
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const current = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!current) return fail(404, { message: "That ticket is no longer on this board." });
		if (current.claimed) return refused(CLAIM_REFUSAL.alreadyClaimed);
		if (!current.hasDescription) return refused(CLAIM_REFUSAL.undescribed);
		const stage = page.stages.find((s) => s.id === current.stageId);
		const accepting = stage?.assignmentMode === "manual" && current.pinnedToViewer;
		if (stage && stage.assignmentMode !== "open_pull" && !accepting) {
			return refused(CLAIM_REFUSAL.notOpenPull);
		}
		if (!current.escrowHeld && current.funding?.state !== "funded") {
			return refused(CLAIM_REFUSAL.needsFunding);
		}
		// What `claim_ticket` refuses beyond the cases worded above: not Ready, unstaged or personal.
		if (!isSelfClaimable(current, stage)) return refused(CLAIM_REFUSAL.notOpen);

		const card = {
			...claimedStubCard(current, { name: "You", avatar: null, handle: null }, Date.now()),
			estimatedDeliveryAt: input.estimatedDeliveryAt ?? null,
		};
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message: "Ticket claimed — it's yours." });
	}

	// #region Manual assignment (Decision #547)

	/**
	 * Route one stage by open pull or by hand (`projects.set_stage_assignment_mode`, review authority
	 * and `hire`). Leaving Manual clears the stage's pins. The stub mirrors the board's `canPin`.
	 */
	static async setStageAssignmentMode(
		input: SetStageAssignmentMode,
		actor: ReadActor,
	): Promise<ServiceResult<{ stageId: string; mode: SetStageAssignmentMode["mode"] }>> {
		type Out = { stageId: string; mode: SetStageAssignmentMode["mode"] };
		const denied = requireIdentity<Out>(actor, "route a stage");
		if (denied) return denied;
		const message = input.mode === "manual"
			? "Tickets here are now assigned by the client."
			: "Freelancers on this stage can claim its tickets again.";

		const live = await liveWrite<Out>(
			"setStageAssignmentMode",
			actor,
			input.stageId,
			message,
			async (a) => {
				const outcome = await setStageAssignmentModeRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				return { data: { stageId: input.stageId, mode: input.mode } };
			},
			"stage",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const page = overlayBoardPage(board, actor);
		if (!page.canPin) return refused(PIN_REFUSAL.notPermitted);
		if (!page.stages.some((s) => s.id === input.stageId)) {
			return notFound<Out>("stage", input.stageId);
		}
		recordStageMode(writeOwnerOf(actor), input.projectId, input.stageId, input.mode);
		invalidateProjects(actor);
		return ok({ stageId: input.stageId, mode: input.mode }, { message });
	}

	/**
	 * Pin one ticket on a manual stage to a live-seat holder (`projects.assign_ticket_manual`). The pin
	 * holds nothing: the freelancer accepts by claiming it, or declines. The stub refuses what the door
	 * refuses in its words ({@link PIN_REFUSAL}), from the same {@link isPinnable} and seat list.
	 */
	static async assignTicket(
		input: AssignTicket,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "assign a ticket");
		if (denied) return denied;

		const live = await liveWrite<{ card: BoardCard }>(
			"assignTicket",
			actor,
			input.ticketId,
			(d) => `Assigned to ${d.card.pinnedTo?.name ?? "them"}. They'll accept it to start.`,
			async (a) => {
				const outcome = await assignTicketRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === outcome.data);
				if (!card) {
					return { refusal: { status: 502, message: "Ticket assigned but not readable." } };
				}
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const current = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!current) return fail(404, { message: "That ticket is no longer on this board." });
		if (!page.canPin) return refused(PIN_REFUSAL.notPermitted);
		const stage = page.stages.find((s) => s.id === current.stageId);
		if (stage?.assignmentMode !== "manual") return refused(PIN_REFUSAL.notManual);
		const candidate = (stage.pinnable ?? []).find((c) => c.userId === input.assigneeId);
		if (!candidate) return refused(PIN_REFUSAL.noSeat);
		if (!isPinnable(current, stage)) return refused(PIN_REFUSAL.notOpen);
		const cap = stage.maxConcurrentIntensity;
		if (cap !== null && candidate.load + current.workload > cap) {
			return fail(409, {
				message: `This ticket (intensity ${current.workload}) would put them at ${
					candidate.load + current.workload
				} against their stage cap of ${cap}, so it cannot be assigned to them.`,
				errors: { ticket: "not_allowed" },
			});
		}

		const card: BoardCard = {
			...current,
			pinnedTo: candidate.party,
			pinnedToViewer: candidate.userId === actor.userId,
		};
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, {
			message: `Assigned to ${candidate.party.name}. They'll accept it to start.`,
		});
	}

	/**
	 * The pinned freelancer declines a pin (`projects.decline_ticket_pin`). Nothing was held, so
	 * nothing moves: the pin clears and the client is told.
	 */
	static async declineTicketPin(
		input: DeclineTicketPin,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "decline a ticket");
		if (denied) return denied;
		const message = "Declined. The client can assign it to someone else.";

		const live = await liveWrite<{ card: BoardCard }>(
			"declineTicketPin",
			actor,
			input.ticketId,
			message,
			async (a) => {
				const outcome = await declineTicketPinRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === outcome.data);
				if (!card) {
					return { refusal: { status: 502, message: "Ticket declined but not readable." } };
				}
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const current = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!current) return fail(404, { message: "That ticket is no longer on this board." });
		if (!current.pinnedToViewer) return refused(PIN_REFUSAL.notYours);

		const card: BoardCard = { ...current, pinnedTo: null, pinnedToViewer: false };
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message });
	}

	// #endregion

	/**
	 * Delete one ticket from the board — PRODUCT_SPEC §Deletion Protocol (PM-WP4b).
	 *
	 * The door decides what Delete does: a ticket nothing has happened to is deleted; any other one is
	 * ARCHIVED after its money settles (refunded before work started, ended under its own Fair Exit at
	 * its floor after), so its history and the evidence the Reliability Index reads survive. Nothing
	 * here pre-judges that — the card is read only to confirm the board's client seat
	 * (`viewerIsClient`), and live the door re-checks review authority and asks
	 * `projects.fn_ticket_has_history` under the caller's JWT. The stub applies the same rule through
	 * the card's server-stamped `deletable` flag ({@link ticketHasHistory}'s mirror).
	 */
	static async deleteTicket(
		input: DeleteTicket,
		actor: ReadActor,
	): Promise<ServiceResult<DeleteTicketResult>> {
		const denied = requireIdentity<DeleteTicketResult>(actor, "delete a ticket");
		if (denied) return denied;

		const live = await liveWrite<DeleteTicketResult>(
			"deleteTicket",
			actor,
			input.ticketId,
			deleteTicketMessage,
			async (a) => {
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === input.ticketId);
				if (!page || !card) return null;
				if (!page.viewerIsClient) return { refusal: DELETE_REFUSAL.notPermitted };
				const outcome = await deleteTicketRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				return { data: outcome.data };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const current = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!current) return fail(404, { message: "That ticket is no longer on this board." });
		if (!page.viewerIsClient) return refused(DELETE_REFUSAL.notPermitted);

		// The stub archives by the same rule the door deletes by; either way the card leaves the board.
		const result = stubDeleteResult(input.ticketId, withCardDeletability(current));
		recordTicketDeletion(owner, input.projectId, input.ticketId);
		invalidateProjects(actor);
		return ok(result, { message: deleteTicketMessage(result) });
	}

	/**
	 * The assignee reports that a ticket's $W_i$ is too low — PRODUCT_SPEC §Dispute Mechanism: Workload
	 * Intensity Reporting 1 (PM-WP5a). Live, `projects.file_workload_report` under the caller's JWT: only
	 * the assignee may file, against work under way, one open report per ticket, and filing suspends the
	 * ticket (`reported_hidden`) for the report window with its assignee and held escrow kept; the client
	 * is told. Returns the re-read card. The stub applies the door's precondition through the card's
	 * `canReportWorkload` flag ({@link canFileWorkloadReport}).
	 */
	static async fileWorkloadReport(
		input: FileWorkloadReport,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "report a ticket's workload");
		if (denied) return denied;
		const message = "Reported. Work is paused until the client raises the W_i or the window ends.";

		const live = await liveWrite<{ card: BoardCard }>(
			"fileWorkloadReport",
			actor,
			input.ticketId,
			message,
			async (a) => {
				const outcome = await fileWorkloadReportRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === input.ticketId);
				if (!card) {
					return { refusal: { status: 502, message: "Reported, but the ticket is not readable." } };
				}
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const stored = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!stored) return fail(404, { message: "That ticket is no longer on this board." });
		const current = stubWorkloadFlags(stored, page.viewerIsClient);
		if (!current.canReportWorkload) {
			return refused(
				current.workloadReport?.status === "open"
					? WORKLOAD_REPORT_REFUSAL.alreadyOpen
					: WORKLOAD_REPORT_REFUSAL.notAssignee,
			);
		}
		const suggested = input.suggestedIntensity ?? null;
		if (suggested !== null && !raisesWorkload(current.workload, suggested)) {
			return fail(422, {
				message: `Suggest a W_i above the ticket's current ${formatIntensity(current.workload)}.`,
				errors: { suggestedIntensity: "invalid" },
			});
		}
		const card: BoardCard = {
			...current,
			status: "reported_hidden",
			frozen: true,
			canReportWorkload: false,
			workloadReport: {
				reportId: crypto.randomUUID(),
				status: "open",
				hiddenUntil: new Date(Date.now() + WORKLOAD_REPORT_WINDOW_HOURS * 3_600_000).toISOString(),
				claimedIntensity: current.workload > 0 ? current.workload : null,
				reportedIntensity: suggested,
				reason: input.reason,
				resolvedAt: null,
				viewerIsReporter: true,
				viewerCanAnswer: false,
			},
		};
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message });
	}

	/**
	 * A client reviewer answers a workload report by raising the ticket's $W_i$ — PRODUCT_SPEC §Dispute
	 * Mechanism: Workload Intensity Reporting 2 (PM-WP5a; DL §3 W5). Live,
	 * `projects.answer_workload_report` under the caller's JWT: any of the client's reviewers, never the
	 * reporter, raises it above its current value; the report resolves `adjusted`, the work resumes at
	 * the new $W_i$ and the reporter is told. Returns the re-read card. The stub applies the door's
	 * precondition through the card's `viewerCanAnswer` flag ({@link canAnswerWorkloadReport}).
	 */
	static async answerWorkloadReport(
		input: AnswerWorkloadReport,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "answer a workload report");
		if (denied) return denied;
		const message = `W_i raised to ${formatIntensity(input.newIntensity)}. Work has resumed.`;

		const live = await liveWrite<{ card: BoardCard }>(
			"answerWorkloadReport",
			actor,
			input.ticketId,
			message,
			async (a) => {
				const outcome = await answerWorkloadReportRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === input.ticketId);
				if (!card) {
					return { refusal: { status: 502, message: "Answered, but the ticket is not readable." } };
				}
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const stored = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!stored) return fail(404, { message: "That ticket is no longer on this board." });
		const current = stubWorkloadFlags(stored, page.viewerIsClient);
		const report = current.workloadReport;
		if (!report || report.reportId !== input.reportId) {
			return fail(404, { message: "That workload report is no longer on this ticket." });
		}
		if (!report.viewerCanAnswer) {
			return refused(
				report.status === "open"
					? WORKLOAD_REPORT_REFUSAL.notReviewer
					: WORKLOAD_REPORT_REFUSAL.notOpen,
			);
		}
		if (!raisesWorkload(current.workload, input.newIntensity)) {
			return fail(422, {
				message: `Raise the W_i above its current ${formatIntensity(current.workload)}.`,
				errors: { newIntensity: "invalid" },
			});
		}
		const card: BoardCard = {
			...current,
			status: resumedTicketStatus({
				escrowHeld: current.escrowHeld,
				personal: current.personal === true,
			}),
			frozen: false,
			workload: input.newIntensity,
			workloadReport: {
				...report,
				status: "adjusted",
				hiddenUntil: null,
				resolvedAt: new Date().toISOString(),
				viewerCanAnswer: false,
			},
		};
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message });
	}

	/**
	 * Propose a new date for a claimed ticket (PM-WP6 step 6; Decision #338, ruling P5 (c); Decision #596
	 * (b), (c)). Live, `projects.propose_ticket_due_date` under the caller's JWT: its assignee or the
	 * client side that manages the project names one stage's date (or a whole-dated ticket's), and the
	 * other side is told. Returns the re-read card, the proposal on it. The stub records the proposal on
	 * the card behind the card's own `canProposeDueDate` flag.
	 */
	static async proposeDueDate(
		input: Extract<DueDateAction, { action: "propose" }>,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "propose a date");
		if (denied) return denied;
		const message = "Date proposed. The other side accepts or declines it.";
		const live = await liveWrite<{ card: BoardCard }>(
			"proposeDueDate",
			actor,
			input.ticketId,
			message,
			async (a) => {
				const outcome = await proposeDueDateRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === input.ticketId);
				if (!card) return { refusal: { status: 502, message: "Proposed, but the ticket is not readable." } };
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const stored = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!stored) return fail(404, { message: "That ticket is no longer on this board." });
		const current = stubMoveFlags(stored, page.viewerIsClient);
		if (!current.canProposeDueDate) {
			return refused(current.dueDateProposal ? DUE_DATE_REFUSAL.waiting : DUE_DATE_REFUSAL.notParty);
		}
		const stage = input.stageId === null ? null : current.stages.find((s) => s.stageId === input.stageId);
		if (input.stageId !== null && !stage) {
			return fail(422, { message: "Name a stage of this ticket.", errors: { stageId: "invalid" } });
		}
		const card: BoardCard = {
			...current,
			canProposeDueDate: false,
			dueDateProposal: {
				date: input.date,
				stageId: input.stageId,
				currentDate: (stage ? stage.dueAt : current.dueDate)?.slice(0, 10) ?? null,
				proposedBy: null,
				proposedAt: new Date().toISOString(),
				note: input.note && input.note.length > 0 ? input.note : null,
				side: page.viewerIsClient ? "client" : "freelancer",
				viewerAnswers: false,
			},
		};
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message });
	}

	/**
	 * Answer the date proposal waiting on a claimed ticket (PM-WP6 step 6). Live,
	 * `projects.answer_ticket_due_date` under the caller's JWT: only the other side answers; accepting
	 * moves the stage's date (or the ticket's) and re-judges a held deadline bonus against it, declining
	 * leaves it, and either tells the proposer. Returns the re-read card. The stub applies the answer to
	 * the card behind its `viewerAnswers` flag.
	 */
	static async answerDueDate(
		input: Extract<DueDateAction, { action: "answer" }>,
		actor: ReadActor,
	): Promise<ServiceResult<{ card: BoardCard }>> {
		const denied = requireIdentity<{ card: BoardCard }>(actor, "answer a date proposal");
		if (denied) return denied;
		const message = input.accept ? "Date agreed." : "Proposal declined. The date stays as it was.";
		const live = await liveWrite<{ card: BoardCard }>(
			"answerDueDate",
			actor,
			input.ticketId,
			message,
			async (a) => {
				const outcome = await answerDueDateRow(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				invalidateProjects(a);
				await touchProjects([input.projectId]);
				const page = await fetchBoardPage(a, { projectId: input.projectId, view: "stages" });
				const card = page?.cards.find((c) => c.id === input.ticketId);
				if (!card) return { refusal: { status: 502, message: "Answered, but the ticket is not readable." } };
				return { data: { card } };
			},
			"ticket",
			input.projectId,
		);
		if (live) return live;

		const board = findBoardPage({ projectId: input.projectId, view: "stages" });
		if (!board) return noSuchProject(input.projectId);
		const owner = writeOwnerOf(actor);
		const page = overlayBoardPage(board, actor);
		const stored = storedTicketCard(owner, input.projectId, input.ticketId) ??
			page.cards.find((card) => card.id === input.ticketId);
		if (!stored) return fail(404, { message: "That ticket is no longer on this board." });
		const current = stubMoveFlags(stored, page.viewerIsClient);
		const proposal = current.dueDateProposal ?? null;
		if (!proposal) return refused(DUE_DATE_REFUSAL.nothingWaiting);
		if (!proposal.viewerAnswers) return refused(DUE_DATE_REFUSAL.notParty);
		const stages = input.accept && proposal.stageId !== null
			? current.stages.map((s) => s.stageId === proposal.stageId ? { ...s, dueAt: proposal.date } : s)
			: current.stages;
		const dueDate = !input.accept
			? current.dueDate
			: proposal.stageId === null
			? proposal.date
			: ticketDueFromStages(stages);
		const card: BoardCard = {
			...current,
			stages,
			dueDate,
			dueDateProposal: null,
			canProposeDueDate: true,
		};
		putTicketCard(owner, input.projectId, card);
		invalidateProjects(actor);
		return ok({ card }, { message });
	}

	/**
	 * Post one message into a project channel — a delegate of the one send door,
	 * `MessagingBackendService.sendMessage` (Decision #339 ruling N1), which owns the room write, its
	 * validation, its refusals and the send rate limit. A `cht-` channel is a thread seen through the
	 * project (`projectChatRef`).
	 */
	static sendMessage(
		input: SendProjectMessage,
		actor: ReadActor,
	): Promise<ServiceResult<SentMessage>> {
		return MessagingBackendService.sendMessage(
			actor,
			projectChatRef(input.projectId, input.channelId),
			sendInputOf(input),
		);
	}

	/**
	 * Create one submission unit against a stage.
	 *
	 * `submit` is the whole difference between two outcomes. A draft is editable and makes no
	 * delivery claim; `pending_review` starts the reviewer's clock. Conflating them would tell a
	 * client that work is waiting on them which the freelancer has not finished.
	 */
	static async createSubmission(
		input: CreateSubmission,
		actor: ReadActor,
	): Promise<ServiceResult<{ unit: SubmissionUnit }>> {
		const denied = requireIdentity<{ unit: SubmissionUnit }>(actor, "create a submission");
		if (denied) return denied;

		const live = await liveWrite<{ unit: SubmissionUnit }>(
			"createSubmission",
			actor,
			input.stageId,
			input.submit ? "Submitted for review." : "Draft saved.",
			async (a) => {
				const outcome = await insertSubmission(a, input);
				if (outcome === null || "refusal" in outcome) return outcome;
				return { data: { unit: outcome.data } };
			},
			"stage",
			input.projectId,
		);
		if (live) return live;

		const detail = findProjectDetail(input.projectId);
		if (!detail) return noSuchProject(input.projectId);
		const stage = detail.channels.stages.find((s) => s.id === input.stageId);

		const owner = writeOwnerOf(actor);
		const unit = buildStubSubmissionUnit(
			input,
			viewerSenderFor(input.projectId, input.channelId),
			stage?.name ?? null,
			submissionCount(owner, input.projectId) + 1,
			Date.now(),
		);
		// Sending a draft that already exists is a transition here too, exactly as it is live: appending
		// would leave the freelancer looking at their delivery twice, once as a draft they can no longer
		// send and once as the submission.
		const sent = input.submit && input.submissionId
			? submitStoredSubmission(owner, input.projectId, input.submissionId, {
				...unit,
				id: input.submissionId,
				path: [...unit.path.slice(0, -1), input.submissionId],
			})
			: null;
		if (!sent) {
			appendSubmission(owner, input.projectId, {
				unit,
				stageId: input.stageId,
				channelId: input.channelId,
			});
		}
		invalidateProjects(actor);
		return ok({ unit: sent?.unit ?? unit }, {
			status: sent ? 200 : 201,
			message: input.submit ? "Submitted for review." : "Draft saved.",
		});
	}

	// #region Stage settlement
	// The money switch (PRD-B7, Decision #734): with `FINANCE_BACKEND_LIVE` off, every step below whose
	// door moves money answers the money gate's 503 before it sends a request (`moneyStepRefused`). Each
	// door's verdict, read from its SQL:
	// - review_submission `accept` releases the ticket's held escrow (fn_accept_submission →
	//   fn_settle_ticket_stage → finance.fn_release_ticket_escrow): gated. `request_revision` moves nothing.
	// - approve_stage releases, refunds what nobody claimed and may open the next stage (fn_settle_stage):
	//   gated.
	// - open_stage holds escrow for each waiting ticket under the Chain Reaction (fn_open_stage →
	//   finance.fn_hold_ticket_escrow): gated, though a personal project or a stage with the Chain
	//   Reaction off holds nothing.
	// - cancel_stage_fair_exit and cancel_ticket_fair_exit pay, refund or open a window on held escrow:
	//   gated.
	// - contest_fair_exit raises a ticket dispute on the window's money (finance.fn_raise_ticket_dispute),
	//   which holds it until the ruling, the same raise `DisputeBackendService.open` gates: gated.
	// - cancel_project refunds and settles under Fair Exit (fn_settle_project_escrow): gated.
	// - request_paid_revision only raises the round (the Buy Now that pays it is finance's gated
	//   fundPaidRevision), copy_deliverables_to_source copies files, complete_project refuses while
	//   anything is held or reserved (PF409) and closes only unfunded work, reopen_project writes a
	//   status: none moves money, so none is gated. Previews and reads are never gated.
	/**
	 * Record a reviewer's verdict on one submission (`projects.review_submission`).
	 *
	 * `accept` marks the deliverable accepted, completes its ticket and releases the ticket's held
	 * escrow (Decision #194); `request_revision` records the notes as a formal revision request and
	 * returns the ticket to In Progress. Review authority is the FUNCTION's check
	 * (owner or active client-business member); a freelancer, including the submitter, is refused 403.
	 *
	 * The stub records the verdict over the unit and moves nothing else — no revision request, no
	 * ticket move — because those are rows the live read derives and the fixture read does not.
	 *
	 * An `accept` moves money, so with the money switch off it answers the money gate's 503 and sends
	 * nothing; a `request_revision` moves none and keeps working (PRD-B7).
	 */
	static async reviewSubmission(
		input: ReviewSubmission,
		actor: ReadActor,
	): Promise<ServiceResult<SubmissionReviewed>> {
		const denied = settlementDenied<SubmissionReviewed>(actor, "review a submission");
		if (denied) return denied;
		if (input.decision === "accept") {
			const off = moneyStepRefused<SubmissionReviewed>();
			if (off) return off;
		}

		const live = await liveWrite<SubmissionReviewed>(
			"reviewSubmission",
			actor,
			input.submissionId,
			(data) =>
				input.decision !== "accept"
					? "Revision requested."
					: data.releasedCount > 0
					? "Submission accepted — payment released."
					: "Submission accepted.",
			(a) => reviewSubmissionRow(a, input),
			"submission",
			input.projectId,
		);
		if (live) return live;

		if (!findProjectDetail(input.projectId)) return noSuchProject(input.projectId);
		const status = input.decision === "accept" ? "accepted" : "revision_requested";
		recordStubReview(writeOwnerOf(actor), input.projectId, input.submissionId, status);
		invalidateProjects(actor);
		return ok(
			{ submissionId: input.submissionId, stageId: input.stageId, status, releasedCount: 0 },
			{
				message: input.decision === "accept"
					? "Submission accepted (simulated — no escrow moved)."
					: "Revision requested.",
			},
		);
	}

	/**
	 * Raise a paid revision round once a stage's free ones are used (`projects.request_paid_revision`,
	 * Decision #167). It charges nothing: the answer names the round the review's Buy Now then pays
	 * for. Live only — the stub store has no basket to pay it from, so it refuses rather than pretend.
	 */
	static async requestPaidRevision(
		input: RequestPaidRevision,
		actor: ReadActor,
	): Promise<ServiceResult<PaidRevisionRaised>> {
		const denied = settlementDenied<PaidRevisionRaised>(actor, "buy a revision");
		if (denied) return denied;
		const live = await liveWrite<PaidRevisionRaised>(
			"requestPaidRevision",
			actor,
			input.submissionId,
			"Revision ready to pay for.",
			(a) => requestPaidRevisionRow(a, input),
			"submission",
			input.projectId,
		);
		return live ?? fail(503, { message: "Paid revisions need the live backend." });
	}

	/**
	 * Copy an approved submission's files back onto the ticket this linked project was spun off from
	 * (`projects.copy_deliverables_to_source`, Decision #679). The client's explicit press, never a side
	 * effect of the approval, and it moves no money. Live only: the stub store has no ticket files to
	 * copy onto, so it refuses rather than pretend.
	 */
	static async copyDeliverablesToTicket(
		input: CopyDeliverables,
		actor: ReadActor,
	): Promise<ServiceResult<CopyDeliverablesResult>> {
		const denied = requireIdentity<CopyDeliverablesResult>(actor, "copy deliverables to a ticket");
		if (denied) return denied;
		const live = await liveWrite<CopyDeliverablesResult>(
			"copyDeliverablesToTicket",
			actor,
			input.submissionId,
			(data) =>
				data.copied === 0
					? "Those files are already on the ticket."
					: `Copied ${data.copied === 1 ? "1 file" : `${data.copied} files`} to the ticket.`,
			(a) => copyDeliverablesRow(a, input),
			"submission",
			input.projectId,
		);
		// The files landed on the PIPELINE's ticket, so its board's next read must miss too.
		if (live?.ok && live.data?.ticket && live.data.copied > 0) {
			await touchProjects([live.data.ticket.projectSlug]);
		}
		return live ?? fail(503, { message: "Copying to a ticket needs the live backend." });
	}

	/**
	 * Approve a stage and release every escrow still held on it (`projects.approve_stage`), completing
	 * those tickets; tickets an acceptance already paid are not paid again.
	 *
	 * The stage settles straight to `paid` — release and settlement are one transaction — and when it
	 * was the project's last unsettled stage the Contact Handover fires. Only the client/owner may do
	 * this; the function refuses anyone else 403 before any money moves.
	 *
	 * The stub moves no money, so it reports zero released rather than inventing a payout figure. A
	 * ledger line with no transaction behind it is worse than an honest zero. With the money switch off
	 * the live step answers the money gate's 503 and sends nothing (PRD-B7).
	 */
	static async approveStage(
		input: ApproveStage,
		actor: ReadActor,
	): Promise<ServiceResult<StageApproved>> {
		const denied = settlementDenied<StageApproved>(actor, "approve a stage");
		if (denied) return denied;
		const off = moneyStepRefused<StageApproved>();
		if (off) return off;

		const live = await liveWrite<StageApproved>(
			"approveStage",
			actor,
			input.stageId,
			(data) =>
				(data.releasedCount > 0
					? "Stage approved — escrow released."
					: "Stage approved and closed — every ticket was already paid on acceptance.") +
				(data.refundedCount > 0
					? ` ${data.refundedCount} prepaid ${
						data.refundedCount === 1 ? "ticket" : "tickets"
					} nobody claimed went back to your wallet.`
					: ""),
			(a) => approveStageRow(a, input),
			"stage",
			input.projectId,
		);
		if (live) return live;

		if (!findProjectDetail(input.projectId)) return noSuchProject(input.projectId);
		return ok({
			stageId: input.stageId,
			status: "paid",
			releasedCount: 0,
			totalPaidCents: 0,
			feeCents: 0,
			refundedCount: 0,
			refundedCents: 0,
			handoverUnlocked: false,
		}, { message: "Stage approved (simulated — no escrow moved)." });
	}

	/**
	 * Open a stage that waits for its predecessor, now (PM-D7b, Decision #608 (b)): how a client opens a
	 * stage early, or one whose predecessor will never complete. Live, `projects.open_stage` decides who
	 * may (review authority plus `hire`) and funds its waiting tickets under the Chain Reaction; the stub
	 * answers as if it opened, holding nothing. Opening can hold the client's money, so with the money
	 * switch off the live step answers the money gate's 503 and sends nothing (PRD-B7).
	 */
	static async openStage(
		input: OpenStage,
		actor: ReadActor,
	): Promise<ServiceResult<StageOpened>> {
		const denied = settlementDenied<StageOpened>(actor, "open a stage");
		if (denied) return denied;
		const off = moneyStepRefused<StageOpened>();
		if (off) return off;

		const live = await liveWrite<StageOpened>(
			"openStage",
			actor,
			input.stageId,
			(data) => (data.opened ? "Stage open for work." : "This stage was already open."),
			(a) => openStageRow(a, input),
			"stage",
			input.projectId,
		);
		if (live) return live;

		if (!findProjectDetail(input.projectId)) return noSuchProject(input.projectId);
		return ok({ stageId: input.stageId, opened: true, openedAt: new Date().toISOString() }, {
			message: "Stage open for work (simulated — nothing was held).",
		});
	}

	/**
	 * What ending a stage under Fair Exit would settle at each tier (`projects.preview_stage_fair_exit`,
	 * Decision #198) — the confirmation's figures, formatted here so the island does no money math.
	 * Client/owner only, refused 403 by the function for anyone else.
	 *
	 * Live only, like {@link requestPaidRevision}: the stub store holds no escrow, and a preview built
	 * from fixtures would show figures no settlement could ever match. A thrown read is a `503`, never a
	 * fallback, for the same reason.
	 */
	static async previewStageFairExit(
		input: PreviewStageFairExit,
		actor: ReadActor,
	): Promise<ServiceResult<FairExitPreview>> {
		const denied = settlementDenied<FairExitPreview>(actor, "end a stage");
		if (denied) return denied;
		if (!isProjectsBackendLive() || !canReadLive(actor)) {
			return fail(503, { message: "Fair Exit figures need the live backend." });
		}
		try {
			const outcome = await previewFairExitRow(actor, input);
			if (outcome === null) return notFound<FairExitPreview>("stage", input.stageId);
			if ("refusal" in outcome) return refused<FairExitPreview>(outcome.refusal);
			return ok(outcome.data);
		} catch (error) {
			liveFailed("previewStageFairExit", error);
			return fail(503, { message: "The Fair Exit figures could not be read — please try again." });
		}
	}

	/**
	 * Cancel a stage under the Fair Exit split (`projects.cancel_stage_fair_exit`): the freelancer is
	 * paid `tier`% of each held escrow, net of the fee, the remainder is refunded to the payer, the
	 * tickets left on the stage close as `cancelled`, and both sides are notified (Decision #198).
	 * Client/owner only, refused 403 by the function for anyone else. With the money switch off the
	 * live step answers the money gate's 503 and sends nothing (PRD-B7).
	 */
	static async cancelStageFairExit(
		input: CancelStageFairExit,
		actor: ReadActor,
	): Promise<ServiceResult<StageExited>> {
		const denied = settlementDenied<StageExited>(actor, "cancel a stage");
		if (denied) return denied;
		const off = moneyStepRefused<StageExited>();
		if (off) return off;

		const live = await liveWrite<StageExited>(
			"cancelStageFairExit",
			actor,
			input.stageId,
			fairExitMessage,
			(a) => exitStageRow(a, input),
			"stage",
			input.projectId,
		);
		if (live) return live;

		if (!findProjectDetail(input.projectId)) return noSuchProject(input.projectId);
		return ok({
			stageId: input.stageId,
			status: "cancelled",
			tier: input.tier,
			cancelledCount: 0,
			ticketsCancelled: 0,
			freelancerPaidCents: 0,
			feeCents: 0,
			clientRefundedCents: 0,
			refundedNowCents: 0,
			windowsOpened: 0,
			settlesAt: null,
			currency: "USD",
		}, { message: "Stage cancelled (simulated — no escrow moved)." });
	}

	/**
	 * What ending ONE ticket under Fair Exit would settle (`projects.preview_ticket_fair_exit`, Decision
	 * #338 ruling P2 (a)): its floor and every tier's quote, floors applied. Client/owner only. Live only,
	 * like {@link previewStageFairExit}: the stub store holds no escrow.
	 */
	static async previewTicketFairExit(
		input: PreviewTicketFairExit,
		actor: ReadActor,
	): Promise<ServiceResult<TicketFairExitPreview>> {
		const denied = settlementDenied<TicketFairExitPreview>(actor, "end a ticket");
		if (denied) return denied;
		if (!isProjectsBackendLive() || !canReadLive(actor)) {
			return fail(503, { message: "Fair Exit figures need the live backend." });
		}
		try {
			const outcome = await previewTicketFairExitRow(actor, input);
			if (outcome === null) return notFound<TicketFairExitPreview>("ticket", input.ticketId);
			if ("refusal" in outcome) return refused<TicketFairExitPreview>(outcome.refusal);
			return ok(outcome.data);
		} catch (error) {
			liveFailed("previewTicketFairExit", error);
			return fail(503, { message: "The Fair Exit figures could not be read — please try again." });
		}
	}

	/**
	 * End one ticket under Fair Exit (`projects.cancel_ticket_fair_exit`): its work stops, its escrow
	 * waits out the contest window at the higher of the tier and its floor (Decision #594), and its
	 * stage stays open. Client/owner holding `hire`, refused by the function for anyone else. With the
	 * money switch off the live step answers the money gate's 503 and sends nothing (PRD-B7).
	 */
	static async cancelTicketFairExit(
		input: CancelTicketFairExit,
		actor: ReadActor,
	): Promise<ServiceResult<TicketExited>> {
		const denied = settlementDenied<TicketExited>(actor, "end a ticket");
		if (denied) return denied;
		const off = moneyStepRefused<TicketExited>();
		if (off) return off;

		const live = await liveWrite<TicketExited>(
			"cancelTicketFairExit",
			actor,
			input.ticketId,
			ticketExitedMessage,
			(a) => exitTicketRow(a, input),
			"ticket",
			input.projectId,
		);
		if (live) return live;

		if (!findProjectDetail(input.projectId)) return noSuchProject(input.projectId);
		return ok({
			ticketId: input.ticketId,
			status: "cancelled",
			mode: "window",
			tier: input.tier,
			settleTier: input.tier,
			floorTier: 0,
			basis: null,
			freelancerPaidCents: 0,
			feeCents: 0,
			clientRefundedCents: 0,
			currency: "USD",
			settlesAt: null,
		}, { message: "Ticket ended (simulated — no escrow moved)." });
	}

	/**
	 * A ticket's Fair Exit window for either side (`projects.ticket_fair_exit_state`, Decision #594):
	 * `null` when it has none, or the reader is neither side. The stub path holds no windows, so it
	 * answers `null`; the Dev Context Switcher's `fairExitWindow` axis renders each state instead.
	 */
	static async readFairExitState(
		input: ReadFairExitState,
		actor: ReadActor,
	): Promise<ServiceResult<FairExitState | null>> {
		const denied = settlementDenied<FairExitState | null>(actor, "read a Fair Exit");
		if (denied) return denied;
		if (!isProjectsBackendLive() || !canReadLive(actor)) return ok(null);
		try {
			const outcome = await readFairExitStateRow(actor, input);
			if (outcome === null) return notFound<FairExitState | null>("ticket", input.ticketId);
			if ("refusal" in outcome) return refused<FairExitState | null>(outcome.refusal);
			return ok(outcome.data);
		} catch (error) {
			liveFailed("readFairExitState", error);
			return fail(503, { message: "The Fair Exit could not be read — please try again." });
		}
	}

	/**
	 * Contest a Fair Exit inside its window (`projects.contest_fair_exit`, Decision #594): the payee
	 * side's account opens a ticket dispute on the window's money, which then only its ruling or an
	 * accepted offer settles. Live only: a contest the stub store could not hold would be a save that
	 * never happened. The contest holds the window's money behind a dispute, so with the money switch
	 * off it answers the money gate's 503 and sends nothing (PRD-B7), after the signed-in check.
	 */
	static async contestFairExit(
		input: ContestFairExit,
		actor: ReadActor,
	): Promise<ServiceResult<FairExitContested>> {
		const denied = settlementDenied<FairExitContested>(actor, "contest a Fair Exit");
		if (denied) return denied;
		const off = moneyStepRefused<FairExitContested>();
		if (off) return off;
		const live = await liveWrite<FairExitContested>(
			"contestFairExit",
			actor,
			input.ticketId,
			"Contest sent — the client has 48 hours to respond before a Projective auditor reviews it.",
			(a) => contestFairExitRow(a, input),
			"ticket",
			input.projectId,
		);
		if (live) return live;
		return fail(503, { message: "Contesting a Fair Exit needs the live backend." });
	}

	/**
	 * What cancelling an engagement would settle (`projects.preview_project_cancel`, Decisions #456,
	 * #467): what comes back at once, and five Fair Exit quotes (floors applied) for each stage holding claimed work,
	 * for a brief and a bought service alike. Review authority only, refused 403 by the function for
	 * anyone else. Live only, like {@link previewStageFairExit}: the stub store holds no escrow.
	 */
	static async previewProjectCancel(
		input: PreviewProjectCancel,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectCancelPreview>> {
		const denied = settlementDenied<ProjectCancelPreview>(actor, "cancel a project");
		if (denied) return denied;
		if (!isProjectsBackendLive() || !canReadLive(actor)) {
			return fail(503, { message: "Cancelling a project needs the live backend." });
		}
		try {
			const outcome = await previewProjectCancelRow(actor, input);
			if (outcome === null) return noSuchProject(input.projectId);
			if ("refusal" in outcome) return refused<ProjectCancelPreview>(outcome.refusal);
			return ok(outcome.data);
		} catch (error) {
			liveFailed("previewProjectCancel", error);
			return fail(503, {
				message: "What cancelling settles could not be read — please try again.",
			});
		}
	}

	/**
	 * Cancel an engagement of any kind (`projects.cancel_project`, Decision #467): every unclaimed
	 * ticket's escrow back to the client whole, each stage holding claimed work settled under Fair Exit
	 * at the tier chosen for it, the open tickets and stages closed, then Cancelled. Review authority
	 * only; an open dispute refuses it (409 `dispute_open`). With the money switch off the live step
	 * answers the money gate's 503 and sends nothing (PRD-B7).
	 */
	static async cancelProject(
		input: CancelProject,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectCancelled>> {
		const denied = settlementDenied<ProjectCancelled>(actor, "cancel a project");
		if (denied) return denied;
		const off = moneyStepRefused<ProjectCancelled>();
		if (off) return off;

		const live = await liveWrite<ProjectCancelled>(
			"cancelProject",
			actor,
			input.projectId,
			projectCancelledMessage,
			(a) => cancelProjectRow(a, input),
			"project",
		);
		if (live) return live;

		const stub = findProjectDetail(input.projectId);
		if (!stub) return noSuchProject(input.projectId);
		return ok({
			status: "cancelled",
			kind: stub.kind,
			currency: "USD",
			freelancerPaidCents: 0,
			feeCents: 0,
			clientRefundedCents: 0,
			ticketsCancelled: 0,
			windowsOpened: 0,
			settlesAt: null,
		}, { message: "Project cancelled (simulated — no escrow moved)." });
	}

	/**
	 * What completing an engagement would close (`projects.preview_project_complete`, EX1, Decision
	 * #546): its open, unfunded tickets and its open stages, or why it cannot complete now. Review
	 * authority only, refused 403 by the function for anyone else. Live only, like
	 * {@link previewProjectCancel}: the stub store holds no escrow to say whether anything is held.
	 */
	static async previewProjectComplete(
		input: PreviewProjectComplete,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectCompletePreview>> {
		const denied = settlementDenied<ProjectCompletePreview>(actor, "complete a project");
		if (denied) return denied;
		if (!isProjectsBackendLive() || !canReadLive(actor)) {
			return fail(503, { message: "Completing a project needs the live backend." });
		}
		try {
			const outcome = await previewProjectCompleteRow(actor, input);
			if (outcome === null) return noSuchProject(input.projectId);
			if ("refusal" in outcome) return refused<ProjectCompletePreview>(outcome.refusal);
			return ok(outcome.data);
		} catch (error) {
			liveFailed("previewProjectComplete", error);
			return fail(503, { message: "What completing closes could not be read — please try again." });
		}
	}

	/**
	 * Complete an engagement (`projects.complete_project`): refused while anything is held or reserved
	 * (409 `settle_first`) or a dispute stands (409 `dispute_open`); otherwise its open, unfunded tickets
	 * and its open stages close and it reads `completed`, which opens its reviews. Review authority only.
	 */
	static async completeProject(
		input: CompleteProject,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectCompleted>> {
		const denied = settlementDenied<ProjectCompleted>(actor, "complete a project");
		if (denied) return denied;

		const live = await liveWrite<ProjectCompleted>(
			"completeProject",
			actor,
			input.projectId,
			projectCompletedMessage,
			(a) => completeProjectRow(a, input),
			"project",
		);
		if (live) return live;

		const stub = findProjectDetail(input.projectId);
		if (!stub) return noSuchProject(input.projectId);
		return ok(
			{ status: "completed", kind: stub.kind, ticketsClosed: 0, stagesClosed: 0 },
			{ message: "Project completed (simulated — nothing was written)." },
		);
	}

	/**
	 * Reopen a completed engagement to extend it (`projects.reopen_project`, `completed → active`, EX1,
	 * Decision #546). Review authority only; anything but a completed engagement is a 409.
	 */
	static async reopenProject(
		input: ReopenProject,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectReopened>> {
		const denied = settlementDenied<ProjectReopened>(actor, "reopen a project");
		if (denied) return denied;

		const live = await liveWrite<ProjectReopened>(
			"reopenProject",
			actor,
			input.projectId,
			projectReopenedMessage,
			(a) => reopenProjectRow(a, input),
			"project",
		);
		if (live) return live;

		const stub = findProjectDetail(input.projectId);
		if (!stub) return noSuchProject(input.projectId);
		return ok(
			{ status: "active", kind: stub.kind },
			{ message: "Project reopened (simulated — nothing was written)." },
		);
	}
	// #endregion

	/**
	 * Mint a draft engagement from the Quick-Init modal, then invite the seller it was opened from.
	 *
	 * The live branch is ONE `projects.create_project` transaction — the row, its root stage and both
	 * rooms land together or not at all; the stub writes the same shape into the per-process store.
	 * Callers navigate by the returned `slug`, the only project address that routes (Decision #88).
	 *
	 * **The currency is the client's choice from the modal's selector**, held to the settlement
	 * currencies (Decision #423 (B)), which `org.trg_settlement_currency` enforces anyway. Anything
	 * outside them falls back to `fallbackCurrency` — the caller's own currency, from their confirmed
	 * country (`UserContext.homeCurrency`; never the display currency, ruling M5 (b)) — then the
	 * platform base, rather than refused, because a currency the caller never typed is not a field
	 * they can correct.
	 *
	 * The invitation is a follow-up through {@link hire}, never part of the create: a refused invite
	 * (the seller's required intake, a cooldown, the rate limit) leaves the draft in place and is
	 * reported in `invitation` instead of failing the request.
	 */
	static async create(
		body: CreateProject,
		actor: ReadActor,
		fallbackCurrency?: string | null,
	): Promise<ServiceResult<CreatedProject>> {
		const chosen = body.currency.toUpperCase();
		const fallback = fallbackCurrency?.trim().toUpperCase();
		const currency = isSettlementCurrency(chosen)
			? chosen
			: fallback && isSettlementCurrency(fallback)
			? fallback
			: PLATFORM_BASE_CURRENCY;
		const input: CreateProject = { ...body, currency };

		const denied = requireIdentity<CreatedProject>(actor, "create a project");
		if (denied) return denied;

		const owner = writeOwnerOf(actor);
		let created: CreatedProject;

		// The gate on and a lapsed token is a 401, as in {@link liveWrite} — never a draft written to
		// the stub store that no reload against the database would ever find.
		const gate = liveGate(actor);
		if (gate.road === "refused") {
			return fail<CreatedProject>(401, {
				message: "Your session has expired — sign in again to save this.",
			});
		}
		if (gate.road === "live") {
			try {
				const outcome = await insertProject(gate.actor, input);
				if (outcome === null) return notFound<CreatedProject>("project", input.title);
				if ("refusal" in outcome) return refused<CreatedProject>(outcome.refusal);
				created = outcome.data;
				// A linked project shows on its pipeline's board (Decision #678): re-key that board's reads
				// for every member, in every isolate.
				if (input.source) await touchProjects([input.source.projectSlug]);
			} catch (error) {
				// A thrown live WRITE never falls back to the stub (see {@link liveWrite}).
				liveFailed("create", error);
				return fail<CreatedProject>(502, {
					message: "That project could not be created — please try again.",
				});
			}
		} else {
			const setup = buildCreatedSetup(input, mintProjectSlug((c) => stubSlugTaken(owner, c)));
			recordCreatedProject(owner, setup);
			created = { id: setup.id, slug: setup.slug, invitation: null };
		}
		invalidateProjects(actor);

		const invitation = input.inviteeHandle
			? await this.inviteOnCreate(created.slug, input.inviteeHandle, actor)
			: null;
		return ok({ ...created, invitation }, { status: 201, message: "Project drafted." });
	}

	/**
	 * What the create modal may link a new project to (Decision #678): the running pipelines the viewer
	 * reviews and the open tickets of the one asked for, preset to `ticket`'s pipeline when the modal
	 * opened from a ticket. Not cached: it is read once per modal, and a pipeline that just ended must
	 * drop out at once. With the gate off there is nothing to link to.
	 */
	static async linkSources(
		ask: { pipeline?: string; ticket?: string },
		actor: ReadActor,
	): Promise<ServiceResult<LinkSources>> {
		const denied = requireIdentity<LinkSources>(actor, "link a project");
		if (denied) return denied;
		const gate = liveGate(actor);
		if (gate.road === "refused") return gate.result;
		if (gate.road !== "live") return ok(NO_LINK_SOURCES);
		try {
			return ok(await fetchLinkSources(gate.actor, ask));
		} catch (error) {
			liveFailed("linkSources", error);
			return liveRefusal(error);
		}
	}

	/**
	 * Where a linked project came from, for its Overview header (Decision #678): `null` when it is not
	 * linked, when the viewer may not read the pipeline, and on the fixture road (fixtures carry no
	 * provenance). `401` without a session, `503` when the read throws; the header treats any
	 * refusal as no back-link, so an outage never fails the page.
	 */
	static async provenance(
		projectSlug: string,
		actor: ReadActor,
	): Promise<ServiceResult<ProjectProvenance | null>> {
		const gate = liveGate(actor);
		if (gate.road === "refused") return gate.result;
		if (gate.road === "off") return ok(null);
		try {
			return ok(await fetchProvenance(gate.actor, projectSlug));
		} catch (error) {
			liveFailed("provenance", error);
			return liveRefusal(error);
		}
	}

	/** Invite `handle` into a just-created draft through {@link hire}, reporting a refusal instead of failing. */
	private static async inviteOnCreate(
		slug: string,
		handle: string,
		actor: ReadActor,
	): Promise<CreatedInvitation> {
		const bare = handle.replace(/^@+/, "");
		const read = await this.hireBrief(slug, actor, bare);
		if (!read.ok || !read.data) return refusedInvitation(bare, read.message);
		const sent = await this.hire(hireForCreatedProject(read.data.brief, bare), actor);
		if (!sent.ok || !sent.data) return refusedInvitation(bare, sent.message);
		return {
			handle: bare,
			outcome: sent.data.placeholder ? "staged" : "sent",
			message: sent.message ?? "Invitation sent.",
		};
	}

	/**
	 * Instantiate a **Pipeline service template** into the acting client's workspace as a draft
	 * project — the write behind "Add to Projects".
	 *
	 * **Live** (`PROJECTS_BACKEND_LIVE`): ONE `marketplace.instantiate_service_blueprint` transaction
	 * under the buyer's JWT (Decision #209) — the project, OWNED BY THE SELLER with the buyer as its
	 * `client_user_id` (Decision #427; `status = 'draft'`, `visibility = 'unlisted'`,
	 * `source_blueprint_id`), one stage per `stage_template` entry at the stage's standard price, the
	 * seller's seat on each, every room, and the request record — no tickets, which the client creates
	 * (Decision #409). The door owns every caller check (published, pipeline, not the buyer's own,
	 * adult, currency); this method owns resolving the listing LIVE ({@link resolveListing}) and
	 * normalising the answers against its intake. **Stub** otherwise: the draft store plus the
	 * write-store projection, as before.
	 *
	 * **No money moves and nothing is reserved.** That is the whole reason this is a draft rather than
	 * a basket line: a pipeline is bought against one ticket at a time (`PRODUCT_SPEC.md` §Creation &
	 * Purchasing Gate). A buyer must be able to open the board and read the stages before deciding
	 * anything, which a basket line cannot hold. The seller is seated by the door, so the client's
	 * first funded ticket is claimable with no hire step.
	 *
	 * Idempotent on `input.idempotencyKey`, then on the buyer's live draft of the listing: a repeat
	 * returns the SAME draft with `created: false` rather than refusing, so a double-press or a retry
	 * after an unseen timeout cannot leave two identical pipelines in someone's workspace.
	 *
	 * The intake answers and the buyer's brief are kept on the request record, never required here:
	 * the draft commits nobody (Decision #209). The listing page's "Add to Projects" dialog collects
	 * both (Decision #520).
	 */
	static async instantiateService(
		input: InstantiateServiceInput,
		actor: ReadActor,
	): Promise<ServiceResult<{ draft: PipelineDraft; created: boolean }>> {
		const denied = requireIdentity<{ draft: PipelineDraft; created: boolean }>(
			actor,
			"add this to your projects",
		);
		if (denied) return denied;

		// One flag decides both halves: the listing is read live exactly when the instantiation is.
		const live = isProjectsBackendLive();
		const closed = live ? null : refuseFixtures("projects");
		if (closed) return closed;
		const listing = await resolveListing(input.serviceId, live);
		if (listing === undefined) {
			return fail(503, { message: "That service could not be read just now — please try again." });
		}
		const item = listing?.item;
		if (!listing || !item || item.type !== "services") {
			return fail(404, { message: `No service found for id "${input.serviceId}".` });
		}
		if (item.serviceType !== "Pipeline") {
			return fail(422, {
				message: "Only a pipeline service can be added to your projects.",
				errors: { serviceId: "not_a_pipeline" },
			});
		}
		const { view, catalog } = listing;
		const intake = view.service?.intake ?? [];
		// A file answer must be the buyer's own finished upload (SC13, #639 (1)); its name becomes the file's.
		const filed = await checkIntakeFiles(
			actor.accessToken,
			actor.userId,
			intake,
			normaliseIntakeAnswers(intake, input.answers),
		);
		if (!filed.ok) {
			return fail(422, {
				message: filed.refusal.message,
				errors: { [`answers.${filed.refusal.fieldId}`]: filed.refusal.code },
			});
		}
		const answers = filed.answers;
		const currency = input.currency?.toUpperCase() ?? null;
		const settled = (data: { draft: PipelineDraft; created: boolean }) =>
			ok(data, {
				status: data.created ? 201 : 200,
				message: data.created
					? "Added to your projects as a draft."
					: "This service is already in your projects.",
			});

		if (live) {
			if (!canReadLive(actor)) {
				return fail(401, { message: "Your session has expired — sign in again to add this." });
			}
			// Personal workspace only: the door files the draft under `auth.uid()` and nothing else, and
			// silently filing a team's request under a person would be the wrong project, not a smaller one.
			if (input.workspaceId) {
				return fail(422, {
					message: "Adding a service to a team or business workspace isn't available yet.",
					errors: { workspaceId: "unsupported" },
				});
			}
			const blueprint = catalog.blueprintBySlug.get(item.id);
			const blueprintId = blueprint?.id;
			if (!blueprintId) {
				return fail(404, { message: `No service found for id "${input.serviceId}".` });
			}
			try {
				const outcome = await instantiateBlueprintRow(actor, {
					blueprintId,
					serviceId: item.id,
					answers,
					currency,
					idempotencyKey: input.idempotencyKey,
					title: input.title?.trim() || null,
					brief: input.brief?.trim() || null,
				});
				if (outcome === null) return notFound("service", input.serviceId);
				if ("refusal" in outcome) return refused(outcome.refusal);
				if (outcome.data.created) {
					invalidateProjects(actor);
					// The seller owns what was just made (Decision #427); their feed must show it.
					await invalidateUserProjects(blueprint?.freelancer_profile_id ?? "");
				}
				return settled(outcome.data);
			} catch (error) {
				// A thrown live WRITE never falls back to the stub (see {@link liveWrite}).
				liveFailed("instantiateService", error);
				return fail(502, {
					message: "That could not be added to your projects — please try again.",
				});
			}
		}

		// The stub mirrors the door's currency rule, so the two paths refuse the same request.
		if (currency && currency !== (item.currency ?? "USD").toUpperCase()) {
			return fail(409, {
				message: `This service is priced in ${(item.currency ?? "USD").toUpperCase()}.`,
				errors: { currency: "currency_mismatch" },
			});
		}
		const result = instantiateDraft(input, {
			serviceId: item.id,
			title: item.title,
			stageCount: view.service?.stages.length ?? 0,
			userId: actor.userId,
			workspaceId: input.workspaceId,
		});
		if (result.created) {
			const owner = draftWriteOwner(actor, input.workspaceId);
			recordCreatedProject(
				owner,
				buildInstantiatedSetup(item, view, catalog.blueprintBySlug.get(item.id), result.draft),
				{ name: item.owner.name, avatar: item.owner.avatar || null, handle: item.owner.handle || null },
			);
			invalidateProjects({
				userId: actor.userId,
				contextId: input.workspaceId ?? actor.userId,
				contextType: input.workspaceId ? "team" : "personal",
			});
		}
		return settled(result);
	}

	/**
	 * Soft-archive a draft pipeline — the "Remove / Archive draft" secondary control.
	 *
	 * Nothing is hard-deleted (root CLAUDE.md §7): the status becomes `archived`, the row and its audit
	 * trail stay, and the listing's primary control reverts to "Add to Projects" because
	 * {@link findDraft} deliberately does not return archived rows.
	 *
	 * It refuses a draft that has already been funded. That is not caution — an archived project whose
	 * stage holds escrowed money is a project whose money has nowhere to go, and the recovery path for
	 * one is a support ticket rather than a button.
	 *
	 * Live, that check and the archive are one `marketplace.archive_service_draft` transaction (the
	 * archive itself through `projects.set_project_status`), so a stage funded between a check here and
	 * a write there cannot be archived with its money in it.
	 */
	static async archiveDraft(
		input: ArchiveDraftInput,
		actor: ReadActor,
	): Promise<ServiceResult<{ draft: PipelineDraft }>> {
		const denied = requireIdentity<{ draft: PipelineDraft }>(actor, "manage your drafts");
		if (denied) return denied;
		const live = await liveWrite<{ draft: PipelineDraft }>(
			"archiveDraft",
			actor,
			input.projectId,
			"Draft archived.",
			(a) => archiveServiceDraftRow(a, input.projectId, input.reason ?? null),
			"draft",
		);
		if (live) return live;

		const current = getDraft(input.projectId, actor.userId);
		if (!current) return fail(404, { message: "That draft is no longer in your projects." });
		if (current.fundedStageCount > 0) {
			return fail(409, {
				message: "This project has funded work in it and cannot be archived from here.",
				errors: { projectId: "has_funded_stages" },
			});
		}
		const draft = archiveDraft(input.projectId, actor.userId);
		if (!draft) return fail(404, { message: "That draft is no longer in your projects." });
		// The project the instantiation minted for the ordinary reads archives with its draft, so the
		// feed and the Add-to-project menu stop offering an engagement the listing no longer claims.
		const owner = draftWriteOwner(actor, null);
		const created = storedCreatedProject(owner, draft.slug);
		if (created) {
			recordProjectArchive(owner, { id: created.id, slug: created.slug }, new Date().toISOString());
		}
		return ok({ draft }, { message: "Draft archived." });
	}

	/**
	 * Archive every un-funded service draft idle for {@link DRAFT_IDLE_DAYS} days.
	 *
	 * The scheduled counterpart of {@link ProjectBackendService.archiveDraft}, and the TypeScript twin
	 * of `projects.fn_archive_stale_service_drafts`. Both call the SSOT's own `draftIsStale`, so the
	 * job and the app cannot drift into different definitions of stale.
	 *
	 * It exists on this side as well as in SQL because with `PROJECTS_BACKEND_LIVE` off there is no
	 * database to run the job — and a rule that only exists on the path nobody is exercising is a rule
	 * nobody has tested.
	 */
	static sweepStaleDrafts(now?: number): ServiceResult<{ archived: PipelineDraft[] }> {
		const archived = sweepStaleDrafts(now);
		return ok({ archived }, {
			message: archived.length === 0
				? "No stale drafts to archive."
				: `Archived ${archived.length} stale ${archived.length === 1 ? "draft" : "drafts"}.`,
		});
	}
}
