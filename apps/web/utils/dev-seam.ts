/**
 * dev-seam.ts — the SHIPPING-SAFE read side of the Developer-Tools context seam.
 *
 * The DEV-ONLY Context Switcher (`apps/web/features/devtools/`, excluded from production builds)
 * publishes the developer's simulated persona two decoupled ways:
 *   1. a set of `data-dev-*` attributes on `<html>` (`data-dev-persona` / `data-dev-role` /
 *      `data-dev-entity` / `data-dev-owner`), and
 *   2. a {@link DEV_SEAM_EVENT} `CustomEvent` fired on every change.
 *
 * This module is the READ side any *shipping* surface (e.g. the `/projects` feed island) uses to
 * react to that override **without importing the build-excluded devtools code** — a direct import
 * would drag `features/devtools/*` back into the production island bundle and break the guardrail.
 * The two sides share only the attribute/event *contract*, never a module.
 *
 * Production safety: every entry point is gated on {@link IS_DEV} (Vite's statically-replaced
 * `import.meta.env.DEV`), so the whole module tree-shakes out of the production bundle — and the seam
 * is never written there anyway (nothing sets `data-dev-*`), so every read degrades to "no override".
 * Reading it grants no access; it only changes what the developer's own browser draws.
 */

import type {
	AutoFundMode,
	CheckoutPaymentSim,
	FundingState,
	WalletProcessorSim,
	WalletVerificationSim,
} from "@projective/types/finance";
import type {
	DiscoveryActivitySim,
	DiscoveryViewerSim,
	ContextRankingOverride,
	EmbeddingsOverride,
} from "@projective/types/explore";
import type { PlanCheckoutSim, PricingViewerSim } from "@features/pricing/core/pricing-sim.ts";
import type { GeoSim } from "./currency-resolution.ts";
import { IS_DEV } from "./dev.ts";

// #region Contract
/** The persona / account type the Context Switcher can simulate (mirrors devtools `DevAccountType`). */
export type DevPersona = "client" | "freelancer" | "team" | "business";
/** The team/business role view the Context Switcher can simulate (mirrors devtools `DevRole`). */
export type DevSeamRole = "admin" | "manager" | "worker" | "guest";

/** The engagement delivery format the Context Switcher can simulate (drives submission ticket handling). */
export type DevProjectType = "pipeline" | "one_off" | "session";
/**
 * The service delivery model the Context Switcher can simulate — a NEW axis, orthogonal to
 * {@link DevProjectType}, that discriminates the three engagement archetypes whose channel structure +
 * sidebar layout + channel-header tab set differ (task §2/§3):
 *
 * - `standard_project` — a stage-based project/service (the existing behaviour: stage channels, the
 *   Tasks + Submissions tabs, no Calendar tab).
 * - `normal_session` — a 1-1 session service: General channels only, a mini-calendar + upcoming-session
 *   sidebar, the Calendar tab (no stage channels, Tasks, or Submissions).
 * - `group_session` — a multi-client course/seminar: General + proficiency/breakout sub-groups + DMs,
 *   the Calendar tab, group voting/schedule signals (no Tasks or Submissions).
 */
export type DevServiceType = "standard_project" | "normal_session" | "group_session";
/**
 * The booking state of the acting session engagement's next slot (task §4) — drives the upcoming-session
 * widget's proposal badge: a confirmed slot, or a proposal awaiting the other party (proposed by the
 * client, or proposed by the freelancer/provider).
 */
export type DevSessionBookingStatus = "confirmed" | "client_proposed" | "freelancer_proposed";
/**
 * The acting-member view the Context Switcher can simulate for the Members tab (task §4) — the four
 * access conditions the roster rules branch on: a managing seat (Owner/Admin · Manager) vs a hired
 * contributor who is assigned to the routed stage or not.
 */
export type DevMemberRole =
	| "owner_admin"
	| "manager"
	| "freelancer_assigned"
	| "freelancer_unassigned";
/**
 * Whether the Members tab's engagement is billed to a business client (Decision #294): only a business
 * lets an admin/manager seat manage tickets, so `business` surfaces the grant on every such row and
 * `individual` hides it. `auto` defers to the server (the fixtures carry no business client).
 */
export type DevMemberClient = "auto" | "business" | "individual";
/**
 * Who architected the open engagement (Decision #421): a client `project`, or a `service` the client
 * bought — on a service only the freelancer working it adds stages. `auto` defers to the server.
 */
export type DevEngagementOrigin = "auto" | "project" | "service";
/**
 * Which side of a bought service the viewer stands on (Decision #456): its `client` (reads it, funds
 * it, cancels it) or its `provider` (configures and delivers it). `auto` defers to the server. It also
 * rides the `pj.dev.landing` cookie, because the service's landing is dispatched server-side.
 */
export type DevServiceSide = "auto" | "client" | "provider";
/**
 * The acting inbox view the Context Switcher can simulate for `/messages` (task §4) — selects which
 * advanced-filter SET the sidebar shows and whether auto-responses are offered: a `freelancer` sees
 * provider-side filters (Service · Product · Client · Co-Freelancers · Teams · Team Members) and
 * auto-responses; a `client`/`business` buyer sees buyer-side filters (Businesses · Business Members ·
 * Hired Freelancers · Direct Messages).
 */
export type DevMessagingRole = "freelancer" | "client" | "business";
/** Whether the simulated freelancer is assigned to the active stage (drives stage-tab visibility). */
export type DevStageAssignment = "assigned" | "unassigned";
/** The lifecycle state of the simulated freelancer's active submission (drives the action state machine). */
export type DevSubmissionState = "draft" | "submitted" | "approved" | "revision_requested";
/**
 * The post-onboarding immutability position the Context Switcher can simulate for the project setup
 * surface (`/projects/[projectId]`).
 *
 * Once a freelancer is onboarded onto a project its Project-type control locks; once one is onboarded
 * onto a STAGE, that stage's ticket price locks. Both counts are SERVER-derived facts read from
 * `projects.stage_assignments`, so a developer cannot reach either locked state by using the form —
 * they would have to genuinely onboard somebody — which is the gap this axis exists to close.
 *
 * `first_stage` is the value that earns the axis its keep: it is the only one that PROVES the price
 * lock is per stage rather than per project, because a per-stage lock and a project-wide one are
 * indistinguishable on a project whose every stage is onboarded.
 */
export type DevProjectOnboarding = "auto" | "none" | "first_stage" | "all_stages";

/**
 * The microphone permission the Context Switcher can simulate for the chat composer's voice memo.
 * `auto` defers to the real device; the rest reach states that would otherwise need the developer to
 * change real browser settings and reload — a persistent block (`denied`), a browser without
 * `MediaRecorder` (`unsupported`), and the slow-grant window (`prompt`, which holds the connecting
 * state long enough to see) — so every capture branch is exercisable at runtime.
 *
 * Simulating `granted` never fabricates audio: it only skips the simulated delay and still asks the
 * real device, because a fake recording would prove nothing about the recorder.
 */
export type DevMicPermission = "auto" | "prompt" | "granted" | "denied" | "unsupported";

/** The document layout direction the Context Switcher can simulate (RtL/LtR verification, independent of language). */
export type DevLayoutDirection = "ltr" | "rtl" | "auto";

/**
 * The simulated setup position of the viewer's own profile — the header account popover's completion
 * ring, its next-step call to action and its presence pip. `auto` defers to the real
 * `GET /api/user/setup` read. The rest substitute what `org.fn_compute_profile_setup_progress` would
 * answer (Decision #155 — the rule lives in SQL, so a simulation substitutes its RESULT):
 *  - `new` — a finished sign-up: 40%, the photo next.
 *  - `live` — photo and story added: 80%, the working hours next.
 *  - `complete` — 100%, with Mon–Fri 9:00–17:30 published hours in the browser's own zone, so the
 *    pip and its tooltip have a real schedule to derive from.
 *
 * Its own axis because each value is a SERVER fact about stored profile data that no control on the
 * header can change, and a seeded persona sits at one position only.
 */
export type DevProfileSetup = "auto" | "new" | "live" | "complete";

/**
 * The simulated Discovery Score of the viewer's own seller profile or team (Decisions #670, #675) —
 * the score card on Home, the owner's profile and the team console's Overview, and the account
 * popover's score row. `auto` shows the real `search.get_discovery_readiness` answer. The rest
 * substitute its RESULT (the rule lives in SQL), each at a journey phase (Decision #690):
 *  - `account` — Phase 1: a freelancer's account details still open (a team, which has no Account
 *    step, reads its `gated` position).
 *  - `gated` — Phase 2, Foundation, the eligibility gate shut (a freelancer's identity and payout, a
 *    team's members).
 *  - `setup` — Phase 3, Foundation, the gate open and only a first offer left.
 *  - `emerging` — setup complete, early growth (50–74), on the curated rails.
 *  - `established` — growth under way (75–89).
 *  - `top_tier` — 90 and up.
 *
 * Its own axis because every value is a server fact (KYC, payout, listings, reviews, Standing) no
 * control on the card can change, and a seeded persona sits at one position only.
 */
export type DevDiscoveryScore =
	| "auto"
	| "account"
	| "gated"
	| "setup"
	| "emerging"
	| "established"
	| "top_tier";

/**
 * The simulated verification stamp (Decision #155) — the crest in the account popover and on the
 * profile hero, and the milestone celebration a raise fires. `auto` shows the stored stamp. Its own
 * axis because KYC, payout and KYB outcomes are written only by provider webhooks.
 */
export type DevVerificationStamp =
	| "auto"
	| "none"
	| "id_verified"
	| "vault_verified"
	| "corporate_verified";

/**
 * The simulated earned trust signals on the profile hero (Decision #155): `auto` shows the stored
 * signals, `none` an empty record, `earned` three first-tier signals, `top` three top-tier ones. Its
 * own axis because every signal is derived from months of delivery history.
 */
export type DevTrustAdornments = "auto" | "none" | "earned" | "top";

/**
 * The simulated delivery history behind a team's Standing factors on its profile (PM-WP5b, Decision
 * #609): `auto` shows the server's read; `baseline` draws every efficiency term below the minimum history
 * ("Not enough history yet"); `measured` draws each term the read carries a figure for as the team's own.
 * Display only. Its own axis because the minimum history takes five delivered tickets.
 */
export type DevReliabilityHistory = "auto" | "baseline" | "measured";

/**
 * The simulated per-ticket funding state on the funding status line (Decision #165,
 * `PRODUCT_MANAGEMENT.md` §3.6): `auto` shows the server's `deriveFundingState`; any other value renders
 * that state with the card's real amount. Its own axis because a hold, a refused hold and a pending card
 * payment are server facts no page control reaches without moving money.
 */
export type DevFundingState = "auto" | FundingState;

/**
 * The simulated prepaid later stages of a ticket (Decision #430): `auto` shows the server's `reserved`
 * escrows; `none` shows no stage prepaid; `some` the first stage after the one the ticket is funded in;
 * `later` every stage after it, as prepaid, on the funding line and in the stage pickers. Its own axis because a prepaid stage is a
 * real escrow no page control reaches without moving money. Display only.
 */
export type DevPrepaidStages = "auto" | "none" | "some" | "later";

/**
 * The simulated revision allotment on the submission review (Decision #167): `auto` shows the stage's
 * real terms; `exhausted` uses up the free rounds so "Request revision" becomes "Buy a revision · price";
 * `paid` puts a funded paid round on the active unit, so the freelancer sees "Paid revision, funded, you
 * can start." Its own axis because the count is consumed only by real reviews and a paid round only by a
 * real payment. Client-side: the server still answers from the real allotment.
 */
export type DevRevisionAllotment = "auto" | "exhausted" | "paid";

/**
 * The simulated ghosting auto-approve (Decision #599): `due_in_7_days` and `due_tomorrow` put the
 * submission in review with its automatic approval that far ahead ("Approves automatically on …");
 * `auto_approved` shows it accepted by the platform ("Approved automatically on …"). `auto` shows the
 * server's own clock. Client-side only: the real date is the server's, and only the hourly sweep
 * approves anything.
 */
export type DevAutoApprove = "auto" | "due_in_7_days" | "due_tomorrow" | "auto_approved";

/**
 * The simulated session state (Decision #171) — the facts a session's surfaces branch on that only a
 * real booking, a real clock or the auto-release sweep can produce: `seat_full` fills the listing's
 * cohort (Reserve seat becomes "Cohort full"); `live` puts the next sitting in progress (join window
 * open); `ended` puts every sitting behind it; `release_pending` holds the seat's escrow inside the
 * 24-hour negative-consent window. `auto` shows the server's answer. Client-side only: the database
 * still refuses a full cohort and withholds a join URL outside its window.
 */
export type DevSessionState =
	| "auto"
	| "seat_full"
	| "live"
	| "ended"
	| "release_pending"
	| "held_for_review"
	| "no_room";

/**
 * The viewer's simulated place on a group-session listing's waitlist (Decision #455) — the states only
 * a real queue, a freed seat and the invite job produce: `waiting` (number 3 in the queue, the cohort
 * full), `invited` (a seat held for 48 hours) and `expired` (the hold lapsed; join again at the back).
 * `auto` shows the server's answer. Client-side only: the database still decides who holds a seat.
 */
export type DevWaitlistPlace = "auto" | "waiting" | "invited" | "expired";

/** How a picked `/calendar` entry opens, whatever the reader's setting says (Decision #388). */
export type DevCalendarInspect = "auto" | "panel" | "popover";

/**
 * Whether the viewer may author a team's or business's own calendar entries (Decision #725): `manager`
 * draws the authoring controls as a `manage_calendar` holder sees them, `member` as a member without it.
 * `auto` follows the viewer's real capabilities. Client-side only: RLS still refuses a write the viewer
 * cannot make (`scheduling.fn_owner_manages`).
 */
export type DevCalendarAuthoring = "auto" | "manager" | "member";

/**
 * The simulated state of a discovery call (Decision #343, ruling C3): what its modal offers each side
 * at each stage, and for a paid one (ruling C1, SCH-WP6) where its money stands — `paid_held` paid for
 * and waiting on the host, `paid_refunded` declined and refunded. `auto` shows the server's answer.
 * Client-side only: every door still judges the move, and the database moves the money.
 */
export type DevDiscoveryCall =
	| "auto"
	| "proposed_host"
	| "proposed_requester"
	| "confirmed"
	| "no_show_claimable"
	| "expired"
	| "paid_held"
	| "paid_refunded";

/**
 * Whether the viewer has an account a meeting room can be made on (Decision #383, ruling R2): what the
 * composer's room section says and offers. `auto` asks the server. Client-side only.
 */
export type DevConferencingConnection = "auto" | "connected" | "missing";

/**
 * The viewer's connected calendar (Decision #383, ruling R3): what Settings → Integrations' Calendars
 * block lists and offers (Decision #440). `auto` asks the server. Client-side only.
 */
export type DevCalendarConnection = "auto" | "busy_only" | "publishing" | "expired";

/**
 * The simulated no-show dispute on a session (Decision #212) — the states its sidebar section branches
 * on, which only a real claim, a real room's logs, a counterparty and an operator can produce: `none`
 * (no claim, nothing reportable), `reportable` (the attendee may report the current sitting), each live
 * status (`open` · `awaiting_response` · `under_review`) and each ruling (`resolved_release` ·
 * `resolved_refund` · `resolved_split`). `auto` shows the server's answer. Client-side only: the
 * previewed case opens with sample statements and every write still goes to the database, which refuses
 * a case that does not exist.
 */
/**
 * A ticket's dispute entry in the ticket view (PROJECTS EX2): `none` withholds it, `raisable` offers
 * Raise a dispute on the ticket's current stage whatever the server says. `auto` shows the server's
 * answer (`finance.ticket_dispute_state`). Client-side only: raising still goes to the database, which
 * refuses a ticket whose money cannot be disputed now.
 */
export type DevTicketDispute = "auto" | "none" | "raisable";

/**
 * The Fair Exit floor (PM-WP4a, Decision #338 ruling P1): `0`, `50` or `100` force every ticket's
 * floor — and so the lowest tier offered — in the stage, ticket and engagement Fair Exit
 * confirmations. `auto` shows the floors the server derived. Client-side only: the figures stay the
 * server's, and the doors settle each ticket at the floor they derive.
 */
export type DevFairExitFloor = "auto" | "0" | "50" | "100";

/**
 * A ticket's Fair Exit contest window in the ticket view (Decision #594): `none` hides it; `open`,
 * `contested` and `settled` draw a sample window in that state, on the viewer's side. `auto` shows the
 * server's (`projects.ticket_fair_exit_state`). Client-side only: a contest still goes to the
 * database, which refuses a window that does not exist.
 */
export type DevFairExitWindow = "auto" | "none" | "open" | "contested" | "settled";

/**
 * When a stage that waits for another opens (PM-D7b, Decision #608), on every stage the header, the
 * Timeline and the board draw: `open` reads it as open; `waiting` as waiting for the stage before it
 * ("Starts when … completes"); `opening_scheduled` as due to open in two days ("Opens …"). `auto`
 * shows the server's (`projects.get_stage_openings`). Client-side only: a claim still goes to the
 * database, which refuses work on a stage that has not opened.
 */
export type DevStageStart = "auto" | "open" | "waiting" | "opening_scheduled";

/**
 * Whether a ticket has history (PM-WP4b, Decision #338 ruling P2 (b)): `untouched` makes the board's
 * context menu and the ticket view's menu offer Delete, `has_history` makes them offer Archive, on every
 * ticket. `auto` reads the server's `deletable` flag (`projects.fn_ticket_has_history`). Client-side
 * only: projects.delete_ticket asks the database itself, and archives whatever has history.
 */
export type DevTicketHistory = "auto" | "untouched" | "has_history";

/**
 * A ticket's workload report (PM-WP5a, PRODUCT_SPEC §Dispute Mechanism: Workload Intensity Reporting),
 * forced on the ticket open in the board's view: `none` clears it; `open_as_reporter` suspends the
 * ticket under an open report the viewer filed (the countdown, work paused); `open_as_client` the same
 * report as the client's reviewers see it (the countdown and Raise W_i); `adjusted` and `lapsed` show
 * how a report ended. `auto` reads the server's `workloadReport`. Client-side only: the doors ask the
 * database (`projects.file_workload_report`, `projects.answer_workload_report`).
 */
export type DevWorkloadReport =
	| "auto"
	| "none"
	| "open_as_reporter"
	| "open_as_client"
	| "adjusted"
	| "lapsed";

/**
 * A claimed ticket's due-date proposal (PM-WP6; Decision #596), forced on the ticket open in the
 * board's view: `none` clears it and the offer to make one; `proposed_by_viewer` shows one the viewer
 * made, waiting on the other side; `proposed_to_viewer` one waiting on the viewer, with Accept and
 * Decline. `auto` reads the server's `dueDateProposal`. Client-side only: the doors ask the database
 * (`projects.propose_ticket_due_date`, `projects.answer_ticket_due_date`).
 */
export type DevDueDateProposal = "auto" | "none" | "proposed_by_viewer" | "proposed_to_viewer";

/**
 * What a chat lets its authors do to their messages (PROJECTS CH1): `open` offers Edit and Delete as
 * in a live room; `archived` and `dispute` freeze the room as an archive or a live dispute on its stage
 * does. `auto` takes the server's rules (`comms.message_edit_rules`). Client-side only: the doors
 * still refuse what the database refuses.
 */
export type DevChatEdits = "auto" | "open" | "archived" | "dispute";

/**
 * The simulated seat-cancel window (Decision #343, ruling C2 (b)): what cancelling the viewer's seat
 * would do, as the session sidebar's Cancel states it before the press. `refundable` is outside the
 * notice, `grace` inside the late-booking grace, `forfeit` inside the notice, `provider_moved` a move
 * the provider made inside the money window, `dissent_exit` a started cohort's carried move the viewer
 * did not back (Decision #344 (f)). Each takes a booking at the right hour or a provider's
 * late move to reach. Client-side only: the cancel door still decides what happens to the money.
 */
export type DevSessionCancelWindow =
	| "auto"
	| "refundable"
	| "grace"
	| "forfeit"
	| "provider_moved"
	| "dissent_exit"
	| "returned";

/**
 * A session plan's files in the sidebar (MARKETPLACE SC12, Decision #638): `open` shows every listed
 * file open (an attendee's) or every sitting revealed (the host's), `shut` the opposite, `none` an
 * engagement with no files. A preview over the server's list only: the file door still decides what
 * downloads, so a previewed-open file the policy keeps shut answers 404.
 */
export type DevSessionFiles = "auto" | "open" | "shut" | "none";

export type DevDisputeState =
	| "auto"
	| "none"
	| "reportable"
	| "open"
	| "awaiting_response"
	| "under_review"
	| "resolved_release"
	| "resolved_refund"
	| "resolved_split";

/**
 * The simulated business auto-fund mode (PRODUCT_SPEC §Escrow, Wallets & Finance #4): `auto` shows the
 * business's real setting; any mode renders the Billing module as if it were set, and `from_wallet`
 * previews a funded ticket's "Auto-funded from wallet" line. Its own axis because the real mode acts
 * only when a ticket enters Needs funding — a refused hold — which no page control reaches. Client-side:
 * the server still auto-funds from the stored mode.
 */
export type DevAutoFundMode = "auto" | AutoFundMode;

/**
 * The simulated low-balance state on the Billing module: `auto` compares the real balance with the real
 * floor; `below` shows the low-balance warning, `above` hides it. Its own axis because crossing the
 * floor means spending real money. Client-side: notifications still come from real debits.
 */
export type DevLowBalance = "auto" | "below" | "above";

/**
 * The simulated KYB picture on a business's Verification module: `auto` shows the server's read;
 * `unverified` nothing started or finished, `in_review` with Stripe, `action_needed` restricted,
 * rejected or lapsed, `verified` cleared. Its own axis because a business's KYB is written only by
 * Stripe's account updates. Client-side: the database, every lock and every money door are unchanged.
 */
export type DevBusinessKyb = "auto" | "unverified" | "in_review" | "action_needed" | "verified";

/**
 * The simulated lifecycle on a team's Settings module (Teams C6): `auto` shows the server's read;
 * `draft` (Publish in the header band), `active` (Archive…), `escrow_held` / `live_assignments` /
 * `wallet_balance` / `pending_funds` (the archive blockers in its place, IW-M5),
 * `archived_published` / `archived_draft` (Restore as active / as a draft). Its own axis because
 * every seeded team is active with nothing but its wallet's money in the way. Client-side: the
 * database and every lifecycle door are unchanged.
 */
export type DevTeamSettings =
	| "auto"
	| "draft"
	| "active"
	| "escrow_held"
	| "live_assignments"
	| "wallet_balance"
	| "pending_funds"
	| "archived_published"
	| "archived_draft";

/**
 * The simulated notification inbox (DESIGN_SYSTEM §D.9): `empty` answers no notifications at all;
 * `many` answers a large unread set spread over every inbox category (tab counts, paging, bulk
 * select); `burst` keeps the real inbox and lands a run of new arrivals a second apart (the live
 * merge, the header dot and the rate-limited announcement). `auto` shows the real inbox. Client-side
 * only: the thin `NotificationService` substitutes its answers; nothing is written to the server.
 */
export type DevNotifications = "auto" | "empty" | "many" | "burst";

/**
 * Settings → Notifications' channel delivery: `auto` follows the server's liveness map
 * (`services/comms/channel-liveness.ts`); `live` draws email, push and SMS as delivering, `off` none.
 * Reaches the server through the `pj.dev.notification-delivery` cookie, which only a development
 * build reads; nothing is sent either way.
 */
export type DevNotificationDelivery = "auto" | "live" | "off";

/**
 * Settings → Account's email deliverability (COMMS NT3): `auto` follows the suppression list;
 * `bounced` draws the primary address as undeliverable (a hard bounce), so the notice and its
 * "Confirm again" control can be seen without a real bounce; `deliverable` draws every address fine.
 * Reaches the server through the `pj.dev.email-deliverability` cookie, which only a development build
 * reads; no suppression is written either way.
 */
export type DevEmailDeliverability = "auto" | "deliverable" | "bounced";

/**
 * Settings → Notifications' "Alerts on this device" (COMMS NT4): `auto` reads the real browser;
 * the rest draw one state of the control without changing browser settings: `prompt` (never asked),
 * `granted` (drawn as subscribed), `denied` (blocked in the browser), `unsupported` (no Push API, so
 * nothing renders), `ios-not-installed` (iOS Safari outside a Home-Screen app) and `stopped`
 * (Projective turned this browser off after the push service gave up on it, PROJECTS NO3).
 * Client-side only; pressing a control still uses the real browser.
 */
export type DevPushPermission =
	| "auto"
	| "prompt"
	| "granted"
	| "denied"
	| "unsupported"
	| "ios-not-installed"
	| "stopped";

/**
 * The simulated basket (the header drawer and its switcher): `empty` answers a basket with no lines;
 * `multi_owner` adds a team and a business account, each with a basket and a list, to the switcher;
 * `unavailable` marks the first line no longer buyable. `auto` shows the real basket. Client-side
 * only: the drawer substitutes its read; every write still goes to the server.
 */
export type DevBasketScenario = "auto" | "empty" | "multi_owner" | "unavailable";

/**
 * A purchase's files on the purchases view and the confirmation (`pj.dev.delivery`, Decision #488;
 * architecture/asset-delivery.md §12): `auto` reads the real version; `ready` draws every file downloadable;
 * `rendering` draws them as still being prepared; `failed` draws the copy as failed, with its retry
 * note. Display only — a Download still asks the real route.
 */
export type DevDelivery = "auto" | "ready" | "rendering" | "failed";

/**
 * A purchase's standing on the purchases view (`pj.dev.entitlement`, Decision #488): `auto` reads the
 * real entitlements; `active` draws each as live; `refunded` draws each as refunded, its files
 * withdrawn; `none` draws the view as if nothing were bought. Display only.
 */
export type DevEntitlement = "auto" | "active" | "refunded" | "none";

/**
 * The simulated business checkout gate (Decision #243): `needs_approval` / `over_limit` a refusal
 * offering Request approval, `pending` a request waiting, `approved` one the next Pay spends,
 * `no_approver` nobody else able to decide, `pool_short` the business wallet short (Add money),
 * `kyb_required` an unverified business. `auto` shows the server's read. Client-side only: the payment
 * step substitutes its view of a REAL business session; Pay and every request still go to the server.
 */
export type DevCheckoutGate =
	| "auto"
	| "needs_approval"
	| "over_limit"
	| "pending"
	| "approved"
	| "no_approver"
	| "pool_short"
	| "kyb_required";

/**
 * What a checkout's payment answers when the buyer presses Pay (audits/finance.md CO29): `ok` the real
 * answer; `declined` · `authenticate` · `timeout` · `unapplied` the processor's, on a card or express
 * payment; `price_changed` · `promo_exhausted` · `promo_already_used` the order door's PC409 refusals,
 * on any route.
 * SERVER-side: the switcher mirrors it into the `pj.dev.checkout-payment` cookie, which
 * `POST /api/checkout/create` passes to `CheckoutBackendService.create` in development only, and the
 * service answers with it in place of the money call once every real check has passed.
 */
export type DevCheckoutPayment = CheckoutPaymentSim;

/**
 * Paying in one's own currency (Decision #436): `auto` lets the database's `fx_checkout_enabled`
 * decide; `on` and `off` override it for this browser's requests. SERVER-side: the switcher mirrors it
 * into the `pj.dev.fx-checkout` cookie, which a development build forwards to PostgREST as a header.
 * `off` refuses only its sender; `on` counts only in a database that honours development overrides
 * (the local seed world's), so the quote, the charge and the server's checks all see the same switch.
 */
export type DevFxCheckout = "auto" | "on" | "off";

/**
 * The simulated spend-request queue on a business's Spend module (Decision #246): `empty` no requests,
 * `others_pending` two waiting on the viewer, `own_pending` the viewer's own (Withdraw),
 * `history` the decided tab in every terminal state (withdrawn included), `kyb_approver` the viewer as
 * an approver of a business still in KYB. `auto` shows the server's queue. Client-side only: made-up
 * rows offer no control, and every decision and withdrawal still goes to the server.
 */
export type DevSpendRequests =
	| "auto"
	| "empty"
	| "others_pending"
	| "own_pending"
	| "history"
	| "kyb_approver";

/**
 * The simulated saved set (`/saved` and every star / save control, Decision #180): `empty` answers
 * nothing saved; `many` answers saved items of every kind, in two collections, with follows. `auto`
 * uses the real saved set. Client-side only: the thin `SavedService` substitutes its answers, and
 * its writes change the simulated set, never the server.
 */
export type DevSaved = "auto" | "empty" | "many";

/**
 * The Explore Home's dismissible promo slots: `visible` ignores this device's stored dismissals,
 * `dismissed` hides every dismissible slot as if each had been dismissed. `auto` reads the stored
 * dismissals. Client-side only; the audience gate (a freelancer never sees "Become a Freelancer")
 * follows the persona axis, not this one.
 */
export type DevPromoDismissal = "auto" | "visible" | "dismissed";

/**
 * The Explore Home's discovery cold start, viewer half: `no_history` drops the viewer's views, saves
 * and affinity, so "Because you viewed" falls back to "Picked for you" from their stated interests;
 * `no_signals` drops those too, leaving only the shared rails. `auto` reads the real history.
 * SERVER-side: the switcher mirrors it into the `pj.dev.discovery` cookie
 * (`features/explore/core/discovery-sim.ts`) and `/explore` re-renders.
 */
export type DevDiscoveryViewer = DiscoveryViewerSim;

/**
 * The platform half: `quiet` ignores Trending's activity so the rail falls back to "New on
 * Projective". Server-side, through the same cookie.
 */
export type DevDiscoveryActivity = DiscoveryActivitySim;

/**
 * Who `/pricing` treats the viewer as (SBP S6): `auto` (the real session), a `guest`, or a holder of one
 * plan. It moves only which plan reads "Your plan" and which plane opens first, never a price or what
 * anyone is charged. SERVER-side: the switcher mirrors it into the `pj.dev.pricing` cookie
 * (`features/pricing/core/pricing-sim.ts`) and `/pricing` re-renders.
 */
export type DevPricingViewer = PricingViewerSim;

/**
 * The country the edge says a request comes from (Decision #674): `auto` (the real geo header, if any),
 * or one country forced. It stands in for the `x-vercel-ip-country` / `cf-ipcountry` / `x-country-code`
 * header at the geo step of the GBP-first currency order, so a GB, US or DE visit can be walked
 * locally; an explicit currency choice and the account's setting still outrank it. SERVER-side: the
 * switcher mirrors it into the `pj.dev.geo` cookie (`utils/currency-resolution.ts`) and the page reloads.
 */
export type DevRequestCountry = GeoSim;

/**
 * The line `/pricing` shows after a plan checkout (SBP S4): `auto` (Stripe's real return and the plan's
 * real state), or `success` · `cancelled` · `payment_failed` forced. SERVER-side, through its own
 * `pj.dev.plan-checkout` cookie (`features/pricing/core/pricing-sim.ts`); it changes the notice only.
 */
export type DevPlanCheckout = PlanCheckoutSim;

/**
 * Discovery's embeddings switch (Decision #179): `auto` follows `EMBEDDINGS_ENABLED`; `on` / `off`
 * override it for this browser. SERVER-side: the switcher mirrors it into the `pj.dev.embeddings`
 * cookie, which only a development build reads, and a discovery page reloads to apply it. Turning it
 * on still needs `VOYAGE_API_KEY`.
 */
export type DevEmbeddings = "auto" | EmbeddingsOverride;

/**
 * Context-aware ranking (Decision #585): `auto` follows the embeddings switch; `on` / `off` override
 * it for this browser. SERVER-side: the switcher mirrors it into the `pj.dev.context-ranking` cookie,
 * which only a development build reads, and a discovery page reloads to apply it. `on` needs no Voyage
 * key (the context is read from stored vectors), but a viewer still needs five interest events in 90
 * days before it moves anything.
 */
export type DevContextRanking = "auto" | ContextRankingOverride;

/**
 * The `/verify` page's confirmation poll (Decision #185): `auto` asks the server; `pending` keeps
 * waiting; `confirmed` answers "confirmed, but this tab holds no session" (the sign-in state);
 * `confirmed_signed_in` answers "confirmed and signed in" (the auto-continue). The stub backend
 * never confirms, so these are the only dev routes to either success state.
 */
export type DevEmailConfirmation = "auto" | "pending" | "confirmed" | "confirmed_signed_in";

/**
 * The age guardrail (Decision #190): `auto` follows the session token's `isRestricted` claim and the
 * stored date of birth; `under16` acts as a 13–15 account and `minor` as a 16–17 one, both
 * restricted, so every buy/sell API route answers its age 403, and `under16` is also in the
 * no-Marketing band (Settings hides the Marketing switches, the newsletter refuses; Decision #336,
 * ruling I4); `adult` skips the routes' mirror for a real minor, so the database's own refusal
 * (`PM403`) is what answers. Reaches the server through the `pj.dev.age` cookie, which only a
 * development build reads; the database's own under-16 bar reads the stored date of birth only.
 */
export type DevAgeRestriction = "auto" | "under16" | "minor" | "adult";

/**
 * The earning gate (Decision #196): `auto` lets the database decide; `not_ready` acts as a person
 * without verified identity and payout account, so every route that lands a gig or creates a team
 * answers the payout 403 with its Settings → Verification link. Reaches the server through the
 * `pj.dev.payout` cookie, which only a development build reads.
 */
export type DevPayoutReadiness = "auto" | "not_ready";

/**
 * The business plan gates (Decision #230 (e)): `auto` lets the environment's
 * `business_plan_gates_enforced` switch decide; `enforced` turns the gates on where it is off; `free`
 * also resolves every business as on Business Free, so a Pro business meets each upgrade notice
 * (`PK402` → 402). Reaches the database through the `pj.dev.plan-gates` cookie, which only a
 * development build reads, and a request header that can only make a gate stricter.
 */
export type DevBusinessPlanGates = "auto" | "enforced" | "free";

/**
 * Operator mode (`org.users_public.is_operator`, Decision #228 (A)): `auto` follows the session token's
 * `isOperator` claim; `on` acts as a freelancer in operator mode, so Teams leave the chrome, the
 * dashboard guard sends `/teams*` home and the team create route answers the persona 403; `off` skips
 * both mirrors for a real operator, so the database's own refusal answers. Reaches the server through
 * the `pj.dev.operator-mode` cookie, which only a development build reads.
 */
export type DevOperatorMode = "auto" | "on" | "off";

/**
 * The re-accept gate (Decision #446): `auto` follows the session token's `termsDue` claim; `due` sends
 * the session to `/join?complete=terms` as a material new version of the Terms would; `current` keeps
 * it out. Reaches the server through the `pj.dev.terms` cookie, which only a development build reads.
 */
export type DevTermsAcceptance = "auto" | "due" | "current";

/**
 * The auth forms' bot check (Decision #447): `auto` uses the environment's Turnstile keys; `pass`,
 * `fail` and `interactive` swap in Cloudflare's matching test pair, for the widget and for `/join`'s
 * own verification. `fail` yields no token, so GoTrue refuses sign-in, recovery and resend too.
 * Reaches the server through the `pj.dev.captcha` cookie, which only a development build reads.
 */
export type DevCaptcha = "auto" | "pass" | "fail" | "interactive";

/**
 * The upload malware scan (T&S SN1, EPI §3.6): `auto` lets the environment decide (the safety node
 * when `MALWARE_SCAN_LIVE` is on, else a development skip); `clean` and `infected` answer as the node
 * would, `macros` and `encrypted` answer `clean` with that flag (AV-5, #662), and `unavailable` as a
 * node that is down (the upload stays pending behind a 503). Reaches the
 * server through the `pj.dev.malware` cookie, which only a development build reads.
 */
export type DevMalware = "auto" | "clean" | "infected" | "macros" | "encrypted" | "unavailable";

/**
 * The publication gate (T&S SN3, EPI §3.6): `auto` lets the environment decide (NudeNet and OCR on the
 * safety node when `MODERATION_BACKEND_LIVE` is on, else a development pass-through); `clean` and
 * `flagged` answer as the node would (a flagged picture is refused with a 422, a notice and a finding),
 * `suggestive` as a covered-only verdict (the picture publishes marked and is withheld from viewers
 * under 18, Decision #686; a publisher under 18 is refused; a message screen applies its suggestive
 * tier), and `unavailable` as a node that is down (a 503). Reaches the server through the
 * `pj.dev.moderation` cookie, which only a development build reads.
 */
export type DevModeration = "auto" | "clean" | "flagged" | "suggestive" | "unavailable";

/**
 * The Enterprise SSO entry (Decision #336, ruling S7 (b)): `auto` follows `AUTH_SSO_ENABLED`; `on`
 * shows the panel on `/login` and in the sign-in dialog and opens `POST /api/auth/sso`; `off` hides
 * and closes them. Reaches the server through the `pj.dev.sso` cookie, which only a development
 * build reads. Grants nothing: GoTrue still refuses every domain while no identity provider exists.
 */
export type DevSso = "auto" | "on" | "off";

/**
 * The session's two-step assurance (Decision #336, ruling I3; #612): `auto` follows the token's own
 * `aal` claim; `aal1` (password only) and `aal2` (a code verified) stand in for it on a STUB session,
 * whose hand-made token carries none. Reaches the server through the `pj.dev.aal` cookie, which only a
 * development build reads. Grants nothing: a live GoTrue session's claim always wins.
 */
export type DevAal = "auto" | "aal1" | "aal2";

/**
 * The operator dispute desk (`/admin/disputes`, Decision #212) — a capability only `ops.admin_users`
 * holds, which no page control grants. `auto` lets the database decide (a non-operator gets the 404);
 * `queue` renders the desk with sample cases (one per live status plus an overdue one), `empty` with
 * none. It grants nothing: a ruling on a sample still goes to the database, which refuses it. Reaches
 * the server through the `pj.dev.operator` cookie, which only a development build reads; the page
 * reloads to apply it.
 */
export type DevOperatorDesk = "auto" | "queue" | "empty";

/**
 * The reviewer desk (`/admin/reports`, T&S R3, Decision #632) — like the dispute desk, a capability only
 * `ops.admin_users` holds. `auto` lets the database decide (a non-operator gets the 404); `samples`
 * renders the desk with sample reports (a child-safety one first, a person's report, a detector's
 * finding), `empty` with none. It grants nothing: a decision on a sample still goes to the database,
 * which refuses it. Reaches the server through the `pj.dev.reports` cookie, which only a development
 * build reads; the page reloads to apply it.
 */
export type DevReportsDesk = "auto" | "samples" | "empty";

/**
 * The public copyright notice form (`/legal/notice`, MARKETPLACE SC8, Decision #496 ⚖️): `auto` lets
 * `copyright_notices_enabled` decide (off until counsel, so the page is a 404); `open` renders the form
 * anyway. It grants nothing: a notice sent from it still meets the door, which refuses it while the
 * switch is off. Reaches the server through the `pj.dev.notice` cookie, which only a development build
 * reads; the page reloads to apply it.
 */
export type DevNoticeForm = "auto" | "open";

/**
 * The catalogue's Analytics read (plan §10): `auto` answers the fixture's rich default, `empty` no
 * events at all, `sparse` a trickle under the sufficiency thresholds ("Not enough data yet"), `rich`
 * a full year. Honoured only by the fixture path (`CATALOGUE_BACKEND_LIVE` off), which reads it as the
 * `?sim=` the island appends to `/api/catalogue/analytics`; live reads ignore it.
 */
export type DevCatalogueAnalytics = "auto" | "empty" | "sparse" | "rich";

/**
 * The catalogue's client pipeline (plan §10): `auto` answers the fixture's busy default, `empty` no
 * buyers, `action_required` buyers waiting on the seller, `busy` every lane populated. Honoured only by
 * the fixture path, as the `?sim=` the island appends to `/api/catalogue/clients`.
 */
export type DevClientPipeline = "auto" | "empty" | "action_required" | "busy";

/**
 * How a group session's cohorts open in the fixture world (SC11): the fixture's own fixed cohorts, or
 * forced to fixed cohorts or rolling weekly templates. Honoured only by the fixture path, as the
 * `?schedule=` the cohorts read appends to `/api/catalogue/cohorts`.
 */
export type DevGroupSchedule = "auto" | "fixed_cohorts" | "rolling_templates";

/**
 * A simulated availability conflict for the listing workspace (plan §10): `empty_horizon` acts as if
 * nothing were bookable in the next 30 days, so `Issues` warns and the publish readiness blocks.
 * Client-only: a save still meets the real gate. Availability is one layer (Decision #408), so there is
 * no call window to fall outside working hours.
 */
export type DevAvailabilityConflict = "auto" | "empty_horizon";

/**
 * The listing workspace's Promote control (Decision #454): follow the server's answer, or draw it as
 * a seller with no slot, one whose plan has one free, one promoting from their Standing's earned slots or
 * with those spent for the quarter (Decision #764), one whose flight runs on this listing, or one whose live
 * flight runs on another listing. Client-only: a promote or stop still meets the real door, which refuses
 * what the plan and the Standing do not allow.
 */
export type DevPromotionState =
	| "auto"
	| "not_entitled"
	| "available"
	| "earned"
	| "earned_used"
	| "live"
	| "elsewhere";

/**
 * The inspector's Access tab (Decision #402): follow the server's answer, or draw the tab as the
 * file's owner, an editor, a viewer or a signed-out visitor would see it. Client-only: every save
 * still meets the database's own rule for the real session.
 */
export type DevFileAccess = "auto" | "owner" | "editor" | "viewer" | "signed-out";

/**
 * How the `/wallet` hero's live aurora is chosen. `auto` runs the shipping gates (reduced motion, data
 * saver, device memory, core count, page visibility) and the performance watchdog; `static` never
 * mounts the canvas, so the resting CSS gradient is what shows; `animated` skips the hardware and
 * data-saver gates and the watchdog so the shader can be exercised on any machine, while still
 * honouring reduced motion and pausing on a hidden page.
 *
 * Its own axis because every non-`auto` value is a DEVICE fact (core count, memory, frame times) a
 * developer cannot change from the page.
 */
export type DevWalletAurora = "auto" | "static" | "animated";

/**
 * A bank's answer to the wallet's latest payout (FBP SV8; Decision #337, ruling M9): `auto` shows the
 * server's read, `failed` the notice a refused bank payout leaves on the overview, `repaid` the wallet
 * once a later bank payout has re-paid it (no notice). Its own axis because only a Connect
 * `payout.failed` from the bank sets it, which no page control reaches. Client-side: the server's flag
 * and its link stand; the notice's link is the account's own, so a forced notice on a wallet the
 * viewer cannot act on has none.
 */
export type DevBankPayout = "auto" | "failed" | "repaid";

/**
 * Who the wallet treats the viewer as (FBP UI3, FCA R13): `auto` the real viewer, then each step of
 * the verification gate: `unverified`, `pending`, `verified_not_ready` (identity passed, no payout
 * account) and `ready`. Its own axis because KYC and the payout account are server facts no wallet
 * control can change. Server-side: the wallet read applies it to the viewer through the
 * `pj.dev.wallet-verification` cookie, in development only; the database still gates every write.
 */
export type DevWalletVerification = WalletVerificationSim;

/**
 * Whether the wallet treats the payment processor as connected (FBP UI3, FCA R13): `auto` the
 * deployment's Stripe key, `up` connected, `down` not, so the top-up, withdrawal, recurring-deposit
 * and card actions draw their processor lock. Server-side through the `pj.dev.wallet-processor`
 * cookie, in development only; every processor call still answers as the deployment really is.
 */
export type DevWalletProcessor = WalletProcessorSim;

/**
 * The `/settings` attention dashboard and the lane's marks (Decision #150). `auto` shows the real
 * facts; `clear` substitutes a fully set-up freelancer; `all` trips every attention rule once (an
 * unverified identity, no payout account, an unverified business, an expired connector, an unconfirmed
 * email). The FACTS are faked — `attentionItems`, the shipping rule, still decides what shows.
 */
export type DevSettingsAttention = "auto" | "clear" | "all";

/**
 * Settings → Account's lifecycle (Decision #156). `auto` shows the real reads; the others substitute
 * the handle policy (inside its correction window, or locked for 90 days) or the lifecycle (a switch
 * to client, an explicit erasure of the freelancer data (Decision #620) or an account deletion
 * scheduled). The ANSWERS are faked — nothing is written.
 */
export type DevAccountLifecycle =
	| "auto"
	| "handle-window"
	| "handle-locked"
	| "removal-scheduled"
	| "erasure-scheduled"
	| "deletion-scheduled";

/**
 * How Settings → Account's erasure asks the person to confirm it is them (Decision #743): `auto`
 * shows the real read (`org.get_account_lifecycle`'s `erasure_check`); the others substitute a code
 * from their authenticator, their current password, or a Google sign-in. Only the question is
 * faked: the route and the definer still decide.
 */
export type DevErasureCheck = "auto" | "code" | "password" | "google";

/**
 * Settings → Account's "Download your data" (Decision #450). `auto` shows the real read; the others
 * substitute the request's state — none yet, being prepared, ready to download, expired, failed, a
 * stale sign-in, or an erasure scheduled. The ANSWER is faked — the request button still calls the
 * real door, which still decides.
 */
export type DevDataExport =
	| "auto"
	| "none"
	| "preparing"
	| "ready"
	| "expired"
	| "failed"
	| "reauth"
	| "closing";

/**
 * The proposal allowance (Decision #154) — the account popover's meter, the conversion lane's
 * disclosure and the apply modal's pre-flight notice. `auto` shows the real read; every other value
 * substitutes the STATUS those surfaces render, so the shipping copy, countdown and gate run on it:
 * `healthy` (plenty left), `low` (≤ 5 weekly — the upgrade link), `paced` (no buffer token, enforced:
 * submit disabled, live countdown), `paced_soft` (no buffer token while enforcement is off — the
 * notice says it still goes through), `weekly` (the week spent, enforced), `team_draft` (an unpublished
 * team — the notice and its Open settings link) and `team_small` (a one-member team). Client-side
 * only: the server's gate still answers from the real allowance.
 *
 * Its own axis because each value is a metered SERVER fact (tokens spent, a drip clock, a roster) that
 * no page control can reach without spending real proposals.
 */
export type DevProposalAllowance =
	| "auto"
	| "healthy"
	| "low"
	| "paced"
	| "paced_soft"
	| "weekly"
	| "team_draft"
	| "team_small";

/**
 * The caller's own workload against their global cap (PROJECTS ST4) — the Workload Capacity Gauge and
 * the capacity line beside Claim. `auto` shows the real read; `normal` leaves room, `near` leaves less
 * than one standard ticket of room, and `at` fills the cap, so the over-cap copy shows before a click.
 * Client-side only: `projects.check_ticket_capacity` still refuses from the real load.
 *
 * Its own axis because Σ W_i is a server fact no control reaches without claiming real tickets.
 */
export type DevWorkload = "auto" | "normal" | "near" | "at";

/** The DOM event the Context Switcher dispatches whenever the active override changes. */
export const DEV_SEAM_EVENT = "pj:devcontext";

/** A snapshot of the active persona override, decoded from the `<html data-dev-*>` seam. */
export interface DevSeamState {
	/** Always `true` here — the seam is only present while an override is active. */
	enabled: boolean;
	/** The simulated persona / account type. */
	persona: DevPersona;
	/** The simulated team/business role. */
	role: DevSeamRole;
	/** The simulated active entity (a workspace id or handle); `""` when unset (auto-derive). */
	entity: string;
	/** The simulated entity-ownership flag. */
	isOwner: boolean;
	/** The simulated engagement delivery format (submissions ticket handling + create-modal shape). */
	projectType: DevProjectType;
	/** The simulated service delivery model (standard project vs 1-1 / group session). */
	serviceType: DevServiceType;
	/** The booking state of the simulated session's next slot (session upcoming-session widget). */
	sessionBookingStatus: DevSessionBookingStatus;
	/** Whether the simulated viewer belongs to several sub-groups in a group session (task §4). */
	multiSubGroup: boolean;
	/** Whether the simulated freelancer is assigned to the active stage (stage-tab visibility). */
	stageAssignment: DevStageAssignment;
	/** The lifecycle state of the simulated freelancer's active submission (action state machine). */
	submissionState: DevSubmissionState;
	/** Whether the client has defined stage/ticket tasks (drives the Tasks panel toggle visibility). */
	hasTasks: boolean;
	/** The simulated onboarded-provider position driving the setup surface's post-onboarding locks. */
	projectOnboarding: DevProjectOnboarding;
	/** The simulated Members-tab acting role/assignment (task §4). */
	memberRole: DevMemberRole;
	/** Whether the Members tab should surface a pending-invitation queue (task §4). */
	pendingInvites: boolean;
	/** Whether the Members tab's Requests section should carry open applications. */
	pendingRequests: boolean;
	/** Whether the Members tab's engagement is billed to a business (ticket delegation, #294). */
	memberClient: DevMemberClient;
	/** Whether the open engagement is a client project or a bought service (stage authorship, #421). */
	engagementOrigin: DevEngagementOrigin;
	/** Which side of a bought service the viewer stands on (Decision #456). Absent reads as `auto`. */
	serviceSide?: DevServiceSide;
	/** The simulated `/messages` inbox view (selects the advanced-filter set + auto-response offer). */
	messagingRole: DevMessagingRole;
	/** The simulated microphone permission for the chat composer's voice memo. */
	micPermission: DevMicPermission;
	/** The simulated document layout direction (RtL/LtR). */
	layoutDirection: DevLayoutDirection;
	/** The simulated setup position of the viewer's own profile (account popover ring + nudge + pip). */
	profileSetup: DevProfileSetup;
	/**
	 * The simulated Discovery Score of the viewer's own seller profile or team (Decision #675).
	 * `readDevSeam` always fills it; optional so hand-built seam fixtures need not, and absent reads as
	 * `auto`.
	 */
	discoveryScore?: DevDiscoveryScore;
	/**
	 * How the `/wallet` hero's live aurora is chosen (gated · forced static · forced animated).
	 * `readDevSeam` always fills it; it is optional so hand-built seam fixtures need not, and absent
	 * reads as `auto`.
	 */
	walletAurora?: DevWalletAurora;
	/** The simulated bank payout outcome. Optional like `walletAurora`; absent reads as `auto`. */
	bankPayout?: DevBankPayout;
	/** The simulated wallet verification. Optional like `walletAurora`; absent reads as `auto`. */
	walletVerification?: DevWalletVerification;
	/** The simulated payment processor. Optional like `walletAurora`; absent reads as `auto`. */
	walletProcessor?: DevWalletProcessor;
	/** The simulated settings attention facts. Optional like `walletAurora`; absent reads as `auto`. */
	settingsAttention?: DevSettingsAttention;
	/** The simulated account lifecycle. Optional like `walletAurora`; absent reads as `auto`. */
	accountLifecycle?: DevAccountLifecycle;
	/** The simulated erasure confirmation. Optional like `walletAurora`; absent reads as `auto`. */
	erasureCheck?: DevErasureCheck;
	/** The simulated data export. Optional like `walletAurora`; absent reads as `auto`. */
	dataExport?: DevDataExport;
	/** The simulated proposal allowance. Optional like `walletAurora`; absent reads as `auto`. */
	proposalAllowance?: DevProposalAllowance;
	/** The simulated workload. Optional like `walletAurora`; absent reads as `auto`. */
	workload?: DevWorkload;
	/** The simulated verification stamp. Optional like `walletAurora`; absent reads as `auto`. */
	verificationStamp?: DevVerificationStamp;
	/** The simulated trust signals. Optional like `walletAurora`; absent reads as `auto`. */
	trustAdornments?: DevTrustAdornments;
	/** The simulated delivery history. Optional like `walletAurora`; absent reads as `auto`. */
	reliabilityHistory?: DevReliabilityHistory;
	/** The simulated ticket funding state. Optional like `walletAurora`; absent reads as `auto`. */
	fundingState?: DevFundingState;
	/** The simulated prepaid later stages. Optional like `walletAurora`; absent reads as `auto`. */
	prepaidStages?: DevPrepaidStages;
	/** The simulated revision allotment. Optional like `walletAurora`; absent reads as `auto`. */
	revisionAllotment?: DevRevisionAllotment;
	/** The simulated ghosting auto-approve. Optional like `walletAurora`; absent reads as `auto`. */
	autoApprove?: DevAutoApprove;
	/** The simulated business auto-fund mode. Optional like `walletAurora`; absent reads as `auto`. */
	autoFundMode?: DevAutoFundMode;
	/** The simulated low-balance state. Optional like `walletAurora`; absent reads as `auto`. */
	lowBalance?: DevLowBalance;
	/** The simulated business KYB picture. Optional like `walletAurora`; absent reads as `auto`. */
	businessKyb?: DevBusinessKyb;
	/** The simulated team Settings lifecycle. Optional like `walletAurora`; absent reads as `auto`. */
	teamSettings?: DevTeamSettings;
	/** The simulated session state. Optional like `walletAurora`; absent reads as `auto`. */
	sessionState?: DevSessionState;
	/** The simulated waitlist place. Optional like `walletAurora`; absent reads as `auto`. */
	waitlistPlace?: DevWaitlistPlace;
	/** The simulated discovery call. Optional like `walletAurora`; absent reads as `auto`. */
	discoveryCall?: DevDiscoveryCall;
	/** How a picked calendar entry opens. Optional like `walletAurora`; absent reads as `auto`. */
	calendarInspect?: DevCalendarInspect;
	/** The entity calendar's authoring gate. Optional like `walletAurora`; absent reads as `auto`. */
	calendarAuthoring?: DevCalendarAuthoring;
	/** The simulated room account. Optional like `walletAurora`; absent reads as `auto`. */
	conferencingConnection?: DevConferencingConnection;
	/** The simulated connected calendar. Optional like `walletAurora`; absent reads as `auto`. */
	calendarConnection?: DevCalendarConnection;
	/** The simulated no-show dispute. Optional like `walletAurora`; absent reads as `auto`. */
	disputeState?: DevDisputeState;
	/** The simulated seat-cancel window. Optional like `walletAurora`; absent reads as `auto`. */
	sessionCancelWindow?: DevSessionCancelWindow;
	/** The previewed session plan files (SC12). Optional; absent reads as `auto`. */
	sessionFiles?: DevSessionFiles;
	/** The simulated ticket dispute entry (PROJECTS EX2). Optional; absent reads as `auto`. */
	ticketDispute?: DevTicketDispute;
	/** The forced Fair Exit floor (PM-WP4a). Optional; absent reads as `auto`. */
	fairExitFloor?: DevFairExitFloor;
	/** The simulated Fair Exit contest window (Decision #594). Optional; absent reads as `auto`. */
	fairExitWindow?: DevFairExitWindow;
	/** The simulated stage opening (PM-D7b). Optional; absent reads as `auto`. */
	stageStart?: DevStageStart;
	/** The forced Delete / Archive answer for every ticket (PM-WP4b). Optional; absent reads as `auto`. */
	ticketHistory?: DevTicketHistory;
	/** The forced workload report on the open ticket (PM-WP5a). Optional; absent reads as `auto`. */
	workloadReport?: DevWorkloadReport;
	/** The forced due-date proposal (PM-WP6). Optional; absent reads as `auto`. */
	dueDateProposal?: DevDueDateProposal;
	/** The simulated chat edit rules (PROJECTS CH1). Optional; absent reads as `auto`. */
	chatEdits?: DevChatEdits;
	/** The simulated notification inbox. Optional like `walletAurora`; absent reads as `auto`. */
	notifications?: DevNotifications;
	/** The simulated channel delivery. Optional like `walletAurora`; absent reads as `auto`. */
	notificationDelivery?: DevNotificationDelivery;
	/** The simulated email deliverability. Optional like `walletAurora`; absent reads as `auto`. */
	emailDeliverability?: DevEmailDeliverability;
	/** The simulated push permission. Optional like `walletAurora`; absent reads as `auto`. */
	pushPermission?: DevPushPermission;
	/** The simulated basket. Optional like `walletAurora`; absent reads as `auto`. */
	basketScenario?: DevBasketScenario;
	/** The simulated purchase delivery. Optional like `walletAurora`; absent reads as `auto`. */
	delivery?: DevDelivery;
	/** The simulated purchase standing. Optional like `walletAurora`; absent reads as `auto`. */
	entitlement?: DevEntitlement;
	/** The simulated business checkout gate. Optional like `walletAurora`; absent reads as `auto`. */
	checkoutGate?: DevCheckoutGate;
	/** The simulated payment outcome. Optional like `walletAurora`; absent reads as `ok`. */
	checkoutPayment?: DevCheckoutPayment;
	/** The paying-in-one's-own-currency override. Optional like `walletAurora`; absent reads as `auto`. */
	fxCheckout?: DevFxCheckout;
	/** The simulated Spend request queue. Optional like `walletAurora`; absent reads as `auto`. */
	spendRequests?: DevSpendRequests;
	/** The simulated saved set. Optional like `walletAurora`; absent reads as `auto`. */
	saved?: DevSaved;
	/** The simulated promo dismissals. Optional like `walletAurora`; absent reads as `auto`. */
	promoDismissal?: DevPromoDismissal;
	/** The simulated discovery viewer cold start. Optional like `walletAurora`; absent reads as `auto`. */
	discoveryViewer?: DevDiscoveryViewer;
	/** The simulated discovery activity cold start. Optional like `walletAurora`; absent reads as `auto`. */
	discoveryActivity?: DevDiscoveryActivity;
	/** The simulated `/pricing` viewer. Optional like `walletAurora`; absent reads as `auto`. */
	pricingViewer?: DevPricingViewer;
	/** The simulated `/pricing` checkout outcome. Optional like `walletAurora`; absent reads as `auto`. */
	planCheckout?: DevPlanCheckout;
	/** The simulated request country. Optional like `walletAurora`; absent reads as `auto`. */
	requestCountry?: DevRequestCountry;
	/** The embeddings switch override. Optional like `walletAurora`; absent reads as `auto`. */
	embeddings?: DevEmbeddings;
	/** The context-ranking override. Optional like `walletAurora`; absent reads as `auto`. */
	contextRanking?: DevContextRanking;
	/** The simulated `/verify` poll answer. Optional like `walletAurora`; absent reads as `auto`. */
	emailConfirmation?: DevEmailConfirmation;
	/** The simulated age restriction. Optional like `walletAurora`; absent reads as `auto`. */
	ageRestriction?: DevAgeRestriction;
	/** The simulated earning gate. Optional like `walletAurora`; absent reads as `auto`. */
	payoutReadiness?: DevPayoutReadiness;
	/** The simulated business plan gates. Optional like `walletAurora`; absent reads as `auto`. */
	businessPlanGates?: DevBusinessPlanGates;
	/** The simulated operator mode. Optional like `walletAurora`; absent reads as `auto`. */
	operatorMode?: DevOperatorMode;
	/** The simulated re-accept gate. Optional like `walletAurora`; absent reads as `auto`. */
	termsAcceptance?: DevTermsAcceptance;
	/** The simulated bot check. Optional like `walletAurora`; absent reads as `auto`. */
	captcha?: DevCaptcha;
	/** The simulated upload malware scan. Optional like `walletAurora`; absent reads as `auto`. */
	malware?: DevMalware;
	/** The simulated publication gate. Optional like `walletAurora`; absent reads as `auto`. */
	moderation?: DevModeration;
	/** The simulated SSO switch. Optional like `walletAurora`; absent reads as `auto`. */
	sso?: DevSso;
	/** The simulated session assurance. Optional like `walletAurora`; absent reads as `auto`. */
	aal?: DevAal;
	/** The operator-desk preview. Optional like `walletAurora`; absent reads as `auto`. */
	operatorDesk?: DevOperatorDesk;
	/** The reviewer-desk preview. Optional like `walletAurora`; absent reads as `auto`. */
	reportsDesk?: DevReportsDesk;
	/** The notice-form preview. Optional like `walletAurora`; absent reads as `auto`. */
	noticeForm?: DevNoticeForm;
	/** The simulated catalogue analytics. Optional like `walletAurora`; absent reads as `auto`. */
	catalogueAnalytics?: DevCatalogueAnalytics;
	/** The simulated client pipeline. Optional like `walletAurora`; absent reads as `auto`. */
	clientPipeline?: DevClientPipeline;
	/** The simulated group-session schedule (SC11). Optional like `walletAurora`; absent reads as `auto`. */
	groupSchedule?: DevGroupSchedule;
	/** The simulated availability conflict. Optional like `walletAurora`; absent reads as `auto`. */
	availabilityConflict?: DevAvailabilityConflict;
	/** The simulated Promote control. Optional like `walletAurora`; absent reads as `auto`. */
	promotionState?: DevPromotionState;
	/** The simulated Access tab standing. Optional like `walletAurora`; absent reads as `auto`. */
	fileAccess?: DevFileAccess;
}
// #endregion

// #region Persona capabilities (single source of truth)
/** The capability flags a simulated persona resolves to. */
export interface PersonaCapabilities {
	/** Acts in a client / buyer capacity (owns / commissions engagements). */
	isClient: boolean;
	/** Can offer / deliver services (freelancer / seller capability). */
	isFreelancer: boolean;
}

/**
 * The one place that maps a {@link DevPersona} to its capability flags. Consumed by the devtools
 * `applyDevContext` (chrome deriver) AND by the `/projects` seam consumer, so both agree.
 *
 * A **business is buyer-only** (`isFreelancer: false`) — consistent with the platform's client/buyer
 * Enterprise & Business rule (root `CLAUDE.md` Decisions #9/#10/#16): an individual client and a
 * business both act only in an owner/client capacity, whereas a freelancer and a team can also deliver
 * services. This drives the `/projects` Projects/Services tabs and the ownership role toggle.
 */
export function personaCapabilities(persona: DevPersona): PersonaCapabilities {
	switch (persona) {
		case "freelancer":
			return { isClient: false, isFreelancer: true };
		case "team":
			return { isClient: true, isFreelancer: true };
		case "business":
			return { isClient: true, isFreelancer: false };
		case "client":
		default:
			return { isClient: true, isFreelancer: false };
	}
}

/**
 * Whether a persona can offer/deliver services — i.e. whether the `/projects` lane should show the
 * Projects/Services tab split and the ownership role toggle (freelancer/team) or hide them
 * (client/business). Shorthand for `personaCapabilities(persona).isFreelancer`.
 */
export function personaCanProvide(persona: DevPersona): boolean {
	return personaCapabilities(persona).isFreelancer;
}
// #endregion

// #region Read side
const PERSONAS: readonly DevPersona[] = ["client", "freelancer", "team", "business"];
const ROLES: readonly DevSeamRole[] = ["admin", "manager", "worker", "guest"];
const PROJECT_TYPES: readonly DevProjectType[] = ["pipeline", "one_off", "session"];
const SERVICE_TYPES: readonly DevServiceType[] = [
	"standard_project",
	"normal_session",
	"group_session",
];
const BOOKING_STATUSES: readonly DevSessionBookingStatus[] = [
	"confirmed",
	"client_proposed",
	"freelancer_proposed",
];
const MEMBER_ROLES: readonly DevMemberRole[] = [
	"owner_admin",
	"manager",
	"freelancer_assigned",
	"freelancer_unassigned",
];
const MEMBER_CLIENTS: readonly DevMemberClient[] = ["auto", "business", "individual"];
const ENGAGEMENT_ORIGINS: readonly DevEngagementOrigin[] = ["auto", "project", "service"];
const SERVICE_SIDES: readonly DevServiceSide[] = ["auto", "client", "provider"];
const STAGE_ASSIGNMENTS: readonly DevStageAssignment[] = ["assigned", "unassigned"];
const MESSAGING_ROLES: readonly DevMessagingRole[] = ["freelancer", "client", "business"];
const MIC_PERMISSIONS: readonly DevMicPermission[] = [
	"auto",
	"prompt",
	"granted",
	"denied",
	"unsupported",
];
const SUBMISSION_STATES: readonly DevSubmissionState[] = [
	"draft",
	"submitted",
	"approved",
	"revision_requested",
];
const PROJECT_ONBOARDINGS: readonly DevProjectOnboarding[] = [
	"auto",
	"none",
	"first_stage",
	"all_stages",
];
const LAYOUT_DIRECTIONS: readonly DevLayoutDirection[] = ["ltr", "rtl", "auto"];
const PROFILE_SETUPS: readonly DevProfileSetup[] = ["auto", "new", "live", "complete"];
const DISCOVERY_SCORES: readonly DevDiscoveryScore[] = [
	"auto",
	"account",
	"gated",
	"setup",
	"emerging",
	"established",
	"top_tier",
];
const WALLET_AURORAS: readonly DevWalletAurora[] = ["auto", "static", "animated"];
const BANK_PAYOUTS: readonly DevBankPayout[] = ["auto", "failed", "repaid"];
const WALLET_VERIFICATIONS: readonly DevWalletVerification[] = [
	"auto",
	"unverified",
	"pending",
	"verified_not_ready",
	"ready",
];
const WALLET_PROCESSORS: readonly DevWalletProcessor[] = ["auto", "up", "down"];
const SETTINGS_ATTENTIONS: readonly DevSettingsAttention[] = ["auto", "clear", "all"];
const ACCOUNT_LIFECYCLES: readonly DevAccountLifecycle[] = [
	"auto",
	"handle-window",
	"handle-locked",
	"removal-scheduled",
	"erasure-scheduled",
	"deletion-scheduled",
];
const ERASURE_CHECKS: readonly DevErasureCheck[] = ["auto", "code", "password", "google"];
const DATA_EXPORTS: readonly DevDataExport[] = [
	"auto",
	"none",
	"preparing",
	"ready",
	"expired",
	"failed",
	"reauth",
	"closing",
];
const PROPOSAL_ALLOWANCES: readonly DevProposalAllowance[] = [
	"auto",
	"healthy",
	"low",
	"paced",
	"paced_soft",
	"weekly",
	"team_draft",
	"team_small",
];
const WORKLOADS: readonly DevWorkload[] = ["auto", "normal", "near", "at"];
const VERIFICATION_STAMPS: readonly DevVerificationStamp[] = [
	"auto",
	"none",
	"id_verified",
	"vault_verified",
	"corporate_verified",
];
const TRUST_ADORNMENTS: readonly DevTrustAdornments[] = ["auto", "none", "earned", "top"];
const RELIABILITY_HISTORIES: readonly DevReliabilityHistory[] = ["auto", "baseline", "measured"];
const FUNDING_STATES: readonly DevFundingState[] = [
	"auto",
	"draft",
	"needs_funding",
	"processing",
	"funded",
	"in_progress",
	"in_review",
	"released",
	"failed",
	"refunded",
];

const REVISION_ALLOTMENTS: readonly DevRevisionAllotment[] = ["auto", "exhausted", "paid"];
const AUTO_APPROVES: readonly DevAutoApprove[] = ["auto", "due_in_7_days", "due_tomorrow", "auto_approved"];
const CONFERENCING_CONNECTIONS: readonly DevConferencingConnection[] = ["auto", "connected", "missing"];
const CALENDAR_CONNECTIONS: readonly DevCalendarConnection[] = ["auto", "busy_only", "publishing", "expired"];
const CALENDAR_INSPECTS: readonly DevCalendarInspect[] = ["auto", "panel", "popover"];
const CALENDAR_AUTHORINGS: readonly DevCalendarAuthoring[] = ["auto", "manager", "member"];
const DISCOVERY_CALLS: readonly DevDiscoveryCall[] = [
	"auto",
	"proposed_host",
	"proposed_requester",
	"confirmed",
	"no_show_claimable",
	"expired",
	"paid_held",
	"paid_refunded",
];

const SESSION_STATES: readonly DevSessionState[] = [
	"auto",
	"seat_full",
	"live",
	"ended",
	"release_pending",
	"held_for_review",
	"no_room",
];
const WAITLIST_PLACES: readonly DevWaitlistPlace[] = ["auto", "waiting", "invited", "expired"];
const TICKET_DISPUTES: readonly DevTicketDispute[] = ["auto", "none", "raisable"];
const FAIR_EXIT_FLOORS: readonly DevFairExitFloor[] = ["auto", "0", "50", "100"];
const FAIR_EXIT_WINDOWS: readonly DevFairExitWindow[] = [
	"auto",
	"none",
	"open",
	"contested",
	"settled",
];
const STAGE_STARTS: readonly DevStageStart[] = ["auto", "open", "waiting", "opening_scheduled"];
const CHAT_EDITS: readonly DevChatEdits[] = ["auto", "open", "archived", "dispute"];
const TICKET_HISTORIES: readonly DevTicketHistory[] = ["auto", "untouched", "has_history"];
const DUE_DATE_PROPOSALS: readonly DevDueDateProposal[] = [
	"auto",
	"none",
	"proposed_by_viewer",
	"proposed_to_viewer",
];
const WORKLOAD_REPORTS: readonly DevWorkloadReport[] = [
	"auto",
	"none",
	"open_as_reporter",
	"open_as_client",
	"adjusted",
	"lapsed",
];
const SESSION_CANCEL_WINDOWS: readonly DevSessionCancelWindow[] = [
	"auto",
	"refundable",
	"grace",
	"forfeit",
	"provider_moved",
	"dissent_exit",
	"returned",
];
const SESSION_FILES: readonly DevSessionFiles[] = ["auto", "open", "shut", "none"];
const DISPUTE_STATES: readonly DevDisputeState[] = [
	"auto",
	"none",
	"reportable",
	"open",
	"awaiting_response",
	"under_review",
	"resolved_release",
	"resolved_refund",
	"resolved_split",
];
const AUTO_FUND_MODES: readonly DevAutoFundMode[] = ["auto", "off", "add_to_basket", "from_wallet"];
const PREPAID_STAGES: readonly DevPrepaidStages[] = ["auto", "none", "some", "later"];
const LOW_BALANCES: readonly DevLowBalance[] = ["auto", "below", "above"];
const BUSINESS_KYBS: readonly DevBusinessKyb[] = [
	"auto",
	"unverified",
	"in_review",
	"action_needed",
	"verified",
];
const TEAM_SETTINGS_SIMS: readonly DevTeamSettings[] = [
	"auto",
	"draft",
	"active",
	"escrow_held",
	"live_assignments",
	"wallet_balance",
	"pending_funds",
	"archived_published",
	"archived_draft",
];
const NOTIFICATION_SIMS: readonly DevNotifications[] = ["auto", "empty", "many", "burst"];
const NOTIFICATION_DELIVERIES: readonly DevNotificationDelivery[] = ["auto", "live", "off"];
const EMAIL_DELIVERABILITIES: readonly DevEmailDeliverability[] = ["auto", "deliverable", "bounced"];
const PUSH_PERMISSIONS: readonly DevPushPermission[] = [
	"auto",
	"prompt",
	"granted",
	"denied",
	"unsupported",
	"ios-not-installed",
	"stopped",
];
const BASKET_SCENARIOS: readonly DevBasketScenario[] = [
	"auto",
	"empty",
	"multi_owner",
	"unavailable",
];
const DELIVERIES: readonly DevDelivery[] = ["auto", "ready", "rendering", "failed"];
const ENTITLEMENTS: readonly DevEntitlement[] = ["auto", "active", "refunded", "none"];
const CHECKOUT_GATES: readonly DevCheckoutGate[] = [
	"auto",
	"needs_approval",
	"over_limit",
	"pending",
	"approved",
	"no_approver",
	"pool_short",
	"kyb_required",
];
const CHECKOUT_PAYMENTS: readonly DevCheckoutPayment[] = [
	"ok",
	"declined",
	"authenticate",
	"timeout",
	"unapplied",
	"price_changed",
	"promo_exhausted",
	"promo_already_used",
];
const FX_CHECKOUTS: readonly DevFxCheckout[] = ["auto", "on", "off"];
const SPEND_REQUEST_SIMS: readonly DevSpendRequests[] = [
	"auto",
	"empty",
	"others_pending",
	"own_pending",
	"history",
	"kyb_approver",
];
const SAVED_SIMS: readonly DevSaved[] = ["auto", "empty", "many"];
const PROMO_DISMISSALS: readonly DevPromoDismissal[] = ["auto", "visible", "dismissed"];
const DISCOVERY_VIEWERS: readonly DevDiscoveryViewer[] = ["auto", "no_history", "no_signals"];
const DISCOVERY_ACTIVITIES: readonly DevDiscoveryActivity[] = ["auto", "quiet"];
const PRICING_VIEWERS: readonly DevPricingViewer[] = [
	"auto",
	"guest",
	"individual_free",
	"individual_pro",
	"team_free",
	"team_pro",
	"agency",
];
const PLAN_CHECKOUTS: readonly DevPlanCheckout[] = [
	"auto",
	"success",
	"cancelled",
	"payment_failed",
];
/** `GEO_SIM_COUNTRIES`, restated so this module stays free of the resolver's value imports. */
const REQUEST_COUNTRIES: readonly DevRequestCountry[] = [
	"auto",
	"GB",
	"US",
	"DE",
	"CA",
	"AU",
	"IN",
	"BR",
];
const EMBEDDINGS_MODES: readonly DevEmbeddings[] = ["auto", "on", "off"];
const CONTEXT_RANKING_MODES: readonly DevContextRanking[] = ["auto", "on", "off"];
const EMAIL_CONFIRMATIONS: readonly DevEmailConfirmation[] = [
	"auto",
	"pending",
	"confirmed",
	"confirmed_signed_in",
];
const AGE_RESTRICTIONS: readonly DevAgeRestriction[] = ["auto", "under16", "minor", "adult"];
const PAYOUT_READINESS: readonly DevPayoutReadiness[] = ["auto", "not_ready"];
const BUSINESS_PLAN_GATES: readonly DevBusinessPlanGates[] = ["auto", "enforced", "free"];
const OPERATOR_MODES: readonly DevOperatorMode[] = ["auto", "on", "off"];
const TERMS_ACCEPTANCES: readonly DevTermsAcceptance[] = ["auto", "due", "current"];
const CAPTCHAS: readonly DevCaptcha[] = ["auto", "pass", "fail", "interactive"];
const MALWARE_MODES: readonly DevMalware[] = [
	"auto",
	"clean",
	"infected",
	"macros",
	"encrypted",
	"unavailable",
];
const MODERATION_MODES: readonly DevModeration[] = [
	"auto",
	"clean",
	"flagged",
	"suggestive",
	"unavailable",
];
const SSO_MODES: readonly DevSso[] = ["auto", "on", "off"];
const AAL_MODES: readonly DevAal[] = ["auto", "aal1", "aal2"];
const OPERATOR_DESKS: readonly DevOperatorDesk[] = ["auto", "queue", "empty"];
const REPORTS_DESKS: readonly DevReportsDesk[] = ["auto", "samples", "empty"];
const NOTICE_FORMS: readonly DevNoticeForm[] = ["auto", "open"];
const CATALOGUE_ANALYTICS: readonly DevCatalogueAnalytics[] = ["auto", "empty", "sparse", "rich"];
const CLIENT_PIPELINES: readonly DevClientPipeline[] = ["auto", "empty", "action_required", "busy"];
const GROUP_SCHEDULES: readonly DevGroupSchedule[] = ["auto", "fixed_cohorts", "rolling_templates"];
const AVAILABILITY_CONFLICTS: readonly DevAvailabilityConflict[] = ["auto", "empty_horizon"];
const PROMOTION_STATES: readonly DevPromotionState[] = [
	"auto",
	"not_entitled",
	"available",
	"earned",
	"earned_used",
	"live",
	"elsewhere",
];
const FILE_ACCESSES: readonly DevFileAccess[] = ["auto", "owner", "editor", "viewer", "signed-out"];

/** Coerce a raw attribute value against an allowed set, falling back when absent/unknown. */
function coerce<T extends string>(raw: string | undefined, allowed: readonly T[], fallback: T): T {
	return raw && (allowed as readonly string[]).includes(raw) ? raw as T : fallback;
}

/**
 * Read the active persona override from the `<html data-dev-*>` seam, or `null` when no override is
 * active (the seam is absent), when there is no DOM (SSR), or in production. Pure — safe to call on
 * mount and from an event handler.
 */
export function readDevSeam(): DevSeamState | null {
	if (!IS_DEV || typeof document === "undefined") return null;
	const ds = document.documentElement.dataset;
	// The switcher only writes `data-dev-persona` while an override is enabled, so its presence is the
	// enabled signal; its absence means "use the real session".
	if (!ds.devPersona) return null;
	return {
		enabled: true,
		persona: coerce(ds.devPersona, PERSONAS, "client"),
		role: coerce(ds.devRole, ROLES, "worker"),
		entity: ds.devEntity ?? "",
		isOwner: ds.devOwner === "true",
		projectType: coerce(ds.devProjectType, PROJECT_TYPES, "pipeline"),
		serviceType: coerce(ds.devServiceType, SERVICE_TYPES, "standard_project"),
		sessionBookingStatus: coerce(ds.devSessionBooking, BOOKING_STATUSES, "confirmed"),
		multiSubGroup: ds.devMultiSubgroup === "true",
		stageAssignment: coerce(ds.devStageAssignment, STAGE_ASSIGNMENTS, "assigned"),
		submissionState: coerce(ds.devSubmissionState, SUBMISSION_STATES, "draft"),
		hasTasks: ds.devHasTasks !== "false",
		// The `auto` fallback is load-bearing, not incidental: it makes an ABSENT attribute decode
		// identically to an explicit `auto`, which is what lets the write side omit the attribute
		// entirely while the axis is inert (see `reflect()` in `devtools/core/dev-context.ts`).
		projectOnboarding: coerce(ds.devProjectOnboarding, PROJECT_ONBOARDINGS, "auto"),
		memberRole: coerce(ds.devMemberRole, MEMBER_ROLES, "owner_admin"),
		pendingInvites: ds.devPendingInvites !== "false",
		pendingRequests: ds.devPendingRequests !== "false",
		// Absent = `auto`, the same "no second spelling for no override" rule as `projectOnboarding`.
		memberClient: coerce(ds.devMemberClient, MEMBER_CLIENTS, "auto"),
		engagementOrigin: coerce(ds.devEngagementOrigin, ENGAGEMENT_ORIGINS, "auto"),
		serviceSide: coerce(ds.devServiceSide, SERVICE_SIDES, "auto"),
		messagingRole: coerce(ds.devMessagingRole, MESSAGING_ROLES, "freelancer"),
		micPermission: coerce(ds.devMicPermission, MIC_PERMISSIONS, "auto"),
		layoutDirection: coerce(ds.devDirection, LAYOUT_DIRECTIONS, "ltr"),
		// Absent = `auto`, the same "no second spelling for no override" rule as `projectOnboarding`.
		profileSetup: coerce(ds.devProfileSetup, PROFILE_SETUPS, "auto"),
		// Absent = `auto` here too.
		discoveryScore: coerce(ds.devDiscoveryScore, DISCOVERY_SCORES, "auto"),
		// Absent = `auto` here too.
		walletAurora: coerce(ds.devWalletAurora, WALLET_AURORAS, "auto"),
		bankPayout: coerce(ds.devBankPayout, BANK_PAYOUTS, "auto"),
		walletVerification: coerce(ds.devWalletVerification, WALLET_VERIFICATIONS, "auto"),
		walletProcessor: coerce(ds.devWalletProcessor, WALLET_PROCESSORS, "auto"),
		settingsAttention: coerce(ds.devSettingsAttention, SETTINGS_ATTENTIONS, "auto"),
		accountLifecycle: coerce(ds.devAccountLifecycle, ACCOUNT_LIFECYCLES, "auto"),
		erasureCheck: coerce(ds.devErasureCheck, ERASURE_CHECKS, "auto"),
		dataExport: coerce(ds.devDataExport, DATA_EXPORTS, "auto"),
		proposalAllowance: coerce(ds.devProposalAllowance, PROPOSAL_ALLOWANCES, "auto"),
		workload: coerce(ds.devWorkload, WORKLOADS, "auto"),
		verificationStamp: coerce(ds.devVerificationStamp, VERIFICATION_STAMPS, "auto"),
		trustAdornments: coerce(ds.devTrustAdornments, TRUST_ADORNMENTS, "auto"),
		reliabilityHistory: coerce(ds.devReliabilityHistory, RELIABILITY_HISTORIES, "auto"),
		fundingState: coerce(ds.devFundingState, FUNDING_STATES, "auto"),
		prepaidStages: coerce(ds.devPrepaidStages, PREPAID_STAGES, "auto"),
		revisionAllotment: coerce(ds.devRevisionAllotment, REVISION_ALLOTMENTS, "auto"),
		autoApprove: coerce(ds.devAutoApprove, AUTO_APPROVES, "auto"),
		autoFundMode: coerce(ds.devAutoFundMode, AUTO_FUND_MODES, "auto"),
		lowBalance: coerce(ds.devLowBalance, LOW_BALANCES, "auto"),
		businessKyb: coerce(ds.devBusinessKyb, BUSINESS_KYBS, "auto"),
		teamSettings: coerce(ds.devTeamSettings, TEAM_SETTINGS_SIMS, "auto"),
		sessionState: coerce(ds.devSessionState, SESSION_STATES, "auto"),
		waitlistPlace: coerce(ds.devWaitlistPlace, WAITLIST_PLACES, "auto"),
		discoveryCall: coerce(ds.devDiscoveryCall, DISCOVERY_CALLS, "auto"),
		calendarInspect: coerce(ds.devCalendarInspect, CALENDAR_INSPECTS, "auto"),
		calendarAuthoring: coerce(ds.devCalendarAuthoring, CALENDAR_AUTHORINGS, "auto"),
		conferencingConnection: coerce(ds.devConferencingConnection, CONFERENCING_CONNECTIONS, "auto"),
		calendarConnection: coerce(ds.devCalendarConnection, CALENDAR_CONNECTIONS, "auto"),
		disputeState: coerce(ds.devDisputeState, DISPUTE_STATES, "auto"),
		sessionCancelWindow: coerce(ds.devSessionCancelWindow, SESSION_CANCEL_WINDOWS, "auto"),
		sessionFiles: coerce(ds.devSessionFiles, SESSION_FILES, "auto"),
		ticketDispute: coerce(ds.devTicketDispute, TICKET_DISPUTES, "auto"),
		fairExitFloor: coerce(ds.devFairExitFloor, FAIR_EXIT_FLOORS, "auto"),
		fairExitWindow: coerce(ds.devFairExitWindow, FAIR_EXIT_WINDOWS, "auto"),
		stageStart: coerce(ds.devStageStart, STAGE_STARTS, "auto"),
		ticketHistory: coerce(ds.devTicketHistory, TICKET_HISTORIES, "auto"),
		workloadReport: coerce(ds.devWorkloadReport, WORKLOAD_REPORTS, "auto"),
		dueDateProposal: coerce(ds.devDueDateProposal, DUE_DATE_PROPOSALS, "auto"),
		chatEdits: coerce(ds.devChatEdits, CHAT_EDITS, "auto"),
		notifications: coerce(ds.devNotifications, NOTIFICATION_SIMS, "auto"),
		notificationDelivery: coerce(ds.devNotificationDelivery, NOTIFICATION_DELIVERIES, "auto"),
		emailDeliverability: coerce(ds.devEmailDeliverability, EMAIL_DELIVERABILITIES, "auto"),
		pushPermission: coerce(ds.devPushPermission, PUSH_PERMISSIONS, "auto"),
		basketScenario: coerce(ds.devBasketScenario, BASKET_SCENARIOS, "auto"),
		delivery: coerce(ds.devDelivery, DELIVERIES, "auto"),
		entitlement: coerce(ds.devEntitlement, ENTITLEMENTS, "auto"),
		checkoutGate: coerce(ds.devCheckoutGate, CHECKOUT_GATES, "auto"),
		// Absent = `ok`, its inert value: `reflect()` omits the attribute while nothing is simulated.
		checkoutPayment: coerce(ds.devCheckoutPayment, CHECKOUT_PAYMENTS, "ok"),
		fxCheckout: coerce(ds.devFxCheckout, FX_CHECKOUTS, "auto"),
		spendRequests: coerce(ds.devSpendRequests, SPEND_REQUEST_SIMS, "auto"),
		saved: coerce(ds.devSaved, SAVED_SIMS, "auto"),
		promoDismissal: coerce(ds.devPromoDismissal, PROMO_DISMISSALS, "auto"),
		discoveryViewer: coerce(ds.devDiscoveryViewer, DISCOVERY_VIEWERS, "auto"),
		discoveryActivity: coerce(ds.devDiscoveryActivity, DISCOVERY_ACTIVITIES, "auto"),
		pricingViewer: coerce(ds.devPricingViewer, PRICING_VIEWERS, "auto"),
		planCheckout: coerce(ds.devPlanCheckout, PLAN_CHECKOUTS, "auto"),
		requestCountry: coerce(ds.devRequestCountry, REQUEST_COUNTRIES, "auto"),
		embeddings: coerce(ds.devEmbeddings, EMBEDDINGS_MODES, "auto"),
		contextRanking: coerce(ds.devContextRanking, CONTEXT_RANKING_MODES, "auto"),
		emailConfirmation: coerce(ds.devEmailConfirmation, EMAIL_CONFIRMATIONS, "auto"),
		ageRestriction: coerce(ds.devAgeRestriction, AGE_RESTRICTIONS, "auto"),
		payoutReadiness: coerce(ds.devPayoutReadiness, PAYOUT_READINESS, "auto"),
		businessPlanGates: coerce(ds.devBusinessPlanGates, BUSINESS_PLAN_GATES, "auto"),
		operatorMode: coerce(ds.devOperator, OPERATOR_MODES, "auto"),
		termsAcceptance: coerce(ds.devTerms, TERMS_ACCEPTANCES, "auto"),
		captcha: coerce(ds.devCaptcha, CAPTCHAS, "auto"),
		malware: coerce(ds.devMalware, MALWARE_MODES, "auto"),
		moderation: coerce(ds.devModeration, MODERATION_MODES, "auto"),
		sso: coerce(ds.devSso, SSO_MODES, "auto"),
		aal: coerce(ds.devAal, AAL_MODES, "auto"),
		operatorDesk: coerce(ds.devOperatorDesk, OPERATOR_DESKS, "auto"),
		reportsDesk: coerce(ds.devReportsDesk, REPORTS_DESKS, "auto"),
		noticeForm: coerce(ds.devNoticeForm, NOTICE_FORMS, "auto"),
		catalogueAnalytics: coerce(ds.devCatalogueAnalytics, CATALOGUE_ANALYTICS, "auto"),
		clientPipeline: coerce(ds.devClientPipeline, CLIENT_PIPELINES, "auto"),
		groupSchedule: coerce(ds.devGroupSchedule, GROUP_SCHEDULES, "auto"),
		availabilityConflict: coerce(ds.devAvailabilityConflict, AVAILABILITY_CONFLICTS, "auto"),
		promotionState: coerce(ds.devPromotionState, PROMOTION_STATES, "auto"),
		fileAccess: coerce(ds.devFileAccess, FILE_ACCESSES, "auto"),
	};
}

/**
 * The `?sim=` value a catalogue read carries for its dev axis (the Analytics fetch passes
 * `catalogueAnalytics`, the Clients fetches `clientPipeline`), or `null` when no override is active or
 * the axis is `auto`, so the parameter is omitted and the fixture's default answers. Always `null` in
 * production, where the seam is never written.
 */
export function catalogueSim(
	axis: "catalogueAnalytics" | "clientPipeline" | "groupSchedule",
): string | null {
	const value = readDevSeam()?.[axis];
	return value && value !== "auto" ? value : null;
}

/**
 * Subscribe to persona-override changes (the {@link DEV_SEAM_EVENT}). The callback receives the
 * decoded {@link DevSeamState} (or `null` when the override was turned off). Returns an unsubscribe
 * function. A no-op returning a no-op in production / without a DOM, so no listener is ever retained
 * there.
 */
export function subscribeDevSeam(fn: (state: DevSeamState | null) => void): () => void {
	if (!IS_DEV || typeof globalThis.addEventListener !== "function") return () => {};
	const handler = () => fn(readDevSeam());
	globalThis.addEventListener(DEV_SEAM_EVENT, handler as EventListener);
	return () => globalThis.removeEventListener(DEV_SEAM_EVENT, handler as EventListener);
}
// #endregion
