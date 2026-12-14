/**
 * The module the specifier `fresh/runtime` resolves to under `PAGE_RENDERER=own` (Decision #756
 * (G)(6), RT9): `Partial`, `IS_BROWSER`, `asset` and `assetSrcSet`, plus `HttpError`, as Fresh's
 * own `fresh/runtime` exports them. It loads in the browser as well as on the server, so it imports
 * nothing server-only.
 *
 * `Partial` writes its children between `<!--pj:partial:<name>-->` and `<!--/pj:partial-->`, the
 * range the boot module mounts and the client navigation runtime (`navigation.ts`, RT10) swaps,
 * and tells the server renderer that its children sit in a partial, so a keyed element there
 * carries `data-frsh-key` for the swap's diff.
 */

import { type ComponentChildren, createContext, Fragment, h, type VNode } from "preact";
import { ASSET_CACHE_BUST_KEY, BUILD_ID } from "./build-id.ts";
import { PARTIAL_CLOSE, PARTIAL_OPEN } from "./markers.ts";

export { HttpError } from "./http-error.ts";

// #region Environment

// deno-lint-ignore no-explicit-any
type AnyVNode = VNode<any>;

/** True in the browser, false on the server. */
export const IS_BROWSER: boolean = typeof document !== "undefined";

// #endregion

// #region Assets

/** Pins a local path to this build (`?__frsh_c=<build id>`), as Fresh's `asset()` does. */
export function assetFor(path: string, buildId: string): string {
	if (!path.startsWith("/") || path.startsWith("//")) return path;
	try {
		const url = new URL(path, "https://freshassetcache.local");
		if (
			url.protocol !== "https:" || url.host !== "freshassetcache.local" ||
			url.searchParams.has(ASSET_CACHE_BUST_KEY)
		) {
			return path;
		}
		url.searchParams.set(ASSET_CACHE_BUST_KEY, buildId);
		return url.pathname + url.search + url.hash;
	} catch (err) {
		// deno-lint-ignore no-console
		console.warn(`Failed to create asset() URL, falling back to regular path ('${path}'):`, err);
		return path;
	}
}

/** Applies {@link assetFor} to each URL of a `srcset`, leaving one with complex syntax alone. */
export function assetSrcSetFor(srcset: string, buildId: string): string {
	if (srcset.includes("(")) return srcset;
	const out: string[] = [];
	for (const part of srcset.split(",")) {
		const trimmed = part.trimStart();
		if (trimmed === "") return srcset;
		const lead = part.length - trimmed.length;
		let end = trimmed.indexOf(" ");
		if (end === -1) end = trimmed.length;
		out.push(part.slice(0, lead) + assetFor(trimmed.slice(0, end), buildId) + trimmed.slice(end));
	}
	return out.join(",");
}

/** Pins a local path to this build. */
export function asset(path: string): string {
	return assetFor(path, BUILD_ID);
}

/** Pins every URL of a `srcset` to this build. */
export function assetSrcSet(srcset: string): string {
	return assetSrcSetFor(srcset, BUILD_ID);
}

/**
 * Pins an `<img>`'s or `<source>`'s `src` and `srcset` to the build unless it opts out with
 * `data-fresh-disable-lock`: the rewrite Fresh applies to every such element, server and client.
 */
export function pinImageAssets(
	type: unknown,
	props: Record<string, unknown>,
	buildId: string,
): void {
	if (type !== "img" && type !== "source") return;
	if (props["data-fresh-disable-lock"]) return;
	if (typeof props.src === "string") props.src = assetFor(props.src, buildId);
	if (typeof props.srcset === "string") props.srcset = assetSrcSetFor(props.srcset, buildId);
}

// #endregion

// #region Partial

/** True inside a {@link Partial}: the server renderer reads it to stamp `data-frsh-key`. */
export const InsidePartial = createContext(false);

/** A `<Partial>`'s props, as Fresh types them. */
export interface PartialProps {
	children?: ComponentChildren;
	/** The partial's name, unique on the page. */
	name: string;
	/**
	 * How Fresh's runtime would apply it. This layer's runtime always replaces: the app uses no other
	 * mode, so `prepend` and `append` are not ported.
	 */
	mode?: "replace" | "prepend" | "append";
}

/** A Fragment preact-render-to-string writes as `<!--text-->` (its `UNSTABLE_comment` prop). */
function comment(text: string): AnyVNode {
	return h(Fragment, { UNSTABLE_comment: text } as Record<string, unknown>);
}

/**
 * Writes its children inside a partial range, marked as inside a partial for the server renderer.
 * Only the server renders it: in the browser a partial's content is read back from the range.
 */
export function Partial(props: PartialProps): AnyVNode {
	return h(
		InsidePartial.Provider,
		{ value: true },
		comment(`${PARTIAL_OPEN}${props.name}`),
		props.children,
		comment(PARTIAL_CLOSE),
	);
}
Partial.displayName = "Partial";

// #endregion
