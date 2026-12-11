import { App, staticFiles, trailingSlashes } from "fresh";
import { load } from "@std/dotenv";
import type { State } from "@web/utils/state.ts";
import { compression } from "@web/utils/compression.ts";
import { IS_DEV } from "@web/utils/dev.ts";
import { assertStripeKeyAllowed } from "@server/services/finance/PaymentBackendService.ts";
import { assertVaultKeyAllowed } from "@server/services/integrations/token-vault.ts";
import { warnIfLinkReputationOff } from "@server/services/files/link-reputation.ts";
import { reportDataSourcesAtBoot } from "@projective/backend/core/data-source.ts";

// Populate Deno.env from the workspace `.env` before any route/service resolves the Environment
// Variable Contract (packages/backend/core/env.ts). Without this the server only sees vars already
// exported in the launching shell, so the live flags + Supabase config silently degrade to their
// stub paths. `export: true` never overwrites vars the platform already injected, so production —
// where real values arrive via the environment, not a file — is unaffected. (`examplePath` was
// dropped from `LoadOptions` in @std/dotenv 0.221; the strict `.env.example` check it disabled no
// longer exists, so passing it is now a type error rather than a no-op.)
// `.env.local` is the untracked per-machine layer (`PORT`, `APP_URL`); it loads first so it wins, since
// `export: true` never overwrites. A missing file loads as `{}`.
await load({ envPath: ".env.local", export: true });
await load({ export: true });
assertStripeKeyAllowed();
assertVaultKeyAllowed();
warnIfLinkReputationOff();
reportDataSourcesAtBoot();

/**
 * Projective server entry (Fresh 2.x + Vite).
 *
 * Global middleware order:
 *   1. compression()        — gzip every eligible answer, built assets included (utils/compression.ts;
 *                             Decision #303 (a), SYSTEM_ARCHITECTURE §Transport compression); off
 *                             under `deno task dev` (IS_DEV), where Vite rewrites the HTML
 *   2. staticFiles()        — serve /static assets
 *   3. trailingSlashes()    — canonical URLs (no trailing slash)
 *   4. fsRoutes()           — file-system routing over ./routes
 *
 * Auth guarding is NOT global — it is scoped to `routes/(dashboard)/_middleware.ts` so public
 * routes (marketing, auth, and the [handle] profile namespace) stay reachable without a session.
 * Thin routes / fat services: route handlers only parse + validate + delegate (SYSTEM_ARCHITECTURE §2).
 */
export const app = new App<State>()
	.use(compression({ development: IS_DEV }))
	.use(staticFiles())
	.use(trailingSlashes("never"))
	.fsRoutes();
