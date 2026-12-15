/**
 * The server entry of the page and island layer, built in place of Fresh's when `PAGE_RENDERER=own`
 * (Decision #756 (C)(3), RT9). It does what `main.ts` does under Fresh, in the same order: load the
 * environment, run the boot assertions, then answer every request through the same layers (compression,
 * static files, trailing slashes, the Hono `/api` mount) and the routes tree. The build writes it to
 * `_fresh/server.js`, the path `deploy/server.ts` serves, so deploying does not change.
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
import { honoApiMount } from "@features/http/core/fresh-mount.ts";
import { loadApiApp } from "@features/http/core/hono-app.ts";
import { HONO_API_PREFIXES } from "@features/http/core/api-prefixes.ts";
import { API_MIDDLEWARE_FILES, API_ROUTE_FILES } from "@features/http/core/api-route-files.ts";
import { loadPageApp, type PageFiles } from "@features/http/core/page-app.ts";
import type { Layer } from "@projective/render/render";
import type { ServeInfo } from "@projective/render/context";
import { staticFiles, trailingSlashes } from "@projective/render/middlewares";
import assets from "@projective/render/assets";

// #region Boot

// The same order as `main.ts`: `.env.local` first, so it wins, since a name already set is never
// overwritten. `@std/dotenv`'s loaders call `Deno.*`; this one runs on Deno and on Node.js.
await exportEnvFiles();
assertStripeKeyAllowed();
assertVaultKeyAllowed();
warnIfLinkReputationOff();
reportDataSourcesAtBoot();

// #endregion

// #region Files

/**
 * The routes tree, as Fresh crawls it. `exhaustive` makes Vite's glob enter dot folders, which it
 * otherwise skips: `/(public)/.well-known/` holds a route.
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

/** A Fresh middleware, as the page app runs it: the same `ctx` members, through the facade. */
const layer = (middleware: unknown) => middleware as Layer<State>;

const handler = await loadPageApp({
	files,
	env: { assets: client, basePath: "" },
	use: [
		layer(compression({ development: IS_DEV })),
		layer(staticFiles({ files: new Map(table), outDir: OUT_DIR })),
		layer(trailingSlashes("never")),
		layer(honoApiMount({
			load: () => loadApiApp({ routes: API_ROUTE_FILES, middlewares: API_MIDDLEWARE_FILES }),
			prefixes: HONO_API_PREFIXES,
			development: IS_DEV,
		})),
	],
});

export default {
	fetch(request: Request, info?: ServeInfo): Promise<Response> {
		return handler(request, info);
	},
};

// #endregion
