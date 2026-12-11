/**
 * The production entry: what `deno task serve` and the image's CMD run (OPS6 step 4; Decision #512;
 * documentation/architecture/DEPLOYMENT_RUNBOOK.md).
 *
 * `deno task build` writes `apps/web/_fresh/server.js`, which default-exports `{ fetch }`. This module
 * re-exports that handler with one path answered in front of it: the host's liveness check
 * (`deploy/liveness.ts`), which must touch nothing the app's middleware touches. Every other request
 * reaches the app unchanged.
 *
 * The import is static, so `deno serve` loads the same module graph it loads when it serves
 * `_fresh/server.js` directly. It exists only after a build: `deno task check` does not type-check
 * this file, and `scripts/deploy-image.test.ts` pins what it may import.
 */
import app from "../apps/web/_fresh/server.js";
import { answerLiveness } from "./liveness.ts";

const fresh = app as Deno.ServeDefaultExport;

export default {
	fetch(request, info) {
		return answerLiveness(request) ?? fresh.fetch(request, info);
	},
} satisfies Deno.ServeDefaultExport;
