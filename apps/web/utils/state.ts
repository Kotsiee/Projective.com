import { createDefine } from "@projective/render";
import type { UserContext } from "@projective/types/auth";
import type { FxRateTable } from "@projective/types/finance";
import type { ProfileEditModel, ProfileView } from "@projective/types/profile";
import type { DiscoveryRanking, DiscoveryRankingReason } from "@projective/types/explore";
import type { A11yOverlays } from "@web/utils/a11y-context.ts";
import type { CurrencySource } from "@web/utils/currency-resolution.ts";
import type { PageMeta } from "@features/marketing/core/seo.ts";
import type { PricingBand } from "@features/pricing/core/pricing-view.ts";
import type { WalletLaneSeed } from "@features/wallet/core/wallet-ssr.ts";
import type {
	ProjectAccess,
	ProjectNavActivity,
	ProjectStatus,
	ProjectWorkspace,
} from "@projective/types/projects";

/**
 * Request-scoped state shared across middleware, handlers, and pages.
 *
 * Kept intentionally small for the skeleton. Auth/session fields are populated by
 * `routes/(dashboard)/_middleware.ts` once real Supabase JWT verification is wired in.
 */
export interface State {
	/** Page <title>, set per-route or by a layout. */
	title?: string;
	/** Meta description for public/SEO routes. */
	description?: string;
	/**
	 * The full `<head>` facts of a public page — canonical URL, robots, Open Graph — built by
	 * `pageMeta()` and set with `applyPageMeta()` (`@features/marketing/core/seo.ts`), which also sets
	 * `title` / `description`. The root `_app` renders it; absent, only the title and description render.
	 */
	meta?: PageMeta;
	/** Whether the current request is authenticated (set by the dashboard guard). */
	isAuthenticated?: boolean;
	/**
	 * The session access token for THIS request. Normally the value of the `sb-access-token` cookie;
	 * when the dashboard guard silently renews an expired session from the refresh token, it is the
	 * freshly-minted token (the request cookie is stale until the response's `Set-Cookie` lands). Live
	 * reads should use this rather than re-reading the cookie so a just-refreshed request is scoped to
	 * the new token.
	 */
	accessToken?: string;
	/**
	 * The hydrated, chrome-only user context — resolved site-wide by `routes/_middleware.ts` from the
	 * session JWT so SSR can paint the correct shell + skeletons in the first byte (User Context
	 * Hydration). Read-only visual guide: RLS + the `(dashboard)` guard remain the real gates.
	 */
	userContext?: UserContext;
	/**
	 * The resolved money-presentation context — the currency + locale every figure is formatted in,
	 * plus the FX rate table needed to re-project one. Set site-wide by `routes/_middleware.ts`.
	 *
	 * It ships into SSR (and into the document's pre-paint attributes in `_app.tsx`) so the very first
	 * byte already carries the viewer's own currency: a price that paints in GBP and corrects itself
	 * to EUR after hydration is a worse experience than one that takes a moment to arrive, and on a
	 * money surface it is actively alarming.
	 *
	 * Presentation only. Nothing derived from this changes a stored amount or a settlement.
	 */
	currency?: {
		displayCurrency: string;
		locale: string;
		table: FxRateTable;
		/** Which step of the GBP-first order answered the currency (`utils/currency-resolution.ts`). */
		source: CurrencySource;
	};
	/**
	 * The viewer's accessibility overlays (contrast · font · colour vision · motion), read from the
	 * `pj.a11y` cookie by `routes/_middleware.ts` so `_app.tsx` can write them onto `<html>` before the
	 * first paint (`utils/a11y-context.ts`, Decision #150). Presentation only.
	 */
	a11y?: A11yOverlays;
	/**
	 * Screen sharing mode (Decision #297): `true` only when the `pj.screen_share` cookie is exactly
	 * `1`. Set by `routes/_middleware.ts` via `utils/screen-share-context.ts`; no group middleware may
	 * overwrite it. Presentation only — services and `/api/*` routes never read it.
	 */
	screenShare?: boolean;
	/**
	 * The shared middle-nav lane width the viewer last left (px), from the `pj.lane_w` cookie — set by
	 * `routes/_middleware.ts` via `utils/lane-width-context.ts` so `_app.tsx` and the shell paint
	 * `--shell-lane-w` in the first byte. `null` when the cookie is absent or malformed (the pre-paint
	 * script then restores the width from `localStorage`). Presentation only.
	 */
	laneWidth?: number | null;
	/** Active persona/profile handle, when resolved. */
	handle?: string;
	/**
	 * The resolved public profile for a `/[handle]` request — set by `routes/[handle]/_middleware.ts`
	 * from the fat `ProfileBackendService` so the shared layout (shell · action lane · sticky header ·
	 * meta rail) and every tab sub-route read one projection. `null` for a reserved/unresolved handle.
	 */
	profile?: ProfileView | null;
	/**
	 * Why `profile` is `null`: `404` for a handle that names nothing the viewer may see, `503` when the
	 * profile could not be read at all — the page then says the database is unavailable rather than
	 * claiming the profile does not exist.
	 */
	profileStatus?: 200 | 404 | 503;
	/**
	 * The owner's stored edit model for a `/[handle]` page they own (Decision #439) — read once by the
	 * namespace middleware so the layout's blocks and the routed section edit one model. `null` for a
	 * visitor, an unreadable model, and the item viewer and calendar leaves, which edit nothing.
	 */
	profileEdit?: ProfileEditModel | null;
	/**
	 * How the viewer stands toward the engagement a `/projects/[slug]/*` request addresses — resolved
	 * ONCE by `routes/(dashboard)/projects/[projectSlug]/_middleware.ts` (Decision #144) so the page,
	 * the header band and the footer band answer from one value rather than three reads that a dev
	 * simulation could make disagree. Absent on every other route.
	 */
	projectAccess?: {
		/** The routed slug this answer is for — a guard against reading it for another engagement. */
		slug: string;
		title: string;
		access: ProjectAccess;
		status: ProjectStatus;
		/**
		 * The configuring side (`viewerCanConfigure`) — may open `/details` and `/preview`. Review
		 * authority, except on a service, whose seller alone configures it (Decision #427).
		 */
		canConfigure: boolean;
		/**
		 * Whether the server says the viewer may complete the engagement now (`viewerCanComplete`, EX1,
		 * Decision #546). A simulated access other than the owner's withholds it.
		 */
		canComplete: boolean;
		/** Whether the engagement runs on a freelancer's service (`kind === "service"`). */
		service: boolean;
		/** Whether the engagement has its discussion room (`discussionOf`), so a band may link it. */
		discussion: boolean;
		/**
		 * A personal management project (Decision #192): the workspace hides every member, hiring and
		 * money control, and the database refuses them regardless.
		 */
		personal: boolean;
		/** Whether a development-only landing simulation changed either value. */
		simulated: boolean;
	};
	/**
	 * The Overview read the `/projects/[slug]` handler composed, kept for the footer band's rig so the
	 * layout does not compose the same four reads a second time. Absent on every other route.
	 */
	projectWorkspace?: ProjectWorkspace;
	/**
	 * The viewer's lane activity for the engagement a `/projects/[slug]/*` request addresses, read once
	 * so the Overview's arrival highlight and the lane's marks answer from the same instant.
	 */
	projectNavActivity?: { slug: string; activity: ProjectNavActivity };
	/**
	 * What a `/wallet*` page's handler read for the lane beside it (`resolveWalletHome`), so the layout's
	 * lane paints the same wallet without resolving its context again (Decision #341, ruling E1 Q13).
	 * Absent on every other route.
	 */
	walletLane?: WalletLaneSeed;
	/**
	 * How an `/api/explore/*` handler ordered its discovery content (Decision #179), for
	 * `routes/api/explore/_middleware.ts` to report in development. Absent = heuristic.
	 */
	discoveryRanking?: DiscoveryRanking;
	/** Why that handler's search ranked heuristically when it could have ranked semantically (SR2). */
	discoveryRankingReason?: DiscoveryRankingReason;
	/**
	 * `/pricing`'s band facts, resolved by its handler for the `(public)` layout's `pricingHeaderFor`
	 * (SBP S6). Absent on every other route, and on `/pricing` when the catalogue could not be read.
	 */
	pricingBand?: PricingBand;
}

/** The typed `define` helper (`define.page` · `define.handlers` · `define.middleware`). */
export const define = createDefine<State>();
