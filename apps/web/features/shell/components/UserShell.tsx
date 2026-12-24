import type { ComponentChildren, JSX } from "preact";
import type { UserContext } from "@projective/types/auth";
import type { ShellIdentity } from "@projective/types/user";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import "../styles/user-shell.css";
import {
	AppShell,
	MiddleNav,
	type MiddleNavSplitterProps,
	PageCanvas,
	type ShellChrome,
} from "@projective/ui/navigation";
import ShellSidebar from "@web/features/shell/islands/ShellSidebar.island.tsx";
import MiddleNavSplitter from "@web/features/shell/islands/MiddleNavSplitter.island.tsx";
import MiddleNavPanel from "@web/features/shell/islands/MiddleNavPanel.island.tsx";
import FooterBandBridge from "@web/features/shell/islands/FooterBandBridge.island.tsx";
import FoldableBridge from "@web/features/shell/islands/FoldableBridge.island.tsx";
import NavSearchBar from "@web/features/shell/islands/NavSearchBar.island.tsx";
import HeaderTray from "@web/features/shell/islands/HeaderTray.island.tsx";
import MobileNav from "@web/features/shell/islands/MobileNav.island.tsx";
import ShellHost from "@web/features/shell/islands/ShellHost.island.tsx";
import ShareHost from "@web/features/share/islands/ShareHost.island.tsx";
import SettingsModalHost from "@web/features/settings/islands/SettingsModalHost.island.tsx";
import CreateHost from "@web/features/shell/islands/CreateHost.island.tsx";
import MilestoneCelebration from "@web/features/shell/islands/MilestoneCelebration.island.tsx";
import type { ContextPanelDockOptions } from "@web/features/shell/core/context-panel-state.ts";
import { type PhoneHeader, topPhoneHeader } from "@web/features/shell/core/phone-header.ts";
import { NO_ENTRANCE, type RouteEntrance } from "@web/features/shell/core/surface-entrance.ts";
import { LANE_PREPAINT_SCRIPT } from "@web/utils/shell-tier-prepaint.ts";
import { BrandMark } from "./BrandMark.tsx";
import { PhoneHeaderLead } from "./PhoneHeaderLead.tsx";

export interface UserShellProps {
	/**
	 * Current pathname — drives active-state across the sidebar, the nav, and the header tray (the
	 * Basket control marks itself current across the basket ⁄ checkout flow).
	 */
	path: string;
	/**
	 * The hydrated user context (from `ctx.state.userContext`). Tailors the global rail to the actor's
	 * structural context + capabilities so SSR paints the correct skeleton. Read-only visual guide:
	 * access is re-checked server-side + under RLS on every navigation. Defaults to a personal member.
	 */
	context?: UserContext;
	/** Show the centered structural search (default true). Omit where the middle-nav config disallows. */
	showSearch?: boolean;
	/**
	 * Whether this shell renders a PROTECTED route (a `(dashboard)` surface). Threaded to
	 * {@link HeaderTray} to drive the smart-logout redirect (leave the private area for `/` on a
	 * protected route; reload in place as a guest on a public route). Defaults to public — only the
	 * `(dashboard)` layout sets it true.
	 */
	protectedRoute?: boolean;
	/** Optional page-level middle-nav lane content (drag-resizable). When absent the canvas fills. */
	lane?: ComponentChildren;
	/**
	 * Per-route overrides for the lane splitter — today only the entity view uses them, to give the
	 * conversion rail more room than a channel list needs (§D.7.2).
	 *
	 * It is a PROP rather than a CSS override, and that is forced rather than preferred:
	 * `MiddleNavSplitter` writes `--shell-lane-w` as an INLINE style custom property on the very
	 * element `splitter.css` reads it from, and it is present in the SSR HTML too — so an ancestor or
	 * `:root` override of that property changes nothing visible while still corrupting
	 * `--shell-frame-inset-inline`, leaving the lane edge and the frame seam tens of pixels apart.
	 * Overriding `inline-size` instead would make the drag handle lie: `useSplitter` would keep
	 * tracking the pointer and persisting a number the lane never moves to. Passing the value in means
	 * the inline variable IS the value, so `inline-size`, the seam accumulator and the width hoist all
	 * agree, and drag + collapse keep working untouched.
	 *
	 * Pass a distinct `storageKey` alongside `initial`, or a viewer who has ever dragged any other
	 * lane restores that width here and the wider default is silently discarded.
	 *
	 * `mode: "fixed-rail"` holds the lane at its 56px icon rail for the whole route (§D.2).
	 */
	laneOptions?: Pick<MiddleNavSplitterProps, "initial" | "storageKey" | "mode">;
	/**
	 * The shared lane's width from the `pj.lane_w` cookie (`ctx.state.laneWidth`), so the lane, its
	 * density band and the frame seam paint at the reader's own width in the first byte; `null` lets
	 * the lane inherit the width `_app.tsx`'s pre-paint script restored. Ignored by a lane with its own
	 * `laneOptions.storageKey`.
	 */
	laneWidth?: number | null;
	/**
	 * The reader's shell identity for this page (`resolveShellIdentity`) — the header trigger's photo,
	 * ring, stamp and pip in the first byte. `null` when the server could not include it in time.
	 */
	identity?: ShellIdentity | null;
	/**
	 * What the top bar and the bottom bar are on a phone for this page (DESIGN_SYSTEM.md §D.3), with the
	 * control that stands in for its title where it has one. The `(dashboard)` layout resolves it per URL
	 * (`resolvePhoneHeader`); a layout that passes none gets its address's top-level header.
	 */
	phoneHeader?: { header: PhoneHeader; switcher?: ComponentChildren };
	/**
	 * Optional route-configured header for the middle-nav frame — mounted as the {@link MiddleNav}
	 * `header` band, a sticky top strip flush against the lane so it reads as one connected header across
	 * the whole middle-nav frame (DESIGN_SYSTEM.md §D.4). The shell layout resolves it per route (e.g. the
	 * channel view's `ChannelHeader`); when absent the band is omitted and the content fills the top. This
	 * is the SSR-idiomatic equivalent of a page "registering" a header with the shell — resolved from the
	 * URL so it paints correctly on the first byte with no client-context flash. Requires a {@link lane}
	 * (the header band belongs to the middle-nav frame); ignored when the canvas renders bare.
	 */
	middleNavHeader?: ComponentChildren;
	/**
	 * Optional route-configured footer for the middle-nav frame — mounted as the {@link MiddleNav}
	 * `footer` band, a sticky bottom strip that locks to the viewport bottom under the native window
	 * scroll (Decision #31). The shell layout resolves it per route (e.g. the channel Chat tab's
	 * `ChatComposer`); when absent the band is omitted. Requires a {@link lane} (the footer band belongs
	 * to the middle-nav frame); ignored when the canvas renders bare.
	 */
	middleNavFooter?: ComponentChildren;
	/**
	 * Optional route-configured right panel for the middle-nav frame — mounted as the {@link MiddleNav}
	 * `panel` column inside the drag-resizable {@link MiddleNavPanel} island: full frame height on the
	 * inline-end side, so the header and footer bands run only between the lane and the panel and the
	 * canvas becomes a card rounded on all four corners (DESIGN_SYSTEM.md §D.4). Resolved per route by a
	 * slot resolver in the layout (a one-to-one conversation's context, a channel's details), exactly
	 * like the bands. It docks from 1280px and its open state is the shell's shared
	 * `context-panel-state`; below that the registering surface presents the same content as a drawer.
	 * Requires the middle-nav frame; withheld in `focus` chrome with the lane.
	 */
	middleNavPanel?: ComponentChildren;
	/**
	 * How the {@link middleNavPanel} opens — the viewer's remembered Details choice (default), or a
	 * selection an inspector holds (`selection`, painted open when the address names one). Resolved per
	 * route beside the panel itself.
	 */
	middleNavPanelDock?: ContextPanelDockOptions | null;
	/**
	 * Chrome density (DESIGN_SYSTEM.md Part D.6). `full` is the standard L-shell; `focus` is the
	 * distraction-free mode for a linear, committing flow (checkout's Details and Payment steps).
	 *
	 * In `focus` the shell renders **no global sidebar, no lane, no search and no utility bar** — the
	 * header keeps the brand mark and, in its centre, the route's {@link focusTrail}. It does not
	 * "hide" them: they are not constructed, so they cost no grid track and take no part in the
	 * frame-inset accumulator. The middle-nav frame still renders when a band is supplied; with none,
	 * the canvas nests directly in the shell.
	 *
	 * The mode is resolved per-URL by a slot resolver in the layout, exactly like the lane and the
	 * bands — so it paints correctly in the first byte with no client flash.
	 *
	 * `bare` is for a page another surface frames (the catalogue's buyer simulation, Decision #217
	 * (j)): everything `focus` withholds, plus the top bar and both bands — only the canvas renders.
	 */
	chrome?: ShellChrome;
	/**
	 * What the top bar's centre carries in `focus` chrome, in place of the search — the checkout's step
	 * trail on its two focus steps (§D.6). Resolved per URL by the layout, like the bands; ignored in
	 * every other chrome.
	 */
	focusTrail?: ComponentChildren;
	/**
	 * Optional site footer for the page — the marketing `PublicFooter` on the public surfaces a
	 * signed-in visitor can still reach (`/`, `/explore`, `/view/[id]`, `/[handle]`, the help centre and
	 * the rest of `(public)`). Resolved per-URL by `publicFooterFor` in the layout, exactly like the lane
	 * and the two bands, so it paints in the first byte.
	 *
	 * It mounts in {@link PageCanvas}'s `footer` slot — AFTER the canvas's `<main>`, inside its frame —
	 * and that is not interchangeable with the other plausible mount points (Decision #295):
	 *
	 * - Inside `<main>` (where it used to sit) it is only a footer of the main content, so a signed-in
	 *   page had no `contentinfo` landmark while the same page for a guest did.
	 * - Anywhere outside the canvas frame it is invisible: THREE `position: fixed; z-index: 0`
	 *   pseudo-elements paint opaque `--surface-1` / `--surface` fills across the whole viewport
	 *   (`shell-frame.css`, `page-canvas.css`, `top-bar.css` — they are how the frame seams stay pinned
	 *   while the document scrolls), and an in-flow unpositioned box beside them is painted over. The
	 *   canvas slot is positioned, as the body is.
	 * - The ≤767px bottom-nav clearance moves from the body to the slot whenever the slot is present
	 *   (page-canvas.css), so the footer clears the fixed bar on a phone and no gap opens between the
	 *   page and its footer.
	 * - The frame's corner seam is drawn by those viewport-FIXED pseudo-elements, which never read the
	 *   flow, so a tall footer changes nothing about the curve and `flushBottom` stays correctly `true`;
	 *   and the sticky header/footer bands are the middle-nav frame's grid rows 1 and 3 with the canvas
	 *   in row 2, so the footer scrolls beneath both instead of colliding with either.
	 *
	 * Withheld in `focus` chrome for the same reason {@link MobileNav} is: that mode exists to remove
	 * every navigational exit from a linear, committing flow, and a footer is a wall of them.
	 */
	pageFooter?: ComponentChildren;
	/**
	 * Which parts play the route entrance (`ui-route-in`, Decision #775) — the canvas body on any of
	 * the six workspace surfaces, the lane only on the request that arrives on one
	 * (`routeEntranceFor`). Resolved per URL by the layout; default none. Neither plays in `focus` or
	 * `bare` chrome.
	 */
	entrance?: RouteEntrance;
	/** The page body. */
	children: ComponentChildren;
}

/**
 * UserShell — the unified authenticated L-shell (DESIGN_SYSTEM.md Part D, "Desktop/Mobile User").
 * The single composition of `AppShell` (glass header layers + opaque global sidebar, region seams as
 * hairlines) → optional `MiddleNav` lane → `PageCanvas`, shared verbatim by the `(dashboard)` layout
 * and the authenticated branch of the `(public)` layout so Home & Explore render inside the same
 * shell when signed in — zero layout duplication.
 *
 * Header flow is left→right (Part D.1): the brand mark, the integrated {@link NavSearchBar} (the
 * same modular scope-selector + typewriter search the guest header uses) on the bar's midline, and
 * a **Right block** — {@link HeaderTray} — with Create · Notifications · Basket · Profile. The drawers
 * those open, and the poller their dots move on, are {@link ShellHost}'s: mounted once beside the frame,
 * so they run at every width whatever the tray draws.
 *
 * Tablet (768–1023px, Part D.3): the rail is always its icon column and the lane its 56px rail, which
 * opens over the page as a drawer, so the page has the rest of the width.
 *
 * Mobile viewport isolation (Part D.3): the desktop mechanics — global sidebar, middle-nav lane, and
 * nested-frame chrome — are stripped by CSS at ≤ --bp-md, leaving only the glass mobile header, a
 * full-width native-scrolling body, and the fixed bottom bar ({@link MobileNav}). The bar carries four
 * places and a Menu sheet holding the rest; the header's profile avatar (in {@link HeaderTray}) opens
 * the account side sheet. The header itself has two modes there, resolved per page
 * ({@link UserShellProps.phoneHeader}): a top-level page's title beside the global controls, or a
 * drill-down page's way back, name and own actions. The bottom bar leaves where the page needs the foot
 * of the screen; wherever it stays, the header scrolls away on the way down and returns on the way up.
 */
export function UserShell(
	{
		path,
		context = PERSONAL_MEMBER_CONTEXT,
		showSearch = true,
		protectedRoute = false,
		lane,
		laneOptions,
		laneWidth = null,
		identity = null,
		phoneHeader,
		middleNavHeader,
		middleNavFooter,
		middleNavPanel,
		middleNavPanelDock,
		chrome = "full",
		focusTrail,
		pageFooter,
		entrance = NO_ENTRANCE,
		children,
	}: UserShellProps,
): JSX.Element {
	// `bare` (a framed page — the catalogue's buyer simulation) withholds everything `focus` does, and
	// the bands and the top bar with it: the page is the whole frame.
	const bare = chrome === "bare";
	const focus = chrome === "focus" || bare;
	const canvas = (
		<PageCanvas footer={focus ? null : pageFooter} entrance={!focus && entrance.canvas}>
			{children}
		</PageCanvas>
	);
	// In focus mode every navigational exit is withheld, so the lane is not constructed at all — but
	// the middle-nav FRAME still renders whenever a band was registered, so a focus route that does
	// register one keeps it spanning the canvas with no lane beside it. The frame's grid is
	// `auto minmax(0, 1fr)`, so an absent lane resolves column 1 to 0px and the bands simply start at
	// the frame's inline edge (measured: `0px 1265px`, header flush at x=0, zero overflow).
	const activeLane = focus ? undefined : lane;
	const activePanel = focus ? undefined : middleNavPanel;
	const framed = !bare && (activeLane || middleNavHeader || middleNavFooter);
	const { header, switcher } = phoneHeader ?? { header: topPhoneHeader(path), switcher: undefined };
	// Home and every page with no section of its own wear the brand mark, which is `brand` already.
	const phoneLead = header.mode === "top" && header.title === null
		? undefined
		: <PhoneHeaderLead header={header} switcher={switcher} />;
	const bottomBar = !focus && header.bottomBar;
	return (
		<>
			<AppShell
				persona="user"
				chrome={chrome}
				brand={<BrandMark />}
				phone={{ mode: header.mode, lead: phoneLead, scrollAway: bottomBar }}
				bottomBar={bottomBar}
				search={focus ? focusTrail : showSearch ? <NavSearchBar /> : undefined}
				utilityBar={focus ? null : (
					<HeaderTray
						path={path}
						context={context}
						protectedRoute={protectedRoute}
						identity={identity}
					/>
				)}
				sidebar={focus ? undefined : <ShellSidebar path={path} context={context} />}
			>
				{framed
					? (
						<MiddleNav
							lane={activeLane
								? (
									<>
										<MiddleNavSplitter serverWidth={laneWidth} {...laneOptions}>
											{activeLane}
										</MiddleNavSplitter>
										{/* A tablet's lane is its rail, and a fold's is open, from the first paint. */}
										<script dangerouslySetInnerHTML={{ __html: LANE_PREPAINT_SCRIPT }} />
									</>
								)
								: undefined}
							header={middleNavHeader}
							footer={middleNavFooter}
							laneEntrance={!focus && entrance.lane}
							panel={activePanel
								? (
									<MiddleNavPanel
										dock={middleNavPanelDock?.dock}
										open={middleNavPanelDock?.open}
									>
										{activePanel}
									</MiddleNavPanel>
								)
								: undefined}
						>
							{canvas}
						</MiddleNav>
					)
					: canvas}
			</AppShell>
			{framed && middleNavFooter ? <FooterBandBridge /> : null}
			{/* How a foldable is being held, on the shell root (§D.16). */}
			{bare ? null : <FoldableBridge />}
			{
				/* Ergonomic mobile thumb-nav (Part D.3) — fixed, mobile-only (hidden ≥ --bp-md by CSS).
				   Withheld in focus chrome: on mobile it IS the side navigation, so leaving it would
				   reinstate on a phone every exit the mode removes on a desktop. Withheld too where the
				   page's own controls take the foot of the screen (`PhoneHeader.bottomBar`); the shell's
				   `bottomBar={false}` then frees the height every bottom-pinned band clears it by. */
			}
			{bottomBar ? <MobileNav path={path} context={context} /> : null}
			{/* What the chrome needs running at every width: the inbox poller, the two drawers. */}
			{focus ? null : <ShellHost context={context} />}
			{/* The one share modal every Share control on the page opens (share-request bridge). */}
			<ShareHost authed />
			{/* The contextual Settings modal: owns `?settings=` and every gear's `openSettings()` (Decision #150). */}
			<SettingsModalHost context={context} />
			{/* Every create modal, opened over the current page by any create link or `openCreateModal()` (Decision #788). */}
			<CreateHost context={context} />
			{focus ? null : <MilestoneCelebration />}
		</>
	);
}
