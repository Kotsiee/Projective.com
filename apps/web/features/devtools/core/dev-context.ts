/**
 * dev-context.ts — the DEVELOPMENT-ONLY runtime context override store.
 *
 * The signal-first equivalent of a "DevContext provider" (root CLAUDE.md §3 forbids React-context
 * providers in favour of `@preact/signals`). It lets a developer simulate, at runtime, a different
 * persona/account type, entity ownership, and team/business role — without re-authenticating — so
 * chrome and capability gates can be exercised from every angle.
 *
 * It is intentionally **non-invasive**: rather than rewiring every surface, it exposes (a)
 * {@link applyDevContext} to derive an overridden {@link UserContext} from the real one, (b)
 * {@link devOwnerOverride} for ownership gates, and (c) a `data-dev-*` attribute + a `pj:devcontext`
 * `CustomEvent` seam any surface can observe. The whole module is imported only by
 * `apps/web/features/devtools/*`, which Vite excludes from production, so none of this ships.
 *
 * Nothing here grants real access — like User Context Hydration it only changes what the developer's
 * own browser draws; RLS + the route guards remain the real gates.
 */

import { signal } from "@preact/signals";
import type { ContextRole, ContextType, UserContext } from "@projective/types/auth";
import type { ProjectAccess, ProjectStatus } from "@projective/types/projects";
import { encodeLandingSim, LANDING_SIM_COOKIE } from "@features/projects/core/landing-sim.ts";
import {
	BUSINESS_PAGE_SIM_COOKIE,
	type BusinessPageSim,
} from "@features/profile/core/business-page-sim.ts";
import { TEAM_PAGE_SIM_COOKIE, type TeamPageSim } from "@features/profile/core/team-page-sim.ts";
import { REVIEW_STATE_SIM_COOKIE } from "@features/reviews/core/review-state-sim.ts";
import {
	SALE_REQUEST_SIM_COOKIE,
	type SaleRequestSim,
} from "@features/projects/core/sale-request-sim.ts";
import type { ReviewState } from "@projective/types/reviews";
import { DISCOVERY_SIM_COOKIE, encodeDiscoverySim } from "@features/explore/core/discovery-sim.ts";
import {
	encodePlanCheckoutSim,
	encodePricingSim,
	PLAN_CHECKOUT_SIM_COOKIE,
	PRICING_SIM_COOKIE,
} from "@features/pricing/core/pricing-sim.ts";
import { GEO_SIM_COOKIE } from "@web/utils/preference-cookies.ts";
import {
	CONTEXT_RANKING_OVERRIDE_COOKIE,
	EMBEDDINGS_OVERRIDE_COOKIE,
} from "@projective/types/explore";
import {
	CHANNEL_LIVENESS_OVERRIDE_COOKIE,
	EMAIL_DELIVERABILITY_OVERRIDE_COOKIE,
} from "@projective/types/comms";
import {
	AGE_OVERRIDE_COOKIE,
	CAPTCHA_OVERRIDE_COOKIE,
	OPERATOR_MODE_OVERRIDE_COOKIE,
	SSO_OVERRIDE_COOKIE,
	AAL_OVERRIDE_COOKIE,
	TERMS_DUE_OVERRIDE_COOKIE,
} from "@projective/types/auth";
import { MALWARE_OVERRIDE_COOKIE, MODERATION_OVERRIDE_COOKIE } from "@projective/types/files";
import {
	CHECKOUT_PAYMENT_SIM_COOKIE,
	FX_CHECKOUT_OVERRIDE_COOKIE,
	OPERATOR_DESK_OVERRIDE_COOKIE,
	PAYOUT_OVERRIDE_COOKIE,
	PLAN_GATES_OVERRIDE_COOKIE,
	WALLET_PROCESSOR_SIM_COOKIE,
	WALLET_VERIFICATION_SIM_COOKIE,
} from "@projective/types/finance";
import { NOTICE_FORM_OVERRIDE_COOKIE, REPORT_DESK_OVERRIDE_COOKIE } from "@projective/types/ops";
import { logger } from "@web/utils/logger.ts";
import { readStored, removeStored, SessionKeys, writeStored } from "@web/utils/storage-keys.ts";
import {
	DEV_SEAM_EVENT,
	type DevAccountLifecycle,
	type DevDataExport,
	type DevErasureCheck,
	type DevAgeRestriction,
	type DevAutoFundMode,
	type DevAvailabilityConflict,
	type DevBasketScenario,
	type DevBankPayout,
	type DevDelivery,
	type DevEntitlement,
	type DevPromotionState,
	type DevBusinessKyb,
	type DevBusinessPlanGates,
	type DevCaptcha,
	type DevMalware,
	type DevModeration,
	type DevSso,
	type DevAal,
	type DevCatalogueAnalytics,
	type DevCheckoutGate,
	type DevCheckoutPayment,
	type DevFileAccess,
	type DevClientPipeline,
	type DevDiscoveryActivity,
	type DevGroupSchedule,
	type DevDiscoveryViewer,
	type DevPricingViewer,
	type DevPlanCheckout,
	type DevRequestCountry,
	type DevDisputeState,
	type DevSessionCancelWindow,
	type DevSessionFiles,
	type DevTicketDispute,
	type DevFairExitFloor,
	type DevFairExitWindow,
	type DevStageStart,
	type DevDueDateProposal,
	type DevTicketHistory,
	type DevWorkloadReport,
	type DevChatEdits,
	type DevEmailConfirmation,
	type DevContextRanking,
	type DevEmbeddings,
	type DevFundingState,
	type DevFxCheckout,
	type DevLayoutDirection,
	type DevLowBalance,
	type DevEngagementOrigin,
	type DevPrepaidStages,
	type DevMemberClient,
	type DevMemberRole,
	type DevMessagingRole,
	type DevMicPermission,
	type DevEmailDeliverability,
	type DevPushPermission,
	type DevReliabilityHistory,
	type DevNotificationDelivery,
	type DevNotifications,
	type DevOperatorDesk,
	type DevReportsDesk,
	type DevNoticeForm,
	type DevOperatorMode,
	type DevPayoutReadiness,
	type DevTermsAcceptance,
	type DevPersona,
	type DevProfileSetup,
	type DevDiscoveryScore,
	type DevProjectOnboarding,
	type DevProjectType,
	type DevPromoDismissal,
	type DevProposalAllowance,
	type DevWorkload,
	type DevRevisionAllotment,
	type DevAutoApprove,
	type DevSaved,
	type DevSeamRole,
	type DevServiceSide,
	type DevServiceType,
	type DevSessionBookingStatus,
	type DevCalendarConnection,
	type DevConferencingConnection,
	type DevCalendarAuthoring,
	type DevCalendarInspect,
	type DevDiscoveryCall,
	type DevSessionState,
	type DevSettingsAttention,
	type DevSpendRequests,
	type DevStageAssignment,
	type DevSubmissionState,
	type DevTeamSettings,
	type DevTrustAdornments,
	type DevVerificationStamp,
	type DevWaitlistPlace,
	type DevWalletAurora,
	type DevWalletProcessor,
	type DevWalletVerification,
	personaCapabilities,
} from "@web/utils/dev-seam.ts";

// #region Shapes
/**
 * The persona / account type a developer can impersonate. Aliased to the shipping-safe
 * {@link DevPersona} in `@web/utils/dev-seam.ts` so the WRITE side (here) and the READ side (any
 * consuming surface, e.g. the `/projects` lane) share one vocabulary.
 */
export type DevAccountType = DevPersona;
/** The team/business role view a developer can impersonate. */
export type DevRole = DevSeamRole;
/** A simulated access toward the open engagement, or `auto` for the real one (Decision #144). */
export type DevProjectAccess = "auto" | ProjectAccess;
/** A simulated lifecycle status for the open engagement, or `auto` for the real one. */
export type DevProjectStatus = "auto" | ProjectStatus;
/** A simulated business `/:handle` state, or `auto` for the database's answer (Decision #244). */
export type DevBusinessPage = "auto" | BusinessPageSim;
/** A simulated team `/:handle` state, or `auto` for the database's answer (Teams P1). */
export type DevTeamPage = "auto" | TeamPageSim;
/** A simulated state of the open engagement's reviews, or `auto` for the database's (Decision #487). */
export type DevReviewState = "auto" | ReviewState;
/** A simulated request to sell and the viewer's side of it, or `auto` for the database's (MARKETPLACE SC7). */
export type DevSaleRequest = "auto" | SaleRequestSim;
/** Whether every project's client reads as warned, or `auto` for the database's (Decision #486 (C)). */
export type DevClientTrust = "auto" | "warned";
/** The engagement delivery format a developer can impersonate (submissions ticket handling). */
export type {
	DevAccountLifecycle,
	DevDataExport,
	DevErasureCheck,
	DevAgeRestriction,
	DevAutoFundMode,
	DevAvailabilityConflict,
	DevPromotionState,
	DevFileAccess,
	DevBasketScenario,
	DevBankPayout,
	DevDelivery,
	DevEntitlement,
	DevBusinessKyb,
	DevBusinessPlanGates,
	DevCaptcha,
	DevMalware,
	DevModeration,
	DevSso,
	DevAal,
	DevCatalogueAnalytics,
	DevCheckoutGate,
	DevCheckoutPayment,
	DevClientPipeline,
	DevDiscoveryActivity,
	DevGroupSchedule,
	DevDiscoveryViewer,
	DevPricingViewer,
	DevPlanCheckout,
	DevRequestCountry,
	DevDisputeState,
	DevSessionCancelWindow,
	DevSessionFiles,
	DevEmailConfirmation,
	DevContextRanking,
	DevEmbeddings,
	DevFundingState,
	DevLayoutDirection,
	DevLowBalance,
	DevEngagementOrigin,
	DevPrepaidStages,
	DevMemberClient,
	DevMemberRole,
	DevMessagingRole,
	DevMicPermission,
	DevEmailDeliverability,
	DevPushPermission,
	DevReliabilityHistory,
	DevNotificationDelivery,
	DevNotifications,
	DevOperatorDesk,
	DevReportsDesk,
	DevNoticeForm,
	DevOperatorMode,
	DevPayoutReadiness,
	DevTermsAcceptance,
	DevProfileSetup,
	DevDiscoveryScore,
	DevProjectType,
	DevProposalAllowance,
	DevWorkload,
	DevRevisionAllotment,
	DevAutoApprove,
	DevSaved,
	DevServiceSide,
	DevServiceType,
	DevSessionBookingStatus,
	DevCalendarConnection,
	DevConferencingConnection,
	DevCalendarAuthoring,
	DevCalendarInspect,
	DevDiscoveryCall,
	DevSessionState,
	DevSettingsAttention,
	DevSpendRequests,
	DevStageAssignment,
	DevSubmissionState,
	DevTeamSettings,
	DevTrustAdornments,
	DevVerificationStamp,
	DevWaitlistPlace,
	DevWalletAurora,
	DevWalletProcessor,
	DevWalletVerification,
};

/** The full override set. `enabled` is the master switch — when off, {@link applyDevContext} is a pass-through. */
export interface DevOverrides {
	/** Master switch — when `false`, no override is applied anywhere. */
	enabled: boolean;
	/** Simulated persona / account type (`userPersona`). */
	accountType: DevAccountType;
	/**
	 * Simulated **active entity** — the specific workspace the developer is acting within (a scope id or
	 * `@handle`, e.g. a team or business). `""` = auto-derive from the persona. Consumed by surfaces that
	 * scope to a tenant (e.g. the `/projects` feed pins a Business persona to its owned workspace).
	 */
	activeEntity: string;
	/** Simulated entity ownership (`isOwner`) for the current project/service/product/article/profile. */
	isOwner: boolean;
	/** Simulated team/business role. */
	role: DevRole;
	/**
	 * Simulated engagement delivery format. Consumed by the Submissions workflow — a pipeline/session
	 * engagement fulfils tickets (a ticket dropdown in the create-submission modal), a one-off has none.
	 */
	projectType: DevProjectType;
	/**
	 * Simulated service delivery model (task §4). A NEW axis, orthogonal to {@link projectType}, that
	 * discriminates a standard stage-based project/service from a 1-1 session and a group session.
	 * Consumed by the channel-header tab matrix (Calendar session-only; Tasks/Submissions hidden for
	 * sessions) and by the Project Details sidebar (the session sidebar layouts).
	 */
	serviceType: DevServiceType;
	/** Simulated booking state of the session's next slot (upcoming-session widget proposal badge). */
	sessionBookingStatus: DevSessionBookingStatus;
	/** Whether the simulated viewer belongs to several sub-groups in a group session (task §4). */
	multiSubGroup: boolean;
	/**
	 * Whether the simulated freelancer is assigned to the active stage. Consumed by the channel-header
	 * tab gating — an unassigned freelancer loses the Submissions / Tasks / Calendar tabs on a stage.
	 */
	stageAssignment: DevStageAssignment;
	/**
	 * The lifecycle state of the simulated freelancer's active submission. Drives the middle-nav footer /
	 * crumb-bar action state machine (draft → upload/delete/submit; submitted/approved/revision → badge).
	 */
	submissionState: DevSubmissionState;
	/** Whether the client has defined stage/ticket tasks — drives the Tasks panel toggle's visibility. */
	hasTasks: boolean;
	/**
	 * Simulated onboarded-provider position for the project setup surface (`/projects/[projectId]`) —
	 * the post-onboarding immutability locks (project onboarded → the Project-type control locks; stage
	 * onboarded → that stage's ticket price locks).
	 *
	 * Its own axis because the counts are SERVER facts (`projects.stage_assignments`) that no form
	 * control writes: the only other way to see a locked setup surface is to genuinely onboard a
	 * freelancer onto a project. `first_stage` is the value worth having — it is the only one that
	 * distinguishes a per-stage lock from a project-wide one.
	 */
	projectOnboarding: DevProjectOnboarding;
	/**
	 * Simulated access toward the open engagement — owner · participant · prospect — for the dispatch
	 * of `/projects/[slug]` (Decision #144): an owner's Overview, a participant's, or a prospect sent to
	 * the public listing. `auto` defers to the server's real answer.
	 *
	 * Unlike every axis above, this one is decided SERVER-side, before a byte of the page renders — so
	 * the `data-dev-*` seam cannot reach it. {@link reflect} also writes it into the `pj.dev.landing`
	 * cookie, which the project middleware honours in development only, and the panel reloads the page.
	 */
	projectAccess: DevProjectAccess;
	/**
	 * Simulated lifecycle status for the same dispatch — a draft sends its owner to `/details`, a
	 * closed engagement's Overview reads as a record. `auto` defers to the real status. Server-side, so
	 * it rides the same cookie as {@link projectAccess}.
	 */
	projectStatus: DevProjectStatus;
	/**
	 * Simulated side of a bought service (Decision #456): its `client` (an owner-side view that cannot
	 * configure it, offered Cancel service) or its `provider` (a participant that configures it). The
	 * landing reads it server-side through the same cookie as {@link projectAccess}; the lane reads it
	 * from the seam (`data-dev-service-side`). Only a service changes; `auto` defers to the server.
	 */
	serviceSide: DevServiceSide;
	/**
	 * Simulated state of a business's `/:handle` (BP1, Decision #244): a member's view of a draft,
	 * archived or invite-only business (the member notice), or `missing` — the page as an outsider
	 * meets it (the "Profile not found" 404). Both seeded businesses are active and public, so this is
	 * the only route to those states. Server-side, through the `pj.dev.business-page` cookie the
	 * profile middleware honours in development only; the panel reloads a profile page to apply it.
	 */
	businessPage: DevBusinessPage;
	/**
	 * Simulated state of a team's `/:handle` (Teams P1): a member's view of a draft, archived or
	 * invite-only team (the member notice, with its link to Settings for a `manage_settings` holder), or
	 * `missing` — the page as an outsider meets it (the "Profile not found" 404). Every seeded team is
	 * active and public, so this is the only route to those states. Server-side, through the
	 * `pj.dev.team-page` cookie the profile middleware honours in development only; the panel reloads
	 * a profile page to apply it.
	 */
	teamPage: DevTeamPage;
	/**
	 * Simulated state of the open engagement's reviews (Decision #487): the Overview's Reviews block and
	 * the review dialog restated as open (nothing written) · reviewed (editable) · locked (replied to, or
	 * its window closed) · withdrawn · closed (never written). A page with nothing to review gets one
	 * sample provider. Server-side, through the `pj.dev.review-state` cookie the Overview honours in
	 * development only; the panel reloads a project page to apply it. A write still meets the doors.
	 */
	reviewState: DevReviewState;
	/**
	 * Simulated request to sell (MARKETPLACE SC7, Decision #493): the Overview's "Requests to sell" block
	 * and its dialog as the maker who may ask · waiting · granted · declined, or as the client deciding.
	 * Server-side, through the `pj.dev.sale-request` cookie the Overview honours in development only; the
	 * panel reloads a project page to apply it. A write still meets the doors.
	 */
	saleRequest: DevSaleRequest;
	/**
	 * Simulated Client Trust Score warning (Decision #486 (C)): `warned` restates every project's client
	 * as below 3.00 from 3 reviews, so Apply on a listing and Accept request in a thread open the
	 * Informed Consent dialog first. Client-side, through `data-dev-client-trust`; the acknowledgement it
	 * posts is a no-op at the door, which still answers the database's real state.
	 */
	clientTrust: DevClientTrust;
	/**
	 * Simulated acting-member view for the Members tab (task §4) — the four access conditions the roster
	 * rules branch on (Owner/Admin · Manager · Freelancer assigned · Freelancer unassigned). Consumed by
	 * the roster island to re-simulate the viewer's capabilities + visible member set.
	 */
	memberRole: DevMemberRole;
	/** Whether the Members tab should surface a pending-invitation queue (task §4). */
	hasPendingInvites: boolean;
	/** Whether the Members tab's Requests section should carry open applications. */
	hasPendingRequests: boolean;
	/**
	 * Whether the Members tab's engagement is billed to a business client (Decision #294). Only a
	 * business lets an admin/manager seat manage tickets, and the fixtures carry none, so `business` is
	 * the only runtime route to the row action that grants it. `auto` defers to the server.
	 */
	memberClient: DevMemberClient;
	/**
	 * Whether the open engagement is a client project or a service the client bought (Decision #421).
	 * On a service only the freelancer working it adds stages, so every Add stage control follows it.
	 * The fixtures carry no service, so `service` is the only runtime route to that rule on dev:mock.
	 */
	engagementOrigin: DevEngagementOrigin;
	/**
	 * Simulated `/messages` inbox view (task §4) — a NEW axis selecting which advanced-filter set the
	 * inbox sidebar shows (provider-side vs buyer-side) and whether auto-responses are offered. Consumed
	 * by the messaging sidebar + settings modal to re-simulate the role-specific chrome.
	 */
	messagingRole: DevMessagingRole;
	/**
	 * Simulated microphone permission for the chat composer's voice memo — a NEW axis reaching the
	 * capture states that otherwise require changing real browser settings and reloading: a persisted
	 * block, a browser without `MediaRecorder`, and the slow-grant connecting window. `granted` still
	 * asks the real device; nothing here fabricates audio.
	 */
	micPermission: DevMicPermission;
	/** Simulated document layout direction (LtR/RtL) — verifies the whole surface mirrors under `dir="rtl"`. */
	layoutDirection: DevLayoutDirection;
	/**
	 * Simulated setup position of the viewer's own profile — the header account popover's completion
	 * ring, next-step call to action and presence pip. Substitutes what the SQL completeness rule would
	 * answer (Decision #155); `auto` defers to the real `GET /api/user/setup`.
	 */
	profileSetup: DevProfileSetup;
	/**
	 * Simulated Discovery Score of the viewer's own seller profile or team — the score card on Home,
	 * the owner's profile and the team console's Overview, and the account popover's score row.
	 * Substitutes what `search.get_discovery_readiness` would answer (Decision #675); `auto` shows the
	 * real read.
	 */
	discoveryScore: DevDiscoveryScore;
	/**
	 * How the `/wallet` hero's live aurora is chosen: `auto` runs the shipping gates and watchdog,
	 * `static` keeps the resting CSS gradient, `animated` forces the shader past the hardware gates and
	 * the watchdog (still honouring reduced motion and a hidden page). Its own axis because core count,
	 * device memory and frame times are device facts no page control can change.
	 */
	walletAurora: DevWalletAurora;
	/**
	 * The wallet overview's failed-bank-payout notice (FBP SV8; Decision #337, ruling M9): `auto` the
	 * server's read, `failed` the notice a refused bank payout leaves, `repaid` none, as once a later
	 * bank payout re-pays it. Its own axis because only a bank's `payout.failed` sets it.
	 */
	bankPayout: DevBankPayout;
	/**
	 * Who the wallet treats the viewer as (FBP UI3, FCA R13): `auto` the real viewer, else a step of the
	 * verification gate (`unverified` · `pending` · `verified_not_ready` · `ready`), so each draws its
	 * lock or none. Its own axis because KYC and the payout account are server facts: the wallet read
	 * applies it to the viewer through `pj.dev.wallet-verification`, in development only.
	 */
	walletVerification: DevWalletVerification;
	/**
	 * Whether the wallet treats the payment processor as connected (FBP UI3, FCA R13): `auto` the
	 * deployment's key, `up` or `down`, so the processor's locks show or lift. Server-side through
	 * `pj.dev.wallet-processor`, in development only; the processor itself answers as it really is.
	 */
	walletProcessor: DevWalletProcessor;
	/**
	 * The `/settings` attention dashboard and lane marks: the real facts, a fully set-up account, or
	 * every rule tripped once. Its own axis because KYC, payout and connector states are server facts
	 * no settings control can change (Decision #150).
	 */
	settingsAttention: DevSettingsAttention;
	/**
	 * Settings → Account's handle policy and lifecycle: the real reads, a handle inside its correction
	 * window or locked, or a freelancer removal or account deletion scheduled. Its own axis because
	 * those are server clocks no control can reach without really changing a handle or scheduling an
	 * erasure (Decision #156).
	 */
	accountLifecycle: DevAccountLifecycle;
	/**
	 * How Settings → Account's erasure asks the person to confirm it is them (Decision #743): the real
	 * read, or a code, the current password, or a Google sign-in. Its own axis because which one a
	 * person gets is a fact of their account (an authenticator, a password, a Google identity) that no
	 * other control reaches.
	 */
	erasureCheck: DevErasureCheck;
	/**
	 * Settings → Account's "Download your data": the real read, or a request none yet, being prepared,
	 * ready, expired or failed, a stale sign-in, or an erasure scheduled. Its own axis because the
	 * export job and the 24-hour limit are server clocks no control can reach (Decision #450).
	 */
	dataExport: DevDataExport;
	/**
	 * The proposal allowance the popover meter, the lane disclosure and the apply modal render
	 * (Decision #154): the real read, or a substituted status — plenty, low, paced (enforced or soft),
	 * the week spent, or a one-member team. Its own axis because tokens, the drip clock and a roster are
	 * server facts no control can reach without spending real proposals.
	 */
	proposalAllowance: DevProposalAllowance;
	/**
	 * The caller's own workload the gauge and the Claim capacity line render (PROJECTS ST4): the real
	 * read, or room left, under one standard ticket of room, or the cap filled. Its own axis because
	 * Σ W_i is a server fact no control reaches without claiming real tickets.
	 */
	workload: DevWorkload;
	/**
	 * The verification stamp the account popover and the profile hero draw (Decision #155). Raising it
	 * fires the milestone celebration, so the toast and the stamp animation are reachable without a
	 * provider webhook.
	 */
	verificationStamp: DevVerificationStamp;
	/** The earned trust signals the profile hero lists (Decision #155): stored, none, first-tier or top-tier. */
	trustAdornments: DevTrustAdornments;
	/**
	 * The delivery history behind a team's Standing factors (PM-WP5b, Decision #609): the server's read,
	 * every efficiency term below the minimum history ("Not enough history yet"), or measured.
	 */
	reliabilityHistory: DevReliabilityHistory;
	/**
	 * The per-ticket funding state the funding status line renders (Decision #165): `auto` shows the
	 * server's `deriveFundingState`; any state renders that state with the card's real amount. Its own
	 * axis because a hold, a refused hold and a pending card payment move money to reach.
	 */
	fundingState: DevFundingState;
	/**
	 * A ticket's prepaid later stages (Decision #430): `auto` shows the server's `reserved` escrows, `none`
	 * none, `later` every stage after the one the ticket is funded in — on the funding line and in the
	 * stage pickers. Display only; the server still answers from the real escrows.
	 */
	prepaidStages: DevPrepaidStages;
	/**
	 * The submission review's revision allotment (Decision #167): `auto` shows the stage's real terms,
	 * `exhausted` uses the free rounds up (Buy a revision), `paid` opens a funded paid round on the
	 * active unit (the freelancer's "you can start"). Its own axis because both move only on a real
	 * review or a real payment.
	 */
	revisionAllotment: DevRevisionAllotment;
	/**
	 * The ghosting auto-approve (Decision #599): `due_in_7_days` / `due_tomorrow` put the submission in
	 * review with its automatic approval that far ahead, `auto_approved` shows it accepted by the
	 * platform. Its own axis because the date is the server's and only the hourly sweep approves.
	 */
	autoApprove: DevAutoApprove;
	/**
	 * The business auto-fund mode the Billing module shows (PRODUCT_SPEC §Escrow, Wallets & Finance #4);
	 * `from_wallet` also previews a funded ticket's "Auto-funded from wallet" line. Its own axis because the
	 * real mode only acts on a refused hold.
	 */
	autoFundMode: DevAutoFundMode;
	/** The Billing module's low-balance warning: `below` shows it, `above` hides it, `auto` reads the floor. */
	lowBalance: DevLowBalance;
	/**
	 * The KYB picture a business's Verification module shows (BU4): unverified, in review, action
	 * needed or verified. Its own axis because a business's KYB is written only by Stripe's account
	 * updates; the locks and every money door still read the stored status.
	 */
	businessKyb: DevBusinessKyb;
	/**
	 * The lifecycle a team's Settings module shows (Teams C6): draft (Publish in the header band),
	 * active (Archive…), an archive held back by a held escrow or by live work (the blockers, each with
	 * its link), or archived with Restore as active / as a draft. Its own axis because every seeded team
	 * is active with nothing in flight; Publish, Archive and Restore still ask the server.
	 */
	teamSettings: DevTeamSettings;
	/**
	 * A session's server-only facts (Decision #171): a full cohort, a sitting in progress, every sitting
	 * over, and a seat escrow waiting out the 24-hour window. Each takes a real booking, a real clock or
	 * the auto-release sweep to reach, so the listing lane and the session sidebar preview them here.
	 */
	sessionState: DevSessionState;
	/**
	 * The viewer's place on a group-session listing's waitlist (Decision #455): waiting in the queue,
	 * a seat held by an invite, or an invite that lapsed. Each takes a real queue, a freed seat and the
	 * invite job to reach, so the listing lane previews them here.
	 */
	waitlistPlace: DevWaitlistPlace;
	discoveryCall: DevDiscoveryCall;
	/** How a picked `/calendar` entry opens, whatever the reader's setting says (Decision #388). */
	calendarInspect: DevCalendarInspect;
	/**
	 * Whether a team's or business's calendar draws its authoring controls (Decision #725): as a
	 * `manage_calendar` holder, as a member without it, or as the viewer really is.
	 */
	calendarAuthoring: DevCalendarAuthoring;
	/** Whether the viewer has an account a meeting room can be made on (Decision #383, ruling R2). */
	conferencingConnection: DevConferencingConnection;
	/** The viewer's connected calendar and whether it publishes (Decision #383, ruling R3). */
	calendarConnection: DevCalendarConnection;
	/**
	 * A session's no-show dispute (Decision #212): nothing reportable, a sitting the attendee may report,
	 * each live status and each ruling. Each takes a real claim, a room's logs, a counterparty or an
	 * operator to reach, so the session sidebar's dispute section previews them here.
	 */
	disputeState: DevDisputeState;
	/**
	 * What the session sidebar's seat Cancel states before the press (Decision #343, ruling C2 (b)):
	 * `auto` · `refundable` · `grace` · `forfeit` · `provider_moved` · `dissent_exit` (#344 (f)). Each
	 * takes a booking at the right
	 * hour or a provider's late move to reach.
	 */
	sessionCancelWindow: DevSessionCancelWindow;
	/**
	 * The session sidebar's plan files (MARKETPLACE SC12, Decision #638): `auto` · `open` · `shut` ·
	 * `none`. A preview over the server's list; the file door still decides what downloads.
	 */
	sessionFiles: DevSessionFiles;
	/** The ticket view's dispute entry (PROJECTS EX2): `auto` · `none` · `raisable`. */
	ticketDispute: DevTicketDispute;
	/**
	 * Every ticket's Fair Exit floor in the stage, ticket and engagement confirmations (PM-WP4a):
	 * `auto` · `0` · `50` · `100`. A floor needs elapsed time or a submission to reach.
	 */
	fairExitFloor: DevFairExitFloor;
	/**
	 * The ticket view's Fair Exit contest window (Decision #594): `auto` · `none` · `open` ·
	 * `contested` · `settled`. A window needs an exit, a contest or 48 hours to reach.
	 */
	fairExitWindow: DevFairExitWindow;
	/**
	 * When a waiting stage opens, on every stage (PM-D7b, Decision #608): `auto` · `open` · `waiting`
	 * ("Starts when … completes") · `opening_scheduled` ("Opens …"). Waiting needs a predecessor that
	 * has not completed to reach.
	 */
	stageStart: DevStageStart;
	/**
	 * Whether every ticket reads as having history (PM-WP4b): `auto` · `untouched` (Delete) ·
	 * `has_history` (Archive). History needs a claim, a hold or a submission to reach.
	 */
	ticketHistory: DevTicketHistory;
	/**
	 * The open ticket's workload report (PM-WP5a): `auto` · `none` · `open_as_reporter` (the viewer filed
	 * it; work paused) · `open_as_client` (a reviewer's countdown and Raise W_i) · `adjusted` · `lapsed`.
	 */
	workloadReport: DevWorkloadReport;
	/**
	 * The open ticket's due-date proposal (PM-WP6): `auto` · `none` · `proposed_by_viewer` (waiting on
	 * the other side) · `proposed_to_viewer` (Accept and Decline). A proposal needs a claimed ticket.
	 */
	dueDateProposal: DevDueDateProposal;
	/** A chat's edit rules (PROJECTS CH1): `auto` · `open` · `archived` · `dispute`. */
	chatEdits: DevChatEdits;
	/**
	 * The header drawer's and `/notifications`' inbox (DESIGN_SYSTEM §D.9): the real one, none at all,
	 * many unread across every category, or a realtime burst of arrivals. Its own axis because an
	 * empty inbox, a full one and a run of new events all need someone else's actions to reach.
	 */
	notifications: DevNotifications;
	/**
	 * Settings → Notifications' channel delivery: the server's liveness map, every outbound channel
	 * drawn as delivering (`live`), or none (`off`). Its own axis because a live channel needs the
	 * dispatcher and a provider configured. Server-side, through the `pj.dev.notification-delivery`
	 * cookie; nothing is sent either way.
	 */
	notificationDelivery: DevNotificationDelivery;
	/**
	 * Settings → Account's email deliverability (COMMS NT3): the suppression list, every address drawn
	 * fine (`deliverable`), or the primary drawn as bounced hard (`bounced`), so the undeliverable
	 * notice and its "Confirm again" control show without a real bounce. Server-side, through the
	 * `pj.dev.email-deliverability` cookie; no suppression is written either way.
	 */
	emailDeliverability: DevEmailDeliverability;
	/**
	 * Settings → Notifications' "Alerts on this device" (COMMS NT4): the real browser, or one state of
	 * the control (never asked, subscribed, blocked, no Push API, iOS outside a Home-Screen app).
	 * Client-side only; a press still uses the real browser.
	 */
	pushPermission: DevPushPermission;
	/**
	 * The header basket drawer: the real basket, an empty one, a switcher holding personal + team +
	 * business baskets, or a basket with an unavailable line. Its own axis because a second paying
	 * account and a delisted item both take other people's actions to reach.
	 */
	basketScenario: DevBasketScenario;
	/**
	 * A purchase's files on the purchases view and the confirmation (`pj.dev.delivery`, Decision #488):
	 * ready, still being prepared after publishing, or a failed copy. Its own axis because the copy into
	 * `originals` finishes in moments and never fails on demand.
	 */
	delivery: DevDelivery;
	/**
	 * A purchase's standing on the purchases view (`pj.dev.entitlement`, Decision #488): live, refunded,
	 * or nothing bought. Its own axis because a refund waits on MONEY's refund doors and a seller.
	 */
	entitlement: DevEntitlement;
	/**
	 * A business checkout's gate on the payment step (Decision #243): a refusal offering Request
	 * approval, a request waiting or approved, nobody else able to approve, the business wallet short,
	 * or KYB. Its own axis because each takes a threshold, an envelope, a second member's decision or a
	 * Stripe KYB update to reach; the server still decides every Pay and every request.
	 */
	checkoutGate: DevCheckoutGate;
	/**
	 * What Pay's payment answers (audits/finance.md CO29): the real answer, or — after every real check has
	 * passed — a declined card, the bank's 3-D Secure step, the processor unreachable, a card charged
	 * whose order was refused (the money left in the wallet), or the order door's `price_changed` /
	 * `promo_exhausted` / `promo_already_used`. Its own axis because none of these can be made to happen
	 * on cue. Server-side,
	 * through the `pj.dev.checkout-payment` cookie `POST /api/checkout/create` reads in development
	 * only; the processor's answers replace a card or express charge, the door's any route's.
	 */
	checkoutPayment: DevCheckoutPayment;
	/**
	 * Paying in one's own currency (Decision #436): let the database's `fx_checkout_enabled` decide, or
	 * turn it on or off for this browser, so a buyer is charged in their billing currency through a
	 * locked quote or in the listing's, side by side, without touching the shared switch. Server-side,
	 * through the `pj.dev.fx-checkout` cookie and a header: `on` counts only in a seeded local database.
	 */
	fxCheckout: DevFxCheckout;
	/**
	 * A business Spend module's request queue (Decision #246): none, two waiting on the viewer, the
	 * viewer's own (Withdraw), the decided history in every terminal state (withdrawn included), or the
	 * viewer as an approver of a business still in KYB. Its own axis because each takes another member's
	 * request, a decision or a KYB update to reach; every decision and withdrawal still reaches the server.
	 */
	spendRequests: DevSpendRequests;
	/**
	 * The saved set behind `/saved` and every star / save control: the real one, nothing saved, or
	 * saved items of every kind in two collections (Decision #180). Its own axis because filling every
	 * kind by hand takes a project, a conversation, a file and a listing.
	 */
	saved: DevSaved;
	/**
	 * The Explore Home's dismissible promo slots: the device's stored dismissals, every slot shown, or
	 * every slot dismissed. Its own axis because a dismissal lives in one browser's storage, and undoing
	 * it otherwise means clearing site data.
	 */
	promoDismissal: DevPromoDismissal;
	/**
	 * The Explore Home's personal rails as a cold-start viewer would see them: the real history, no
	 * history (so "Picked for you" falls back to stated interests), or no signals at all. Server-side —
	 * mirrored into the `pj.dev.discovery` cookie — because a fresh account is otherwise the only way
	 * to reach it.
	 */
	discoveryViewer: DevDiscoveryViewer;
	/**
	 * The Trending rail on a quiet platform: real activity, or none (the "New on Projective" fallback).
	 * Server-side, through the same cookie; otherwise three accounts must open the same thing to flip it.
	 */
	discoveryActivity: DevDiscoveryActivity;
	/**
	 * Who `/pricing` treats the viewer as: the real session, a guest, or a holder of one plan (SBP S6).
	 * It moves only which plan reads "Your plan" and which plane opens first, never a price. Server-side,
	 * mirrored into the `pj.dev.pricing` cookie, because the page decides both before it renders.
	 */
	pricingViewer: DevPricingViewer;
	/**
	 * The line `/pricing` shows after a plan checkout (SBP S4): Stripe's real return, or a paid, cancelled
	 * or failed-renewal notice forced without Stripe. Server-side, mirrored into `pj.dev.plan-checkout`.
	 */
	planCheckout: DevPlanCheckout;
	/**
	 * The country the edge says the request comes from (Decision #674): the real geo header, or GB, US,
	 * DE, CA, AU, IN or BR forced at the geo step of the GBP-first currency order. A currency chosen on
	 * this device or saved to the account still wins. Server-side, mirrored into `pj.dev.geo`; any page
	 * reloads, because every figure on it was drawn in the resolved currency.
	 */
	requestCountry: DevRequestCountry;
	/**
	 * Discovery's voyage-4 ranking (Decision #179): follow `EMBEDDINGS_ENABLED`, or force it on or off
	 * for this browser — search re-ranking and the `/view` "Similar" rail. Server-side, through the
	 * `pj.dev.embeddings` cookie; otherwise flipping it means editing the environment and restarting.
	 */
	embeddings: DevEmbeddings;
	/**
	 * Context-aware ranking (Decision #585): follow the embeddings switch, or force it on or off for
	 * this browser — a signed-in viewer's own context re-ranking their Home rails and sections and a
	 * browse in the recommended order. Server-side, through the `pj.dev.context-ranking` cookie.
	 */
	contextRanking: DevContextRanking;
	/**
	 * The `/verify` confirmation poll (Decision #185): the server's answer, or a substituted pending,
	 * confirmed-without-session ("Email confirmed — sign in") or confirmed-and-signed-in answer. Its
	 * own axis because confirming needs a real inbox and the stub backend never confirms.
	 */
	emailConfirmation: DevEmailConfirmation;
	/**
	 * The age guardrail (Decision #190): follow the token's `isRestricted` claim, act as a 13–15 or a
	 * 16–17 account (every buy/sell route answers the age 403; 13–15 also loses Marketing, ruling I4),
	 * or skip the routes' mirror so a real minor meets the database's own refusal. Server-side,
	 * through the `pj.dev.age` cookie.
	 */
	ageRestriction: DevAgeRestriction;
	/**
	 * The earning gate (Decision #196): let the database decide, or act as a person who has not verified
	 * their identity and payout account, so every route that lands a gig or creates a team answers the
	 * payout 403 with its Settings → Verification link. Server-side, through the `pj.dev.payout` cookie.
	 */
	payoutReadiness: DevPayoutReadiness;
	/**
	 * The business plan gates (Decision #230 (e)): let the environment's `business_plan_gates_enforced`
	 * switch decide, enforce them where it is off, or also act as Business Free — so a Pro business meets
	 * the PK402 upgrade refusal for monthly invoicing, spending caps and managers past two. Database-side,
	 * through the `pj.dev.plan-gates` cookie and a header that can only make a gate stricter.
	 */
	businessPlanGates: DevBusinessPlanGates;
	/**
	 * Operator mode (Decision #228 (A)): follow the token's `isOperator` claim, act as a freelancer in
	 * operator mode (Teams leave the chrome, `/teams*` is sent home, team create answers the persona
	 * 403), or skip those mirrors so a real operator meets the database's own refusal. Server-side,
	 * through the `pj.dev.operator-mode` cookie.
	 */
	operatorMode: DevOperatorMode;
	/**
	 * The re-accept gate (Decision #446): follow the token's `termsDue` claim, send the session to
	 * `/join?complete=terms` as a material new version would (`due`), or keep it out (`current`).
	 * Server-side, through the `pj.dev.terms` cookie; nothing is written, so accepting under `due`
	 * returns to the step until the axis is reset.
	 */
	termsAcceptance: DevTermsAcceptance;
	/**
	 * The auth forms' bot check (Decision #447): the environment's Turnstile keys, or Cloudflare's
	 * always-pass, always-fail or forced-interactive test pair. `fail` yields no token, so GoTrue
	 * refuses sign-in, recovery and resend, and `/join` refuses itself. Server-side, through the
	 * `pj.dev.captcha` cookie.
	 */
	captcha: DevCaptcha;
	/**
	 * The upload malware scan (T&S SN1): the environment's own scan, or a `clean`, `infected`,
	 * `macros` or `encrypted` (clean with that flag, #662) or `unavailable` answer without the safety node, for the `/files` hub, the media picker and `/contact`
	 * attachments. Server-side, through the `pj.dev.malware` cookie, honoured under
	 * `DENO_ENV=development` only.
	 */
	malware: DevMalware;
	/**
	 * The publication gate (T&S SN3): the environment's own NudeNet and OCR screen, or a `clean`,
	 * `flagged`, `suggestive` or `unavailable` answer without the safety node, for every picture bound
	 * for a public surface (avatars, showcases, listing media, group photos, a library picture made
	 * Public), and for every picture or video in a message the attachment screen covers (Decision
	 * #684). `suggestive` publishes the picture with the suggestive mark (#686), so a signed-in
	 * persona under 18 by their stored date of birth is shown it nowhere; the viewer's age is never
	 * simulated, since it is read from the database on every request.
	 * Server-side, through the `pj.dev.moderation` cookie, honoured under `DENO_ENV=development` only.
	 */
	moderation: DevModeration;
	/**
	 * The Enterprise SSO entry (Decision #336, ruling S7 (b)): follow `AUTH_SSO_ENABLED`, or force the
	 * `/login` and sign-in-dialog panel and `POST /api/auth/sso` on or off. Server-side, through the
	 * `pj.dev.sso` cookie; grants nothing, since GoTrue refuses every domain until SAML is configured.
	 */
	sso: DevSso;
	/**
	 * The session's two-step assurance (Decision #336, ruling I3; #612): follow the token, or read a
	 * STUB session as `aal1` (password only) or `aal2` (a code verified). Server-side, through the
	 * `pj.dev.aal` cookie, and only for a token that carries no `aal` of its own: a live GoTrue
	 * session always says what it proved. Grants nothing — GoTrue and the doors read the verified token.
	 */
	aal: DevAal;
	/**
	 * The operator dispute desk (Decision #212): let the database decide who is an operator, or render
	 * `/admin/disputes` with sample cases (`queue`) or none (`empty`) for anyone. Grants nothing — a
	 * ruling still goes to the database. Server-side, through the `pj.dev.operator` cookie.
	 */
	operatorDesk: DevOperatorDesk;
	/**
	 * The reviewer desk (T&S R3, Decision #632): let the database decide who is an operator, or render
	 * `/admin/reports` with sample reports (`samples`) or none (`empty`) for anyone. Grants nothing — a
	 * decision still goes to the database. Server-side, through the `pj.dev.reports` cookie.
	 */
	reportsDesk: DevReportsDesk;
	/**
	 * The public copyright notice form (`/legal/notice`, MARKETPLACE SC8): let
	 * `copyright_notices_enabled` decide (off until counsel, a 404), or render the form (`open`). Grants
	 * nothing — a notice sent from it still meets the door's refusal. Server-side, through `pj.dev.notice`.
	 */
	noticeForm: DevNoticeForm;
	/**
	 * The catalogue's Analytics fixture (plan §10): the fixture default, no events, a trickle under
	 * the sufficiency thresholds, or a full year. Reaches the fixture path as the `?sim=` the
	 * Analytics fetch appends; live reads ignore it.
	 */
	catalogueAnalytics: DevCatalogueAnalytics;
	/**
	 * The catalogue's client-pipeline fixture (plan §10): the fixture default, no buyers, buyers
	 * waiting on the seller, or every lane populated. Reaches the fixture path as `?sim=`.
	 */
	clientPipeline: DevClientPipeline;
	/**
	 * How a fixture group session's cohorts open (SC11): the fixture's fixed cohorts, or forced to
	 * fixed or to rolling weekly templates. Reaches the fixture path as `?schedule=`.
	 */
	groupSchedule: DevGroupSchedule;
	/**
	 * A simulated availability conflict in the listing workspace (plan §10): nothing bookable in the
	 * next 30 days. Drives the scheduler's `Issues` and the publish readiness on the client; a save
	 * still meets the real gate.
	 */
	availabilityConflict: DevAvailabilityConflict;
	/**
	 * The listing workspace's Promote control (Decision #454): the server's answer, or the control as
	 * a seller without the plan, free to promote, running here, or running on another listing.
	 * Client-only; a promote or stop still meets the real door.
	 */
	promotionState: DevPromotionState;
	/**
	 * The inspector's Access tab (Decision #402): the server's standing, or the tab as the owner, an
	 * editor, a viewer or a signed-out visitor sees it. Client-only; a save still meets the database.
	 */
	fileAccess: DevFileAccess;
}

/** Selectable option metadata for the switcher UI. */
export interface DevOption<T> {
	value: T;
	label: string;
}
// #endregion

// #region Constants
/** The inert default: simulation off, a neutral client with a plain "worker" (member) view. */
export const DEV_DEFAULTS: DevOverrides = {
	enabled: false,
	accountType: "client",
	activeEntity: "",
	isOwner: false,
	role: "worker",
	projectType: "pipeline",
	serviceType: "standard_project",
	sessionBookingStatus: "confirmed",
	multiSubGroup: false,
	stageAssignment: "assigned",
	submissionState: "draft",
	hasTasks: true,
	projectOnboarding: "auto",
	projectAccess: "auto",
	projectStatus: "auto",
	serviceSide: "auto",
	businessPage: "auto",
	teamPage: "auto",
	reviewState: "auto",
	saleRequest: "auto",
	clientTrust: "auto",
	memberRole: "owner_admin",
	hasPendingInvites: true,
	hasPendingRequests: true,
	memberClient: "auto",
	engagementOrigin: "auto",
	messagingRole: "freelancer",
	micPermission: "auto",
	layoutDirection: "ltr",
	profileSetup: "auto",
	discoveryScore: "auto",
	walletAurora: "auto",
	bankPayout: "auto",
	walletVerification: "auto",
	walletProcessor: "auto",
	settingsAttention: "auto",
	accountLifecycle: "auto",
	erasureCheck: "auto",
	dataExport: "auto",
	proposalAllowance: "auto",
	workload: "auto",
	verificationStamp: "auto",
	trustAdornments: "auto",
	reliabilityHistory: "auto",
	fundingState: "auto",
	prepaidStages: "auto",
	revisionAllotment: "auto",
	autoApprove: "auto",
	autoFundMode: "auto",
	lowBalance: "auto",
	businessKyb: "auto",
	teamSettings: "auto",
	sessionState: "auto",
	waitlistPlace: "auto",
	discoveryCall: "auto",
	calendarInspect: "auto",
	calendarAuthoring: "auto",
	conferencingConnection: "auto",
	calendarConnection: "auto",
	disputeState: "auto",
	sessionCancelWindow: "auto",
	sessionFiles: "auto",
	ticketDispute: "auto",
	fairExitFloor: "auto",
	fairExitWindow: "auto",
	stageStart: "auto",
	ticketHistory: "auto",
	workloadReport: "auto",
	dueDateProposal: "auto",
	chatEdits: "auto",
	notifications: "auto",
	notificationDelivery: "auto",
	emailDeliverability: "auto",
	pushPermission: "auto",
	basketScenario: "auto",
	delivery: "auto",
	entitlement: "auto",
	checkoutGate: "auto",
	checkoutPayment: "ok",
	fxCheckout: "auto",
	spendRequests: "auto",
	saved: "auto",
	promoDismissal: "auto",
	discoveryViewer: "auto",
	discoveryActivity: "auto",
	pricingViewer: "auto",
	planCheckout: "auto",
	requestCountry: "auto",
	embeddings: "auto",
	contextRanking: "auto",
	emailConfirmation: "auto",
	ageRestriction: "auto",
	payoutReadiness: "auto",
	businessPlanGates: "auto",
	operatorMode: "auto",
	termsAcceptance: "auto",
	captcha: "auto",
	malware: "auto",
	moderation: "auto",
	sso: "auto",
	aal: "auto",
	operatorDesk: "auto",
	reportsDesk: "auto",
	noticeForm: "auto",
	catalogueAnalytics: "auto",
	clientPipeline: "auto",
	groupSchedule: "auto",
	availabilityConflict: "auto",
	promotionState: "auto",
	fileAccess: "auto",
};

/** Account-type options in display order. */
export const ACCOUNT_TYPES: ReadonlyArray<DevOption<DevAccountType>> = [
	{ value: "client", label: "Client" },
	{ value: "freelancer", label: "Freelancer" },
	{ value: "team", label: "Team" },
	{ value: "business", label: "Business" },
];

/** Role options in display order. */
export const DEV_ROLES: ReadonlyArray<DevOption<DevRole>> = [
	{ value: "admin", label: "Admin" },
	{ value: "manager", label: "Manager" },
	{ value: "worker", label: "Worker" },
	{ value: "guest", label: "Guest" },
];

/** Project-type options in display order (the Submissions workflow ticket handling). */
export const DEV_PROJECT_TYPES: ReadonlyArray<DevOption<DevProjectType>> = [
	{ value: "pipeline", label: "Pipeline" },
	{ value: "one_off", label: "One-off" },
	{ value: "session", label: "Session" },
];

/** Service delivery model options in display order (task §4). */
export const DEV_SERVICE_TYPES: ReadonlyArray<DevOption<DevServiceType>> = [
	{ value: "standard_project", label: "Standard" },
	{ value: "normal_session", label: "1-1 Session" },
	{ value: "group_session", label: "Group Session" },
];

/** Session booking-status options in display order (upcoming-session proposal badge). */
export const DEV_SESSION_BOOKINGS: ReadonlyArray<DevOption<DevSessionBookingStatus>> = [
	{ value: "confirmed", label: "Confirmed" },
	{ value: "client_proposed", label: "Client proposed" },
	{ value: "freelancer_proposed", label: "You proposed" },
];

/** Freelancer stage-assignment options in display order. */
export const DEV_STAGE_ASSIGNMENTS: ReadonlyArray<DevOption<DevStageAssignment>> = [
	{ value: "assigned", label: "Assigned" },
	{ value: "unassigned", label: "Unassigned" },
];

/** Submission-state options in display order (the freelancer action state machine). */
export const DEV_SUBMISSION_STATES: ReadonlyArray<DevOption<DevSubmissionState>> = [
	{ value: "draft", label: "Draft" },
	{ value: "submitted", label: "Submitted" },
	{ value: "approved", label: "Approved" },
	{ value: "revision_requested", label: "Revision" },
];

/**
 * Simulated engagement-access options in display order (the `/projects/[slug]` dispatch, Decision
 * #144). `Auto` defers to the server; `Prospect` is the case no seeded fixture reaches.
 */
export const DEV_PROJECT_ACCESSES: ReadonlyArray<DevOption<DevProjectAccess>> = [
	{ value: "auto", label: "Auto" },
	{ value: "owner", label: "Owner" },
	{ value: "participant", label: "Participant" },
	{ value: "prospect", label: "Prospect" },
];

/** Simulated service-side options in display order (a bought service's client or provider, #456). */
export const DEV_SERVICE_SIDES: ReadonlyArray<DevOption<DevServiceSide>> = [
	{ value: "auto", label: "Auto" },
	{ value: "client", label: "Client" },
	{ value: "provider", label: "Provider" },
];

/** Simulated engagement-status options in display order (the same dispatch). */
export const DEV_PROJECT_STATUSES: ReadonlyArray<DevOption<DevProjectStatus>> = [
	{ value: "auto", label: "Auto" },
	{ value: "draft", label: "Draft" },
	{ value: "active", label: "Active" },
	{ value: "on_hold", label: "On hold" },
	{ value: "completed", label: "Completed" },
	{ value: "cancelled", label: "Cancelled" },
	{ value: "archived", label: "Archived" },
];

/**
 * Simulated business-page states in display order (Decision #244). `Auto` defers to the database;
 * the three reasons are a member's view, `Missing` an outsider's.
 */
export const DEV_BUSINESS_PAGES: ReadonlyArray<DevOption<DevBusinessPage>> = [
	{ value: "auto", label: "Auto" },
	{ value: "draft", label: "Draft" },
	{ value: "archived", label: "Archived" },
	{ value: "invite_only", label: "Invite-only" },
	{ value: "missing", label: "Missing (outsider)" },
];

/**
 * Simulated team-page states in display order (Teams P1). `Auto` defers to the database; the three
 * reasons are a member's view, `Missing` an outsider's.
 */
export const DEV_TEAM_PAGES: ReadonlyArray<DevOption<DevTeamPage>> = [
	{ value: "auto", label: "Auto" },
	{ value: "draft", label: "Draft" },
	{ value: "archived", label: "Archived" },
	{ value: "invite_only", label: "Invite-only" },
	{ value: "missing", label: "Missing (outsider)" },
];

/** Simulated review states in display order (Decision #487). `Auto` defers to the database. */
export const DEV_REVIEW_STATES: ReadonlyArray<DevOption<DevReviewState>> = [
	{ value: "auto", label: "Auto" },
	{ value: "open", label: "Open" },
	{ value: "reviewed", label: "Reviewed" },
	{ value: "locked", label: "Locked" },
	{ value: "withdrawn", label: "Withdrawn" },
	{ value: "closed", label: "Closed" },
];

/** Simulated requests to sell in display order (MARKETPLACE SC7). `Auto` defers to the database. */
export const DEV_SALE_REQUESTS: ReadonlyArray<DevOption<DevSaleRequest>> = [
	{ value: "auto", label: "Auto" },
	{ value: "can_request", label: "May ask" },
	{ value: "requested", label: "Asked" },
	{ value: "granted", label: "Granted" },
	{ value: "declined", label: "Declined" },
	{ value: "client_pending", label: "Client" },
];

/** The client-trust warning in display order (Decision #486 (C)). `Auto` defers to the database. */
export const DEV_CLIENT_TRUST: ReadonlyArray<DevOption<DevClientTrust>> = [
	{ value: "auto", label: "Auto" },
	{ value: "warned", label: "Warned" },
];

/**
 * Onboarded-provider options in display order (the project setup surface's immutability locks).
 * `Auto` defers to the server's real count; `First stage` is the per-stage proof case.
 */
export const DEV_PROJECT_ONBOARDINGS: ReadonlyArray<DevOption<DevProjectOnboarding>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "Nobody" },
	{ value: "first_stage", label: "First stage" },
	{ value: "all_stages", label: "All stages" },
];

/** Members-tab client options (Decision #294): whether a business is paying, so tickets can be delegated. */
export const DEV_MEMBER_CLIENTS: ReadonlyArray<DevOption<DevMemberClient>> = [
	{ value: "auto", label: "Auto" },
	{ value: "business", label: "Business" },
	{ value: "individual", label: "Individual" },
];

/** Engagement origin options (Decision #421): a client project, or a service its freelancer extends. */
export const DEV_ENGAGEMENT_ORIGINS: ReadonlyArray<DevOption<DevEngagementOrigin>> = [
	{ value: "auto", label: "Auto" },
	{ value: "project", label: "Client project" },
	{ value: "service", label: "Service" },
];

/** Members-tab acting-role options in display order (task §4). */
export const DEV_MEMBER_ROLES: ReadonlyArray<DevOption<DevMemberRole>> = [
	{ value: "owner_admin", label: "Owner / Admin" },
	{ value: "manager", label: "Manager" },
	{ value: "freelancer_assigned", label: "Freelancer (Assigned)" },
	{ value: "freelancer_unassigned", label: "Freelancer (Unassigned)" },
];

/** Messaging inbox-view options in display order (task §4) — selects the advanced-filter set. */
export const DEV_MESSAGING_ROLES: ReadonlyArray<DevOption<DevMessagingRole>> = [
	{ value: "freelancer", label: "Freelancer" },
	{ value: "client", label: "Client" },
	{ value: "business", label: "Business" },
];

/** Microphone-permission options in display order (chat composer voice capture). */
export const DEV_MIC_PERMISSIONS: ReadonlyArray<DevOption<DevMicPermission>> = [
	{ value: "auto", label: "Auto" },
	{ value: "prompt", label: "Prompt" },
	{ value: "granted", label: "Granted" },
	{ value: "denied", label: "Blocked" },
	{ value: "unsupported", label: "No support" },
];

/** Layout-direction options in display order (LtR/RtL). */
export const DEV_LAYOUT_DIRECTIONS: ReadonlyArray<DevOption<DevLayoutDirection>> = [
	{ value: "ltr", label: "LtR" },
	{ value: "rtl", label: "RtL" },
	{ value: "auto", label: "Auto" },
];

/**
 * Profile-setup options in display order (the account popover's ring, nudge and pip). `Auto` defers
 * to the real read; `New` is the 40% a finished sign-up reads, `Complete` the one state where the
 * percentage gives way to the verification status.
 */
export const DEV_PROFILE_SETUPS: ReadonlyArray<DevOption<DevProfileSetup>> = [
	{ value: "auto", label: "Auto" },
	{ value: "new", label: "New" },
	{ value: "live", label: "Live" },
	{ value: "complete", label: "Complete" },
];

/**
 * Discovery Score options in display order (Decisions #675, #690), each named by the journey phase it
 * stands in. `Auto` shows the real read; `Phase 1` has account details open; `Phase 2` is Foundation
 * with the eligibility gate shut; `Phase 3` is only a first offer from done; `Emerging`,
 * `Established` and `Top tier` are Phase 4 (growth) scores in each tier.
 */
export const DEV_DISCOVERY_SCORES: ReadonlyArray<DevOption<DevDiscoveryScore>> = [
	{ value: "auto", label: "Auto" },
	{ value: "account", label: "Phase 1 · Account" },
	{ value: "gated", label: "Phase 2 · Gated" },
	{ value: "setup", label: "Phase 3 · Go live" },
	{ value: "emerging", label: "Emerging" },
	{ value: "established", label: "Established" },
	{ value: "top_tier", label: "Top tier" },
];

/**
 * Wallet-aurora options in display order (the `/wallet` hero's live shader). `Animated` is the value
 * worth having: it runs the shader on a machine the hardware gates or the watchdog would refuse.
 */
export const DEV_WALLET_AURORAS: ReadonlyArray<DevOption<DevWalletAurora>> = [
	{ value: "auto", label: "Auto" },
	{ value: "static", label: "Static" },
	{ value: "animated", label: "Animated" },
];

/**
 * Bank-payout options in display order (the wallet overview's failed-payout notice). `Failed` is the
 * value worth having: it shows the notice no page control can raise.
 */
export const DEV_BANK_PAYOUTS: ReadonlyArray<DevOption<DevBankPayout>> = [
	{ value: "auto", label: "Auto" },
	{ value: "failed", label: "Failed" },
	{ value: "repaid", label: "Re-paid" },
];

/**
 * Wallet-verification options in display order, one per step of the wallet's verification gate. Each
 * non-`auto` value draws the lock that step leaves (or none, at `Ready`).
 */
export const DEV_WALLET_VERIFICATIONS: ReadonlyArray<DevOption<DevWalletVerification>> = [
	{ value: "auto", label: "Auto" },
	{ value: "unverified", label: "No KYC" },
	{ value: "pending", label: "Review" },
	{ value: "verified_not_ready", label: "No payout" },
	{ value: "ready", label: "Ready" },
];

/** Wallet-processor options in display order: `Down` draws the processor's locks a keyed machine hides. */
export const DEV_WALLET_PROCESSORS: ReadonlyArray<DevOption<DevWalletProcessor>> = [
	{ value: "auto", label: "Auto" },
	{ value: "up", label: "Connected" },
	{ value: "down", label: "Not connected" },
];

/** Settings-attention options in display order (the `/settings` dashboard and the lane's marks). */
export const DEV_SETTINGS_ATTENTIONS: ReadonlyArray<DevOption<DevSettingsAttention>> = [
	{ value: "auto", label: "Auto" },
	{ value: "clear", label: "All clear" },
	{ value: "all", label: "Everything" },
];

/** Account-lifecycle options in display order (Settings → Account). */
export const DEV_ACCOUNT_LIFECYCLES: ReadonlyArray<DevOption<DevAccountLifecycle>> = [
	{ value: "auto", label: "Auto" },
	{ value: "handle-window", label: "Handle: 1 left" },
	{ value: "handle-locked", label: "Handle locked" },
	{ value: "removal-scheduled", label: "Removal due" },
	{ value: "erasure-scheduled", label: "Erasure due" },
	{ value: "deletion-scheduled", label: "Deletion due" },
];

/** Erasure-confirmation options in display order (Settings → Account, Decision #743). */
export const DEV_ERASURE_CHECKS: ReadonlyArray<DevOption<DevErasureCheck>> = [
	{ value: "auto", label: "Auto" },
	{ value: "code", label: "Code" },
	{ value: "password", label: "Password" },
	{ value: "google", label: "Google" },
];

/** Data-export options in display order (Settings → Account, Decision #450). */
export const DEV_DATA_EXPORTS: ReadonlyArray<DevOption<DevDataExport>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None yet" },
	{ value: "preparing", label: "Preparing" },
	{ value: "ready", label: "Ready" },
	{ value: "expired", label: "Expired" },
	{ value: "failed", label: "Failed" },
	{ value: "reauth", label: "Sign in again" },
	{ value: "closing", label: "Erasure due" },
];

/**
 * Proposal-allowance options in display order. `Paced` is the value worth having: an enforced empty
 * buffer — the disabled submit and the live countdown, which no seeded persona sits at.
 */
export const DEV_PROPOSAL_ALLOWANCES: ReadonlyArray<DevOption<DevProposalAllowance>> = [
	{ value: "auto", label: "Auto" },
	{ value: "healthy", label: "Healthy" },
	{ value: "low", label: "Low" },
	{ value: "paced", label: "Paced" },
	{ value: "paced_soft", label: "Paced (unenforced)" },
	{ value: "weekly", label: "Week spent" },
	{ value: "team_draft", label: "Team unpublished" },
	{ value: "team_small", label: "Team < 2" },
];

/**
 * Workload options in display order. `At cap` is the value worth having: the over-cap sentence beside
 * Claim, which no seeded freelancer sits at.
 */
export const DEV_WORKLOADS: ReadonlyArray<DevOption<DevWorkload>> = [
	{ value: "auto", label: "Auto" },
	{ value: "normal", label: "Normal" },
	{ value: "near", label: "Near cap" },
	{ value: "at", label: "At cap" },
];

/**
 * Verification-stamp options in display order. Stepping `None` → `Payout` is the value worth having:
 * it fires the milestone celebration, which otherwise needs a KYC and a payout webhook.
 */
export const DEV_VERIFICATION_STAMPS: ReadonlyArray<DevOption<DevVerificationStamp>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "id_verified", label: "Identity" },
	{ value: "vault_verified", label: "Payout" },
	{ value: "corporate_verified", label: "Corporate" },
];

/** Trust-signal options in display order (the profile hero's inline line). */
export const DEV_TRUST_ADORNMENTS: ReadonlyArray<DevOption<DevTrustAdornments>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "earned", label: "Earned" },
	{ value: "top", label: "Top tier" },
];

/** Delivery-history options (PM-WP5b): the team profile's Standing factors, at the baseline or measured. */
export const DEV_RELIABILITY_HISTORIES: ReadonlyArray<DevOption<DevReliabilityHistory>> = [
	{ value: "auto", label: "Auto" },
	{ value: "baseline", label: "Baseline" },
	{ value: "measured", label: "Measured" },
];

/** Ticket funding-state options in lifecycle order (PRODUCT_MANAGEMENT §3.6). */
export const DEV_FUNDING_STATES: ReadonlyArray<DevOption<DevFundingState>> = [
	{ value: "auto", label: "Auto" },
	{ value: "draft", label: "Draft" },
	{ value: "needs_funding", label: "Needs funding" },
	{ value: "processing", label: "Processing" },
	{ value: "failed", label: "Failed" },
	{ value: "funded", label: "Funded" },
	{ value: "in_progress", label: "In progress" },
	{ value: "in_review", label: "In review" },
	{ value: "released", label: "Released" },
	{ value: "refunded", label: "Refunded" },
];

/** Prepaid-stage options (Decision #430). */
export const DEV_PREPAID_STAGES: ReadonlyArray<DevOption<DevPrepaidStages>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "some", label: "Some" },
	{ value: "later", label: "All later" },
];

/** Revision-allotment options (Decision #167). */
export const DEV_REVISION_ALLOTMENTS: ReadonlyArray<DevOption<DevRevisionAllotment>> = [
	{ value: "auto", label: "Auto" },
	{ value: "exhausted", label: "Exhausted" },
	{ value: "paid", label: "Paid round open" },
];

/** Ghosting auto-approve options (Decision #599). */
export const DEV_AUTO_APPROVES: ReadonlyArray<DevOption<DevAutoApprove>> = [
	{ value: "auto", label: "Auto" },
	{ value: "due_in_7_days", label: "Due in 7 days" },
	{ value: "due_tomorrow", label: "Due tomorrow" },
	{ value: "auto_approved", label: "Approved" },
];

/** Business auto-fund mode options (PRODUCT_SPEC §Escrow, Wallets & Finance #4). */
export const DEV_AUTO_FUND_MODES: ReadonlyArray<DevOption<DevAutoFundMode>> = [
	{ value: "auto", label: "Auto" },
	{ value: "off", label: "Off" },
	{ value: "add_to_basket", label: "Basket" },
	{ value: "from_wallet", label: "Wallet" },
];

/** Low-balance warning options. */
export const DEV_LOW_BALANCES: ReadonlyArray<DevOption<DevLowBalance>> = [
	{ value: "auto", label: "Auto" },
	{ value: "below", label: "Below floor" },
	{ value: "above", label: "Above floor" },
];

/** Business KYB picture options (the Verification module, BU4). */
export const DEV_BUSINESS_KYBS: ReadonlyArray<DevOption<DevBusinessKyb>> = [
	{ value: "auto", label: "Auto" },
	{ value: "unverified", label: "Unverified" },
	{ value: "in_review", label: "In review" },
	{ value: "action_needed", label: "Action needed" },
	{ value: "verified", label: "Verified" },
];

/**
 * Team Settings lifecycle options (Teams C6). `Escrow held`, `Live work` and `Money clearing` are the
 * values worth having: the archive control replaced by its blockers, which no seeded team sits at
 * (a seeded team's wallet holds money, so `Money in wallet` is also what Auto shows, IW-M5).
 */
export const DEV_TEAM_SETTINGS: ReadonlyArray<DevOption<DevTeamSettings>> = [
	{ value: "auto", label: "Auto" },
	{ value: "draft", label: "Draft" },
	{ value: "active", label: "Active" },
	{ value: "escrow_held", label: "Escrow held" },
	{ value: "live_assignments", label: "Live work" },
	{ value: "wallet_balance", label: "Money in wallet" },
	{ value: "pending_funds", label: "Money clearing" },
	{ value: "archived_published", label: "Archived (was live)" },
	{ value: "archived_draft", label: "Archived (never live)" },
];

/** Notification inbox options (DESIGN_SYSTEM §D.9). */
export const DEV_NOTIFICATIONS: ReadonlyArray<DevOption<DevNotifications>> = [
	{ value: "auto", label: "Auto" },
	{ value: "empty", label: "None" },
	{ value: "many", label: "Many unread" },
	{ value: "burst", label: "Realtime burst" },
];

/** Channel-delivery options for Settings → Notifications. `Server` follows the liveness map. */
export const DEV_NOTIFICATION_DELIVERIES: ReadonlyArray<DevOption<DevNotificationDelivery>> = [
	{ value: "auto", label: "Server" },
	{ value: "live", label: "All live" },
	{ value: "off", label: "None live" },
];

/** Email deliverability options for Settings → Account. `Server` follows the suppression list. */
export const DEV_EMAIL_DELIVERABILITIES: ReadonlyArray<DevOption<DevEmailDeliverability>> = [
	{ value: "auto", label: "Server" },
	{ value: "deliverable", label: "Deliverable" },
	{ value: "bounced", label: "Bounced" },
];

/** Push permission states for Settings → Notifications' device control. `Browser` reads the real one. */
export const DEV_PUSH_PERMISSIONS: ReadonlyArray<DevOption<DevPushPermission>> = [
	{ value: "auto", label: "Browser" },
	{ value: "prompt", label: "Not asked" },
	{ value: "granted", label: "Granted" },
	{ value: "denied", label: "Blocked" },
	{ value: "unsupported", label: "Unsupported" },
	{ value: "ios-not-installed", label: "iOS, not installed" },
	{ value: "stopped", label: "Stopped" },
];

/** Basket drawer scenarios. */
export const DEV_BASKET_SCENARIOS: ReadonlyArray<DevOption<DevBasketScenario>> = [
	{ value: "auto", label: "Auto" },
	{ value: "empty", label: "Empty" },
	{ value: "multi_owner", label: "Personal + team + business" },
	{ value: "unavailable", label: "Unavailable item" },
];

/** Purchase delivery states (the purchases view, Decision #488). */
export const DEV_DELIVERIES: ReadonlyArray<DevOption<DevDelivery>> = [
	{ value: "auto", label: "Auto" },
	{ value: "ready", label: "Ready" },
	{ value: "rendering", label: "Preparing" },
	{ value: "failed", label: "Failed" },
];

/** Purchase standings (the purchases view, Decision #488). */
export const DEV_ENTITLEMENTS: ReadonlyArray<DevOption<DevEntitlement>> = [
	{ value: "auto", label: "Auto" },
	{ value: "active", label: "Active" },
	{ value: "refunded", label: "Refunded" },
	{ value: "none", label: "None bought" },
];

/** Business checkout gate states (the payment step, Decision #243). */
export const DEV_CHECKOUT_GATES: ReadonlyArray<DevOption<DevCheckoutGate>> = [
	{ value: "auto", label: "Auto" },
	{ value: "needs_approval", label: "Approval" },
	{ value: "over_limit", label: "Over limit" },
	{ value: "pending", label: "Pending" },
	{ value: "approved", label: "Approved" },
	{ value: "no_approver", label: "No approver" },
	{ value: "pool_short", label: "Pool short" },
	{ value: "kyb_required", label: "KYB" },
];

/**
 * What Pay's payment answers (audits/finance.md CO29). `As it happens` makes the real call; the rest answer
 * in its place once every real check has passed — the card ones on a card or express payment only.
 */
export const DEV_CHECKOUT_PAYMENTS: ReadonlyArray<DevOption<DevCheckoutPayment>> = [
	{ value: "ok", label: "As it happens" },
	{ value: "declined", label: "Card declined" },
	{ value: "authenticate", label: "Bank asks 3-D Secure" },
	{ value: "timeout", label: "Processor unreachable" },
	{ value: "unapplied", label: "Charged, order refused" },
	{ value: "price_changed", label: "Price changed" },
	{ value: "promo_exhausted", label: "Promo used up" },
	{ value: "promo_already_used", label: "Promo already used by this account" },
];

/** Paying-in-one's-own-currency positions (Decision #436). `Database` lets `fx_checkout_enabled` decide. */
export const DEV_FX_CHECKOUTS: ReadonlyArray<DevOption<DevFxCheckout>> = [
	{ value: "auto", label: "Database" },
	{ value: "on", label: "On" },
	{ value: "off", label: "Off" },
];

/** Business Spend request queues (Decision #246). */
export const DEV_SPEND_REQUESTS: ReadonlyArray<DevOption<DevSpendRequests>> = [
	{ value: "auto", label: "Auto" },
	{ value: "empty", label: "None" },
	{ value: "others_pending", label: "Waiting on me" },
	{ value: "own_pending", label: "My request" },
	{ value: "history", label: "Decided" },
	{ value: "kyb_approver", label: "KYB approver" },
];

/** Saved-set scenarios (Decision #180). */
export const DEV_SAVED: ReadonlyArray<DevOption<DevSaved>> = [
	{ value: "auto", label: "Auto" },
	{ value: "empty", label: "Nothing saved" },
	{ value: "many", label: "Every type" },
];

/** Discovery call options (Decision #343, ruling C3). */
export const DEV_DISCOVERY_CALLS: ReadonlyArray<DevOption<DevDiscoveryCall>> = [
	{ value: "auto", label: "Auto" },
	{ value: "proposed_host", label: "Proposed (host)" },
	{ value: "proposed_requester", label: "Proposed (requester)" },
	{ value: "confirmed", label: "Confirmed" },
	{ value: "no_show_claimable", label: "No-show claimable" },
	{ value: "expired", label: "Expired" },
	{ value: "paid_held", label: "Paid · held" },
	{ value: "paid_refunded", label: "Paid · refunded" },
];

/** How a picked entry opens on `/calendar` (Decision #388). */
export const DEV_CALENDAR_INSPECTS: ReadonlyArray<DevOption<DevCalendarInspect>> = [
	{ value: "auto", label: "Auto" },
	{ value: "panel", label: "Panel" },
	{ value: "popover", label: "Popover" },
];

/** Entity calendar authoring options (Decision #725). */
export const DEV_CALENDAR_AUTHORINGS: ReadonlyArray<DevOption<DevCalendarAuthoring>> = [
	{ value: "auto", label: "Auto" },
	{ value: "manager", label: "Manager" },
	{ value: "member", label: "Member" },
];

/** Room account options (Decision #383, ruling R2). */
export const DEV_CONFERENCING_CONNECTIONS: ReadonlyArray<DevOption<DevConferencingConnection>> = [
	{ value: "auto", label: "Auto" },
	{ value: "connected", label: "Connected" },
	{ value: "missing", label: "Not connected" },
];

/** Connected calendar options (Decision #383, ruling R3). */
export const DEV_CALENDAR_CONNECTIONS: ReadonlyArray<DevOption<DevCalendarConnection>> = [
	{ value: "auto", label: "Auto" },
	{ value: "busy_only", label: "Busy only" },
	{ value: "publishing", label: "Publishing" },
	{ value: "expired", label: "Expired" },
];

/** Session state options (Decision #171). */
export const DEV_SESSION_STATES: ReadonlyArray<DevOption<DevSessionState>> = [
	{ value: "auto", label: "Auto" },
	{ value: "seat_full", label: "Seat full" },
	{ value: "live", label: "Live" },
	{ value: "ended", label: "Ended" },
	{ value: "release_pending", label: "Auto-release pending" },
	{ value: "held_for_review", label: "Held for review" },
	{ value: "no_room", label: "No room (host)" },
];

/** Waitlist place options (Decision #455). */
export const DEV_WAITLIST_PLACES: ReadonlyArray<DevOption<DevWaitlistPlace>> = [
	{ value: "auto", label: "Auto" },
	{ value: "waiting", label: "Waiting" },
	{ value: "invited", label: "Invited" },
	{ value: "expired", label: "Expired" },
];

/** Ticket dispute entry options (PROJECTS EX2). */
export const DEV_TICKET_DISPUTES: ReadonlyArray<DevOption<DevTicketDispute>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "raisable", label: "Raisable" },
];

/** Fair Exit floor options (PM-WP4a). */
export const DEV_FAIR_EXIT_FLOORS: ReadonlyArray<DevOption<DevFairExitFloor>> = [
	{ value: "auto", label: "Auto" },
	{ value: "0", label: "0%" },
	{ value: "50", label: "50%" },
	{ value: "100", label: "100%" },
];

/** Fair Exit contest window options (Decision #594). */
export const DEV_FAIR_EXIT_WINDOWS: ReadonlyArray<DevOption<DevFairExitWindow>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "open", label: "Open" },
	{ value: "contested", label: "Contested" },
	{ value: "settled", label: "Settled" },
];

/** Stage opening options (PM-D7b, Decision #608). */
export const DEV_STAGE_STARTS: ReadonlyArray<DevOption<DevStageStart>> = [
	{ value: "auto", label: "Auto" },
	{ value: "open", label: "Open" },
	{ value: "waiting", label: "Waiting" },
	{ value: "opening_scheduled", label: "Scheduled" },
];

/** Ticket history options (PM-WP4b): what the ticket menus' Delete does. */
export const DEV_TICKET_HISTORIES: ReadonlyArray<DevOption<DevTicketHistory>> = [
	{ value: "auto", label: "Auto" },
	{ value: "untouched", label: "Untouched" },
	{ value: "has_history", label: "Has history" },
];

/** Workload report options (PM-WP5a): the open ticket's report, as its reporter or its client sees it. */
export const DEV_WORKLOAD_REPORTS: ReadonlyArray<DevOption<DevWorkloadReport>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "open_as_reporter", label: "Open · reporter" },
	{ value: "open_as_client", label: "Open · client" },
	{ value: "adjusted", label: "Adjusted" },
	{ value: "lapsed", label: "Lapsed" },
];

/** Due-date proposal options (PM-WP6): the open ticket's proposal, as its proposer or its answerer sees it. */
export const DEV_DUE_DATE_PROPOSALS: ReadonlyArray<DevOption<DevDueDateProposal>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "proposed_by_viewer", label: "Proposed · by me" },
	{ value: "proposed_to_viewer", label: "Proposed · to me" },
];

/** Chat edit-rule options (PROJECTS CH1). */
export const DEV_CHAT_EDITS: ReadonlyArray<DevOption<DevChatEdits>> = [
	{ value: "auto", label: "Auto" },
	{ value: "open", label: "Open" },
	{ value: "archived", label: "Archived" },
	{ value: "dispute", label: "Dispute" },
];

/** Seat-cancel window options (Decision #343, ruling C2 (b)). */
export const DEV_SESSION_CANCEL_WINDOWS: ReadonlyArray<DevOption<DevSessionCancelWindow>> = [
	{ value: "auto", label: "Auto" },
	{ value: "refundable", label: "Refundable" },
	{ value: "grace", label: "Grace" },
	{ value: "forfeit", label: "Forfeit" },
	{ value: "provider_moved", label: "Provider moved" },
	{ value: "dissent_exit", label: "Dissent exit" },
	{ value: "returned", label: "Claimed" },
];

/** Session plan file options (MARKETPLACE SC12, Decision #638). */
export const DEV_SESSION_FILES: ReadonlyArray<DevOption<DevSessionFiles>> = [
	{ value: "auto", label: "Auto" },
	{ value: "open", label: "Open" },
	{ value: "shut", label: "Shut" },
	{ value: "none", label: "None" },
];

/** No-show dispute options (Decision #212). */
export const DEV_DISPUTE_STATES: ReadonlyArray<DevOption<DevDisputeState>> = [
	{ value: "auto", label: "Auto" },
	{ value: "none", label: "None" },
	{ value: "reportable", label: "Reportable" },
	{ value: "open", label: "Open" },
	{ value: "awaiting_response", label: "Awaiting response" },
	{ value: "under_review", label: "Under review" },
	{ value: "resolved_release", label: "Released" },
	{ value: "resolved_refund", label: "Refunded" },
	{ value: "resolved_split", label: "Split" },
];

/** Explore Home promo dismissal options. */
export const DEV_PROMO_DISMISSALS: ReadonlyArray<DevOption<DevPromoDismissal>> = [
	{ value: "auto", label: "Auto" },
	{ value: "visible", label: "Never dismissed" },
	{ value: "dismissed", label: "Dismissed" },
];

/** Explore Home cold-start viewer options (the personal rails). */
export const DEV_DISCOVERY_VIEWERS: ReadonlyArray<DevOption<DevDiscoveryViewer>> = [
	{ value: "auto", label: "Auto" },
	{ value: "no_history", label: "No history" },
	{ value: "no_signals", label: "No signals" },
];

/** Explore Home Trending activity options. */
export const DEV_DISCOVERY_ACTIVITIES: ReadonlyArray<DevOption<DevDiscoveryActivity>> = [
	{ value: "auto", label: "Auto" },
	{ value: "quiet", label: "Quiet platform" },
];

/** `/pricing` viewer options (SBP S6): who the page marks "Your plan" for, and which plane opens. */
export const DEV_PRICING_VIEWERS: ReadonlyArray<DevOption<DevPricingViewer>> = [
	{ value: "auto", label: "Auto" },
	{ value: "guest", label: "Guest" },
	{ value: "individual_free", label: "Free" },
	{ value: "individual_pro", label: "Pro" },
	{ value: "team_free", label: "Team" },
	{ value: "team_pro", label: "Pro Team" },
	{ value: "agency", label: "Agency" },
];

/** `/pricing` checkout outcome options (SBP S4): the notice the page shows on a buyer's return. */
export const DEV_PLAN_CHECKOUTS: ReadonlyArray<DevOption<DevPlanCheckout>> = [
	{ value: "auto", label: "Auto" },
	{ value: "success", label: "Paid" },
	{ value: "cancelled", label: "Cancelled" },
	{ value: "payment_failed", label: "Payment failed" },
];

/** Request country options (Decision #674): the edge geo header the currency order reads. */
export const DEV_REQUEST_COUNTRIES: ReadonlyArray<DevOption<DevRequestCountry>> = [
	{ value: "auto", label: "Auto (edge header)" },
	{ value: "GB", label: "United Kingdom" },
	{ value: "US", label: "United States" },
	{ value: "DE", label: "Germany" },
	{ value: "CA", label: "Canada" },
	{ value: "AU", label: "Australia" },
	{ value: "IN", label: "India" },
	{ value: "BR", label: "Brazil" },
];

/** Discovery embeddings options (Decision #179). `Follow env` defers to `EMBEDDINGS_ENABLED`. */
export const DEV_EMBEDDINGS: ReadonlyArray<DevOption<DevEmbeddings>> = [
	{ value: "auto", label: "Follow env" },
	{ value: "on", label: "On" },
	{ value: "off", label: "Off" },
];

/** Context-aware ranking options (Decision #585). `Follow embeddings` defers to the embeddings switch. */
export const DEV_CONTEXT_RANKING: ReadonlyArray<DevOption<DevContextRanking>> = [
	{ value: "auto", label: "Follow embeddings" },
	{ value: "on", label: "On" },
	{ value: "off", label: "Off" },
];

/** `/verify` poll answers (Decision #185). `Server` asks the real endpoint. */
export const DEV_EMAIL_CONFIRMATIONS: ReadonlyArray<DevOption<DevEmailConfirmation>> = [
	{ value: "auto", label: "Server" },
	{ value: "pending", label: "Pending" },
	{ value: "confirmed", label: "Confirmed" },
	{ value: "confirmed_signed_in", label: "Signed in" },
];

/**
 * Age guardrail positions (Decision #190). `Token` follows the session's `isRestricted` claim and the
 * stored date of birth; `13–15` is the no-Marketing band (Decision #336, ruling I4).
 */
export const DEV_AGE_RESTRICTIONS: ReadonlyArray<DevOption<DevAgeRestriction>> = [
	{ value: "auto", label: "Token" },
	{ value: "under16", label: "13–15" },
	{ value: "minor", label: "16–17" },
	{ value: "adult", label: "Adult" },
];

/** Earning-gate positions (Decision #196). `Database` lets `finance.fn_assert_payout_ready` decide. */
export const DEV_PAYOUT_READINESS: ReadonlyArray<DevOption<DevPayoutReadiness>> = [
	{ value: "auto", label: "Database" },
	{ value: "not_ready", label: "Not ready" },
];

/**
 * Business plan-gate positions (Decision #230 (e)). `Environment` follows the database's
 * `business_plan_gates_enforced` switch; there is no "off" — an override can only be stricter.
 */
export const DEV_BUSINESS_PLAN_GATES: ReadonlyArray<DevOption<DevBusinessPlanGates>> = [
	{ value: "auto", label: "Environment" },
	{ value: "enforced", label: "Enforced" },
	{ value: "free", label: "Enforced, as Business Free" },
];

/** Operator-mode positions (Decision #228 (A)). `Token` follows the session's `isOperator` claim. */
export const DEV_OPERATOR_MODES: ReadonlyArray<DevOption<DevOperatorMode>> = [
	{ value: "auto", label: "Token" },
	{ value: "on", label: "Operator mode" },
	{ value: "off", label: "Off" },
];

/** Re-accept gate positions (Decision #446). `Token` follows the session's `termsDue` claim. */
export const DEV_TERMS_ACCEPTANCES: ReadonlyArray<DevOption<DevTermsAcceptance>> = [
	{ value: "auto", label: "Token" },
	{ value: "due", label: "Re-accept due" },
	{ value: "current", label: "Accepted" },
];

/** Bot-check positions (Decision #447). `Env keys` uses the environment's Turnstile pair. */
export const DEV_CAPTCHAS: ReadonlyArray<DevOption<DevCaptcha>> = [
	{ value: "auto", label: "Env keys" },
	{ value: "pass", label: "Always pass" },
	{ value: "fail", label: "Always fail" },
	{ value: "interactive", label: "Challenge" },
];

/** Upload-scan positions (T&S SN1). `Env` follows `MALWARE_SCAN_LIVE` and the safety node. */
export const DEV_MALWARE: ReadonlyArray<DevOption<DevMalware>> = [
	{ value: "auto", label: "Env" },
	{ value: "clean", label: "Clean" },
	{ value: "infected", label: "Infected" },
	{ value: "macros", label: "Macros" },
	{ value: "encrypted", label: "Locked" },
	{ value: "unavailable", label: "Node down" },
];

/** Publication-gate positions (T&S SN3). `Env` follows `MODERATION_BACKEND_LIVE` and the safety node. */
export const DEV_MODERATION: ReadonlyArray<DevOption<DevModeration>> = [
	{ value: "auto", label: "Env" },
	{ value: "clean", label: "Clean" },
	{ value: "flagged", label: "Flagged" },
	{ value: "suggestive", label: "Suggestive" },
	{ value: "unavailable", label: "Node down" },
];

/** Enterprise SSO entry positions (#336, ruling S7 (b)). `Follow env` defers to `AUTH_SSO_ENABLED`. */
/** Session assurance positions (#612). `Token` follows the session's own `aal` claim. */
export const DEV_AAL: ReadonlyArray<DevOption<DevAal>> = [
	{ value: "auto", label: "Token" },
	{ value: "aal1", label: "Password only" },
	{ value: "aal2", label: "Code verified" },
];

export const DEV_SSO: ReadonlyArray<DevOption<DevSso>> = [
	{ value: "auto", label: "Follow env" },
	{ value: "on", label: "Shown" },
	{ value: "off", label: "Hidden" },
];

/** Operator-desk previews (Decision #212). `Database` lets `security.is_admin()` decide. */
export const DEV_OPERATOR_DESKS: ReadonlyArray<DevOption<DevOperatorDesk>> = [
	{ value: "auto", label: "Database" },
	{ value: "queue", label: "Sample queue" },
	{ value: "empty", label: "Empty queue" },
];

/** Reviewer-desk previews (T&S R3). `Database` lets `security.is_admin()` decide. */
export const DEV_REPORTS_DESKS: ReadonlyArray<DevOption<DevReportsDesk>> = [
	{ value: "auto", label: "Database" },
	{ value: "samples", label: "Sample reports" },
	{ value: "empty", label: "Empty desk" },
];

/** Notice-form previews (MARKETPLACE SC8). `Switch` lets `copyright_notices_enabled` decide. */
export const DEV_NOTICE_FORMS: ReadonlyArray<DevOption<DevNoticeForm>> = [
	{ value: "auto", label: "Switch" },
	{ value: "open", label: "Open form" },
];

/** Catalogue Analytics fixture shapes (plan §10). `Fixture` keeps the fixture's rich default. */
export const DEV_CATALOGUE_ANALYTICS: ReadonlyArray<DevOption<DevCatalogueAnalytics>> = [
	{ value: "auto", label: "Fixture" },
	{ value: "empty", label: "Empty" },
	{ value: "sparse", label: "Sparse" },
	{ value: "rich", label: "Rich" },
];

/** Client-pipeline fixture shapes (plan §10). `Fixture` keeps the fixture's busy default. */
export const DEV_CLIENT_PIPELINES: ReadonlyArray<DevOption<DevClientPipeline>> = [
	{ value: "auto", label: "Fixture" },
	{ value: "empty", label: "Empty" },
	{ value: "action_required", label: "Needs you" },
	{ value: "busy", label: "Busy" },
];

/** Group-session schedules (SC11). `Fixture` keeps the fixture's fixed cohorts. */
export const DEV_GROUP_SCHEDULES: ReadonlyArray<DevOption<DevGroupSchedule>> = [
	{ value: "auto", label: "Fixture" },
	{ value: "fixed_cohorts", label: "Fixed" },
	{ value: "rolling_templates", label: "Rolling" },
];

/** Availability conflicts (plan §10). `Real` lets the scheduler's own validation decide. */
export const DEV_AVAILABILITY_CONFLICTS: ReadonlyArray<DevOption<DevAvailabilityConflict>> = [
	{ value: "auto", label: "Real" },
	{ value: "empty_horizon", label: "Empty 30 days" },
];

/** Promote control states (Decisions #454, #764). `Real` shows the server's answer. */
export const DEV_PROMOTION_STATES: ReadonlyArray<DevOption<DevPromotionState>> = [
	{ value: "auto", label: "Real" },
	{ value: "not_entitled", label: "No slot" },
	{ value: "available", label: "Plan's" },
	{ value: "earned", label: "Earned" },
	{ value: "earned_used", label: "Earned, spent" },
	{ value: "live", label: "Running" },
	{ value: "elsewhere", label: "Elsewhere" },
];

/** Access tab standings (Decision #402). `Real` shows the server's answer. */
export const DEV_FILE_ACCESSES: ReadonlyArray<DevOption<DevFileAccess>> = [
	{ value: "auto", label: "Real" },
	{ value: "owner", label: "Owner" },
	{ value: "editor", label: "Editor" },
	{ value: "viewer", label: "Viewer" },
	{ value: "signed-out", label: "Signed out" },
];

// #endregion

// #region Store
/** The reactive override signal. Read `.value` in a component to subscribe. */
export const devOverrides = signal<DevOverrides>({ ...DEV_DEFAULTS });

/** Rehydrate from sessionStorage (client-only; call from an island effect to avoid an SSR mismatch). */
export function hydrateDevContext(): void {
	const raw = readStored("session", SessionKeys.DEV_CONTEXT_OVERRIDES);
	if (!raw) return;
	try {
		const parsed = JSON.parse(raw) as Partial<DevOverrides>;
		devOverrides.value = { ...DEV_DEFAULTS, ...parsed };
		reflect(devOverrides.value);
	} catch {
		// Corrupt blob — ignore and keep defaults.
	}
}

/** Persist, mirror to the DOM seam, announce, and log a change. */
function commit(next: DevOverrides): void {
	devOverrides.value = next;
	writeStored("session", SessionKeys.DEV_CONTEXT_OVERRIDES, JSON.stringify(next));
	reflect(next);
	logger.info("Dev context override changed", next);
}

/**
 * Mirror the active overrides onto the `<html data-dev-*>` seam and dispatch the {@link DEV_SEAM_EVENT}.
 * This is the WRITE side of the seam that `@web/utils/dev-seam.ts` reads — the attribute names +
 * event are the shared contract that lets shipping surfaces react without importing this dev-only code.
 */
function reflect(next: DevOverrides): void {
	if (typeof document === "undefined") return;
	const root = document.documentElement;
	if (next.enabled) {
		root.dataset.devPersona = next.accountType;
		root.dataset.devRole = next.role;
		root.dataset.devOwner = String(next.isOwner);
		root.dataset.devProjectType = next.projectType;
		root.dataset.devServiceType = next.serviceType;
		root.dataset.devSessionBooking = next.sessionBookingStatus;
		root.dataset.devMultiSubgroup = String(next.multiSubGroup);
		root.dataset.devStageAssignment = next.stageAssignment;
		root.dataset.devSubmissionState = next.submissionState;
		root.dataset.devHasTasks = String(next.hasTasks);
		// Written only while it is actually overriding something. `auto` means "defer to whatever the
		// server resolved", which is exactly what an ABSENT attribute already means to `readDevSeam`
		// (its `coerce` fallback is `auto`) — so stamping the word would give "no override" a second
		// spelling that every reader would then have to know about. Same shape as `devEntity` below.
		if (next.projectOnboarding !== "auto") {
			root.dataset.devProjectOnboarding = next.projectOnboarding;
		} else {
			delete root.dataset.devProjectOnboarding;
		}
		// The landing pair follows the same "absent = auto" rule on the seam.
		if (next.projectAccess !== "auto") root.dataset.devProjectAccess = next.projectAccess;
		else delete root.dataset.devProjectAccess;
		if (next.projectStatus !== "auto") root.dataset.devProjectStatus = next.projectStatus;
		else delete root.dataset.devProjectStatus;
		if (next.serviceSide !== "auto") root.dataset.devServiceSide = next.serviceSide;
		else delete root.dataset.devServiceSide;
		if (next.businessPage !== "auto") root.dataset.devBusinessPage = next.businessPage;
		else delete root.dataset.devBusinessPage;
		if (next.teamPage !== "auto") root.dataset.devTeamPage = next.teamPage;
		else delete root.dataset.devTeamPage;
		if (next.reviewState !== "auto") root.dataset.devReviewState = next.reviewState;
		else delete root.dataset.devReviewState;
		if (next.saleRequest !== "auto") root.dataset.devSaleRequest = next.saleRequest;
		else delete root.dataset.devSaleRequest;
		if (next.clientTrust !== "auto") root.dataset.devClientTrust = next.clientTrust;
		else delete root.dataset.devClientTrust;
		root.dataset.devMemberRole = next.memberRole;
		root.dataset.devPendingInvites = String(next.hasPendingInvites);
		root.dataset.devPendingRequests = String(next.hasPendingRequests);
		// Absent = `auto` on the seam, like `projectOnboarding` above.
		if (next.memberClient !== "auto") root.dataset.devMemberClient = next.memberClient;
		else delete root.dataset.devMemberClient;
		if (next.engagementOrigin !== "auto") root.dataset.devEngagementOrigin = next.engagementOrigin;
		else delete root.dataset.devEngagementOrigin;
		root.dataset.devMessagingRole = next.messagingRole;
		root.dataset.devMicPermission = next.micPermission;
		// Absent = `auto` on the seam, like `projectOnboarding` above.
		if (next.profileSetup !== "auto") root.dataset.devProfileSetup = next.profileSetup;
		else delete root.dataset.devProfileSetup;
		if (next.discoveryScore !== "auto") {
			root.dataset.devDiscoveryScore = next.discoveryScore;
		} else delete root.dataset.devDiscoveryScore;
		if (next.walletAurora !== "auto") root.dataset.devWalletAurora = next.walletAurora;
		else delete root.dataset.devWalletAurora;
		if (next.bankPayout !== "auto") root.dataset.devBankPayout = next.bankPayout;
		else delete root.dataset.devBankPayout;
		if (next.walletVerification !== "auto") {
			root.dataset.devWalletVerification = next.walletVerification;
		} else delete root.dataset.devWalletVerification;
		if (next.walletProcessor !== "auto") root.dataset.devWalletProcessor = next.walletProcessor;
		else delete root.dataset.devWalletProcessor;
		if (next.settingsAttention !== "auto") {
			root.dataset.devSettingsAttention = next.settingsAttention;
		} else delete root.dataset.devSettingsAttention;
		if (next.accountLifecycle !== "auto") {
			root.dataset.devAccountLifecycle = next.accountLifecycle;
		} else delete root.dataset.devAccountLifecycle;
		if (next.erasureCheck !== "auto") root.dataset.devErasureCheck = next.erasureCheck;
		else delete root.dataset.devErasureCheck;
		if (next.dataExport !== "auto") root.dataset.devDataExport = next.dataExport;
		else delete root.dataset.devDataExport;
		if (next.proposalAllowance !== "auto") {
			root.dataset.devProposalAllowance = next.proposalAllowance;
		} else delete root.dataset.devProposalAllowance;
		if (next.workload !== "auto") root.dataset.devWorkload = next.workload;
		else delete root.dataset.devWorkload;
		if (next.verificationStamp !== "auto") {
			root.dataset.devVerificationStamp = next.verificationStamp;
		} else delete root.dataset.devVerificationStamp;
		if (next.trustAdornments !== "auto") root.dataset.devTrustAdornments = next.trustAdornments;
		else delete root.dataset.devTrustAdornments;
		if (next.reliabilityHistory !== "auto") {
			root.dataset.devReliabilityHistory = next.reliabilityHistory;
		} else delete root.dataset.devReliabilityHistory;
		if (next.fundingState !== "auto") root.dataset.devFundingState = next.fundingState;
		else delete root.dataset.devFundingState;
		if (next.prepaidStages !== "auto") root.dataset.devPrepaidStages = next.prepaidStages;
		else delete root.dataset.devPrepaidStages;
		if (next.revisionAllotment !== "auto") {
			root.dataset.devRevisionAllotment = next.revisionAllotment;
		} else delete root.dataset.devRevisionAllotment;
		if (next.autoApprove !== "auto") root.dataset.devAutoApprove = next.autoApprove;
		else delete root.dataset.devAutoApprove;
		if (next.autoFundMode !== "auto") root.dataset.devAutoFundMode = next.autoFundMode;
		else delete root.dataset.devAutoFundMode;
		if (next.lowBalance !== "auto") root.dataset.devLowBalance = next.lowBalance;
		else delete root.dataset.devLowBalance;
		if (next.businessKyb !== "auto") root.dataset.devBusinessKyb = next.businessKyb;
		else delete root.dataset.devBusinessKyb;
		if (next.teamSettings !== "auto") root.dataset.devTeamSettings = next.teamSettings;
		else delete root.dataset.devTeamSettings;
		if (next.sessionState !== "auto") root.dataset.devSessionState = next.sessionState;
		else delete root.dataset.devSessionState;
		if (next.waitlistPlace !== "auto") root.dataset.devWaitlistPlace = next.waitlistPlace;
		else delete root.dataset.devWaitlistPlace;
		if (next.discoveryCall !== "auto") root.dataset.devDiscoveryCall = next.discoveryCall;
		else delete root.dataset.devDiscoveryCall;
		if (next.calendarInspect !== "auto") root.dataset.devCalendarInspect = next.calendarInspect;
		else delete root.dataset.devCalendarInspect;
		if (next.calendarAuthoring !== "auto") {
			root.dataset.devCalendarAuthoring = next.calendarAuthoring;
		} else delete root.dataset.devCalendarAuthoring;
		if (next.conferencingConnection !== "auto") {
			root.dataset.devConferencingConnection = next.conferencingConnection;
		} else delete root.dataset.devConferencingConnection;
		if (next.calendarConnection !== "auto") {
			root.dataset.devCalendarConnection = next.calendarConnection;
		} else delete root.dataset.devCalendarConnection;
		if (next.disputeState !== "auto") root.dataset.devDisputeState = next.disputeState;
		else delete root.dataset.devDisputeState;
		if (next.sessionCancelWindow !== "auto") {
			root.dataset.devSessionCancelWindow = next.sessionCancelWindow;
		} else delete root.dataset.devSessionCancelWindow;
		if (next.sessionFiles !== "auto") root.dataset.devSessionFiles = next.sessionFiles;
		else delete root.dataset.devSessionFiles;
		if (next.ticketDispute !== "auto") root.dataset.devTicketDispute = next.ticketDispute;
		else delete root.dataset.devTicketDispute;
		if (next.fairExitFloor !== "auto") root.dataset.devFairExitFloor = next.fairExitFloor;
		else delete root.dataset.devFairExitFloor;
		if (next.fairExitWindow !== "auto") root.dataset.devFairExitWindow = next.fairExitWindow;
		else delete root.dataset.devFairExitWindow;
		if (next.stageStart !== "auto") root.dataset.devStageStart = next.stageStart;
		else delete root.dataset.devStageStart;
		if (next.ticketHistory !== "auto") root.dataset.devTicketHistory = next.ticketHistory;
		else delete root.dataset.devTicketHistory;
		if (next.workloadReport !== "auto") root.dataset.devWorkloadReport = next.workloadReport;
		else delete root.dataset.devWorkloadReport;
		if (next.dueDateProposal !== "auto") root.dataset.devDueDateProposal = next.dueDateProposal;
		else delete root.dataset.devDueDateProposal;
		if (next.chatEdits !== "auto") root.dataset.devChatEdits = next.chatEdits;
		else delete root.dataset.devChatEdits;
		if (next.notifications !== "auto") root.dataset.devNotifications = next.notifications;
		else delete root.dataset.devNotifications;
		if (next.notificationDelivery !== "auto") {
			root.dataset.devNotificationDelivery = next.notificationDelivery;
		} else delete root.dataset.devNotificationDelivery;
		if (next.emailDeliverability !== "auto") {
			root.dataset.devEmailDeliverability = next.emailDeliverability;
		} else delete root.dataset.devEmailDeliverability;
		if (next.pushPermission !== "auto") root.dataset.devPushPermission = next.pushPermission;
		else delete root.dataset.devPushPermission;
		if (next.basketScenario !== "auto") root.dataset.devBasketScenario = next.basketScenario;
		else delete root.dataset.devBasketScenario;
		if (next.delivery !== "auto") root.dataset.devDelivery = next.delivery;
		else delete root.dataset.devDelivery;
		if (next.entitlement !== "auto") root.dataset.devEntitlement = next.entitlement;
		else delete root.dataset.devEntitlement;
		if (next.checkoutGate !== "auto") root.dataset.devCheckoutGate = next.checkoutGate;
		else delete root.dataset.devCheckoutGate;
		if (next.checkoutPayment !== "ok") root.dataset.devCheckoutPayment = next.checkoutPayment;
		else delete root.dataset.devCheckoutPayment;
		if (next.fxCheckout !== "auto") root.dataset.devFxCheckout = next.fxCheckout;
		else delete root.dataset.devFxCheckout;
		if (next.spendRequests !== "auto") root.dataset.devSpendRequests = next.spendRequests;
		else delete root.dataset.devSpendRequests;
		if (next.saved !== "auto") root.dataset.devSaved = next.saved;
		else delete root.dataset.devSaved;
		if (next.promoDismissal !== "auto") root.dataset.devPromoDismissal = next.promoDismissal;
		else delete root.dataset.devPromoDismissal;
		if (next.discoveryViewer !== "auto") root.dataset.devDiscoveryViewer = next.discoveryViewer;
		else delete root.dataset.devDiscoveryViewer;
		if (next.discoveryActivity !== "auto") {
			root.dataset.devDiscoveryActivity = next.discoveryActivity;
		} else delete root.dataset.devDiscoveryActivity;
		if (next.pricingViewer !== "auto") root.dataset.devPricingViewer = next.pricingViewer;
		else delete root.dataset.devPricingViewer;
		if (next.planCheckout !== "auto") root.dataset.devPlanCheckout = next.planCheckout;
		else delete root.dataset.devPlanCheckout;
		if (next.requestCountry !== "auto") root.dataset.devRequestCountry = next.requestCountry;
		else delete root.dataset.devRequestCountry;
		if (next.embeddings !== "auto") root.dataset.devEmbeddings = next.embeddings;
		else delete root.dataset.devEmbeddings;
		if (next.contextRanking !== "auto") root.dataset.devContextRanking = next.contextRanking;
		else delete root.dataset.devContextRanking;
		if (next.emailConfirmation !== "auto") {
			root.dataset.devEmailConfirmation = next.emailConfirmation;
		} else delete root.dataset.devEmailConfirmation;
		if (next.ageRestriction !== "auto") root.dataset.devAgeRestriction = next.ageRestriction;
		else delete root.dataset.devAgeRestriction;
		if (next.payoutReadiness !== "auto") root.dataset.devPayoutReadiness = next.payoutReadiness;
		else delete root.dataset.devPayoutReadiness;
		if (next.businessPlanGates !== "auto") {
			root.dataset.devBusinessPlanGates = next.businessPlanGates;
		} else delete root.dataset.devBusinessPlanGates;
		if (next.operatorMode !== "auto") root.dataset.devOperator = next.operatorMode;
		else delete root.dataset.devOperator;
		if (next.termsAcceptance !== "auto") root.dataset.devTerms = next.termsAcceptance;
		else delete root.dataset.devTerms;
		if (next.captcha !== "auto") root.dataset.devCaptcha = next.captcha;
		else delete root.dataset.devCaptcha;
		if (next.malware !== "auto") root.dataset.devMalware = next.malware;
		else delete root.dataset.devMalware;
		if (next.moderation !== "auto") root.dataset.devModeration = next.moderation;
		else delete root.dataset.devModeration;
		if (next.sso !== "auto") root.dataset.devSso = next.sso;
		else delete root.dataset.devSso;
		if (next.aal !== "auto") root.dataset.devAal = next.aal;
		else delete root.dataset.devAal;
		if (next.operatorDesk !== "auto") root.dataset.devOperatorDesk = next.operatorDesk;
		else delete root.dataset.devOperatorDesk;
		if (next.reportsDesk !== "auto") root.dataset.devReportsDesk = next.reportsDesk;
		else delete root.dataset.devReportsDesk;
		if (next.noticeForm !== "auto") root.dataset.devNoticeForm = next.noticeForm;
		else delete root.dataset.devNoticeForm;
		if (next.catalogueAnalytics !== "auto") {
			root.dataset.devCatalogueAnalytics = next.catalogueAnalytics;
		} else delete root.dataset.devCatalogueAnalytics;
		if (next.clientPipeline !== "auto") root.dataset.devClientPipeline = next.clientPipeline;
		else delete root.dataset.devClientPipeline;
		if (next.groupSchedule !== "auto") root.dataset.devGroupSchedule = next.groupSchedule;
		else delete root.dataset.devGroupSchedule;
		if (next.availabilityConflict !== "auto") {
			root.dataset.devAvailabilityConflict = next.availabilityConflict;
		} else delete root.dataset.devAvailabilityConflict;
		if (next.promotionState !== "auto") root.dataset.devPromotionState = next.promotionState;
		else delete root.dataset.devPromotionState;
		if (next.fileAccess !== "auto") root.dataset.devFileAccess = next.fileAccess;
		else delete root.dataset.devFileAccess;
		root.dataset.devDirection = next.layoutDirection;
		// Flip the document `dir` so the whole app's RtL/LtR mirroring is verifiable at runtime — logical
		// properties everywhere mean the shell and every surface mirror to the opposite edge.
		root.dir = next.layoutDirection;
		if (next.activeEntity) root.dataset.devEntity = next.activeEntity;
		else delete root.dataset.devEntity;
	} else {
		delete root.dataset.devPersona;
		delete root.dataset.devRole;
		delete root.dataset.devOwner;
		delete root.dataset.devEntity;
		delete root.dataset.devProjectType;
		delete root.dataset.devServiceType;
		delete root.dataset.devSessionBooking;
		delete root.dataset.devMultiSubgroup;
		delete root.dataset.devStageAssignment;
		delete root.dataset.devSubmissionState;
		delete root.dataset.devHasTasks;
		delete root.dataset.devProjectOnboarding;
		delete root.dataset.devProjectAccess;
		delete root.dataset.devProjectStatus;
		delete root.dataset.devBusinessPage;
		delete root.dataset.devTeamPage;
		delete root.dataset.devReviewState;
		delete root.dataset.devSaleRequest;
		delete root.dataset.devClientTrust;
		delete root.dataset.devMemberRole;
		delete root.dataset.devPendingInvites;
		delete root.dataset.devPendingRequests;
		delete root.dataset.devMemberClient;
		delete root.dataset.devEngagementOrigin;
		delete root.dataset.devMessagingRole;
		delete root.dataset.devMicPermission;
		delete root.dataset.devProfileSetup;
		delete root.dataset.devDiscoveryScore;
		delete root.dataset.devWalletAurora;
		delete root.dataset.devBankPayout;
		delete root.dataset.devWalletVerification;
		delete root.dataset.devWalletProcessor;
		delete root.dataset.devSettingsAttention;
		delete root.dataset.devAccountLifecycle;
		delete root.dataset.devErasureCheck;
		delete root.dataset.devDataExport;
		delete root.dataset.devProposalAllowance;
		delete root.dataset.devWorkload;
		delete root.dataset.devVerificationStamp;
		delete root.dataset.devTrustAdornments;
		delete root.dataset.devReliabilityHistory;
		delete root.dataset.devFundingState;
		delete root.dataset.devRevisionAllotment;
		delete root.dataset.devAutoApprove;
		delete root.dataset.devAutoFundMode;
		delete root.dataset.devLowBalance;
		delete root.dataset.devBusinessKyb;
		delete root.dataset.devTeamSettings;
		delete root.dataset.devSessionState;
		delete root.dataset.devWaitlistPlace;
		delete root.dataset.devDiscoveryCall;
		delete root.dataset.devConferencingConnection;
		delete root.dataset.devCalendarConnection;
		delete root.dataset.devDisputeState;
		delete root.dataset.devSessionCancelWindow;
		delete root.dataset.devSessionFiles;
		delete root.dataset.devTicketDispute;
		delete root.dataset.devFairExitFloor;
		delete root.dataset.devFairExitWindow;
		delete root.dataset.devStageStart;
		delete root.dataset.devTicketHistory;
		delete root.dataset.devWorkloadReport;
		delete root.dataset.devDueDateProposal;
		delete root.dataset.devChatEdits;
		delete root.dataset.devNotifications;
		delete root.dataset.devNotificationDelivery;
		delete root.dataset.devEmailDeliverability;
		delete root.dataset.devPushPermission;
		delete root.dataset.devBasketScenario;
		delete root.dataset.devDelivery;
		delete root.dataset.devEntitlement;
		delete root.dataset.devCheckoutGate;
		delete root.dataset.devCheckoutPayment;
		delete root.dataset.devFxCheckout;
		delete root.dataset.devSpendRequests;
		delete root.dataset.devCalendarAuthoring;
		delete root.dataset.devSaved;
		delete root.dataset.devPromoDismissal;
		delete root.dataset.devDiscoveryViewer;
		delete root.dataset.devDiscoveryActivity;
		delete root.dataset.devPricingViewer;
		delete root.dataset.devPlanCheckout;
		delete root.dataset.devRequestCountry;
		delete root.dataset.devEmbeddings;
		delete root.dataset.devContextRanking;
		delete root.dataset.devEmailConfirmation;
		delete root.dataset.devAgeRestriction;
		delete root.dataset.devPayoutReadiness;
		delete root.dataset.devBusinessPlanGates;
		delete root.dataset.devOperator;
		delete root.dataset.devTerms;
		delete root.dataset.devCaptcha;
		delete root.dataset.devMalware;
		delete root.dataset.devModeration;
		delete root.dataset.devSso;
		delete root.dataset.devAal;
		delete root.dataset.devOperatorDesk;
		delete root.dataset.devReportsDesk;
		delete root.dataset.devNoticeForm;
		delete root.dataset.devCatalogueAnalytics;
		delete root.dataset.devClientPipeline;
		delete root.dataset.devGroupSchedule;
		delete root.dataset.devAvailabilityConflict;
		delete root.dataset.devPromotionState;
		delete root.dataset.devFileAccess;
		delete root.dataset.devDirection;
		// Restore the document's natural direction (the pref-driven default, LtR here).
		root.removeAttribute("dir");
	}
	writeLandingCookie(next);
	writeBusinessPageCookie(next);
	writeTeamPageCookie(next);
	writeReviewStateCookie(next);
	writeSaleRequestCookie(next);
	writeDiscoveryCookie(next);
	writePricingCookie(next);
	writePlanCheckoutCookie(next);
	writeGeoCookie(next);
	writeEmbeddingsCookie(next);
	writeContextRankingCookie(next);
	writeAgeCookie(next);
	writePayoutCookie(next);
	writePlanGatesCookie(next);
	writeOperatorModeCookie(next);
	writeTermsCookie(next);
	writeCaptchaCookie(next);
	writeMalwareCookie(next);
	writeModerationCookie(next);
	writeSsoCookie(next);
	writeAalCookie(next);
	writeOperatorDeskCookie(next);
	writeReportsDeskCookie(next);
	writeNoticeFormCookie(next);
	writeCheckoutPaymentCookie(next);
	writeWalletSimCookies(next);
	writeFxCheckoutCookie(next);
	writeNotificationDeliveryCookie(next);
	writeEmailDeliverabilityCookie(next);
	globalThis.dispatchEvent?.(new CustomEvent(DEV_SEAM_EVENT, { detail: next }));
}

function writeNotificationDeliveryCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.notificationDelivery !== "auto"
		? `${CHANNEL_LIVENESS_OVERRIDE_COOKIE}=${next.notificationDelivery}; path=/; samesite=lax`
		: `${CHANNEL_LIVENESS_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the email deliverability axis into `pj.dev.email-deliverability`, which the account read honours in development. */
function writeEmailDeliverabilityCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.emailDeliverability !== "auto"
		? `${EMAIL_DELIVERABILITY_OVERRIDE_COOKIE}=${next.emailDeliverability}; path=/; samesite=lax`
		: `${EMAIL_DELIVERABILITY_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the FX checkout axis into `pj.dev.fx-checkout` — the route resolver forwards it as a header. */
function writeFxCheckoutCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.fxCheckout !== "auto"
		? `${FX_CHECKOUT_OVERRIDE_COOKIE}=${next.fxCheckout}; path=/; samesite=lax`
		: `${FX_CHECKOUT_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the checkout-payment axis into the `pj.dev.checkout-payment` cookie — the only channel that
 * reaches `CheckoutBackendService.create`, through its route in development only. Written while
 * simulation is on and the axis is not `ok`; removed otherwise.
 */
function writeCheckoutPaymentCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.checkoutPayment !== "ok"
		? `${CHECKOUT_PAYMENT_SIM_COOKIE}=${next.checkoutPayment}; path=/; samesite=lax`
		: `${CHECKOUT_PAYMENT_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the wallet axes into `pj.dev.wallet-verification` and `pj.dev.wallet-processor`, the
 * channel that reaches the wallet read (`walletDevSimOf`), in development only. Each is written while
 * simulation is on and its axis is not `auto`; removed otherwise.
 */
function writeWalletSimCookies(next: DevOverrides): void {
	document.cookie = next.enabled && next.walletVerification !== "auto"
		? `${WALLET_VERIFICATION_SIM_COOKIE}=${next.walletVerification}; path=/; samesite=lax`
		: `${WALLET_VERIFICATION_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
	document.cookie = next.enabled && next.walletProcessor !== "auto"
		? `${WALLET_PROCESSOR_SIM_COOKIE}=${next.walletProcessor}; path=/; samesite=lax`
		: `${WALLET_PROCESSOR_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the age axis into the `pj.dev.age` cookie — the channel that reaches the API routes' age
 * mirror. Written while simulation is on and the axis is not `auto`; removed otherwise.
 */
function writeAgeCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.ageRestriction !== "auto"
		? `${AGE_OVERRIDE_COOKIE}=${next.ageRestriction}; path=/; samesite=lax`
		: `${AGE_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

function writePayoutCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.payoutReadiness !== "auto"
		? `${PAYOUT_OVERRIDE_COOKIE}=${next.payoutReadiness}; path=/; samesite=lax`
		: `${PAYOUT_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the business plan-gates axis into `pj.dev.plan-gates` — the API resolver forwards it as a header. */
function writePlanGatesCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.businessPlanGates !== "auto"
		? `${PLAN_GATES_OVERRIDE_COOKIE}=${next.businessPlanGates}; path=/; samesite=lax`
		: `${PLAN_GATES_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the operator-mode axis into `pj.dev.operator-mode` — the dashboard guard's and team create's. */
function writeOperatorModeCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.operatorMode !== "auto"
		? `${OPERATOR_MODE_OVERRIDE_COOKIE}=${next.operatorMode}; path=/; samesite=lax`
		: `${OPERATOR_MODE_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the re-accept axis into `pj.dev.terms` — the dashboard guard's and `/join?complete=terms's`. */
function writeTermsCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.termsAcceptance !== "auto"
		? `${TERMS_DUE_OVERRIDE_COOKIE}=${next.termsAcceptance}; path=/; samesite=lax`
		: `${TERMS_DUE_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the bot-check axis into `pj.dev.captcha` — the auth pages' and `/api/auth/*` key resolver's. */
function writeCaptchaCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.captcha !== "auto"
		? `${CAPTCHA_OVERRIDE_COOKIE}=${next.captcha}; path=/; samesite=lax`
		: `${CAPTCHA_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the upload-scan axis into `pj.dev.malware` — the three upload routes' scan reads it. */
function writeMalwareCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.malware !== "auto"
		? `${MALWARE_OVERRIDE_COOKIE}=${next.malware}; path=/; samesite=lax`
		: `${MALWARE_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the publication-gate axis into `pj.dev.moderation` — every publish step's gate reads it. */
function writeModerationCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.moderation !== "auto"
		? `${MODERATION_OVERRIDE_COOKIE}=${next.moderation}; path=/; samesite=lax`
		: `${MODERATION_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the assurance axis into `pj.dev.aal`: what a stub session's `aal` reads on the server. */
function writeAalCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.aal !== "auto"
		? `${AAL_OVERRIDE_COOKIE}=${next.aal}; path=/; samesite=lax`
		: `${AAL_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the SSO axis into `pj.dev.sso`: what `/login`, `[handle]` and `/api/auth/sso` read. */
function writeSsoCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.sso !== "auto"
		? `${SSO_OVERRIDE_COOKIE}=${next.sso}; path=/; samesite=lax`
		: `${SSO_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the operator-desk axis into `pj.dev.operator` — the only channel `/admin/disputes` reads. */
function writeOperatorDeskCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.operatorDesk !== "auto"
		? `${OPERATOR_DESK_OVERRIDE_COOKIE}=${next.operatorDesk}; path=/; samesite=lax`
		: `${OPERATOR_DESK_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the reviewer-desk axis into `pj.dev.reports` — the only channel `/admin/reports` reads. */
function writeReportsDeskCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.reportsDesk !== "auto"
		? `${REPORT_DESK_OVERRIDE_COOKIE}=${next.reportsDesk}; path=/; samesite=lax`
		: `${REPORT_DESK_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the notice-form axis into `pj.dev.notice` — the only channel `/legal/notice` reads. */
function writeNoticeFormCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.noticeForm !== "auto"
		? `${NOTICE_FORM_OVERRIDE_COOKIE}=${next.noticeForm}; path=/; samesite=lax`
		: `${NOTICE_FORM_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Mirror the context-ranking axis into `pj.dev.context-ranking` — the only channel discovery reads. */
function writeContextRankingCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.contextRanking !== "auto"
		? `${CONTEXT_RANKING_OVERRIDE_COOKIE}=${next.contextRanking}; path=/; samesite=lax`
		: `${CONTEXT_RANKING_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

function writeEmbeddingsCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.embeddings !== "auto"
		? `${EMBEDDINGS_OVERRIDE_COOKIE}=${next.embeddings}; path=/; samesite=lax`
		: `${EMBEDDINGS_OVERRIDE_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the discovery cold-start pair into the `pj.dev.discovery` cookie — the only channel that
 * reaches `/explore`'s SERVER-composed personal and Trending rails. Written while simulation is on and
 * an axis is not `auto`; removed otherwise. The server reads it only in development.
 */
function writeDiscoveryCookie(next: DevOverrides): void {
	const value = next.enabled
		? encodeDiscoverySim({ viewer: next.discoveryViewer, activity: next.discoveryActivity })
		: null;
	document.cookie = value
		? `${DISCOVERY_SIM_COOKIE}=${encodeURIComponent(value)}; path=/; samesite=lax`
		: `${DISCOVERY_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the `/pricing` viewer into the `pj.dev.pricing` cookie — the only channel that reaches the
 * page's SERVER-side choice of the held plan and the opening plane (SBP S6). Written while simulation
 * is on and the axis is not `auto`; removed otherwise. The server reads it only in development.
 */
function writePricingCookie(next: DevOverrides): void {
	const value = next.enabled ? encodePricingSim(next.pricingViewer) : null;
	document.cookie = value
		? `${PRICING_SIM_COOKIE}=${value}; path=/; samesite=lax`
		: `${PRICING_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the `/pricing` checkout outcome into the `pj.dev.plan-checkout` cookie (SBP S4): the page's
 * notice is decided on the SERVER. Written while simulation is on and the axis is not `auto`; removed
 * otherwise. The server reads it only in development.
 */
function writePlanCheckoutCookie(next: DevOverrides): void {
	const value = next.enabled ? encodePlanCheckoutSim(next.planCheckout) : null;
	document.cookie = value
		? `${PLAN_CHECKOUT_SIM_COOKIE}=${value}; path=/; samesite=lax`
		: `${PLAN_CHECKOUT_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the request country into the `pj.dev.geo` cookie (Decision #674): the currency is resolved on
 * the SERVER, before the first figure is drawn. Written while simulation is on and the axis is not
 * `auto`; removed otherwise. The server reads it only in development (`utils/currency-context.ts`).
 */
function writeGeoCookie(next: DevOverrides): void {
	const value = next.enabled && next.requestCountry !== "auto" ? next.requestCountry : null;
	document.cookie = value
		? `${GEO_SIM_COOKIE}=${value}; path=/; samesite=lax`
		: `${GEO_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the landing pair into the `pj.dev.landing` cookie — the only channel that reaches the
 * SERVER-side dispatch of `/projects/[slug]` (Decision #144). Written while simulation is on and an axis
 * is not `auto`; removed otherwise, so switching simulation off restores the real dispatch on the next
 * request. The server reads it only in development.
 */
function writeLandingCookie(next: DevOverrides): void {
	const value = next.enabled
		? encodeLandingSim({
			access: next.projectAccess === "auto" ? null : next.projectAccess,
			status: next.projectStatus === "auto" ? null : next.projectStatus,
			side: next.serviceSide === "auto" ? null : next.serviceSide,
		})
		: null;
	document.cookie = value
		? `${LANDING_SIM_COOKIE}=${encodeURIComponent(value)}; path=/; samesite=lax`
		: `${LANDING_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the business-page axis into the `pj.dev.business-page` cookie — the only channel that reaches
 * the `/[handle]` middleware, which decides a business page before it renders (Decision #244). Written
 * while simulation is on and the axis is not `auto`; removed otherwise.
 */
function writeBusinessPageCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.businessPage !== "auto"
		? `${BUSINESS_PAGE_SIM_COOKIE}=${next.businessPage}; path=/; samesite=lax`
		: `${BUSINESS_PAGE_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the team-page axis into the `pj.dev.team-page` cookie — the only channel that reaches the
 * `/[handle]` middleware, which decides a team page before it renders (Teams P1). Written while
 * simulation is on and the axis is not `auto`; removed otherwise.
 */
function writeTeamPageCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.teamPage !== "auto"
		? `${TEAM_PAGE_SIM_COOKIE}=${next.teamPage}; path=/; samesite=lax`
		: `${TEAM_PAGE_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the review-state axis into the `pj.dev.review-state` cookie — the only channel that reaches the
 * SERVER-rendered Overview, which reads its reviewables before it renders (Decision #487). Written while
 * simulation is on and the axis is not `auto`; removed otherwise.
 */
function writeReviewStateCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.reviewState !== "auto"
		? `${REVIEW_STATE_SIM_COOKIE}=${next.reviewState}; path=/; samesite=lax`
		: `${REVIEW_STATE_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/**
 * Mirror the request-to-sell axis into the `pj.dev.sale-request` cookie, which the SERVER-rendered
 * Overview reads before it renders (MARKETPLACE SC7). Written while simulation is on and the axis is not
 * `auto`; removed otherwise.
 */
function writeSaleRequestCookie(next: DevOverrides): void {
	document.cookie = next.enabled && next.saleRequest !== "auto"
		? `${SALE_REQUEST_SIM_COOKIE}=${next.saleRequest}; path=/; samesite=lax`
		: `${SALE_REQUEST_SIM_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

/** Patch a subset of the overrides. */
export function patchDevContext(patch: Partial<DevOverrides>): void {
	commit({ ...devOverrides.value, ...patch });
}

/** Toggle the master simulation switch. */
export function setDevEnabled(enabled: boolean): void {
	patchDevContext({ enabled });
}

/** Set the simulated active entity (a workspace id or `@handle`; `""` = auto-derive from the persona). */
export function setDevActiveEntity(activeEntity: string): void {
	patchDevContext({ activeEntity: activeEntity.trim() });
}

/**
 * A flat snapshot of the exposed context hooks — {@link DevOverrides.accountType} surfaced under the
 * `userPersona` name the integration consumes, plus `activeEntity` and `role`. Reads the signal, so a
 * component that calls this inside its render re-runs on change.
 */
export function devContextSnapshot(): {
	enabled: boolean;
	userPersona: DevAccountType;
	activeEntity: string;
	role: DevRole;
	isOwner: boolean;
} {
	const o = devOverrides.value;
	return {
		enabled: o.enabled,
		userPersona: o.accountType,
		activeEntity: o.activeEntity,
		role: o.role,
		isOwner: o.isOwner,
	};
}

/** Reset to the inert default and clear the persisted blob (no defaults are re-written). */
export function resetDevContext(): void {
	removeStored("session", SessionKeys.DEV_CONTEXT_OVERRIDES);
	devOverrides.value = { ...DEV_DEFAULTS };
	reflect(devOverrides.value);
	logger.info("Dev context override reset");
}
// #endregion

// #region Derivations
/**
 * Derive an overridden {@link UserContext} from the real one. A pass-through when simulation is off.
 * Maps the persona to `contextType` + capability flags and the dev role to the coarse chrome
 * {@link ContextRole} (admin/manager → `admin`, worker → `member`, guest → `guest`).
 */
export function applyDevContext(base: UserContext): UserContext {
	const o = devOverrides.value;
	if (!o.enabled) return base;

	const contextType: ContextType = o.accountType === "team"
		? "team"
		: o.accountType === "business"
		? "business"
		: "personal";
	const role: ContextRole = o.role === "admin" || o.role === "manager"
		? "admin"
		: o.role === "guest"
		? "guest"
		: "member";
	// Single-sourced from `personaCapabilities` so the chrome deriver and the `/projects` seam consumer
	// agree — notably a **business is buyer-only** (`isFreelancer: false`, Decisions #9/#10/#16).
	const { isClient, isFreelancer } = personaCapabilities(o.accountType);
	const restricted = o.ageRestriction === "auto" ? base.restricted : o.ageRestriction !== "adult";
	const isOperator = o.operatorMode === "auto" ? base.isOperator : o.operatorMode === "on";

	return {
		...base,
		contextType,
		role,
		isClient: isClient || isOperator,
		isFreelancer,
		isOperator,
		restricted,
	};
}

/** The ownership override (`true`/`false`) when simulation is on, else `null` (defer to the real value). */
export function devOwnerOverride(): boolean | null {
	const o = devOverrides.value;
	return o.enabled ? o.isOwner : null;
}
// #endregion
