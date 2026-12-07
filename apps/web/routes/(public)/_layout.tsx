import { define } from "@web/utils/state.ts";
import { asAuthenticatedContext } from "@projective/types/auth";
import { GuestShell } from "@web/features/shell/components/GuestShell.tsx";
import { UserShell } from "@web/features/shell/components/UserShell.tsx";
import { resolveShellIdentity } from "@web/features/shell/core/shell-identity-ssr.ts";
import TicketDeepLinkHost from "@web/features/projects/islands/TicketDeepLinkHost.island.tsx";
import ChatPopoutHost from "@web/features/messaging/islands/ChatPopoutHost.island.tsx";
import FeedbackHost from "@web/features/feedback/islands/FeedbackHost.island.tsx";
import { exploreFilterLaneFor } from "@features/explore/core/explore-lane-slot.tsx";
import { viewLaneFor, viewLaneOptionsFor } from "@features/view/core/view-lane-slot.tsx";
import { viewHeaderFor } from "@features/view/core/view-header-slot.tsx";
import { pricingHeaderFor } from "@features/pricing/core/pricing-header-slot.tsx";
import { publicFooterFor } from "@features/marketing/core/footer-slot.tsx";
import { LandingShell } from "@features/landing/components/LandingShell.tsx";
import LazyChatHost from "@features/landing/islands/LazyChatHost.island.tsx";

/** Auth surfaces render their own full-window chrome (AuthShell) — no marketing header/footer. */
const AUTH_PATHS = new Set(["/join", "/login", "/forgot-password", "/verify", "/verify/confirm"]);

/**
 * The off-system marketing page (Decision #280) renders in its own LandingShell for guests AND
 * signed-in visitors — never a redirect (Decision #284 (8)). `/` is the Explore Home now, in the
 * guest shell like `/explore`; a signed-in visitor never renders it (Decision #349).
 */
const LANDING_PATHS = new Set(["/features"]);

/**
 * Public surface shell — resolves to one of two navigation profiles by auth state (DESIGN_SYSTEM.md
 * Part D). Guests get the unified floating {@link GuestShell} (the pill {@link SiteHeader} with
 * megamenus over native window scrolling, shared with every other guest surface); signed-in users get
 * the unified {@link UserShell} L-shell so Home & Explore match the authenticated app exactly
 * (site-wide auth is resolved in the global middleware).
 *
 * The `(auth)` group (join/login/forgot-password/verify, verify/confirm) is exempted: those pages
 * own a full-window split-screen shell, so both shells are suppressed for them. The landing page
 * (`/features`) is exempted too: it renders in {@link LandingShell} whatever the auth state.
 */
export default define.page(async function PublicLayout(ctx) {
	if (AUTH_PATHS.has(ctx.url.pathname)) {
		return <ctx.Component />;
	}
	if (LANDING_PATHS.has(ctx.url.pathname)) {
		const authed = !!ctx.state.isAuthenticated;
		return (
			<>
				<LandingShell authenticated={authed} returnTo={ctx.url.pathname + ctx.url.search}>
					<ctx.Component />
				</LandingShell>
				{
					/* No ticket host: a landing route answers a `?tkv=` with a 303 before it renders
				    (`tkvRedirect`, Decision #286 (A)). The floating chat a signed-in visitor opened
				    elsewhere stays open here too, its host loaded only once a chat window is open. */
				}
				{authed ? <LazyChatHost path={ctx.url.pathname} /> : null}
			</>
		);
	}
	// The Search Results filters mount in the AUTHENTICATED frame's middle-nav lane, resolved per URL
	// (State B on `/explore` only). A guest gets no shell aside here: the dashboard renders its filter
	// column inside the results body, aligned to the results bar, so the results head spans the page.
	// The Entity View action panel (`/view/[id]`) mounts in the SAME sidebar slot — the two are mutually
	// exclusive by route, so the first non-null resolver wins.
	const filterLane = exploreFilterLaneFor(ctx.url, !!ctx.state.isAuthenticated) ??
		viewLaneFor(ctx.url, !!ctx.state.isAuthenticated, ctx.state.userContext);
	// Every non-article Entity View mounts its scroll-migrated header in the middle-nav header band, and
	// `/pricing` its plane switcher (SBP S6, from the facts its handler resolved); every other route
	// resolves to `null` (no band). The two are exclusive by path, so the first non-null wins.
	const viewHeader = viewHeaderFor(ctx.url, !!ctx.state.isAuthenticated, ctx.state.userContext) ??
		pricingHeaderFor(ctx.url, !!ctx.state.isAuthenticated, ctx.state.pricingBand);
	if (ctx.state.isAuthenticated) {
		// The header's photo, ring and pip for the first byte (time-boxed; never holds the page up).
		const identity = await resolveShellIdentity(ctx);
		// The marketing footer is resolved per-URL and mounted in the canvas's footer slot, after its
		// `<main>` (see `UserShell.pageFooter` for why that is the one mount point that is both the page's
		// `contentinfo` and visible over the shell’s viewport-fixed surface fills). Only the authed branch
		// passes it: `GuestShell` still renders its own, so no route can produce two.
		return (
			<UserShell
				path={ctx.url.pathname}
				context={asAuthenticatedContext(ctx.state.userContext)}
				lane={filterLane}
				laneOptions={viewLaneOptionsFor(ctx.url)}
				laneWidth={ctx.state.laneWidth}
				identity={identity}
				middleNavHeader={viewHeader}
				pageFooter={publicFooterFor(ctx.url)}
			>
				{/* The `?tkv=` ticket deep link — honoured on the authed public surfaces (Explore, View). */}
				<TicketDeepLinkHost authed />
				{
					/* The global floating chat window — the same host the dashboard mounts, so a conversation
				    opened on a profile is still open on Explore and the landing page. */
				}
				<ChatPopoutHost path={ctx.url.pathname} />
				{/* The feedback board's `?feedback=open` drawer and its `g` `f` shortcut (Decision #272). */}
				<FeedbackHost signedIn />
				<ctx.Component />
			</UserShell>
		);
	}
	// A newsletter link's page carries its credential in `?token=`: the header's sign-in links get no
	// `redirectTo`, so the token is never copied into `/login` or `/join` (PRD-E11, #480).
	const returnTo = ctx.url.pathname.startsWith("/newsletter/")
		? undefined
		: ctx.url.pathname + ctx.url.search;
	return (
		<GuestShell lane={filterLane} header={viewHeader} returnTo={returnTo}>
			{
				/* A guest never opens a ticket; the host only strips a `?tkv=` that reached this page, so a
			    pasted link does not sit in the address bar promising something it cannot show. */
			}
			<TicketDeepLinkHost authed={false} />
			<FeedbackHost signedIn={false} />
			<ctx.Component />
		</GuestShell>
	);
});
