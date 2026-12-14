/**
 * The module the specifier `fresh/runtime` resolves to under `PAGE_RENDERER=own` (Decision #756
 * (G)(6), RT9): `Partial`, `IS_BROWSER`, `asset` and `assetSrcSet`, plus `HttpError`, as Fresh's
 * own `fresh/runtime` exports them. It loads in the browser as well as on the server, so it imports
 * nothing server-only.
 *
 * `Partial` renders its children and nothing else until RT10 replaces Fresh's client navigation:
 * there is no partial swap under this layer. It still tells the server renderer that its children
 * sit in a partial, because Fresh writes `data-frsh-key` on every keyed element there.
 */

import { type ComponentChildren, createContext, h, type VNode } from "preact";
import { ASSET_CACHE_BUST_KEY, BUILD_ID } from "./build-id.ts";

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
	/** How a swap would apply it (no swap happens under this layer until RT10). */
	mode?: "replace" | "prepend" | "append";
}

/** Renders its children; marks them as inside a partial for the server renderer. */
export function Partial(props: PartialProps): AnyVNode {
	return h(InsidePartial.Provider, { value: true }, props.children);
}
Partial.displayName = "Partial";

// #endregion
