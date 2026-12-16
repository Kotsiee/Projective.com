/**
 * data-where — `deno task data:where`, or `npm run data:where` on Node.js: prints where each
 * domain's data comes from (`describeDataSources()`, `packages/backend/core/data-source.ts`).
 *
 * Answers "am I on the database or on fixtures right now?" without starting the app. It loads
 * `.env.local` then `.env` the way `apps/web/server.ts` does (neither overwrites a variable already set),
 * so it reports what the server would actually resolve rather than what one file says in isolation.
 *
 * Node.js enforces no `--allow-*` flag; the deno task's grant is its whole reach: it reads the two
 * env files, the environment and its own modules, and writes, connects and runs nothing.
 */
import { describeDataSources } from "@projective/backend/core/data-source.ts";
import { isEntryPoint, load } from "./script-runtime.ts";

// #region Run
if (isEntryPoint(import.meta)) {
	await load({ envPath: ".env.local", export: true });
	await load({ export: true });
	console.log(describeDataSources());
}
// #endregion
