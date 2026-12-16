/**
 * client-key — the caller's transport address, the one per-IP rate-limit key every guest-facing
 * route uses (`/api/contact`, `/api/help/feedback`, `/api/auth/verification-status`).
 *
 * **The dev server.** It calls the app's `fetch(req)` without connection info, so
 * `ctx.info.remoteAddr` is the page app's placeholder (`{ hostname: "localhost", port: 1234 }`) for
 * EVERY caller and every per-IP limiter would share one bucket: ten guest submissions would close
 * `/contact` for everyone on that server. The `projective:dev-client-address` plugin
 * (`vite.config.ts`, serve only) therefore overwrites {@link DEV_REMOTE_HEADER} with the TCP peer
 * address on every dev request — a client's own copy never survives it — and this helper reads that
 * header ONLY while the address is the placeholder. `deploy/listen.ts` passes real connection info,
 * which is never the placeholder, so in production the header is ignored and cannot be forged into a key.
 *
 * **Proxies.** The key is the socket's peer. Behind a reverse proxy every caller is the proxy, and a
 * per-IP limit becomes one bucket per proxy. No forwarded header is trusted here — `X-Forwarded-For`
 * is client-writable — so a deployment behind a proxy must wire that proxy's own client-address
 * header into this one function (SYSTEM_ARCHITECTURE.md, Decision #296 (F)).
 */

import type { ServeInfo } from "@projective/render/context";

/** A caller's transport address, as `ctx.info.remoteAddr` gives it. */
export type RemoteAddr = ServeInfo["remoteAddr"];

/** The header the dev-server plugin writes the peer address into. */
export const DEV_REMOTE_HEADER = "x-projective-dev-remote";

/** The `remoteAddr` `page-app.ts` stands in when the server hands it no connection. */
const PLACEHOLDER = { hostname: "localhost", port: 1234 } as const;

/** Whether `remote` is that placeholder rather than a real peer. */
export function isPlaceholderAddr(remote: RemoteAddr): boolean {
	return "hostname" in remote && remote.hostname === PLACEHOLDER.hostname &&
		remote.port === PLACEHOLDER.port;
}

/**
 * The per-IP key for a request: the peer's hostname (a unix socket's transport), or — only for
 * the placeholder address — the dev-server plugin's peer header when present.
 */
export function clientKey(remote: RemoteAddr, headers?: Headers): string {
	if (!("hostname" in remote)) return remote.transport;
	if (isPlaceholderAddr(remote)) {
		const peer = headers?.get(DEV_REMOTE_HEADER)?.trim();
		if (peer) return peer;
	}
	return remote.hostname;
}
