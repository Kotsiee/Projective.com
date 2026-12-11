import type { Middleware } from "fresh";

/**
 * Transport compression for every response the app serves (Decision #303 FLAG (a), ruled
 * 2026-12-11: "compress in the app"; SYSTEM_ARCHITECTURE §Transport compression).
 *
 * {@link compression} is the FIRST middleware in `apps/web/main.ts`, ahead of `staticFiles()`, so it
 * wraps the built client assets as well as every page and `/api` answer. It gzips with the web
 * `CompressionStream("gzip")`, which Deno flushes chunk by chunk, so a streamed or held body (the chat
 * long-poll `/api/messaging/since`) reaches the client when it is written, not when it closes.
 *
 * The rules (L6's measured reference, `flows/LANDING.md` §9 row 45), decided by {@link planCompression}:
 * - **compressible types only**: `text/*` (never `text/event-stream`), JSON and `+json`
 *   (`application/manifest+json`, `ld+json`), JavaScript, XML and `+xml` (SVG, RSS, Atom);
 * - **never** a `HEAD`, a `Range` request, a status without a compressible body (1xx, 204, 205, 206,
 *   304), a response that already has a `Content-Encoding` or a `Content-Range`, one marked
 *   `Cache-Control: no-transform`, a file transfer (`Accept-Ranges: bytes`, or
 *   `Content-Disposition: attachment`: media, deliverables and PDFs keep their bytes and their ranges),
 *   or a body under {@link MIN_COMPRESS_BYTES} when its length is known;
 * - **honour `Accept-Encoding`** ({@link acceptsGzip}: `gzip;q=0` refuses, `*` stands in for an
 *   unlisted gzip), and send `Vary: Accept-Encoding` on every answer whose coding depended on it,
 *   compressed or not;
 * - a compressed answer drops `Content-Length` and weakens a strong `ETag` (the gzip bytes are not
 *   the identity bytes; every app `If-None-Match` check already compares weakly).
 *
 * Development is left alone: there Vite's dev server reads each HTML answer's text to inject the
 * stylesheets, so a gzip body would reach the browser as mangled bytes. `main.ts` passes
 * `development: IS_DEV` (`utils/dev.ts`, Vite's `import.meta.env.DEV`) because Fresh's Vite plugin
 * leaves `ctx.config.mode` at `"production"` under `deno task dev`; the mode is honoured as well.
 * An edge or CDN in front of the app passes the gzip answer through (or re-encodes it); nothing here
 * needs to change when one is added.
 */

// #region [Rules]
/** A body shorter than this, when its `Content-Length` says so, is sent as it is: gzip would not pay. */
export const MIN_COMPRESS_BYTES = 1024;

/** Statuses that carry no body to compress, or a partial one (206) that must keep its byte offsets. */
const NO_COMPRESS_STATUSES = new Set([204, 205, 206, 304]);

/** Compressible media types outside `text/*` and the `+json` / `+xml` suffixes. */
const COMPRESSIBLE_TYPES = new Set([
	"application/json",
	"application/javascript",
	"application/x-javascript",
	"application/ecmascript",
	"application/xml",
]);

/**
 * Whether a `Content-Type` names a compressible representation: `text/*` but event streams, JSON,
 * JavaScript, XML, and any `+json` or `+xml` type (web manifests, JSON-LD, SVG, RSS, Atom).
 */
export function isCompressibleType(contentType: string | null): boolean {
	if (!contentType) return false;
	const mime = contentType.split(";")[0].trim().toLowerCase();
	if (mime === "text/event-stream") return false;
	if (mime.startsWith("text/")) return true;
	if (COMPRESSIBLE_TYPES.has(mime)) return true;
	return mime.endsWith("+json") || mime.endsWith("+xml");
}

/**
 * Whether an `Accept-Encoding` header admits gzip (RFC 9110 §12.5.3). `gzip` (or its `x-gzip` alias)
 * with a q-value above 0 admits it, `gzip;q=0` refuses it whatever `*` says, and an unlisted gzip
 * takes `*`'s q-value. A missing or empty header, or a q-value that does not parse, means identity.
 */
export function acceptsGzip(acceptEncoding: string | null): boolean {
	if (!acceptEncoding) return false;
	let gzip: number | null = null;
	let wildcard: number | null = null;
	for (const entry of acceptEncoding.split(",")) {
		const [rawCoding, ...params] = entry.split(";");
		const coding = rawCoding.trim().toLowerCase();
		if (!coding) continue;
		let q = 1;
		for (const param of params) {
			const [key, value] = param.split("=");
			if (key?.trim().toLowerCase() !== "q") continue;
			const parsed = Number(value?.trim());
			q = value !== undefined && value.trim() !== "" && Number.isFinite(parsed) ? parsed : 0;
		}
		if (coding === "gzip" || coding === "x-gzip") gzip = Math.max(gzip ?? 0, q);
		else if (coding === "*") wildcard = q;
	}
	return (gzip ?? wildcard ?? 0) > 0;
}

/**
 * What the middleware does with one answer:
 * - `pass`: untouched, because the rules exclude it whatever the client accepts;
 * - `identity`: eligible, but the client does not accept gzip, so it gains only `Vary`;
 * - `gzip`: compressed.
 */
export type CompressionPlan = "pass" | "identity" | "gzip";

/** Decides {@link CompressionPlan} for a request and the response the app produced for it. */
export function planCompression(req: Request, res: Response): CompressionPlan {
	if (req.method === "HEAD" || req.headers.has("range")) return "pass";
	if (res.body === null || res.status < 200 || NO_COMPRESS_STATUSES.has(res.status)) return "pass";
	const headers = res.headers;
	if (headers.has("content-encoding") || headers.has("content-range")) return "pass";
	if (/(^|,)\s*no-transform\s*(,|$)/i.test(headers.get("cache-control") ?? "")) return "pass";
	if (/\bbytes\b/i.test(headers.get("accept-ranges") ?? "")) return "pass";
	if (/^\s*attachment\s*(;|$)/i.test(headers.get("content-disposition") ?? "")) return "pass";
	if (!isCompressibleType(headers.get("content-type"))) return "pass";
	const length = headers.get("content-length");
	if (length !== null && length.trim() !== "") {
		const bytes = Number(length);
		if (Number.isFinite(bytes) && bytes < MIN_COMPRESS_BYTES) return "pass";
	}
	return acceptsGzip(req.headers.get("accept-encoding")) ? "gzip" : "identity";
}
// #endregion

// #region [Apply]
/** Adds a field to `Vary` once, keeping what is there; a `Vary: *` already covers it. */
export function addVary(headers: Headers, field: string): void {
	const current = headers.get("vary");
	if (!current || current.trim() === "") {
		headers.set("vary", field);
		return;
	}
	const fields = current.split(",").map((name) => name.trim().toLowerCase());
	if (fields.includes("*") || fields.includes(field.toLowerCase())) return;
	headers.set("vary", `${current}, ${field}`);
}

/**
 * Applies {@link planCompression} to one answer: returns it untouched (`pass`), with
 * `Vary: Accept-Encoding` (`identity`), or as a new response whose body is piped through
 * `CompressionStream("gzip")` with `Content-Encoding: gzip`, `Vary: Accept-Encoding`, no
 * `Content-Length` and a weak `ETag` (`gzip`). Status, status text and every other header are kept.
 */
export function applyCompression(req: Request, res: Response): Response {
	const plan = planCompression(req, res);
	const source = res.body;
	if (plan === "pass" || source === null) return res;

	if (plan === "identity") {
		try {
			addVary(res.headers, "Accept-Encoding");
			return res;
		} catch {
			// A response with immutable headers (one from `fetch`, say) is rebuilt around the same body.
			const headers = new Headers(res.headers);
			addVary(headers, "Accept-Encoding");
			return new Response(source, { status: res.status, statusText: res.statusText, headers });
		}
	}

	const headers = new Headers(res.headers);
	addVary(headers, "Accept-Encoding");
	headers.set("content-encoding", "gzip");
	headers.delete("content-length");
	const etag = headers.get("etag");
	if (etag !== null && !etag.trim().startsWith("W/")) headers.set("etag", `W/${etag.trim()}`);
	const body = source.pipeThrough(new CompressionStream("gzip"));
	return new Response(body, { status: res.status, statusText: res.statusText, headers });
}
// #endregion

// #region [Middleware]
/** Options for {@link compression}. */
export interface CompressionOptions {
	/**
	 * Pass every answer through untouched. `main.ts` sets it from `IS_DEV` (`utils/dev.ts`): under
	 * `deno task dev` Fresh's Vite plugin leaves `ctx.config.mode` at `"production"`, and its dev
	 * server reads each HTML answer's text to add the stylesheets, which a gzip body would corrupt.
	 * This module never reads `import.meta.env` itself, so it still loads under `deno test`.
	 */
	readonly development?: boolean;
}

/**
 * The app's first middleware (`apps/web/main.ts`): gzips every eligible answer of the production
 * server, static assets included, by {@link applyCompression}. In development (`development`, or a
 * Fresh `ctx.config.mode` of `"development"`) it passes every answer through, because Vite's dev
 * server rewrites the HTML it is handed.
 */
export function compression<State>(options: CompressionOptions = {}): Middleware<State> {
	const passThrough = options.development === true;
	return async function compressResponses(ctx) {
		const res = await ctx.next();
		if (passThrough || ctx.config.mode === "development") return res;
		return applyCompression(ctx.req, res);
	};
}
// #endregion
