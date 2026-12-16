/**
 * Serves the app's `fetch` handler on Node.js: what `deploy/server.ts` listens with in production, and
 * what `npm run page:parity` starts each of its two builds with, so a build is proved as it ships
 * (Decisions #756, #768).
 *
 * The app reads the address a request came from as `ctx.info.remoteAddr`, so the handler's second
 * argument carries it, from Node's socket.
 *
 * Three choices matter to what the app sees:
 * - It listens on `0.0.0.0`, not Node's dual-stack `::`, so an IPv4 peer reads `10.0.0.5`, never
 *   `::ffff:10.0.0.5`, and a per-IP key (`clientKey`) is one string.
 * - The Web-standard `Request` and `Response` stay the globals (`overrideGlobalObjects: false`): the
 *   adapter's default swaps in lighter classes of its own, which the app has never run against.
 * - SIGTERM and SIGINT close the server: no new connection is taken, idle ones close, the requests in
 *   flight finish (a chat long-poll holds at most 25 s), then the process exits 0. In the image this
 *   process is PID 1, which ignores a signal it does not handle, so without this a redeploy would wait
 *   out the platform's grace period and end in a SIGKILL.
 *
 * Node runs this file as it is, by stripping its types, so it holds no syntax that needs compiling.
 */
import { serve } from "@hono/node-server";
import type { HttpBindings } from "@hono/node-server";
import process from "node:process";

// #region Connection info
/** The address the server listens on in the image. */
const HOSTNAME = "0.0.0.0";

/** What the app's handler takes as its second argument: the connection a request arrived on. */
export interface ServeInfo {
	remoteAddr: { transport: "tcp"; hostname: string; port: number };
	completed: Promise<void>;
}

/** The connection a request arrived on, from Node's socket. */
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
/** A handler as the build's `server.js` exports it, or one wrapped around it. */
export type Handler = (request: Request, info: ServeInfo) => Response | Promise<Response>;

/** Serves `handler` on `port` until SIGTERM or SIGINT, and prints the address once it listens. */
export function listen(handler: Handler, port: number, hostname = HOSTNAME): void {
	const server = serve(
		{
			fetch: (request, env) => handler(request, serveInfo(env as HttpBindings)),
			hostname,
			port,
			overrideGlobalObjects: false,
		},
		(info) => console.log(`Listening on http://${info.address}:${info.port}/`),
	);
	for (const signal of ["SIGTERM", "SIGINT"] as const) {
		process.once(signal, () => server.close(() => process.exit(0)));
	}
}
// #endregion
