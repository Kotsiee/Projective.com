/**
 * The production entry: what the image's CMD and `npm run serve` run (OPS6 step 4, RT11; Decisions
 * #512, #756, #768; documentation/architecture/deployment-runbook.md).
 *
 * `npm run build` writes `apps/web/_fresh/server.js`: `apps/web/server.ts`, one Hono app over `/api`
 * and the pages, which default-exports `{ fetch }`. This module serves that handler on Node.js
 * (`deploy/listen.ts`) with one path answered in front of it: the host's liveness check
 * (`deploy/liveness.ts`), which must touch nothing the app's middleware touches. Every other request
 * reaches the app unchanged.
 *
 * The build's import is static, so a container with no build fails at once instead of on its first
 * request. The file exists only after a build; `scripts/deploy-image.test.ts` pins what this module
 * may import.
 */
import app from "../apps/web/_fresh/server.js";
import { listen } from "./listen.ts";
import { answerLiveness } from "./liveness.ts";

/** The port the image exposes: `HTTP_PORT` in `deploy/digitalocean/app-spec.ts`. */
const PORT = 3000;

listen((request, info) => answerLiveness(request) ?? app.fetch(request, info), PORT);
