/**
 * The production entry on Node.js: what the Node image's CMD runs (`Dockerfile.node`; RT11 step 1,
 * Decision #756; documentation/architecture/DEPLOYMENT_RUNBOOK.md). `deploy/server.ts` stays the Deno
 * image's entry until the runtime cutover (RT11 step 4).
 *
 * `PAGE_RENDERER=own deno task build` writes `apps/web/_fresh/server.js`: `apps/web/server.ts`, one
 * Hono app over `/api` and the pages, which default-exports `{ fetch }`. This module serves that
 * handler on `@hono/node-server`, with the one path `deploy/server.ts` answers in front of it: the
 * host's liveness check (`deploy/liveness.ts`), which touches nothing the app's middleware touches.
 * Every other request reaches the app unchanged, with the connection info `deno serve` hands a
 * handler, so a route reads `ctx.info.remoteAddr` the same on either runtime.
 *
 * Three choices keep it equal to `deno serve`:
 * - It listens on `0.0.0.0`, as `deno serve` does, not Node's dual-stack `::`, so an IPv4 peer reads
 *   `10.0.0.5`, never `::ffff:10.0.0.5`, and a per-IP key (`clientKey`) is the same string on either.
 * - The Web-standard `Request` and `Response` stay the globals (`overrideGlobalObjects: false`): the
 *   adapter's default swaps in lighter classes of its own, which the app has never run against.
 * - SIGTERM and SIGINT close the server as `deno serve` closes on them: no new connection is taken,
 *   idle ones close, the requests in flight finish (a chat long-poll holds at most 25 s), then the
 *   process exits 0. In the image this process is PID 1, which ignores a signal it does not handle,
 *   so without this a redeploy would wait out the platform's grace period and end in a SIGKILL.
 *
 * It exists only after a build: `deno task check` does not type-check this file, and
 * `scripts/deploy-image.test.ts` pins what it may import.
 */
import { serve } from "@hono/node-server";
import type { HttpBindings } from "@hono/node-server";
import process from "node:process";
import app from "../apps/web/_fresh/server.js";
import { answerLiveness } from "./liveness.ts";

// #region Connection info
/** The port the image exposes: `deno serve --port` in deno.json `serve`, and `HTTP_PORT`. */
const PORT = 3000;

/** The address `deno serve` listens on by default. */
const HOSTNAME = "0.0.0.0";

/** What `deno serve` hands a handler as its second argument (`Deno.ServeHandlerInfo`). */
interface ServeInfo {
	remoteAddr: { transport: "tcp"; hostname: string; port: number };
	completed: Promise<void>;
}

/** The connection a request arrived on, in `deno serve`'s shape, from Node's socket. */
function serveInfo({ incoming, outgoing }: HttpBindings): ServeInfo {
	return {
		remoteAddr: {
			transport: "tcp",
			hostname: incoming.socket.remoteAddress ?? "",
			port: incoming.socket.remotePort ?? 0,
		},
		completed: new Promise((resolve) => outgoing.once("close", () => resolve())),
	};
}
// #endregion

// #region Server
const handler = app as { fetch(request: Request, info: ServeInfo): Response | Promise<Response> };

const server = serve(
	{
		fetch: (request, env) =>
			answerLiveness(request) ?? handler.fetch(request, serveInfo(env as HttpBindings)),
		hostname: HOSTNAME,
		port: PORT,
		overrideGlobalObjects: false,
	},
	(info) => console.log(`Listening on http://${info.address}:${info.port}/`),
);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.once(signal, () => server.close(() => process.exit(0)));
}
// #endregion
