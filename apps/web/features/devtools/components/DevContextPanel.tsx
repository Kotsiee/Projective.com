import type { ComponentChildren, JSX } from "preact";
import "../styles/dev-context.css";
import type { UserContext } from "@projective/types/auth";
import {
	ACCOUNT_TYPES,
	applyDevContext,
	DEV_ACCOUNT_LIFECYCLES,
	DEV_ERASURE_CHECKS,
	DEV_AGE_RESTRICTIONS,
	DEV_AUTO_FUND_MODES,
	DEV_AVAILABILITY_CONFLICTS,
	DEV_PROMOTION_STATES,
	DEV_BANK_PAYOUTS,
	DEV_BASKET_SCENARIOS,
	DEV_DELIVERIES,
	DEV_ENTITLEMENTS,
	DEV_BUSINESS_KYBS,
	DEV_BUSINESS_PAGES,
	DEV_BUSINESS_PLAN_GATES,
	DEV_CATALOGUE_ANALYTICS,
	DEV_CHECKOUT_GATES,
	DEV_CHECKOUT_PAYMENTS,
	DEV_CLIENT_PIPELINES,
	DEV_GROUP_SCHEDULES,
	DEV_DATA_EXPORTS,
	DEV_DISCOVERY_ACTIVITIES,
	DEV_DISCOVERY_VIEWERS,
	DEV_PRICING_VIEWERS,
	DEV_PLAN_CHECKOUTS,
	DEV_REQUEST_COUNTRIES,
	DEV_DISPUTE_STATES,
	DEV_SESSION_CANCEL_WINDOWS,
	DEV_SESSION_FILES,
	DEV_TICKET_DISPUTES,
	DEV_FAIR_EXIT_FLOORS,
	DEV_TICKET_HISTORIES,
	DEV_WORKLOAD_REPORTS,
	DEV_DUE_DATE_PROPOSALS,
	DEV_FAIR_EXIT_WINDOWS,
	DEV_STAGE_STARTS,
	DEV_CHAT_EDITS,
	DEV_CONTEXT_RANKING,
	DEV_EMAIL_CONFIRMATIONS,
	DEV_EMBEDDINGS,
	DEV_FILE_ACCESSES,
	DEV_ENGAGEMENT_ORIGINS,
	DEV_FUNDING_STATES,
	DEV_FX_CHECKOUTS,
	DEV_PREPAID_STAGES,
	DEV_LAYOUT_DIRECTIONS,
	DEV_LOW_BALANCES,
	DEV_MEMBER_CLIENTS,
	DEV_MEMBER_ROLES,
	DEV_MESSAGING_ROLES,
	DEV_MIC_PERMISSIONS,
	DEV_EMAIL_DELIVERABILITIES,
	DEV_PUSH_PERMISSIONS,
	DEV_RELIABILITY_HISTORIES,
	DEV_NOTIFICATION_DELIVERIES,
	DEV_NOTIFICATIONS,
	DEV_OPERATOR_DESKS,
	DEV_REPORTS_DESKS,
	DEV_NOTICE_FORMS,
	DEV_OPERATOR_MODES,
	DEV_TERMS_ACCEPTANCES,
	DEV_CAPTCHAS,
	DEV_MALWARE,
	DEV_MODERATION,
	DEV_SSO,
	DEV_AAL,
	DEV_PAYOUT_READINESS,
	DEV_PROFILE_SETUPS,
	DEV_DISCOVERY_SCORES,
	DEV_PROJECT_ACCESSES,
	DEV_PROJECT_ONBOARDINGS,
	DEV_PROJECT_STATUSES,
	DEV_PROJECT_TYPES,
	DEV_PROMO_DISMISSALS,
	DEV_PROPOSAL_ALLOWANCES,
	DEV_WORKLOADS,
	DEV_CLIENT_TRUST,
	DEV_REVIEW_STATES,
	DEV_SALE_REQUESTS,
	DEV_REVISION_ALLOTMENTS,
	DEV_AUTO_APPROVES,
	DEV_ROLES,
	DEV_SAVED,
	DEV_SERVICE_SIDES,
	DEV_SERVICE_TYPES,
	DEV_SESSION_BOOKINGS,
	DEV_CALENDAR_CONNECTIONS,
	DEV_CONFERENCING_CONNECTIONS,
	DEV_CALENDAR_AUTHORINGS,
	DEV_CALENDAR_INSPECTS,
	DEV_DISCOVERY_CALLS,
	DEV_SESSION_STATES,
	DEV_WAITLIST_PLACES,
	DEV_SETTINGS_ATTENTIONS,
	DEV_SPEND_REQUESTS,
	DEV_STAGE_ASSIGNMENTS,
	DEV_SUBMISSION_STATES,
	DEV_TEAM_PAGES,
	DEV_TEAM_SETTINGS,
	DEV_TRUST_ADORNMENTS,
	DEV_VERIFICATION_STAMPS,
	DEV_WALLET_AURORAS,
	DEV_WALLET_PROCESSORS,
	DEV_WALLET_VERIFICATIONS,
	type DevOption,
	devOverrides,
	patchDevContext,
	resetDevContext,
	setDevActiveEntity,
	setDevEnabled,
} from "../core/dev-context.ts";
import { openMoneyFlow } from "@features/checkout/core/money-flow-state.ts";
import { DevThemeControls } from "./DevThemeControls.tsx";
import { DevEmbeddingsStatus } from "./DevEmbeddingsStatus.tsx";
import { DevPayoutReadyAction } from "./DevPayoutReadyAction.tsx";

// #region Props
/** Props for {@link DevContextPanel}. */
export interface DevContextPanelProps {
	/** The developer's real (hydrated) context, so the panel can show the effective, overridden result. */
	baseContext?: UserContext;
}
// #endregion

/** A labelled row wrapping a segmented control or toggle. */
function Field(props: { label: string; hint?: string; children: ComponentChildren }): JSX.Element {
	return (
		<div class="dev-ctx__field">
			<div class="dev-ctx__label">
				<span>{props.label}</span>
				{props.hint && <span class="dev-ctx__hint">{props.hint}</span>}
			</div>
			{props.children}
		</div>
	);
}

/**
 * Reload when the open page is an engagement's, so a server-side landing simulation applies at once.
 * Anywhere else nothing reads it until the next `/projects/[slug]` request, so a reload there would
 * only throw the page's state away.
 */
function reloadProjectPage(): void {
	if (globalThis.location?.pathname.startsWith("/projects/")) globalThis.location.reload();
}

/**
 * Reload when the open page is `/explore`, so a server-side discovery simulation re-composes its rails
 * at once. Elsewhere nothing reads it until the next `/explore` request.
 */
function reloadExplorePage(): void {
	if (globalThis.location?.pathname === "/explore") globalThis.location.reload();
}

/**
 * Reload when the open page is a profile (`/@handle…`), so a server-side business- or team-page
 * simulation applies at once. Elsewhere nothing reads it until the next profile request.
 */
function reloadProfilePage(): void {
	if (globalThis.location?.pathname.startsWith("/@")) globalThis.location.reload();
}

/**
 * Reload when the open page is `/pricing`, so the server re-decides which plan reads "Your plan" and
 * which plane opens. Elsewhere nothing reads it until the next `/pricing` request.
 */
function reloadPricingPage(): void {
	if (globalThis.location?.pathname === "/pricing") globalThis.location.reload();
}

function reloadDiscoveryPage(): void {
	const path = globalThis.location?.pathname ?? "";
	if (path === "/explore" || path.includes("/view/")) globalThis.location.reload();
}

/** A segmented single-choice control. */
function Segment<T extends string>(props: {
	options: ReadonlyArray<DevOption<T>>;
	value: T;
	disabled?: boolean;
	onChange: (value: T) => void;
	name: string;
}): JSX.Element {
	return (
		<div class="dev-ctx__segment" role="radiogroup" aria-label={props.name}>
			{props.options.map((opt) => (
				<button
					key={opt.value}
					type="button"
					role="radio"
					aria-checked={props.value === opt.value}
					class="dev-ctx__seg"
					data-active={props.value === opt.value}
					disabled={props.disabled}
					onClick={() => props.onChange(opt.value)}
				>
					{opt.label}
				</button>
			))}
		</div>
	);
}

/**
 * DevContextPanel — the body of the Context Switcher window. Renders the master simulation switch and,
 * when it is on, the persona/account-type, ownership, and role controls, plus a live summary of the
 * effective (overridden) {@link UserContext}. Reads the {@link devOverrides} signal directly, so every
 * control reflects the shared store; changes persist + emit through the store's setters.
 *
 * Dev-only by construction (rendered inside the build-excluded Dev Tools island).
 */
export function DevContextPanel(props: DevContextPanelProps): JSX.Element {
	const o = devOverrides.value;
	const effective = props.baseContext ? applyDevContext(props.baseContext) : undefined;

	return (
		<div class="dev-ctx">
			<div class="dev-ctx__master">
				<div class="dev-ctx__master-copy">
					<strong>Simulate context</strong>
					<span class="dev-ctx__hint">
						{o.enabled
							? "Overriding your real session (chrome only)."
							: "Off — using your real session."}
					</span>
				</div>
				<button
					type="button"
					role="switch"
					aria-checked={o.enabled}
					class="dev-ctx__switch"
					data-on={o.enabled}
					onClick={() => setDevEnabled(!o.enabled)}
				>
					<span class="dev-ctx__switch-track">
						<span class="dev-ctx__switch-thumb" />
					</span>
					<span class="dev-ctx__switch-text">{o.enabled ? "On" : "Off"}</span>
				</button>
			</div>

			<div class="dev-ctx__controls" data-disabled={!o.enabled} aria-disabled={!o.enabled}>
				<Field label="Account type">
					<Segment
						name="Account type"
						options={ACCOUNT_TYPES}
						value={o.accountType}
						disabled={!o.enabled}
						onChange={(accountType) => patchDevContext({ accountType })}
					/>
				</Field>

				<Field label="Active entity" hint="scope id / @handle">
					<input
						type="text"
						class="dev-ctx__input"
						placeholder={o.accountType === "business"
							? "e.g. b_monarch (auto: first business)"
							: o.accountType === "team"
							? "e.g. t_northwind (auto: first team)"
							: "auto — derived from persona"}
						value={o.activeEntity}
						disabled={!o.enabled}
						aria-label="Active entity"
						onInput={(e) => setDevActiveEntity((e.target as HTMLInputElement).value)}
					/>
				</Field>

				<Field label="Entity ownership" hint="isOwner">
					<div class="dev-ctx__segment" role="radiogroup" aria-label="Entity ownership">
						<button
							type="button"
							role="radio"
							aria-checked={!o.isOwner}
							class="dev-ctx__seg"
							data-active={!o.isOwner}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ isOwner: false })}
						>
							Viewer
						</button>
						<button
							type="button"
							role="radio"
							aria-checked={o.isOwner}
							class="dev-ctx__seg"
							data-active={o.isOwner}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ isOwner: true })}
						>
							Owner
						</button>
					</div>
				</Field>

				<Field label="Team / business role">
					<Segment
						name="Role"
						options={DEV_ROLES}
						value={o.role}
						disabled={!o.enabled}
						onChange={(role) => patchDevContext({ role })}
					/>
				</Field>

				<div class="dev-ctx__grouphead">Session services</div>

				<Field label="Service type" hint="standard / session">
					<Segment
						name="Service type"
						options={DEV_SERVICE_TYPES}
						value={o.serviceType}
						disabled={!o.enabled}
						onChange={(serviceType) => patchDevContext({ serviceType })}
					/>
				</Field>

				<Field label="Booking status" hint="next session">
					<Segment
						name="Booking status"
						options={DEV_SESSION_BOOKINGS}
						value={o.sessionBookingStatus}
						disabled={!o.enabled || o.serviceType === "standard_project"}
						onChange={(sessionBookingStatus) => patchDevContext({ sessionBookingStatus })}
					/>
				</Field>

				<Field label="Sub-group assignment" hint="group session">
					<div class="dev-ctx__segment" role="radiogroup" aria-label="Sub-group assignment">
						<button
							type="button"
							role="radio"
							aria-checked={!o.multiSubGroup}
							class="dev-ctx__seg"
							data-active={!o.multiSubGroup}
							disabled={!o.enabled || o.serviceType !== "group_session"}
							onClick={() => patchDevContext({ multiSubGroup: false })}
						>
							Single
						</button>
						<button
							type="button"
							role="radio"
							aria-checked={o.multiSubGroup}
							class="dev-ctx__seg"
							data-active={o.multiSubGroup}
							disabled={!o.enabled || o.serviceType !== "group_session"}
							onClick={() => patchDevContext({ multiSubGroup: true })}
						>
							Multiple
						</button>
					</div>
				</Field>

				<div class="dev-ctx__grouphead">Submissions workflow</div>

				<Field label="Project type" hint="tickets vs one-off">
					<Segment
						name="Project type"
						options={DEV_PROJECT_TYPES}
						value={o.projectType}
						disabled={!o.enabled}
						onChange={(projectType) => patchDevContext({ projectType })}
					/>
				</Field>

				<Field label="Stage assignment" hint="freelancer">
					<Segment
						name="Stage assignment"
						options={DEV_STAGE_ASSIGNMENTS}
						value={o.stageAssignment}
						disabled={!o.enabled}
						onChange={(stageAssignment) => patchDevContext({ stageAssignment })}
					/>
				</Field>

				<Field label="Submission state" hint="active unit">
					<Segment
						name="Submission state"
						options={DEV_SUBMISSION_STATES}
						value={o.submissionState}
						disabled={!o.enabled}
						onChange={(submissionState) => patchDevContext({ submissionState })}
					/>
				</Field>

				<Field label="Stage / ticket tasks" hint="hasTasks">
					<div class="dev-ctx__segment" role="radiogroup" aria-label="Stage / ticket tasks">
						<button
							type="button"
							role="radio"
							aria-checked={o.hasTasks}
							class="dev-ctx__seg"
							data-active={o.hasTasks}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ hasTasks: true })}
						>
							Has tasks
						</button>
						<button
							type="button"
							role="radio"
							aria-checked={!o.hasTasks}
							class="dev-ctx__seg"
							data-active={!o.hasTasks}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ hasTasks: false })}
						>
							None
						</button>
					</div>
				</Field>

				{
					/* The project setup surface's post-onboarding immutability. Both counts are SERVER
				    facts (`projects.stage_assignments`), so this is the only runtime route to a locked
				    setup surface — no control on the form can get you there. `First stage` is the value
				    worth reaching for: a per-stage price lock and a project-wide one look identical on a
				    project whose every stage is onboarded. */
				}
				<Field label="Onboarded providers" hint="setup locks">
					<Segment
						name="Onboarded providers"
						options={DEV_PROJECT_ONBOARDINGS}
						value={o.projectOnboarding}
						disabled={!o.enabled}
						onChange={(projectOnboarding) => patchDevContext({ projectOnboarding })}
					/>
				</Field>

				<div class="dev-ctx__grouphead">Project landing</div>

				{
					/* `/projects/[slug]` dispatches SERVER-side on access × status (Decision #144): an owner's
				    or a participant's Overview, a draft owner sent to Details, a prospect sent to the public
				    listing; on a bought service, its client's view or its provider's. All three ride the
				    `pj.dev.landing` cookie, so a change reloads the page to apply. */
				}
				<Field label="Viewer access" hint="reloads">
					<Segment
						name="Viewer access"
						options={DEV_PROJECT_ACCESSES}
						value={o.projectAccess}
						disabled={!o.enabled}
						onChange={(projectAccess) => {
							patchDevContext({ projectAccess });
							reloadProjectPage();
						}}
					/>
				</Field>

				<Field label="Project status" hint="reloads">
					<Segment
						name="Project status"
						options={DEV_PROJECT_STATUSES}
						value={o.projectStatus}
						disabled={!o.enabled}
						onChange={(projectStatus) => {
							patchDevContext({ projectStatus });
							reloadProjectPage();
						}}
					/>
				</Field>

				<Field label="Service side" hint="reloads">
					<Segment
						name="Service side"
						options={DEV_SERVICE_SIDES}
						value={o.serviceSide}
						disabled={!o.enabled}
						onChange={(serviceSide) => {
							patchDevContext({ serviceSide });
							reloadProjectPage();
						}}
					/>
				</Field>

				{
					/* The engagement's reviews (Decision #487): the Overview's Reviews block and the review
				    dialog in each state get_reviewables can answer. Server-side via `pj.dev.review-state`,
				    so a change reloads a project page. */
				}
				<Field label="Review state" hint="Overview block · dialog · reloads">
					<Segment
						name="Review state"
						options={DEV_REVIEW_STATES}
						value={o.reviewState}
						disabled={!o.enabled}
						onChange={(reviewState) => {
							patchDevContext({ reviewState });
							reloadProjectPage();
						}}
					/>
				</Field>

				{
					/* A request to sell (MARKETPLACE SC7): the Overview's "Requests to sell" block and its dialog
				    as the maker or the client. Server-side via `pj.dev.sale-request`, so a change reloads a project
				    page. */
				}
				<Field label="Request to sell" hint="Overview block · dialog · reloads">
					<Segment
						name="Request to sell"
						options={DEV_SALE_REQUESTS}
						value={o.saleRequest}
						disabled={!o.enabled}
						onChange={(saleRequest) => {
							patchDevContext({ saleRequest });
							reloadProjectPage();
						}}
					/>
				</Field>

				{
					/* The Client Trust Score warning (Decision #486 (C)): Apply and Accept request open the
				    Informed Consent dialog first. Client-side via `data-dev-client-trust`. */
				}
				<Field label="Client trust" hint="Apply · Accept request">
					<Segment
						name="Client trust"
						options={DEV_CLIENT_TRUST}
						value={o.clientTrust}
						disabled={!o.enabled}
						onChange={(clientTrust) => patchDevContext({ clientTrust })}
					/>
				</Field>

				<div class="dev-ctx__grouphead">Members tab</div>

				<Field label="Acting member" hint="viewer role">
					<Segment
						name="Acting member"
						options={DEV_MEMBER_ROLES}
						value={o.memberRole}
						disabled={!o.enabled}
						onChange={(memberRole) => patchDevContext({ memberRole })}
					/>
				</Field>

				{
					/* Only a business client delegates its tickets to a project admin/manager (Decision
				    #294), and no fixture is billed to one: `Business` is the only runtime route to the row
				    action that grants it. */
				}
				<Field label="Paying client" hint="ticket delegation">
					<Segment
						name="Paying client"
						options={DEV_MEMBER_CLIENTS}
						value={o.memberClient}
						disabled={!o.enabled}
						onChange={(memberClient) => patchDevContext({ memberClient })}
					/>
				</Field>

				<Field label="Pending invitations" hint="hasPendingInvites">
					<div class="dev-ctx__segment" role="radiogroup" aria-label="Pending invitations">
						<button
							type="button"
							role="radio"
							aria-checked={o.hasPendingInvites}
							class="dev-ctx__seg"
							data-active={o.hasPendingInvites}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ hasPendingInvites: true })}
						>
							Has invites
						</button>
						<button
							type="button"
							role="radio"
							aria-checked={!o.hasPendingInvites}
							class="dev-ctx__seg"
							data-active={!o.hasPendingInvites}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ hasPendingInvites: false })}
						>
							None
						</button>
					</div>
				</Field>

				<Field label="Pending requests" hint="hasPendingRequests">
					<div class="dev-ctx__segment" role="radiogroup" aria-label="Pending requests">
						<button
							type="button"
							role="radio"
							aria-checked={o.hasPendingRequests}
							class="dev-ctx__seg"
							data-active={o.hasPendingRequests}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ hasPendingRequests: true })}
						>
							Has requests
						</button>
						<button
							type="button"
							role="radio"
							aria-checked={!o.hasPendingRequests}
							class="dev-ctx__seg"
							data-active={!o.hasPendingRequests}
							disabled={!o.enabled}
							onClick={() => patchDevContext({ hasPendingRequests: false })}
						>
							None
						</button>
					</div>
				</Field>

				<div class="dev-ctx__grouphead">Messaging</div>

				<Field label="Inbox view" hint="filter set">
					<Segment
						name="Inbox view"
						options={DEV_MESSAGING_ROLES}
						value={o.messagingRole}
						disabled={!o.enabled}
						onChange={(messagingRole) => patchDevContext({ messagingRole })}
					/>
				</Field>

				<Field label="Microphone" hint="voice capture">
					<Segment
						name="Microphone"
						options={DEV_MIC_PERMISSIONS}
						value={o.micPermission}
						disabled={!o.enabled}
						onChange={(micPermission) => patchDevContext({ micPermission })}
					/>
				</Field>

				<div class="dev-ctx__grouphead">Catalogue</div>

				{
					/* The two fixture reads answer `?sim=` only while CATALOGUE_BACKEND_LIVE is off; the
				    availability conflict is client-only and never reaches the save gate. */
				}
				<Field label="Analytics" hint="fixture shape">
					<Segment
						name="Catalogue analytics"
						options={DEV_CATALOGUE_ANALYTICS}
						value={o.catalogueAnalytics}
						disabled={!o.enabled}
						onChange={(catalogueAnalytics) => patchDevContext({ catalogueAnalytics })}
					/>
				</Field>

				<Field label="Client pipeline" hint="fixture lanes">
					<Segment
						name="Client pipeline"
						options={DEV_CLIENT_PIPELINES}
						value={o.clientPipeline}
						disabled={!o.enabled}
						onChange={(clientPipeline) => patchDevContext({ clientPipeline })}
					/>
				</Field>

				<Field label="Group schedule" hint="fixture cohorts">
					<Segment
						name="Group schedule"
						options={DEV_GROUP_SCHEDULES}
						value={o.groupSchedule}
						disabled={!o.enabled}
						onChange={(groupSchedule) => patchDevContext({ groupSchedule })}
					/>
				</Field>

				<Field label="Availability" hint="Issues · readiness">
					<Segment
						name="Availability conflict"
						options={DEV_AVAILABILITY_CONFLICTS}
						value={o.availabilityConflict}
						disabled={!o.enabled}
						onChange={(availabilityConflict) => patchDevContext({ availabilityConflict })}
					/>
				</Field>

				<Field label="Promotion" hint="Promote control">
					<Segment
						name="Promotion state"
						options={DEV_PROMOTION_STATES}
						value={o.promotionState}
						disabled={!o.enabled}
						onChange={(promotionState) => patchDevContext({ promotionState })}
					/>
				</Field>

				<div class="dev-ctx__grouphead">Files</div>

				<Field label="Access tab" hint="inspector standing">
					<Segment
						name="File access"
						options={DEV_FILE_ACCESSES}
						value={o.fileAccess}
						disabled={!o.enabled}
						onChange={(fileAccess) => patchDevContext({ fileAccess })}
					/>
				</Field>

				<div class="dev-ctx__grouphead">Presentation</div>

				<Field label="Direction" hint="LtR / RtL">
					<Segment
						name="Direction"
						options={DEV_LAYOUT_DIRECTIONS}
						value={o.layoutDirection}
						disabled={!o.enabled}
						onChange={(layoutDirection) => patchDevContext({ layoutDirection })}
					/>
				</Field>

				{
					/* The header account popover's completion ring, go-live nudge and presence pip. Each
				    value is a stored-profile fact no header control can change, so this is the only
				    runtime route to the nudge's "to go live" vs "left" copy and to a published schedule. */
				}
				<Field label="Profile setup" hint="account ring">
					<Segment
						name="Profile setup"
						options={DEV_PROFILE_SETUPS}
						value={o.profileSetup}
						disabled={!o.enabled}
						onChange={(profileSetup) => patchDevContext({ profileSetup })}
					/>
				</Field>

				{
					/* The Discovery Score on Home, the owner's profile, the team Overview and the account
				    popover (Decision #675). Every value is a server fact — KYC, payout, listings, reviews,
				    Standing — so this is the only runtime route to each phase and tier on one seeded persona. */
				}
				<Field label="Discovery score" hint="phase · strip · popover · modal">
					<Segment
						name="Discovery score"
						options={DEV_DISCOVERY_SCORES}
						value={o.discoveryScore}
						disabled={!o.enabled}
						onChange={(discoveryScore) => patchDevContext({ discoveryScore })}
					/>
				</Field>

				<Field label="Verification stamp" hint="crest · celebration">
					<Segment
						name="Verification stamp"
						options={DEV_VERIFICATION_STAMPS}
						value={o.verificationStamp}
						disabled={!o.enabled}
						onChange={(verificationStamp) => patchDevContext({ verificationStamp })}
					/>
				</Field>

				<Field label="Trust signals" hint="profile hero">
					<Segment
						name="Trust signals"
						options={DEV_TRUST_ADORNMENTS}
						value={o.trustAdornments}
						disabled={!o.enabled}
						onChange={(trustAdornments) => patchDevContext({ trustAdornments })}
					/>
				</Field>

				<Field label="Delivery history" hint="team Standing factors">
					<Segment
						name="Delivery history"
						options={DEV_RELIABILITY_HISTORIES}
						value={o.reliabilityHistory}
						disabled={!o.enabled}
						onChange={(reliabilityHistory) => patchDevContext({ reliabilityHistory })}
					/>
				</Field>

				{
					/* A business's /:handle (Decision #244). Its status and visibility are database states
				    and both seeded businesses are active and public, so this is the only route to a
				    member's notice (draft · archived · invite-only) or an outsider's 404 (Missing).
				    Server-side via `pj.dev.business-page`, so a change reloads a profile page. */
				}
				<Field label="Business page" hint="member notice · outsider 404 · reloads">
					<Segment
						name="Business page"
						options={DEV_BUSINESS_PAGES}
						value={o.businessPage}
						disabled={!o.enabled}
						onChange={(businessPage) => {
							patchDevContext({ businessPage });
							reloadProfilePage();
						}}
					/>
				</Field>

				{
					/* A team's /:handle (Teams P1) — the business axis's twin. Every seeded team is active and
				    public, so this is the only route to a member's notice (draft · archived · invite-only,
				    with its Settings link for a settings holder) or an outsider's 404 (Missing).
				    Server-side via `pj.dev.team-page`, so a change reloads a profile page. */
				}
				<Field label="Team page" hint="member notice · outsider 404 · reloads">
					<Segment
						name="Team page"
						options={DEV_TEAM_PAGES}
						value={o.teamPage}
						disabled={!o.enabled}
						onChange={(teamPage) => {
							patchDevContext({ teamPage });
							reloadProfilePage();
						}}
					/>
				</Field>

				{
					/* The ticket funding line (Decision #165). Holds, refused holds and card payments are
				    server facts, so this substitutes the STATE; the card's real amount still shows. It also
				    drives the board's column lock (Decision #210): a claimed card forced off Funded reads its
				    work columns as locked, while the server still refuses from the real escrow. */
				}
				<Field label="Funding state" hint="ticket funding line · board column lock">
					<Segment
						name="Funding state"
						options={DEV_FUNDING_STATES}
						value={o.fundingState}
						disabled={!o.enabled}
						onChange={(fundingState) => patchDevContext({ fundingState })}
					/>
				</Field>
				<Field label="Prepaid stages" hint="ticket funding line · Buy now · basket stages">
					<Segment
						name="Prepaid stages"
						options={DEV_PREPAID_STAGES}
						value={o.prepaidStages}
						disabled={!o.enabled}
						onChange={(prepaidStages) => patchDevContext({ prepaidStages })}
					/>
				</Field>

				{
					/* Who authors stages (Decision #421): a client project's client, or a service's seated
				    freelancer. No fixture is a service, so `Service` is the only runtime route to the rule;
				    the server still refuses from the real `source_blueprint_id`. */
				}
				<Field label="Engagement origin" hint="Add stage · board, timeline, lane">
					<Segment
						name="Engagement origin"
						options={DEV_ENGAGEMENT_ORIGINS}
						value={o.engagementOrigin}
						disabled={!o.enabled}
						onChange={(engagementOrigin) => patchDevContext({ engagementOrigin })}
					/>
				</Field>

				{
					/* The submission review's revision allotment (Decision #167). Free rounds are used only
				    by real reviews and a paid round opens only on a real payment, so this substitutes the
				    review's view of them; the server still refuses from the real allotment. */
				}
				<Field label="Revisions" hint="submission review allotment">
					<Segment
						name="Revisions"
						options={DEV_REVISION_ALLOTMENTS}
						value={o.revisionAllotment}
						disabled={!o.enabled}
						onChange={(revisionAllotment) => patchDevContext({ revisionAllotment })}
					/>
				</Field>

				{
					/* The ghosting auto-approve (Decision #599). The date is the server's and only the hourly
				    sweep approves a submission, so this substitutes the explorer's view of the clock; the
				    server still approves on its own. */
				}
				<Field label="Auto-approve" hint="submission review clock">
					<Segment
						name="Auto-approve"
						options={DEV_AUTO_APPROVES}
						value={o.autoApprove}
						disabled={!o.enabled}
						onChange={(autoApprove) => patchDevContext({ autoApprove })}
					/>
				</Field>

				{
					/* Business billing (PRODUCT_SPEC §Escrow, Wallets & Finance #4). The real auto-fund mode
				    acts only on a refused hold and the floor only on a real debit, so these substitute the
				    Billing module's (and the funded line's) view of them; the server is unchanged. */
				}
				<Field label="Auto-fund" hint="billing module · funded line">
					<Segment
						name="Auto-fund"
						options={DEV_AUTO_FUND_MODES}
						value={o.autoFundMode}
						disabled={!o.enabled}
						onChange={(autoFundMode) => patchDevContext({ autoFundMode })}
					/>
				</Field>
				<Field label="Low balance" hint="billing module warning">
					<Segment
						name="Low balance"
						options={DEV_LOW_BALANCES}
						value={o.lowBalance}
						disabled={!o.enabled}
						onChange={(lowBalance) => patchDevContext({ lowBalance })}
					/>
				</Field>

				{/* A business's KYB is written only by Stripe; this substitutes the Verification module's picture. */}
				<Field label="Business KYB" hint="verification module">
					<Segment
						name="Business KYB"
						options={DEV_BUSINESS_KYBS}
						value={o.businessKyb}
						disabled={!o.enabled}
						onChange={(businessKyb) => patchDevContext({ businessKyb })}
					/>
				</Field>

				{
					/* A team's Settings lifecycle (Teams C6). Every seeded team is active with nothing in
				    flight, so this is the only route to a draft's Publish, an archive held back by its
				    blockers, or either Restore. Client-side: Publish, Archive and Restore still ask the
				    server. */
				}
				<Field label="Team settings" hint="settings module lifecycle">
					<Segment
						name="Team settings"
						options={DEV_TEAM_SETTINGS}
						value={o.teamSettings}
						disabled={!o.enabled}
						onChange={(teamSettings) => patchDevContext({ teamSettings })}
					/>
				</Field>

				{
					/* A session's server-only facts (Decision #171): a full cohort on the listing lane, a
				    sitting in progress or over (the join control, the counter), and a seat escrow inside
				    the 24-hour negative-consent window (the session funding line). The database still
				    refuses a full cohort and withholds a join URL outside its window. */
				}
				<Field label="Session" hint="seats · join window · auto-release">
					<Segment
						name="Session state"
						options={DEV_SESSION_STATES}
						value={o.sessionState}
						disabled={!o.enabled}
						onChange={(sessionState) => patchDevContext({ sessionState })}
					/>
				</Field>

				<Field label="Waitlist" hint="waiting · held seat · lapsed">
					<Segment
						name="Waitlist place"
						options={DEV_WAITLIST_PLACES}
						value={o.waitlistPlace}
						disabled={!o.enabled}
						onChange={(waitlistPlace) => patchDevContext({ waitlistPlace })}
					/>
				</Field>

				{
					/* A discovery call on `/calendar` (Decision #343, ruling C3): what its modal offers each
				    side at each stage. The moves are still judged by the database. */
				}
				<Field label="Discovery call" hint="confirm · move · cancel · no-show · paid hold">
					<Segment
						name="Discovery call"
						options={DEV_DISCOVERY_CALLS}
						value={o.discoveryCall}
						disabled={!o.enabled}
						onChange={(discoveryCall) => patchDevContext({ discoveryCall })}
					/>
				</Field>

				<Field label="Calendar pick" hint="inspector panel · compact popover">
					<Segment
						name="Calendar pick"
						options={DEV_CALENDAR_INSPECTS}
						value={o.calendarInspect}
						disabled={!o.enabled}
						onChange={(calendarInspect) => patchDevContext({ calendarInspect })}
					/>
				</Field>

				<Field label="Team calendar" hint="manage_calendar · create, edit, delete own entries">
					<Segment
						name="Team calendar"
						options={DEV_CALENDAR_AUTHORINGS}
						value={o.calendarAuthoring}
						disabled={!o.enabled}
						onChange={(calendarAuthoring) => patchDevContext({ calendarAuthoring })}
					/>
				</Field>

				<Field label="Room account" hint="composer room · connect or paste">
					<Segment
						name="Room account"
						options={DEV_CONFERENCING_CONNECTIONS}
						value={o.conferencingConnection}
						disabled={!o.enabled}
						onChange={(conferencingConnection) => patchDevContext({ conferencingConnection })}
					/>
				</Field>

				<Field label="Connected calendar" hint="Connect a calendar · busy time, publishing">
					<Segment
						name="Connected calendar"
						options={DEV_CALENDAR_CONNECTIONS}
						value={o.calendarConnection}
						disabled={!o.enabled}
						onChange={(calendarConnection) => patchDevContext({ calendarConnection })}
					/>
				</Field>

				{
					/* A session's no-show dispute (Decision #212): the Report no-show action and the dispute
				    section's every status and ruling. The previewed case is client-side; every write still
				    goes to the database. */
				}
				<Field label="Dispute" hint="no-show claim · response · ruling">
					<Segment
						name="Dispute state"
						options={DEV_DISPUTE_STATES}
						value={o.disputeState}
						disabled={!o.enabled}
						onChange={(disputeState) => patchDevContext({ disputeState })}
					/>
				</Field>

				{
					/* What cancelling the viewer's seat would do (Decision #343, ruling C2 (b)): the session
				    sidebar's Cancel states it before the press. Client-side; the cancel door still decides. */
				}
				<Field
					label="Seat cancel"
					hint="refund · grace · forfeit · provider moved · dissent exit · a claimed seat goes back"
				>
					<Segment
						name="Seat cancel window"
						options={DEV_SESSION_CANCEL_WINDOWS}
						value={o.sessionCancelWindow}
						disabled={!o.enabled}
						onChange={(sessionCancelWindow) => patchDevContext({ sessionCancelWindow })}
					/>
				</Field>

				{
					/* A session plan's files in the sidebar (MARKETPLACE SC12, Decision #638): every listed file open
				    or shut, or none. A preview only; the file door still decides what downloads. */
				}
				<Field label="Session files" hint="open · shut · none">
					<Segment
						name="Session files"
						options={DEV_SESSION_FILES}
						value={o.sessionFiles}
						disabled={!o.enabled}
						onChange={(sessionFiles) => patchDevContext({ sessionFiles })}
					/>
				</Field>

				{
					/* A ticket's dispute entry (PROJECTS EX2): withhold it, or offer Raise a dispute on the
				    ticket's current stage whatever the server says. Raising still goes to the database. */
				}
				<Field label="Ticket dispute" hint="the ticket view's Raise a dispute">
					<Segment
						name="Ticket dispute"
						options={DEV_TICKET_DISPUTES}
						value={o.ticketDispute}
						disabled={!o.enabled}
						onChange={(ticketDispute) => patchDevContext({ ticketDispute })}
					/>
				</Field>

				{
					/* The Fair Exit floor (PM-WP4a): force every ticket's floor, and so the lowest tier the
				    stage, ticket and engagement confirmations offer. The doors still derive their own. */
				}
				<Field label="Fair Exit floor" hint="the lowest tier a Fair Exit offers">
					<Segment
						name="Fair Exit floor"
						options={DEV_FAIR_EXIT_FLOORS}
						value={o.fairExitFloor}
						disabled={!o.enabled}
						onChange={(fairExitFloor) => patchDevContext({ fairExitFloor })}
					/>
				</Field>

				{
					/* A ticket's Fair Exit contest window (Decision #594): hide it, or draw a sample window
				    open, contested or settled on the viewer's side. A contest still goes to the database. */
				}
				<Field label="Fair Exit window" hint="the ticket view's contest window">
					<Segment
						name="Fair Exit window"
						options={DEV_FAIR_EXIT_WINDOWS}
						value={o.fairExitWindow}
						disabled={!o.enabled}
						onChange={(fairExitWindow) => patchDevContext({ fairExitWindow })}
					/>
				</Field>

				{
					/* When a stage that waits for another opens (PM-D7b, Decision #608): read every stage as open,
				    waiting for the stage before it, or due to open in two days. A claim still goes to the database. */
				}
				<Field label="Stage start" hint="waiting, scheduled or open on every stage">
					<Segment
						name="Stage start"
						options={DEV_STAGE_STARTS}
						value={o.stageStart}
						disabled={!o.enabled}
						onChange={(stageStart) => patchDevContext({ stageStart })}
					/>
				</Field>

				{
					/* A ticket's history (PM-WP4b): make every ticket's menu offer Delete (untouched) or Archive
				    (has history). The door still asks the database, and archives anything with history. */
				}
				<Field label="Ticket history" hint="Delete or Archive in the ticket menus">
					<Segment
						name="Ticket history"
						options={DEV_TICKET_HISTORIES}
						value={o.ticketHistory}
						disabled={!o.enabled}
						onChange={(ticketHistory) => patchDevContext({ ticketHistory })}
					/>
				</Field>

				{
					/* A ticket's workload report (PM-WP5a): suspend the open ticket under a report as its reporter
				    or its client sees it, or show how one ended. The doors still ask the database. */
				}
				<Field label="Workload report" hint="the open ticket's report and its countdown">
					<Segment
						name="Workload report"
						options={DEV_WORKLOAD_REPORTS}
						value={o.workloadReport}
						disabled={!o.enabled}
						onChange={(workloadReport) => patchDevContext({ workloadReport })}
					/>
				</Field>

				{
					/* A claimed ticket's due-date proposal (PM-WP6): show one the viewer made, or one waiting on
				    them with Accept and Decline. The doors still ask the database. */
				}
				<Field label="Date proposal" hint="the open claimed ticket's proposed date">
					<Segment
						name="Date proposal"
						options={DEV_DUE_DATE_PROPOSALS}
						value={o.dueDateProposal}
						disabled={!o.enabled}
						onChange={(dueDateProposal) => patchDevContext({ dueDateProposal })}
					/>
				</Field>

				{
					/* A chat's edit rules (PROJECTS CH1): offer Edit and Delete as in a live room, or freeze
				    the chat as an archive or a live dispute would. The doors still decide. */
				}
				<Field label="Message edits" hint="a chat's Edit and Delete for everyone">
					<Segment
						name="Message edits"
						options={DEV_CHAT_EDITS}
						value={o.chatEdits}
						disabled={!o.enabled}
						onChange={(chatEdits) => patchDevContext({ chatEdits })}
					/>
				</Field>

				{
					/* The notification inbox (DESIGN_SYSTEM §D.9) — the header drawer and `/notifications`.
				    An empty inbox, a full one and a run of live arrivals all wait on other people's actions,
				    so the thin service substitutes them here; nothing is written to the server. */
				}
				<Field label="Notifications" hint="drawer · inbox page · live arrivals">
					<Segment
						name="Notifications"
						options={DEV_NOTIFICATIONS}
						value={o.notifications}
						disabled={!o.enabled}
						onChange={(notifications) => patchDevContext({ notifications })}
					/>
				</Field>

				<Field label="Notification delivery" hint="Settings → Notifications · reload">
					<Segment
						name="Notification delivery"
						options={DEV_NOTIFICATION_DELIVERIES}
						value={o.notificationDelivery}
						disabled={!o.enabled}
						onChange={(notificationDelivery) => patchDevContext({ notificationDelivery })}
					/>
				</Field>

				<Field label="Email deliverability" hint="Settings → Account · reload">
					<Segment
						name="Email deliverability"
						options={DEV_EMAIL_DELIVERABILITIES}
						value={o.emailDeliverability}
						disabled={!o.enabled}
						onChange={(emailDeliverability) => patchDevContext({ emailDeliverability })}
					/>
				</Field>

				<Field label="Push permission" hint="Settings → Notifications · this device">
					<Segment
						name="Push permission"
						options={DEV_PUSH_PERMISSIONS}
						value={o.pushPermission}
						disabled={!o.enabled}
						onChange={(pushPermission) => patchDevContext({ pushPermission })}
					/>
				</Field>

				{
					/* The header basket drawer. A second paying account and a delisted line both wait on
				    other people, so the drawer substitutes its read here; writes still reach the server. */
				}
				<Field label="Basket" hint="drawer · switcher · unavailable line">
					<Segment
						name="Basket"
						options={DEV_BASKET_SCENARIOS}
						value={o.basketScenario}
						disabled={!o.enabled}
						onChange={(basketScenario) => patchDevContext({ basketScenario })}
					/>
				</Field>

				{
					/* A bought product's files (Decision #488). The copy into `originals` lands in moments and a
				    refund waits on MONEY's doors, so the purchases view and the confirmation substitute their
				    reading here; a Download still asks the real route. */
				}
				<Field label="Purchase files" hint="ready · preparing · failed copy">
					<Segment
						name="Purchase files"
						options={DEV_DELIVERIES}
						value={o.delivery}
						disabled={!o.enabled}
						onChange={(delivery) => patchDevContext({ delivery })}
					/>
				</Field>
				<Field label="Purchase standing" hint="purchases view">
					<Segment
						name="Purchase standing"
						options={DEV_ENTITLEMENTS}
						value={o.entitlement}
						disabled={!o.enabled}
						onChange={(entitlement) => patchDevContext({ entitlement })}
					/>
				</Field>

				{
					/* A business checkout's gate (Decision #243). Each state waits on a threshold, an envelope,
				    another member's decision or Stripe, so the payment step substitutes its view of a real
				    business session here; Pay and Request approval still reach the server. */
				}
				<Field label="Checkout gate" hint="business payment step">
					<Segment
						name="Checkout gate"
						options={DEV_CHECKOUT_GATES}
						value={o.checkoutGate}
						disabled={!o.enabled}
						onChange={(checkoutGate) => patchDevContext({ checkoutGate })}
					/>
				</Field>

				{
					/* What Pay's payment answers (audits/finance.md CO29). A declined card, a bank's challenge, a
				    processor outage, a charge whose order is refused and the door's PC409s cannot be made to
				    happen on cue, so the checkout service answers with them in place of the money call, once
				    every real check has passed — server-side, through its cookie, in development only. */
				}
				<Field label="Checkout payment" hint="what Pay answers">
					<Segment
						name="Checkout payment"
						options={DEV_CHECKOUT_PAYMENTS}
						value={o.checkoutPayment}
						disabled={!o.enabled}
						onChange={(checkoutPayment) => patchDevContext({ checkoutPayment })}
					/>
				</Field>

				<Field label="Pay in own currency" hint="FX quote at checkout">
					<Segment
						name="Pay in own currency"
						options={DEV_FX_CHECKOUTS}
						value={o.fxCheckout}
						disabled={!o.enabled}
						onChange={(fxCheckout) => patchDevContext({ fxCheckout })}
					/>
				</Field>

				{
					/* A business Spend module's request queue (Decision #246). Somebody else's request, one's
				    own, the decided history and a KYB-locked approver each wait on other people or Stripe,
				    so the queue substitutes made-up rows (no controls) here; decisions still reach the server. */
				}
				<Field label="Spend requests" hint="business spend queue">
					<Segment
						name="Spend requests"
						options={DEV_SPEND_REQUESTS}
						value={o.spendRequests}
						disabled={!o.enabled}
						onChange={(spendRequests) => patchDevContext({ spendRequests })}
					/>
				</Field>

				{
					/* The saved set. Every kind (a listing, a person, a project, a room, a message, a file)
				    takes its own surface to save, so `SavedService` substitutes the whole set here. */
				}
				<Field label="Saved" hint="/saved · stars · save buttons">
					<Segment
						name="Saved"
						options={DEV_SAVED}
						value={o.saved}
						disabled={!o.enabled}
						onChange={(saved) => patchDevContext({ saved })}
					/>
				</Field>

				{
					/* The Explore Home's dismissible promo slots. A dismissal lives in this browser's storage,
				    so this is the only way back to a dismissed slot short of clearing site data. The
				    freelancer audience gate follows the Account type above. */
				}
				<Field label="Explore promos" hint="dismissible slots">
					<Segment
						name="Explore promos"
						options={DEV_PROMO_DISMISSALS}
						value={o.promoDismissal}
						disabled={!o.enabled}
						onChange={(promoDismissal) => patchDevContext({ promoDismissal })}
					/>
				</Field>

				<Field label="Discovery viewer" hint="personal rails cold start">
					<Segment
						name="Discovery viewer"
						options={DEV_DISCOVERY_VIEWERS}
						value={o.discoveryViewer}
						disabled={!o.enabled}
						onChange={(discoveryViewer) => {
							patchDevContext({ discoveryViewer });
							reloadExplorePage();
						}}
					/>
				</Field>

				<Field label="Pricing viewer" hint="/pricing · Your plan · reloads">
					<Segment
						name="Pricing viewer"
						options={DEV_PRICING_VIEWERS}
						value={o.pricingViewer}
						disabled={!o.enabled}
						onChange={(pricingViewer) => {
							patchDevContext({ pricingViewer });
							reloadPricingPage();
						}}
					/>
				</Field>

				<Field label="Plan checkout" hint="/pricing · return notice · reloads">
					<Segment
						name="Plan checkout"
						options={DEV_PLAN_CHECKOUTS}
						value={o.planCheckout}
						disabled={!o.enabled}
						onChange={(planCheckout) => {
							patchDevContext({ planCheckout });
							reloadPricingPage();
						}}
					/>
				</Field>

				<Field label="Request country" hint="edge geo header · currency · reloads">
					<Segment
						name="Request country"
						options={DEV_REQUEST_COUNTRIES}
						value={o.requestCountry}
						disabled={!o.enabled}
						onChange={(requestCountry) => {
							patchDevContext({ requestCountry });
							// Every figure on any page was drawn in the resolved currency.
							globalThis.location?.reload();
						}}
					/>
				</Field>

				<Field label="Trending" hint="platform activity">
					<Segment
						name="Trending"
						options={DEV_DISCOVERY_ACTIVITIES}
						value={o.discoveryActivity}
						disabled={!o.enabled}
						onChange={(discoveryActivity) => {
							patchDevContext({ discoveryActivity });
							reloadExplorePage();
						}}
					/>
				</Field>

				<Field label="Embeddings" hint="voyage-4 ranking · reloads">
					<Segment
						name="Embeddings"
						options={DEV_EMBEDDINGS}
						value={o.embeddings}
						disabled={!o.enabled}
						onChange={(embeddings) => {
							patchDevContext({ embeddings });
							reloadDiscoveryPage();
						}}
					/>
					<DevEmbeddingsStatus mode={o.embeddings} enabled={o.enabled} />
				</Field>

				<Field label="Context ranking" hint="signed-in viewer's own context · reloads">
					<Segment
						name="Context ranking"
						options={DEV_CONTEXT_RANKING}
						value={o.contextRanking}
						disabled={!o.enabled}
						onChange={(contextRanking) => {
							patchDevContext({ contextRanking });
							reloadDiscoveryPage();
						}}
					/>
				</Field>

				<Field label="Email confirmation" hint="/verify poll">
					<Segment
						name="Email confirmation"
						options={DEV_EMAIL_CONFIRMATIONS}
						value={o.emailConfirmation}
						disabled={!o.enabled}
						onChange={(emailConfirmation) => patchDevContext({ emailConfirmation })}
					/>
				</Field>

				<Field label="Age" hint="buy/sell 403 · Marketing 16+">
					<Segment
						name="Age"
						options={DEV_AGE_RESTRICTIONS}
						value={o.ageRestriction}
						disabled={!o.enabled}
						onChange={(ageRestriction) => patchDevContext({ ageRestriction })}
					/>
				</Field>

				<Field label="Payout-ready" hint="earning 403">
					<Segment
						name="Payout-ready"
						options={DEV_PAYOUT_READINESS}
						value={o.payoutReadiness}
						disabled={!o.enabled}
						onChange={(payoutReadiness) => patchDevContext({ payoutReadiness })}
					/>
				</Field>

				{
					/* The caller's own workload — the gauge and the capacity line beside Claim. Σ W_i is a
				    server fact, so this substitutes the figures; check_ticket_capacity still refuses from
				    the real load. */
				}
				<Field label="Workload" hint="gauge · Claim capacity line">
					<Segment
						name="Workload"
						options={DEV_WORKLOADS}
						value={o.workload}
						disabled={!o.enabled}
						onChange={(workload) => patchDevContext({ workload })}
					/>
				</Field>

				<Field label="Business plan gates" hint="Business Pro 402">
					<Segment
						name="Business plan gates"
						options={DEV_BUSINESS_PLAN_GATES}
						value={o.businessPlanGates}
						disabled={!o.enabled}
						onChange={(businessPlanGates) => patchDevContext({ businessPlanGates })}
					/>
				</Field>

				<Field label="Operator mode" hint="Teams persona 403">
					<Segment
						name="Operator mode"
						options={DEV_OPERATOR_MODES}
						value={o.operatorMode}
						disabled={!o.enabled}
						onChange={(operatorMode) => patchDevContext({ operatorMode })}
					/>
				</Field>

				<Field label="Terms acceptance" hint="/join?complete=terms">
					<Segment
						name="Terms acceptance"
						options={DEV_TERMS_ACCEPTANCES}
						value={o.termsAcceptance}
						disabled={!o.enabled}
						onChange={(termsAcceptance) => patchDevContext({ termsAcceptance })}
					/>
				</Field>

				<Field label="Bot check" hint="Turnstile · reload">
					<Segment
						name="Bot check"
						options={DEV_CAPTCHAS}
						value={o.captcha}
						disabled={!o.enabled}
						onChange={(captcha) => patchDevContext({ captcha })}
					/>
				</Field>

				<Field label="Upload scan" hint="malware verdict · next upload">
					<Segment
						name="Upload scan"
						options={DEV_MALWARE}
						value={o.malware}
						disabled={!o.enabled}
						onChange={(malware) => patchDevContext({ malware })}
					/>
				</Field>

				<Field
					label="Publication screen"
					hint="nudity + OCR verdict · suggestive marks, hidden from under-18s · next publish or screened send"
				>
					<Segment
						name="Publication screen"
						options={DEV_MODERATION}
						value={o.moderation}
						disabled={!o.enabled}
						onChange={(moderation) => patchDevContext({ moderation })}
					/>
				</Field>

				<Field label="Two-step session" hint="stub session aal · reload">
					<Segment
						name="Two-step session"
						options={DEV_AAL}
						value={o.aal}
						disabled={!o.enabled}
						onChange={(aal) => patchDevContext({ aal })}
					/>
				</Field>

				<Field label="Enterprise SSO" hint="AUTH_SSO_ENABLED · reload">
					<Segment
						name="Enterprise SSO"
						options={DEV_SSO}
						value={o.sso}
						disabled={!o.enabled}
						onChange={(sso) => patchDevContext({ sso })}
					/>
				</Field>

				{
					/* The operator dispute desk (`/admin/disputes`, Decision #212): only an `ops.admin_users` row
				    opens it, and no page control writes one. Server-side via `pj.dev.operator`; reload to apply.
				    Grants nothing — a ruling on a sample still meets the database refusal. */
				}
				<Field label="Operator desk" hint="/admin/disputes">
					<Segment
						name="Operator desk"
						options={DEV_OPERATOR_DESKS}
						value={o.operatorDesk}
						disabled={!o.enabled}
						onChange={(operatorDesk) => patchDevContext({ operatorDesk })}
					/>
				</Field>

				{
					/* The reviewer desk (`/admin/reports`, T&S R3): only an `ops.admin_users` row opens it.
				    Server-side via `pj.dev.reports`; reload to apply. Grants nothing — a decision on a sample
				    still meets the database refusal. */
				}
				<Field label="Reports desk" hint="/admin/reports">
					<Segment
						name="Reports desk"
						options={DEV_REPORTS_DESKS}
						value={o.reportsDesk}
						disabled={!o.enabled}
						onChange={(reportsDesk) => patchDevContext({ reportsDesk })}
					/>
				</Field>

				{
					/* The public copyright notice form (`/legal/notice`, MARKETPLACE SC8): shut while
				    `copyright_notices_enabled` is off (⚖️ counsel). Server-side via `pj.dev.notice`; reload to
				    apply. Grants nothing — a notice sent from it still meets the door's refusal. */
				}
				<Field label="Notice form" hint="/legal/notice">
					<Segment
						name="Notice form"
						options={DEV_NOTICE_FORMS}
						value={o.noticeForm}
						disabled={!o.enabled}
						onChange={(noticeForm) => patchDevContext({ noticeForm })}
					/>
				</Field>

				{
					/* The `/wallet` hero's live aurora. Its gates read device facts (core count, memory,
				    frame times) no page control can change, so this is the only runtime route to the
				    shader on a machine that `auto` refuses — and to the static gradient on one it allows.
				    Applies live; the hero reflects the outcome on `data-aurora` / `data-aurora-reason`. */
				}
				<Field label="Wallet aurora" hint="hero shader">
					<Segment
						name="Wallet aurora"
						options={DEV_WALLET_AURORAS}
						value={o.walletAurora}
						disabled={!o.enabled}
						onChange={(walletAurora) => patchDevContext({ walletAurora })}
					/>
				</Field>

				{
					/* The wallet overview's failed-bank-payout notice (FBP SV8, ruling M9). Only a bank's
				    `payout.failed` raises it, which no page control reaches; Failed shows the notice and
				    its link, Re-paid hides it as a later bank payout does. Applies live. */
				}
				<Field label="Bank payout" hint="wallet notice">
					<Segment
						name="Bank payout"
						options={DEV_BANK_PAYOUTS}
						value={o.bankPayout}
						disabled={!o.enabled}
						onChange={(bankPayout) => patchDevContext({ bankPayout })}
					/>
				</Field>

				{
					/* Who the wallet treats the viewer as (FBP UI3, FCA R13). KYC and the payout account are
				    server facts no wallet control can change, so the wallet read applies this to the viewer
				    through its cookie, in development only: each step draws its lock, Ready none. Reload. */
				}
				<Field label="Wallet verification" hint="wallet locks">
					<Segment
						name="Wallet verification"
						options={DEV_WALLET_VERIFICATIONS}
						value={o.walletVerification}
						disabled={!o.enabled}
						onChange={(walletVerification) => patchDevContext({ walletVerification })}
					/>
				</Field>

				{
					/* Whether the wallet treats the payment processor as connected (FBP UI3, FCA R13). Not
				    connected draws the top-up, withdrawal, recurring-deposit and card locks a keyed machine
				    never shows; Connected lifts them. Server-side through its cookie, in development only;
				    the processor itself answers as it really is. Reload. */
				}
				<Field label="Wallet processor" hint="processor locks">
					<Segment
						name="Wallet processor"
						options={DEV_WALLET_PROCESSORS}
						value={o.walletProcessor}
						disabled={!o.enabled}
						onChange={(walletProcessor) => patchDevContext({ walletProcessor })}
					/>
				</Field>

				{
					/* The `/settings` attention dashboard and the lane's section marks. KYC, payout and
				    connector states are server facts no settings control can change, so this substitutes
				    the FACTS — the shipping rule still decides what is listed. */
				}
				<Field label="Settings attention" hint="/settings dashboard">
					<Segment
						name="Settings attention"
						options={DEV_SETTINGS_ATTENTIONS}
						value={o.settingsAttention}
						disabled={!o.enabled}
						onChange={(settingsAttention) => patchDevContext({ settingsAttention })}
					/>
				</Field>
				<Field label="Account lifecycle" hint="Settings → Account">
					<Segment
						name="Account lifecycle"
						options={DEV_ACCOUNT_LIFECYCLES}
						value={o.accountLifecycle}
						disabled={!o.enabled}
						onChange={(accountLifecycle) => patchDevContext({ accountLifecycle })}
					/>
				</Field>
				<Field label="Erasure check" hint="Settings → Account → Delete">
					<Segment
						name="Erasure check"
						options={DEV_ERASURE_CHECKS}
						value={o.erasureCheck}
						disabled={!o.enabled}
						onChange={(erasureCheck) => patchDevContext({ erasureCheck })}
					/>
				</Field>
				<Field label="Data export" hint="Settings → Account">
					<Segment
						name="Data export"
						options={DEV_DATA_EXPORTS}
						value={o.dataExport}
						disabled={!o.enabled}
						onChange={(dataExport) => patchDevContext({ dataExport })}
					/>
				</Field>

				{
					/* The proposal allowance — the popover meter, the lane disclosure and the apply modal's
				    pre-flight notice. Tokens, the drip clock and a team roster are server facts no control
				    can reach without spending real proposals, so this substitutes the STATUS; the shipping
				    copy, countdown and gate still run on it. Client-only: the server gate is untouched. */
				}
				<Field label="Proposal allowance" hint="meter · apply gate">
					<Segment
						name="Proposal allowance"
						options={DEV_PROPOSAL_ALLOWANCES}
						value={o.proposalAllowance}
						disabled={!o.enabled}
						onChange={(proposalAllowance) => patchDevContext({ proposalAllowance })}
					/>
				</Field>
			</div>

			<DevThemeControls />

			<div class="dev-ctx__group">
				<div class="dev-ctx__grouphead">Money</div>

				{
					/* Ungated by the master switch on purpose: the debugger reads LIVE balances, so it is
				    useful precisely when nothing is being simulated. */
				}
				<Field label="Money Flow" hint="live balance debugger">
					<button type="button" class="dev-ctx__reset" onClick={openMoneyFlow}>
						Open debugger
					</button>
				</Field>
				<Field label="Earning gate" hint="live KYC + payout">
					<DevPayoutReadyAction
						simulatedNotReady={o.enabled && o.payoutReadiness === "not_ready"}
					/>
				</Field>
			</div>

			{effective && o.enabled && (
				<dl class="dev-ctx__summary" aria-label="Effective context">
					<div>
						<dt>context</dt>
						<dd>{effective.contextType}</dd>
					</div>
					<div>
						<dt>role</dt>
						<dd>{effective.role}</dd>
					</div>
					<div>
						<dt>client</dt>
						<dd data-flag={effective.isClient}>{String(effective.isClient)}</dd>
					</div>
					<div>
						<dt>freelancer</dt>
						<dd data-flag={effective.isFreelancer}>{String(effective.isFreelancer)}</dd>
					</div>
					<div>
						<dt>owner</dt>
						<dd data-flag={o.isOwner}>{String(o.isOwner)}</dd>
					</div>
					<div>
						<dt>entity</dt>
						<dd>{o.activeEntity || "auto"}</dd>
					</div>
				</dl>
			)}

			<div class="dev-ctx__actions">
				<button type="button" class="dev-ctx__reset" onClick={resetDevContext}>Reset</button>
			</div>
		</div>
	);
}
