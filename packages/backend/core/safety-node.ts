import { serverEnv } from "./env.ts";

/**
 * safety-node — the app's one client of the self-hosted safety node (`Projective-Safety`, EPI §6;
 * Decision #345): where it is, the bearer it takes, how long each route may take, and when its
 * settings count as absent.
 *
 * The node's routes and bodies are its `contract/openapi.yaml`; the Zod copies live beside their
 * callers (`@projective/types/files` for `/scan/file`). This module moves bytes and answers with the
 * raw `Response`, or `null` when nothing answered, and decides nothing about a verdict.
 *
 * Nothing sent to the node is logged here or by its callers: a failure line carries the route, the
 * status and the request id, never a byte of the body (TRUST header, "no payload is kept").
 */

// #region Settings

/** The node's address and bearer, both usable. */
export interface SafetyNodeConfig {
	/** The origin, without a trailing slash: `https://safety.internal:8443`, `http://127.0.0.1:8443`. */
	url: string;
	/** The bearer every request carries (`Authorization: Bearer …`). */
	token: string;
}

/** The placeholder every secret in `.env.example` carries; it counts as absent (EPI §3.2). */
const PLACEHOLDER = "XXXX-XXXX";

/** The shortest bearer the node's `SAFETY_NODE_TOKEN` may be (`openssl rand -hex 32` gives 64). */
export const SAFETY_NODE_TOKEN_MIN_LENGTH = 32;

/**
 * The node's origin from a raw `SAFETY_NODE_URL`, or `null` when it is unset, the placeholder, or not
 * an absolute `http(s)` URL. A path, query or credentials in the value are refused rather than
 * dropped, because a setting that is not what it looks like is a misconfiguration, not an address.
 */
export function usableNodeUrl(raw: string | undefined): string | null {
	const value = raw?.trim();
	if (!value || value.includes(PLACEHOLDER)) return null;
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;
	if (url.username || url.password || url.search || url.hash) return null;
	if (url.pathname !== "/" && url.pathname !== "") return null;
	return url.origin;
}

/** The bearer from a raw `SAFETY_NODE_TOKEN`, or `null` when it is absent or ill-shaped. */
export function usableNodeToken(raw: string | undefined): string | null {
	const value = raw?.trim();
	if (!value || value.includes(PLACEHOLDER)) return null;
	if (value.length < SAFETY_NODE_TOKEN_MIN_LENGTH || /\s/.test(value)) return null;
	return value;
}

/** The node's settings when both are usable, else `null` (the node counts as not configured). */
export function safetyNodeConfig(
	env: { safetyNodeUrl?: string; safetyNodeToken?: string } = serverEnv(),
): SafetyNodeConfig | null {
	const url = usableNodeUrl(env.safetyNodeUrl);
	const token = usableNodeToken(env.safetyNodeToken);
	return url && token ? { url, token } : null;
}
// #endregion

// #region Requests

/**
 * How long the app waits for each route: a few seconds past the gateway's own `x-gateway` timeout
 * (60 s for `/scan/file`, 15 s for `/screen/image`, 110 s for `/screen/video` and `/remux/video`,
 * 10 s for `/presidio/analyzer/analyze`), so the node's typed `503` arrives before the app gives up
 * on it.
 */
export const SAFETY_NODE_TIMEOUT_MS = {
	health: 5_000,
	scanFile: 65_000,
	/** `/scan/large`: the gateway waits 900 s, and the node answers within 870 s (Decision #659). */
	scanLarge: 905_000,
	screenImage: 20_000,
	screenVideo: 115_000,
	remuxVideo: 115_000,
	presidioAnalyze: 15_000,
} as const;

/** One request to the node. */
export interface SafetyNodeRequest {
	method: "GET" | "POST";
	/** A contract route, e.g. `/scan/file`. */
	path: string;
	headers?: Record<string, string>;
	/**
	 * Raw bytes (`/scan/file`), a stream (`/scan/large`, sent chunked, so a large file is never held),
	 * or a multipart form (`/screen/*`, which sets its own content type).
	 */
	body?: Uint8Array | FormData | ReadableStream<Uint8Array>;
	timeoutMs: number;
	/** Sent as `X-Request-Id` (the node logs it with the verdict); `[A-Za-z0-9-]{1,64}`. */
	requestId?: string;
}

/** The `fetch` the client uses; a test passes a stub. */
export type SafetyNodeFetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * Send one request to the node with its bearer. Answers the node's `Response` whatever its status,
 * or `null` when nothing answered (refused connection, DNS, TLS, timeout): the caller decides what a
 * missing answer means for its route.
 */
export async function callSafetyNode(
	config: SafetyNodeConfig,
	request: SafetyNodeRequest,
	fetcher: SafetyNodeFetch = fetch,
): Promise<Response | null> {
	const headers: Record<string, string> = {
		...request.headers,
		authorization: `Bearer ${config.token}`,
	};
	if (request.requestId && /^[A-Za-z0-9-]{1,64}$/.test(request.requestId)) {
		headers["x-request-id"] = request.requestId;
	}
	try {
		return await fetcher(`${config.url}${request.path}`, {
			method: request.method,
			headers,
			body: request.body as BodyInit | undefined,
			signal: AbortSignal.timeout(request.timeoutMs),
		});
	} catch (error) {
		console.error(
			`[safety-node] ${request.method} ${request.path} got no answer` +
				(request.requestId ? ` (request ${request.requestId})` : "") +
				`: ${error instanceof Error ? error.name : "error"}`,
		);
		return null;
	}
}
// #endregion
