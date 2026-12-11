import type { ComponentChildren } from "preact";
import { define } from "@web/utils/state.ts";
import { asAuthenticatedContext } from "@projective/types/auth";
import { GuestShell } from "@web/features/shell/components/GuestShell.tsx";
import { UserShell } from "@web/features/shell/components/UserShell.tsx";
import { resolveShellIdentity } from "@web/features/shell/core/shell-identity-ssr.ts";
import TicketDeepLinkHost from "@web/features/projects/islands/TicketDeepLinkHost.island.tsx";
import ChatPopoutHost from "@web/features/messaging/islands/ChatPopoutHost.island.tsx";
import FeedbackHost from "@web/features/feedback/islands/FeedbackHost.island.tsx";
import ProfileHero from "@features/profile/islands/ProfileHero.island.tsx";
import ProfileStickyHeader from "@features/profile/islands/ProfileStickyHeader.island.tsx";
import ProfileTabs from "@features/profile/islands/ProfileTabs.island.tsx";
import ProfileStyleAnchor from "@features/profile/islands/ProfileStyleAnchor.island.tsx";
import OwnerBar from "@features/profile/islands/OwnerBar.island.tsx";
import OwnerContextBar from "@features/profile/islands/OwnerContextBar.island.tsx";
import DiscoveryScoreStrip from "@features/discovery/islands/DiscoveryScoreStrip.island.tsx";
import { type OwnScore, readOwnScore } from "@features/discovery/core/score-ssr.ts";
import { ownerBlockPoints } from "@features/discovery/core/owner-hints.ts";
import ReportButton from "@features/reports/islands/ReportButton.island.tsx";
import { canReport } from "@features/reports/core/report-form.ts";
import BlockButton from "@features/blocks/islands/BlockButton.island.tsx";
import { resolveProfileBlock } from "@features/blocks/core/blocks-ssr.ts";
import { ProfileContextBar } from "@features/profile/components/ProfileContextBar.tsx";
import { ProfileServicesSection } from "@features/profile/components/ProfileServicesSection.tsx";
import { ProfileProductsSection } from "@features/profile/components/ProfileProductsSection.tsx";
import { ProfileCalendarHead } from "@features/profile/components/ProfileCalendarHead.tsx";
import { ownerOf } from "@features/profile/core/owner-ssr.ts";
import { MigratingBack } from "@features/shell/components/MigratingBack.tsx";
import { EXPLORE_FALLBACK } from "@features/explore/core/explore-history.ts";
import { ProfileMemberNotice } from "@features/profile/components/ProfileMemberNotice.tsx";
import { firstWeekdayOf } from "@projective/types/org";
import type { ProductItem, ServiceItem } from "@features/profile/types/profile-types.ts";
import {
	viewLaneFor,
	viewLaneOptionsFor,
	viewOwnsLaneSlot,
} from "@features/view/core/view-lane-slot.tsx";
import { viewHeaderFor } from "@features/view/core/view-header-slot.tsx";
import { publicFooterFor } from "@features/marketing/core/footer-slot.tsx";
import { readActor } from "@web/utils/api-session.ts";
import { isSsoEnabled } from "@projective/backend/core/sso-gate.ts";
import { PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { isRestrictedRequest } from "@web/utils/age-gate.ts";
import {
	resolveConsultationOffer,
	resolveHireProjects,
	resolveProfileProducts,
	resolveProfileServices,
} from "@features/profile/core/profile-ssr.ts";
import {
	activeTabOf,
	defaultTabFor,
	estimatedSpendFor,
	isSellerKind,
	TABS_ANCHOR,
} from "@features/profile/core/profile-model.ts";

/**
 * Profile shell (`/[handle]` wildcard namespace) — one layout for every profile entity (individual,
 * team, business, enterprise) resolved by `@handle`.
 *
 * The surface is ONE column in the native window scroll (root CLAUDE.md §8 Decision #96): the split
 * hero → the context bar → a seller's Services row → the four-section tab bar → the routed section
 * body. There is no middle-nav lane and no splitter — the profile mounts nothing in the shell's lane
 * slot — but it DOES register a migrated sticky header (Decision #111): the {@link ProfileStickyHeader}
 * is threaded into the shell's header slot (the authenticated frame's `ui-middle-nav__header` band,
 * the guest shell's floating sub-header — the same two homes the entity view's band has) and
 * reveals as the hero's action rig scrolls away, carrying the identity, the live availability and
 * the same rig. The section tab bar is the page's own sticky element, pinning a small gap beneath
 * that band and floating as a glass pill while stuck.
 *
 * The services are resolved HERE, once, because they render on every section (above the tabs) and
 * feed two other regions: the hero's Hire popover (which lists them) and the hero's metrics strip
 * (the spend floor). A buyer entity resolves to an empty list and none of the three render anything
 * for it. The seller's call offer is resolved here for the same popover's consultation row, and
 * the VIEWER's open projects for the Add-to-project popover: the first byte must already carry
 * every row a control can open (§3 gate 11) — so they are server reads, not island fetches.
 *
 * Two routes under the namespace keep their own chrome: the profile-scoped item viewer
 * (`/[handle]/view/[id]`, which resolves ITS lane from the URL like the public `/view/[id]`) and the
 * full-page availability calendar (`/[handle]/availability`, which fills the content region and gets
 * only a one-line identity strip with a way back).
 *
 * # The owner edits in place
 *
 * When the DATABASE says the viewer owns the profile (`profile.viewer.isOwner`, read under their own
 * session — never the unverified chrome token) and their edit model was read
 * (`ctx.state.profileEdit`), the page is the visitor's page with its blocks editable where they stand
 * (Decision #439): the hero's name and showcase, the {@link OwnerContextBar} in place of the server
 * bar, and the sections' own owner islands. Blocks a visitor would not see stand as inviting empty
 * states, the owner's only. `/[handle]/edit` and `/[handle]/edit/availability` are retired to 308s
 * onto this page.
 *
 * One utility row sits above it (Decision #689, refining #687), three regions on a centred grid: the
 * way back at the start (the hero carries none for the owner), a freelancer's Discovery Score as a
 * compact strip in the centre — its next atomic step, and the score's modal — and the
 * {@link OwnerBar}'s two circles at the end: the Preview toggle and Settings.
 *
 * The owner's page has two modes (Decision #689). **Edit mode**, the default, hides the visitor's rig
 * (Hire, Add to project, Message, Follow) and shows only the sections the owner edits on — Work and
 * Experience. **Visitor preview** (`?preview=1`, or the address of a visitor-only section) is the
 * page exactly as a visitor reads it, the rig explaining itself rather than acting. The islands read
 * the mode from `core/profile-state.ts`; the server-rendered parts follow `data-pf-mode` on
 * `.pf-scope` (`.pf-owneronly` ⁄ `.pf-visitoronly`).
 *
 * # A business's page (Decision #244)
 *
 * A business is a buyer: it resolves no listings (so no price or purchase surface can render), and
 * its rig leads with Message. Outsiders cannot open a draft, archived or invite-only business at
 * all — the database answers it as missing — so the only reader of such a page is a member, who is
 * told why by the {@link ProfileMemberNotice} above it. A member who may edit it sees the page with
 * "Manage business" in Message's place, and the owner bar's note says so.
 *
 * # A team's page (Teams P1)
 *
 * A team is a seller: its listings resolve as a freelancer's do, and its rig is the seller rig —
 * Hire, Add to project, and the Message (to its owner) and Follow icons. The same database rule hides
 * a draft, archived or invite-only team from everyone outside it, and the member who reaches it reads
 * the notice, with a link to the console's Settings when they may open it. A member holding
 * `edit_profile` (the owner and admin presets, or a custom role that grants it, Decision #250 (b))
 * sees the page with "Manage team" in Hire's place, and the owner bar's note says so.
 */
export default define.page(async function ProfileLayout(ctx) {
	const profile = ctx.state.profile;
	const path = ctx.url.pathname;
	const authed = !!ctx.state.isAuthenticated;
	const context = ctx.state.userContext;
	const handleParam = ctx.params.handle ?? path.split("/").filter(Boolean)[0] ?? "";
	// The header's photo, ring and pip for the first byte — started now so it runs beside every read
	// below, awaited only when the shell renders (time-boxed; never holds the page up).
	const identityRead = authed ? resolveShellIdentity(ctx) : Promise.resolve(null);

	/**
	 * Wrap body content in the auth-appropriate shell. `lane` is only ever set by the item viewer
	 * branch; `header` by the item viewer AND the profile itself (its migrated sticky header).
	 *
	 * `footer` renders the marketing footer after the page's `<main>`, as its `contentinfo` — off for
	 * the full-page calendars, which fill the content region and own their own scrolling. The authed
	 * branch composes it with the URL-keyed `publicFooterFor` resolver (the same one the sibling
	 * `(public)` layout uses), NARROWING only — the flag can withhold a footer the resolver agreed to,
	 * never add one it refused.
	 */
	const shell = async (
		children: ComponentChildren,
		options: { lane?: ComponentChildren; header?: ComponentChildren; footer?: boolean } = {},
	): Promise<ComponentChildren> => {
		const footer = options.footer ?? true;
		if (authed) {
			const identity = await identityRead;
			return (
				<UserShell
					path={path}
					context={asAuthenticatedContext(context)}
					lane={options.lane}
					laneOptions={options.lane ? viewLaneOptionsFor(ctx.url) : undefined}
					laneWidth={ctx.state.laneWidth}
					identity={identity}
					middleNavHeader={options.header}
					pageFooter={footer ? publicFooterFor(ctx.url) : null}
				>
					{/* The `?tkv=` ticket deep link — same host as the dashboard, same rules. */}
					<TicketDeepLinkHost authed />
					{
						/* The global floating chat window. The hero's Message control opens a conversation
					    into it on desktop, and it survives every navigation because each authenticated
					    layout mounts this same host. */
					}
					<ChatPopoutHost path={path} />
					{/* The feedback board's `?feedback=open` drawer and its `g` `f` shortcut (Decision #272). */}
					<FeedbackHost signedIn />
					{children}
				</UserShell>
			);
		}
		return (
			<GuestShell
				lane={options.lane}
				header={options.header}
				footer={footer}
				returnTo={ctx.url.pathname + ctx.url.search}
			>
				{/* A guest only ever loses the parameter; the host opens nothing for them. */}
				<TicketDeepLinkHost authed={false} />
				{/* The board opens for a guest too: they read it and are offered sign-in to take part. */}
				<FeedbackHost signedIn={false} />
				{children}
			</GuestShell>
		);
	};

	// Reserved route word / unresolved or hidden handle → a calm not-found (no profile chrome). A
	// profile that could not be READ is a different fact and says so.
	if (!profile) {
		const down = ctx.state.profileStatus === 503;
		return await shell(
			<div class="pf pf-notfound">
				{/* No profile island mounts on this branch, so the sheet needs its own carrier. */}
				<ProfileStyleAnchor />
				<h1 class="pf-notfound__title">{down ? "Profile unavailable" : "Profile not found"}</h1>
				<p class="pf-notfound__note">
					{down
						? "Profiles can't be loaded right now. Try again in a moment."
						: `“/${handleParam}” isn’t a profile on Projective.`}
				</p>
				<a class="pf-notfound__link" href="/explore">Explore Projective</a>
			</div>,
		);
	}

	/** The database's answer, under the viewer's own session — never the chrome token. */
	const owner = profile.viewer?.isOwner === true;
	const segments = path.split("/").filter(Boolean);

	// The profile-scoped Entity View page renders its own layout: mount the item's own action lane
	// (pricing/CTAs/trust) — resolved from the URL like the public `/view/[id]` — and no profile chrome.
	if (segments[1] === "view") {
		/*
		 * `viewLaneFor` owns the slot for any id that RESOLVES, and for a commerce archetype it returns a
		 * collapsed back rail on the authenticated shell and `null` on the guest one — that listing's
		 * conversion rail is the view page's own end column, so the shell must never mount a second
		 * panel beside it. An id that resolves to nothing gets no lane at all now (the profile no
		 * longer has one to fall back to).
		 */
		const lane = viewOwnsLaneSlot(ctx.url)
			? viewLaneFor(ctx.url, authed, ctx.state.userContext)
			: undefined;
		// The Projects view mirrors its own scroll-migrated sticky header in the middle-nav band (null
		// for articles / the generic view — no band).
		const header = viewHeaderFor(ctx.url, authed, ctx.state.userContext);
		return await shell(<ctx.Component />, { lane: lane ?? undefined, header });
	}

	// The Availability calendar fills the content region; it gets a one-line identity strip so the
	// page still says whose calendar it is and carries a way back to the profile.
	if (segments[1] === "availability") {
		return await shell(
			<div class="pf-scope pf-scope--calendar">
				{
					/* The calendar and its identity strip are server-rendered here, so the profile sheet
				    needs a carrier of its own on this branch (the island-carrier rule, Decision #39). */
				}
				<ProfileStyleAnchor />
				<ProfileCalendarHead profile={profile} />
				<ctx.Component />
			</div>,
			{ footer: false },
		);
	}

	// The active section highlighted in the tab bar — the URL segment, or Work on the bare index.
	const active = activeTabOf(path) ?? defaultTabFor(profile.kind);
	// A business sells nothing and is hired by nobody (Decision #244): it takes no listings at all, so
	// no price or purchase surface can render on its page whatever a stale catalogue row says.
	const business = profile.kind === "business";
	const seller = isSellerKind(profile.kind);
	const actor = readActor(ctx);
	const restricted = isRestrictedRequest(ctx.req, context);
	// The owner's in-place editors (Decision #439) — `null` for a visitor, or an unreadable model.
	const owned = ownerOf(ctx);
	// Independent reads, so they run in one wave. The listings render on every section. A seller's
	// call offer feeds the Hire popover's consultation row (and the owner's preview shows the row
	// their visitors see); a buyer entity takes none. Only a signed-in VISITOR of a seller can add
	// them to a project, so only that viewer pays for the hire-projects read.
	// A freelancer reads their own Discovery Score above their page (Decision #675) — the owner only;
	// no visitor's page and no public card ever carries it.
	// A signed-in visitor of another person's page can block them (Decision #749): the viewer's own
	// block, read beside the wave below, drives the rig's overflow menu and the foot's Block.
	const blockRead = resolveProfileBlock(actor, profile);
	const ownSellerPage = owner && profile.kind === "freelancer" && profile.owner?.type === "user";
	const [services, products, consultation, hireProjects, ownScore]: [
		ServiceItem[],
		ProductItem[],
		Awaited<ReturnType<typeof resolveConsultationOffer>> | null,
		Awaited<ReturnType<typeof resolveHireProjects>>,
		OwnScore | null,
	] = await Promise.all([
		business ? [] : resolveProfileServices(profile.handle),
		business ? [] : resolveProfileProducts(profile.handle),
		seller ? resolveConsultationOffer(profile, actor) : null,
		authed && !owner && seller && !restricted ? resolveHireProjects(actor, profile.handle) : [],
		ownSellerPage ? readOwnScore(actor, { type: "freelancer" }) : null,
	]);
	const block = await blockRead;
	// What filling each empty owner block adds to the score (Decision #687) — exact points only.
	const ownerHints = ownerBlockPoints(ownScore?.score);
	// The migrated sticky header — resolved HERE, from the same reads the hero takes, so the band's
	// rig and the hero's rig are hydrated from one answer and cannot offer different controls.
	const stickyHeader = (
		<ProfileStickyHeader
			profile={profile}
			preview={owner}
			authed={authed}
			restricted={restricted}
			block={block}
			services={services}
			consultation={consultation}
			hireProjects={hireProjects}
			ownerEdit={owned?.edit ?? null}
		/>
	);
	// The owner's mode on the first paint (Decision #689); the Preview toggle moves it from there.
	const mode = owned ? (owned.edit.preview ? "preview" : "edit") : undefined;
	const showScore = !!ownScore && !!(ownScore.score || ownScore.note);
	return await shell(
		<div class="pf-scope" data-pf-mode={mode}>
			{
				/* The owner's one utility row (Decisions #689, #690): the way back, flush with the
				   page's start · the Discovery Score's split strip, centred — the measure that opens the
				   active phase's steps, and this page's next profile step · the Preview toggle and
				   Settings, flush with the page's end. A visitor's page renders none of it. */
			}
			{owner && (
				<div class="pf-ownerbar" data-score={showScore ? "true" : "false"}>
					<div class="pf-ownerbar__start">
						<MigratingBack
							placement="page"
							fallback={EXPLORE_FALLBACK}
							fallbackLabel="Back to Explore"
							class="pf-ownerbar__back"
						/>
					</div>
					{showScore && ownScore && (
						<div class="pf-ownerbar__centre">
							<DiscoveryScoreStrip
								score={ownScore.score}
								note={ownScore.note}
								subjectType="freelancer"
								handle={profile.handle.replace(/^@+/, "")}
								compact
								context="profile"
							/>
						</div>
					)}
					<OwnerBar
						note={owned ? null : "Your profile can't be edited right now. Try again in a moment."}
						personal={profile.owner?.type === "user"}
						consoleSettingsHref={profile.workspace?.settingsHref ?? null}
						edit={owned?.edit ?? null}
					/>
				</div>
			)}
			<ProfileMemberNotice profile={profile} />
			<div class="pf">
				<ProfileHero
					profile={profile}
					services={services}
					consultation={consultation}
					spend={estimatedSpendFor(services)}
					preview={owner}
					authed={authed}
					ssoEnabled={!authed && isSsoEnabled(ctx.req)}
					restricted={restricted}
					block={block}
					hireProjects={hireProjects}
					defaultCurrency={context?.homeCurrency ?? PLATFORM_BASE_CURRENCY}
					scopeId={context?.contextId ?? ""}
					ownerEdit={owned?.edit ?? null}
					ownerModel={owned?.model ?? null}
				/>
				{owned
					? (
						<OwnerContextBar
							profile={profile}
							model={owned.model}
							edit={owned.edit}
							weekStartsOn={firstWeekdayOf(context?.locale)}
							hints={ownerHints}
						/>
					)
					: <ProfileContextBar profile={profile} consult={consultation !== null} />}
				<ProfileServicesSection
					services={services}
					authed={authed}
					ownerEmpty={ownSellerPage && owned
						? { href: "/catalogue?create=service", points: ownerHints.services ?? null }
						: null}
				/>
				<ProfileProductsSection products={products} authed={authed} />
				<section id={TABS_ANCHOR} class="pf-sections" aria-label="Profile sections">
					<ProfileTabs profile={profile} active={active} edit={owned?.edit ?? null} />
					{
						/* `.ex` establishes the explore-card `--ex-*` token context for the reused
					    collections (neutralised to a bare token-carrier in profile-work.css). */
					}
					<div class="ex pf-tabpanel">
						<ctx.Component />
					</div>
				</section>
				{
					/* Report a person's profile (T&S R2), and Block beside it (Decision #749): a signed-in
					   visitor only. A team or business page has no person behind `userId` to report or
					   block, so it carries neither. */
				}
				{profile.userId && canReport(actor.userId, profile.userId) && (
					block
						? (
							<div class="blk-foot">
								<ReportButton subjectType="profile" subjectId={profile.userId} />
								<BlockButton handle={block.handle} name={block.name} blocked={block.blocked} />
							</div>
						)
						: <ReportButton subjectType="profile" subjectId={profile.userId} placement="foot" />
				)}
			</div>
		</div>,
		{ header: stickyHeader },
	);
});
