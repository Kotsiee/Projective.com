/**
 * The two Fresh middlewares the app's `main.ts` uses besides its own, as the page and island layer
 * runs them under `PAGE_RENDERER=own` (Decision #756 (C)(3), RT9): `trailingSlashes` and
 * `staticFiles`. Both answer exactly as Fresh 2.3.3's do, statuses, headers and bodies, and read
 * files through `node:` built-ins, so they run unchanged on Deno and on Node.
 *
 * Static files are served from the table the `projective:islands` plugin writes at build time, the
 * same table Fresh's plugin writes: every file of the client build and of `static/`, with its
 * SHA-256, content type and whether it is immutable (a hashed chunk or its stylesheet). A file is
 * answered with `Content-Type`, `Vary: If-None-Match`, a weak `ETag` (a matching `If-None-Match`
 * answers 304), `Cache-Control` (a year and `immutable` for an immutable file or a URL pinned to
 * this build, else `no-cache`) and `Content-Length`. A URL pinned to another build is redirected to
 * the unpinned one (307); a method other than `GET` or `HEAD` answers 405.
 */

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Readable } from "node:stream";
import type { Context } from "./context.ts";
import type { Middleware } from "./facade.ts";
import { ASSET_CACHE_BUST_KEY, BUILD_ID } from "./build-id.ts";

// #region Trailing slashes

/** Redirects a path with (`"never"`) or without (`"always"`) a trailing slash, as Fresh's does. */
export function trailingSlashes<State>(mode: "always" | "never"): Middleware<State> {
	return function trailingSlashesMiddleware(ctx: Context<State>) {
		const url = ctx.url;
		if (url.pathname !== "/") {
			if (mode === "always" && !url.pathname.endsWith("/")) {
				return ctx.redirect(`${url.pathname}/${url.search}`);
			} else if (mode === "never" && url.pathname.endsWith("/")) {
				return ctx.redirect(`${url.pathname.slice(0, -1)}${url.search}`);
			}
		}
		return ctx.next();
	};
}

// #endregion

// #region Static files

/** One servable file, as the build records it. */
export interface StaticFileEntry {
	/** The URL path, e.g. `/assets/app-1a2b.js`. */
	name: string;
	/** The file's SHA-256, hex. */
	hash: string;
	/** Where it lives, relative to the build's output directory (or absolute). */
	filePath: string;
	contentType: string;
	/** A hashed chunk or stylesheet: cached for a year whatever the URL says. */
	immutable?: boolean;
}

/** The table, keyed by URL path, and the directory relative file paths start from. */
export interface StaticFileTable {
	files: ReadonlyMap<string, StaticFileEntry>;
	/** The build's output directory (`apps/web/_fresh`). */
	outDir: string;
}

/** The content type of each extension a build writes; anything else is `text/plain`. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
	".js": "text/javascript; charset=UTF-8",
	".mjs": "text/javascript; charset=UTF-8",
	".css": "text/css; charset=UTF-8",
	".json": "application/json; charset=UTF-8",
	".webmanifest": "application/manifest+json; charset=UTF-8",
	".html": "text/html; charset=UTF-8",
	".txt": "text/plain; charset=UTF-8",
	".wasm": "application/wasm",
	".icc": "application/vnd.iccprofile",
	".pfb": "application/x-font-type1",
	".ttf": "font/ttf",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".avif": "image/avif",
	".svg": "image/svg+xml",
	".ico": "image/vnd.microsoft.icon",
	".wav": "audio/wave",
};

/** The content type a file is served with, by its extension. */
export function contentTypeOf(path: string): string {
	const name = path.slice(path.lastIndexOf("/") + 1);
	const dot = name.lastIndexOf(".");
	return (dot > 0 ? CONTENT_TYPES[name.slice(dot).toLowerCase()] : undefined) ?? "text/plain";
}

/** A path with every segment decoded and re-encoded one way, so lookups do not depend on escaping. */
function normalizePathname(pathname: string): string {
	return "/" + pathname.split("/").filter(Boolean).map(encodeURIComponent).join("/");
}

/** Serves the build's static files; any other path goes on down the chain. */
export function staticFiles<State>(table: StaticFileTable): Middleware<State> {
	return async function serveStaticFiles(ctx: Context<State>) {
		const { req, url, config } = ctx;
		let pathname = url.pathname;
		if (config.basePath) {
			pathname = pathname !== config.basePath ? pathname.slice(config.basePath.length) : "/";
		}
		try {
			pathname = normalizePathname(decodeURIComponent(pathname));
		} catch (err) {
			if (!(err instanceof URIError)) throw err;
			return await ctx.next();
		}

		const file = table.files.get(pathname);
		if (pathname === "/" || file === undefined) {
			if (pathname === "/favicon.ico") return new Response(null, { status: 404 });
			return await ctx.next();
		}
		if (req.method !== "GET" && req.method !== "HEAD") {
			return new Response("Method Not Allowed", { status: 405 });
		}

		const cacheKey = url.searchParams.get(ASSET_CACHE_BUST_KEY);
		if (cacheKey !== null && BUILD_ID !== cacheKey) {
			url.searchParams.delete(ASSET_CACHE_BUST_KEY);
			return new Response(null, { status: 307, headers: { location: url.pathname + url.search } });
		}

		const headers = new Headers({ "Content-Type": file.contentType, vary: "If-None-Match" });
		const etag = file.hash;
		if (config.mode !== "development") {
			const ifNoneMatch = req.headers.get("If-None-Match");
			if (ifNoneMatch !== null && (ifNoneMatch === etag || ifNoneMatch === `W/"${etag}"`)) {
				return new Response(null, { status: 304, headers });
			}
			headers.set("Etag", `W/"${etag}"`);
		}
		const pinned = BUILD_ID === cacheKey ||
			url.pathname.startsWith(`${config.basePath}/_fresh/js/${BUILD_ID}/`) ||
			file.immutable === true;
		headers.append(
			"Cache-Control",
			config.mode !== "development" && pinned
				? "public, max-age=31536000, immutable"
				: "no-cache, no-store, max-age=0, must-revalidate",
		);

		const path = isAbsolute(file.filePath) ? file.filePath : join(table.outDir, file.filePath);
		const { size } = await stat(path);
		headers.set("Content-Length", String(size));
		if (req.method === "HEAD") return new Response(null, { status: 200, headers });
		const body = Readable.toWeb(createReadStream(path)) as unknown as ReadableStream<Uint8Array>;
		return new Response(body, { headers });
	};
}

// #endregion
