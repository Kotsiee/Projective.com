/**
 * Projective's server entry (Decision #756 (C)(3)): it loads the environment, runs the boot
 * assertions, then answers every request. The build writes it to `_fresh/server.js`, which
 * `deploy/server.ts` serves on Deno and `deploy/server.node.ts` on Node.js; the dev server loads it
 * through Vite.
 *
 * Every request passes these layers, in this order:
 *   1. compression()        — gzip every eligible answer, built assets included
 *                             (utils/compression.ts; Decision #303 (a), SYSTEM_ARCHITECTURE
 *                             §Transport compression); off in development (IS_DEV)
 *   2. staticFiles()        — serve the client build and `static/`
 *   3. trailingSlashes()    — canonical URLs (no trailing slash)
 *   4. apiMount()           — an `/api` path is served by the Hono layer (features/http/core/,
 *                             Decision #756 (C)(2)) over the route files and their `_middleware.ts`
 *                             chain
 *   5. the routes tree      — file-system routing over ./routes (features/http/core/page-app.ts)
 *
 * Auth guarding is NOT global — it is scoped to `routes/(dashboard)/_middleware.ts` so public
 * routes (marketing, auth, and the [handle] profile namespace) stay reachable without a session.
 * Thin routes / fat services: route handlers only parse + validate + delegate (SYSTEM_ARCHITECTURE
 * §2).
 */

import { fileURLToPath } from "node:url";
import type { State } from "@web/utils/state.ts";
import { compression } from "@web/utils/compression.ts";
import { IS_DEV } from "@web/utils/dev.ts";
import { assertStripeKeyAllowed } from "@server/services/finance/PaymentBackendService.ts";
import { assertVaultKeyAllowed } from "@server/services/integrations/token-vault.ts";
import { warnIfLinkReputationOff } from "@server/services/files/link-reputation.ts";
import { reportDataSourcesAtBoot } from "@projective/backend/core/data-source.ts";
import { exportEnvFiles } from "@projective/backend/core/env.ts";
import { apiMount } from "@features/http/core/api-mount.ts";
import { loadApiApp } from "@features/http/core/hono-app.ts";
import { API_MIDDLEWARE_FILES, API_ROUTE_FILES } from "@features/http/core/api-route-files.ts";
import { loadPageApp, type PageFiles } from "@features/http/core/page-app.ts";
import type { Layer } from "@projective/render/render";
import type { ServeInfo } from "@projective/render/context";
import { staticFiles, trailingSlashes } from "@projective/render/middlewares";
import assets from "@projective/render/assets";

// #region Boot

// Fill the process environment from the workspace's env files before any route or service resolves
// the Environment Variable Contract (packages/backend/core/env.ts); without it the live flags and
// the Supabase configuration silently degrade to their stub paths. `.env.local`, the untracked
// per-machine layer, loads first so it wins, since a name already set is never overwritten: values
// the host injected, as in production, are unaffected.
await exportEnvFiles();
assertStripeKeyAllowed();
assertVaultKeyAllowed();
warnIfLinkReputationOff();
reportDataSourcesAtBoot();

// #endregion

// #region Files

/**
 * The routes tree. `exhaustive` makes Vite's glob enter dot folders, which it otherwise skips:
 * `/(public)/.well-known/` holds a route.
 */
const files: PageFiles = {
	routes: import.meta.glob([
		"/routes/**/*.{ts,tsx,js,jsx}",
		"!/routes/**/*.test.*",
		"!/routes/**/*_test.*",
	], {
		exhaustive: true,
	}),
	middlewares: import.meta.glob("/routes/**/_middleware.{ts,tsx,js,jsx}", { exhaustive: true }),
	layouts: import.meta.glob("/routes/**/_layout.{ts,tsx,js,jsx}", { exhaustive: true }),
	apps: import.meta.glob("/routes/_app.{ts,tsx,js,jsx}"),
	errors: import.meta.glob("/routes/**/_error.{ts,tsx,js,jsx}", { exhaustive: true }),
};

/** The build's output directory: this module is written to `_fresh/server/server-entry.js`. */
const OUT_DIR = fileURLToPath(new URL("../", import.meta.url));

const { staticFiles: table, ...client } = assets;

// #endregion

// #region App

/** One of the app's middlewares, as the page app runs it. */
const layer = (middleware: unknown) => middleware as Layer<State>;

const handler = await loadPageApp({
	files,
	env: { assets: client, basePath: "" },
	use: [
		layer(compression({ development: IS_DEV })),
		layer(staticFiles({ files: new Map(table), outDir: OUT_DIR })),
		layer(trailingSlashes("never")),
		layer(apiMount({
			load: () => loadApiApp({ routes: API_ROUTE_FILES, middlewares: API_MIDDLEWARE_FILES }),
		})),
	],
});

export default {
	fetch(request: Request, info?: ServeInfo): Promise<Response> {
		return handler(request, info);
	},
};

// #endregion
