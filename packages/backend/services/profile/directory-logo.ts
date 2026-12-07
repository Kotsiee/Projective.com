import { getServiceClient, useMocks } from "../../core/supabase.ts";
import { publicObjectUrl } from "../../core/storage-url.ts";
import { uploadObject } from "../../core/storage-signed.ts";
import { guardedFetch, type LinkTransport, PAGE_ACCEPT } from "../files/link-fetch.ts";
import {
	faviconPath,
	MAX_FAVICON_BYTES,
	type SniffedImage,
	sniffFavicon,
} from "../files/link-favicon.ts";
import { extractPageFacts } from "../files/link-html.ts";
import { highResFaviconUrl } from "../files/link-scan.ts";
import { DIRECTORY_LOGO_BUCKET, isDirectoryDomain } from "./directory.ts";

/**
 * directory-logo — a directory institution's logo, found ONCE by the server and re-hosted in
 * `public_assets` (Decision #694 (C)), behind `GET /api/lookup/logo/[domain]`.
 *
 * Only a domain the directory names is ever looked up (`org.directory_logo_source`), so the route
 * cannot be used to make the platform fetch an arbitrary site. The candidates are tried in the link
 * cards' order (`link-scan.ts`): Google's 128px icon for the domain, asked for by the server with
 * nothing but that public domain, then the site's own touch icon and declared icon. Google answers
 * with the size it holds, which for some domains is a 16px favicon, soft in a 24–28px tile: an icon
 * under {@link SHARP_LOGO_PX} keeps the search going, and is used only when nothing larger answers.
 * Every fetch runs under the link guards (https only, pinned public addresses, size and time caps)
 * and only a raster image survives — SVG is refused, as for link cards. The result is
 * content-addressed, so two institutions sharing an icon store one file, and recorded on every
 * directory row with that primary domain (`org.set_directory_logo`); "none usable" is recorded too,
 * and retried after a week.
 */

// #region Config
const FOLDER = "platform/directory-logos";
/** How long a "no usable logo" answer stands before the domain is tried again. */
export const LOGO_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
/** The whole resolution's time budget. */
const BUDGET_MS = 8_000;
const IMAGE_ACCEPT = "image/avif,image/webp,image/png,image/*;q=0.8";
/**
 * The narrowest icon taken as it is. The rows draw logos at 24–28px, so 64px keeps them sharp on a
 * 2× screen; a narrower one (a 16px favicon) is kept only as the last resort.
 */
export const SHARP_LOGO_PX = 64;
// #endregion

// #region Types
/** What the route answers: a URL to redirect to, or nothing to show. */
export type DirectoryLogo = { status: "found"; url: string } | { status: "none" };

/** The directory's facts about a domain, as `org.directory_logo_source` returns them. */
export interface LogoSource {
	web_page: string | null;
	logo_path: string | null;
	logo_checked_at: string | null;
}

/** The seams a test replaces: the database read and write, the fetch and the store. */
export interface DirectoryLogoDeps {
	source?: (domain: string) => Promise<LogoSource | null>;
	record?: (domain: string, path: string | null) => Promise<void>;
	store?: (path: string, bytes: Uint8Array, mime: string) => Promise<boolean>;
	transport?: LinkTransport;
	now?: () => number;
}
// #endregion

// #region Candidates

/** The site's https home page: the directory's own `web_page`, upgraded, or the domain's root. */
export function homePage(domain: string, webPage: string | null): string {
	try {
		const url = new URL(webPage ?? `https://${domain}/`);
		url.protocol = "https:";
		return url.href;
	} catch {
		return `https://${domain}/`;
	}
}

/**
 * A PNG's width, read from its `IHDR` header, or null for anything else. Google's icons and every
 * `.ico` frame kept are PNG; another format's size is not read, and it is taken as it is.
 */
export function pngWidth(bytes: Uint8Array): number | null {
	// The signature, then the first chunk: always `IHDR`, always 13 bytes long.
	const head = [
		0x89,
		0x50,
		0x4e,
		0x47,
		0x0d,
		0x0a,
		0x1a,
		0x0a,
		0,
		0,
		0,
		13,
		0x49,
		0x48,
		0x44,
		0x52,
	];
	if (bytes.length < 24 || !head.every((b, i) => bytes[i] === b)) return null;
	return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16);
}

/** Fetch one image candidate; the raster image it answers, or null. */
async function fetchImage(
	url: string,
	deadline: number,
	transport?: LinkTransport,
): Promise<SniffedImage | null> {
	const fetched = await guardedFetch(url, {
		maxBytes: MAX_FAVICON_BYTES,
		deadline,
		accept: IMAGE_ACCEPT,
		transport,
	});
	if (!fetched.ok || fetched.page.status !== 200 || fetched.page.truncated) return null;
	return sniffFavicon(fetched.page.body);
}

/** The page's declared icon, when its home page answers with HTML. */
async function declaredIcon(
	page: string,
	deadline: number,
	transport?: LinkTransport,
): Promise<string | null> {
	const fetched = await guardedFetch(page, { deadline, accept: PAGE_ACCEPT, transport });
	if (!fetched.ok || fetched.page.status >= 400) return null;
	const type = (fetched.page.headers.get("content-type") ?? "").toLowerCase();
	if (!type.includes("html")) return null;
	const html = new TextDecoder("utf-8", { fatal: false }).decode(fetched.page.body);
	return extractPageFacts(html, fetched.page.url).iconUrl;
}
// #endregion

// #region Resolve

const inflight = new Map<string, Promise<DirectoryLogo>>();

const defaults: Required<Omit<DirectoryLogoDeps, "transport">> = {
	async source(domain) {
		const { data, error } = await getServiceClient().schema("org").rpc("directory_logo_source", {
			p_domain: domain,
		});
		if (error) throw error;
		const rows = (data ?? []) as LogoSource[];
		return rows[0] ?? null;
	},
	async record(domain, path) {
		const { error } = await getServiceClient().schema("org").rpc("set_directory_logo", {
			p_domain: domain,
			p_path: path,
		});
		if (error) throw error;
	},
	store: (path, bytes, mime) =>
		uploadObject(DIRECTORY_LOGO_BUCKET, path, bytes, mime, { upsert: true, immutable: true }),
	now: Date.now,
};

async function resolve(domain: string, deps: DirectoryLogoDeps): Promise<DirectoryLogo> {
	const source = deps.source ?? defaults.source;
	const record = deps.record ?? defaults.record;
	const store = deps.store ?? defaults.store;
	const now = deps.now ?? defaults.now;

	const row = await source(domain);
	if (!row) return { status: "none" };
	const stored = publicObjectUrl(DIRECTORY_LOGO_BUCKET, row.logo_path);
	if (stored) return { status: "found", url: stored };
	if (row.logo_checked_at && now() - Date.parse(row.logo_checked_at) < LOGO_RETRY_MS) {
		return { status: "none" };
	}

	const deadline = now() + BUDGET_MS;
	const page = homePage(domain, row.web_page);
	const candidates: Array<() => Promise<string | null>> = [
		() => Promise.resolve(highResFaviconUrl(domain)),
		() => Promise.resolve(new URL("/apple-touch-icon.png", page).href),
		() => declaredIcon(page, deadline, deps.transport),
	];
	// The first sharp image wins; a small one is held while the rest are tried, the widest kept.
	let chosen: SniffedImage | null = null;
	let fallback: { image: SniffedImage; width: number } | null = null;
	for (const next of candidates) {
		if (deadline - now() <= 250) break;
		const url = await next().catch(() => null);
		if (!url) continue;
		const image = await fetchImage(url, deadline, deps.transport).catch(() => null);
		if (!image) continue;
		const width = pngWidth(image.bytes);
		if (width === null || width >= SHARP_LOGO_PX) {
			chosen = image;
			break;
		}
		if (!fallback || width > fallback.width) fallback = { image, width };
	}
	chosen ??= fallback?.image ?? null;

	let path: string | null = null;
	if (chosen) {
		const candidate = await faviconPath(chosen, FOLDER);
		const saved = await store(candidate, chosen.bytes, chosen.mime).catch(() => false);
		// A store that failed is not "no logo": nothing is recorded, so the next ask tries again.
		if (!saved) return { status: "none" };
		path = candidate;
	}
	await record(domain, path);
	const url = publicObjectUrl(DIRECTORY_LOGO_BUCKET, path);
	return url ? { status: "found", url } : { status: "none" };
}

/**
 * The logo for a directory domain: the stored one, or found now (once per domain at a time — a page
 * of rows asking for the same school waits on one fetch). Never throws; any failure is "none", and
 * the row's fallback icon shows.
 */
export function directoryLogo(
	rawDomain: string,
	deps: DirectoryLogoDeps = {},
): Promise<DirectoryLogo> {
	const domain = rawDomain.trim().toLowerCase();
	if (!isDirectoryDomain(domain) || useMocks()) return Promise.resolve({ status: "none" });
	const running = inflight.get(domain);
	if (running) return running;
	const job = resolve(domain, deps)
		.catch((): DirectoryLogo => ({ status: "none" }))
		.finally(() => inflight.delete(domain));
	inflight.set(domain, job);
	return job;
}
// #endregion
