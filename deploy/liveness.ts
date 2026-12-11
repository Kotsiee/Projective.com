/**
 * The liveness answer a host's health checks poll (OPS6 step 4; Decision #512 (g)).
 *
 * `GET /api/healthz` answers 200 `{"ok":true}` while the process can answer at all, and touches
 * nothing: no database, no KV, no session, no currency. `deploy/server.ts` answers it before the
 * request reaches the Fresh app, because the app's root middleware resolves the viewer and the money
 * context (`FxService.rates`) for every request, `/api` included.
 *
 * It is not OPS5's `GET /api/ops/health`. That one is the scheduler heartbeat: it answers 503 while
 * the scheduler is stale, so a platform that restarts a container on a failed probe would restart a
 * healthy app. The uptime monitor polls the heartbeat; the platform polls this.
 */

// #region Liveness
/** The path the host's readiness and liveness checks poll. */
export const LIVENESS_PATH = "/api/healthz";

const BODY = '{"ok":true}';

const HEADERS: Readonly<Record<string, string>> = {
	"content-type": "application/json",
	"cache-control": "no-store",
	"x-content-type-options": "nosniff",
};

/**
 * Answers the liveness path, or returns `null` for every other request so the caller hands it to the
 * app. `GET` and `HEAD` answer 200; any other method answers 405. It never reads the body, the
 * headers or the query.
 */
export function answerLiveness(request: Request): Response | null {
	if (new URL(request.url).pathname !== LIVENESS_PATH) return null;
	if (request.method === "GET") return new Response(BODY, { status: 200, headers: HEADERS });
	if (request.method === "HEAD") return new Response(null, { status: 200, headers: HEADERS });
	return new Response(null, { status: 405, headers: { ...HEADERS, allow: "GET, HEAD" } });
}
// #endregion
