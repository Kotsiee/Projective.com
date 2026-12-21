import { define } from "@web/utils/state.ts";
import { buildScheme, schemeToCss } from "@projective/ui/system";
import { CurrencyContext } from "@projective/ui/display/money";
import DesignSystemRoot from "@web/features/theme/islands/DesignSystemRoot.island.tsx";
import CurrencyBridge from "@web/features/shell/islands/CurrencyBridge.island.tsx";
import ServiceWorkerBridge from "@web/features/shell/islands/ServiceWorkerBridge.island.tsx";
import ImageFallbackBridge from "@web/features/shell/islands/ImageFallbackBridge.island.tsx";
import OfflineBridge from "@web/features/shell/islands/OfflineBridge.island.tsx";
import DownloadRiskBridge from "@web/features/shell/islands/DownloadRiskBridge.island.tsx";
import WebVitalsBridge from "@web/features/shell/islands/WebVitalsBridge.island.tsx";
import NavigationProgressBridge from "@web/features/shell/islands/NavigationProgressBridge.island.tsx";
import { NAV_PROGRESS_PREPAINT_SCRIPT } from "@web/features/shell/core/navigation-progress.ts";
import { NAV_SECTIONS_PREPAINT_SCRIPT } from "@web/features/shell/core/nav-sections.ts";
import ExploreHistoryTracker from "@web/features/explore/islands/ExploreHistoryTracker.island.tsx";
import { DevMount } from "@web/features/devtools/components/DevMount.tsx";
import { a11yRootAttributes, DEFAULT_A11Y } from "@web/utils/a11y-context.ts";
import { PageMetaTags } from "@web/features/marketing/components/PageMetaTags.tsx";
import { ScreenShareContext } from "@projective/ui/utils/screen-share";
import ScreenShareBridge from "@web/features/shell/islands/ScreenShareBridge.island.tsx";
import {
	SCREEN_SHARE_PREPAINT_SCRIPT,
	screenShareRootAttributes,
} from "@web/utils/screen-share-context.ts";
import { LANE_WIDTH_PREPAINT_SCRIPT, laneWidthRootStyle } from "@web/utils/lane-width-context.ts";
import { cacheScopeOf } from "@web/utils/query-cache.ts";

// Precompute the default light + dark token rules once (SSR). Injected as a <style> so the very
// first paint is correctly themed for either mode with no flash; the DesignSystemRoot island then
// takes over any runtime change. (DESIGN_SYSTEM.md §A.2/§B.5)
const SEED = "#288690";

/**
 * The four schemes, not two.
 *
 * The high-contrast overlay was previously UNREACHABLE, which is a stronger version of the bug than
 * "it barely changes anything". Only the two normal-contrast schemes were emitted here, so
 * `data-contrast="high"` had no rule to match; the widened tones existed solely if the client re-ran
 * `applyConfig` with `highContrast: true` — and nothing ever set that flag, since `dsConfig` defaults
 * it to `false`, nothing persists it, and no control or media query flips it. §A.5's promise of
 * "≥7:1 (AAA) text" could not fire for any user.
 *
 * Emitting all four as static rules fixes both halves at once: the attribute now has something to
 * match for the in-app toggle, AND the `prefers-contrast: more` block below honours the reader's OS
 * setting with zero JavaScript and no flash — the same first-paint discipline `data-theme` already
 * gets. The attribute is written last, so an explicit in-app choice still overrides the OS.
 */
const TOKENS_CSS = [
	schemeToCss(buildScheme({ seed: SEED, dark: false }), ":root"),
	schemeToCss(buildScheme({ seed: SEED, dark: true }), ':root[data-theme="dark"]'),
	// OS-level preference — applies to anyone who has asked their system for more contrast.
	`@media (prefers-contrast: more){`,
	schemeToCss(
		buildScheme({ seed: SEED, dark: false, highContrast: true }),
		':root:not([data-contrast="normal"])',
	),
	schemeToCss(
		buildScheme({ seed: SEED, dark: true, highContrast: true }),
		':root[data-theme="dark"]:not([data-contrast="normal"])',
	),
	`}`,
	// Explicit in-app choice — last, so it wins over the media query in both directions.
	schemeToCss(
		buildScheme({ seed: SEED, dark: false, highContrast: true }),
		':root[data-contrast="high"]',
	),
	schemeToCss(
		buildScheme({ seed: SEED, dark: true, highContrast: true }),
		':root[data-theme="dark"][data-contrast="high"]',
	),
].join("\n");

/**
 * Serialise a value for embedding inside a `<script>` block.
 *
 * `JSON.stringify` alone is not enough: an HTML parser terminates a script element at the literal
 * `</` sequence regardless of JSON quoting, so a string containing `</script>` would break out of the
 * block. The `provider` field on a rate table comes from the database, which makes this reachable in
 * principle rather than only in theory. Escaping `<` as `<` is JSON-legal and parses back to the
 * identical string.
 */
function jsonForScript(value: unknown): string {
	return JSON.stringify(value).replace(/</g, "\\u003c");
}

/**
 * Root document shell. Renders the <html> skeleton, injects the SSR token stylesheet, sets the
 * pre-paint theme (avoids flash), and mounts the DesignSystemProvider (via DesignSystemRoot). The
 * page's group `_layout` provides the navigation shell (AppShell → MiddleNav → PageCanvas).
 */
export default define.page(function App({ Component, state }) {
	// The money-presentation context, resolved site-wide by the global middleware. Written onto the
	// <html> element and into an inert JSON script so `@projective/ui/display`'s currency store can
	// seed itself from the DOM the instant any money-bearing island hydrates — the same pre-paint
	// discipline `data-theme` gets above, for the same reason. `state.currency` is always set in a
	// real request; the fallbacks only cover a render outside the middleware (tests, error pages).
	const currency = state.currency;
	// The accessibility overlays the viewer saved (the `pj.a11y` cookie, Decision #150) — written onto
	// <html> here so high contrast, OpenDyslexic, a CVD shift or reduced motion are in force for the
	// very first paint. Only overlays that are ON become attributes; the OS media queries cover the rest.
	const a11y = a11yRootAttributes(state.a11y ?? DEFAULT_A11Y, currency?.locale);
	const screenShare = state.screenShare === true;
	return (
		<html
			lang="en"
			data-currency={currency?.displayCurrency ?? "GBP"}
			data-currency-locale={currency?.locale ?? "en-GB"}
			{...a11y}
			{...screenShareRootAttributes(screenShare)}
			// The shared lane width from the `pj.lane_w` cookie, so the lane, the frame seam and
			// everything else that reads `--shell-lane-w` agree from the first byte. Absent when the
			// server does not know it; the pre-paint restorer below writes the same property.
			style={laneWidthRootStyle(state.laneWidth)}
			// The client cache's partition (user + acting context, hashed; `guest` signed out). A page
			// rendered for another scope purges the tab's cached answers before reading any
			// (`utils/query-cache.ts`).
			data-cache-scope={cacheScopeOf(state.isAuthenticated ? state.userContext : null)}
		>
			<head>
				<meta charset="utf-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1.0" />
				<title>{state.title ?? "Projective"}</title>
				{
					/* Brand mark. The SVG is self-contained (it carries the brand background and a literal
					   white glyph) because a favicon renders outside the document and can inherit neither
					   `currentColor` nor a token — unlike the inline `@web/components/Logo.tsx` used in the
					   page, which does. The raster set is generated FROM logo.svg (favicon.ico 16/32/48,
					   favicon-16/32.png, apple-touch-icon.png 180 full-bleed, icon-192/512.png) — the
					   SVG wins wherever it is supported (`sizes="any"`), the PNGs serve engines and
					   surfaces that will not rasterise an SVG icon, and the ICO answers the legacy
					   `/favicon.ico` probe. */
				}
				<link rel="icon" href="/logo.svg" type="image/svg+xml" sizes="any" />
				<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32" />
				<link rel="icon" href="/favicon-16.png" type="image/png" sizes="16x16" />
				<link rel="icon" href="/favicon.ico" sizes="48x48" />
				<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
				{
					/* The web app manifest (COMMS NT4): iOS delivers Web Push only to an app added to the
					   Home Screen with one, and it names the icons and colours an installed app uses. */
				}
				<link rel="manifest" href="/manifest.webmanifest" />
				{state.description ? <meta name="description" content={state.description} /> : null}
				{
					/* A public page's canonical URL, robots and Open Graph block (`applyPageMeta`). */
				}
				{state.meta ? <PageMetaTags meta={state.meta} /> : null}
				<style id="ds-tokens" dangerouslySetInnerHTML={{ __html: TOKENS_CSS }} />
				<script
					// Set data-theme before first paint (DESIGN_SYSTEM.md §A.5/§B.5).
					dangerouslySetInnerHTML={{
						__html:
							`(()=>{try{const t=localStorage.getItem("theme")||(matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=t;}catch(_){/* noop */}})();`,
					}}
				/>
				<script
					// Restore the accessibility overlays before first paint on a device whose `pj.a11y` cookie
					// is gone but whose localStorage copy survived — and re-write the cookie so the next
					// request paints server-side again. When the cookie exists the server already rendered
					// it, so this does nothing. Literal key MUST match LocalKeys.A11Y_PREFERENCES
					// ("pj.local.a11y"); the cookie format MUST match utils/a11y-context.ts serializeA11y.
					dangerouslySetInnerHTML={{
						__html:
							`(()=>{try{if(document.cookie.indexOf("pj.a11y=")>=0)return;const p=JSON.parse(localStorage.getItem("pj.local.a11y")||"null");if(!p)return;const d=document.documentElement.dataset,ok=(v,a)=>a.indexOf(v)>=0;const c=ok(p.contrast,["standard","high"])?p.contrast:"standard",f=ok(p.font,["sans","dyslexic"])?p.font:"sans",v=ok(p.cvd,["none","protan","deutan","tritan"])?p.cvd:"none",m=ok(p.motion,["standard","reduced"])?p.motion:"standard";if(c==="high")d.contrast="high";if(f==="dyslexic")d.font="dyslexic";if(v!=="none")d.cvd=v;const r=ok(p.dir,["ltr","rtl","auto"])?p.dir:"auto";if(m==="reduced")d.motion="reduced";if(r!=="auto")document.documentElement.dir=r;document.cookie="pj.a11y=contrast-"+c+"_font-"+f+"_cvd-"+v+"_motion-"+m+"_dir-"+r+"; path=/; max-age=31536000; samesite=lax";}catch(_){/* noop */}})();`,
					}}
				/>
				<script dangerouslySetInnerHTML={{ __html: SCREEN_SHARE_PREPAINT_SCRIPT }} />
				{
					/* Finish the top progress line the previous page left trickling: a full-page navigation
					   unloads the page whose bar was moving, so the snap to 100% happens here, from the
					   step it reached, before first paint and before anything hydrates. */
				}
				<script dangerouslySetInnerHTML={{ __html: NAV_PROGRESS_PREPAINT_SCRIPT }} />
				<script
					// Set data-sidebar before first paint so the global rail renders at the cached width with
					// no flash-of-wrong-state (the ShellSidebar island re-syncs after hydration). The default
					// is the slim collapsed rail. Literal key MUST match LocalKeys.SIDEBAR_COLLAPSED in
					// apps/web/utils/storage-keys.ts ("pj.local.shell.sidebarCollapsed").
					dangerouslySetInnerHTML={{
						__html:
							`(()=>{try{const c=localStorage.getItem("pj.local.shell.sidebarCollapsed");document.documentElement.dataset.sidebar=c==="0"?"expanded":"collapsed";}catch(_){/* noop */}})();`,
					}}
				/>
				{
					/* Draw the rail's sub-menus as this device left them, holding the lines each last drew
					   (LocalKeys.SIDEBAR_SECTIONS), so nothing below one moves when its rows arrive. */
				}
				<script dangerouslySetInnerHTML={{ __html: NAV_SECTIONS_PREPAINT_SCRIPT }} />
				{
					/* Paint the shared middle-nav lane width before first paint: `--shell-lane-w` on
					   `:root` from `localStorage` (LocalKeys.MIDDLE_LANE_WIDTH), and re-write the
					   `pj.lane_w` cookie when it is missing or stale so the next response is server-painted.
					   A no-op over a server paint of the same value. `utils/lane-width-context.ts`. */
				}
				<script dangerouslySetInnerHTML={{ __html: LANE_WIDTH_PREPAINT_SCRIPT }} />
				<script
					dangerouslySetInnerHTML={{
						// Set data-guest-nav before first paint so the GUEST floating side-nav renders at the
						// cached width with no flash-of-wrong-width (GuestAside re-syncs after hydration). The
						// default is expanded. Literal key MUST match LocalKeys.GUEST_NAV_COLLAPSED in
						// apps/web/utils/storage-keys.ts ("pj.local.shell.guestNavCollapsed").
						__html:
							`(()=>{try{const c=localStorage.getItem("pj.local.shell.guestNavCollapsed");document.documentElement.dataset.guestNav=c==="1"?"collapsed":"expanded";}catch(_){/* noop */}})();`,
					}}
				/>
				<script
					dangerouslySetInnerHTML={{
						// Set data-explore-filters before first paint so a reader who hid the Explore filter
						// sidebar does not watch it paint and slide away. Literal key MUST match
						// LocalKeys.EXPLORE_FILTERS_HIDDEN ("pj.local.explore.filtersHidden").
						__html:
							`(()=>{try{const c=localStorage.getItem("pj.local.explore.filtersHidden");document.documentElement.dataset.exploreFilters=c==="1"?"hidden":"shown";}catch(_){/* noop */}})();`,
					}}
				/>
				<script
					dangerouslySetInnerHTML={{
						// Reserve the offline Ribbon's room before first paint when the page is opened while
						// already offline (a shell-cached document), so the footer band and the page tail do
						// not shift up under the reader when the OfflineBridge island hydrates and opens the
						// strip. The island owns the attribute from then on; this only pre-paints it. The
						// `false` direction alone is trusted, exactly as `utils/network.ts` treats it.
						__html:
							`(()=>{try{if(navigator.onLine===false)document.documentElement.dataset.ribbon="open";}catch(_){/* noop */}})();`,
					}}
				/>
				{currency
					? (
						<script
							id="pj-fx-rates"
							type="application/json"
							// `type="application/json"` is inert — the browser never executes it — so the rate
							// table travels as DATA rather than as a global the page could be tricked into
							// running. It is public reference data (see `/api/finance/fx`), so nothing here is
							// sensitive; the reason it is embedded rather than fetched is latency: a figure
							// must be able to re-project the instant the viewer switches currency, and a
							// round-trip at that moment is exactly when it would be felt.
							dangerouslySetInnerHTML={{ __html: jsonForScript(currency.table) }}
						/>
					)
					: null}
			</head>
			<body>
				{
					/* The top navigation progress line (DESIGN_SYSTEM §C.1 feedback): starts on every
				    same-origin page load after a 120ms grace, and is the one line any island drives with
				    `topLoader.track(…)`. First in the body so the arrival sweep above has its element at
				    first paint. Invisible and `aria-hidden` while idle. */
				}
				<NavigationProgressBridge />
				{
					/* Money presentation: seeds the shared currency store from SSR and re-projects every
				    server-rendered figure when the viewer switches currency. Renders nothing. Mounted here
				    (not in the authed shell) so guest surfaces with prices on them stay in sync too. */
				}
				<CurrencyBridge
					displayCurrency={currency?.displayCurrency ?? "GBP"}
					locale={currency?.locale ?? "en-GB"}
					table={currency?.table ?? null}
					source={currency?.source ?? "default"}
				/>
				<ScreenShareBridge />
				{
					/* The shell cache behind offline editing. Renders nothing; registers `/sw.js` in
				    production and unregisters any leftover worker in development. Mounted globally
				    because the cache belongs to the ORIGIN — registering it from the surface that
				    needs it would only ever help somebody who had already been there online. */
				}
				<ServiceWorkerBridge />
				{
					/* The progressive-image pipeline: settles every picture on the page to itself, its
				    BlurHash, or a neutral fallback. Renders nothing. Mounted globally for the same reason
				    the currency bridge is — a guest's card thumbnails need it as much as an owner's. */
				}
				<ImageFallbackBridge />
				{
					/* Connectivity: keeps the shared `isOnline` signal in step, installs the navigation + write
				    guards, and hosts the offline Ribbon, the interstitial and the refused-write notice.
				    Renders nothing while online. Global for the same reason the service worker is — a
				    dropped connection is a property of the session, not of a route. */
				}
				<OfflineBridge />
				{
					/* Risky downloads (Decision #662): asks before a password-protected file, a document with
				    macros or a type that runs code downloads, from any surface. Renders nothing until one
				    asks; the dialog itself loads then. */
				}
				<DownloadRiskBridge />
				{
					/* Core Web Vitals (CLS, LCP, INP) for every page, reported once when the page is first
				    hidden — beaconed to `/api/logs/vitals` in production, written to the log inspector in
				    development. Renders nothing. */
				}
				<WebVitalsBridge />
				{
					/* The Explore tree's visit stack — what the contextual Back control on a profile or a
				    listing walks. Records every page (an excursion outside the tree marks the chain as
				    broken), so it is global for the same reason the bridges above are: the page that
				    most needs remembering — a filtered `/explore` — renders no Back control itself. */
				}
				<ExploreHistoryTracker />
				{
					/* The per-request currency for SERVER-rendered money. Context, not the module-level
				    signal store: a server process renders many viewers concurrently, and a shared signal
				    would let one request's currency change what another is midway through rendering.
				    Islands read the store instead (context does not cross a hydration root), which is
				    what makes a switch instant — see `@projective/ui/display` `CurrencyContext`. */
				}
				<CurrencyContext.Provider
					value={{
						displayCurrency: currency?.displayCurrency ?? "GBP",
						locale: currency?.locale ?? "en-GB",
						table: currency?.table ?? null,
					}}
				>
					<ScreenShareContext.Provider value={{ active: screenShare }}>
						<DesignSystemRoot>
							<Component />
						</DesignSystemRoot>
					</ScreenShareContext.Provider>
				</CurrencyContext.Provider>
				{
					/* DEV-ONLY developer tools (speed dial + context switcher + log inspector). Renders null
				    in production and is excluded from the production island manifest — see DevMount. */
				}
				<DevMount context={state.userContext} />
			</body>
		</html>
	);
});
