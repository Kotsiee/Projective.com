/**
 * Server-side island marking and the document extras of the page and island layer (Decision #756
 * (C)(3), (E)(a), (G)(6); RT9).
 *
 * The `projective:islands` Vite plugin rewrites every island module of the server build so each
 * exported function component is wrapped by {@link markIsland}. The wrapper is an ordinary function
 * component: it reads whether it already sits inside an island through a context, records the
 * island and its props on the request's {@link RenderState}, lifts JSX props into slots, and writes
 * a comment range around the original component:
 *
 *     <!--pj:island:<name>:<props index>:<key>--> … <!--/pj:island-->
 *     <!--pj:slot:<id>:<name>--> … <!--/pj:slot-->
 *
 * An island inside an island is not marked: its parent renders it on the client, and only its
 * stylesheets are linked. A slot no island rendered is written as `<template id="pj-slot-<id>-<name>">`
 * at the end of `<body>`, before the boot script.
 *
 * Everything else here reproduces what Fresh 2.3.3 writes into a page, so the HTML is the same
 * whichever layer rendered it, through the one documented hook this layer installs,
 * `options.vnode`, and contexts. No mangled Preact field is read or written:
 * - `<head>` gains the entry stylesheets, then each island's stylesheets in first-rendered order,
 *   then those of nested islands; `<body>` gains the stylesheets of islands met later, the slot
 *   templates and the boot script, at its end;
 * - an inline `<script>` or `<style>` without a nonce gets the request's nonce;
 * - `<img>` and `<source>` URLs are pinned to the build (`?__frsh_c=`);
 * - a boolean `f-client-nav` is written as a string;
 * - a keyed element inside an island or a `<Partial>` carries `data-frsh-key`, and a keyed `title`,
 *   `meta`, `link`, `script`, `style`, `base`, `noscript` or `template` carries `data-key`.
 */

import {
	type ComponentChildren,
	type ComponentType,
	createContext,
	Fragment,
	h,
	isValidElement,
	options,
	type VNode,
} from "preact";
import { useContext } from "preact/hooks";
import { isComputed, isSignal, type Stringifiers, stringify } from "./serialize.ts";
import { assetFor, InsidePartial, pinImageAssets } from "./runtime.ts";
import { BUILD_ID } from "./build-id.ts";

// #region Types

/** A vnode of any props: what a component built from `h()` hands back. */
// deno-lint-ignore no-explicit-any
export type AnyVNode = VNode<any>;

/** What the build tells the renderer about one island: its client chunk, export and stylesheets. */
export interface IslandAsset {
	/** The chunk's URL, e.g. `/assets/Counter-1a2b3c.js`. */
	file: string;
	/** The export the boot script imports. */
	exportName: string;
	/** The island's stylesheets, its whole import closure, dependencies first. */
	css: string[];
}

/** What the build tells the renderer about the client: the boot module, entry assets and islands. */
export interface ClientAssets {
	/** The boot module's URL (it also loads `apps/web/client.ts`). */
	boot: string;
	/** The client entry's own assets; its stylesheets are linked first on every page. */
	entryAssets: string[];
	/** Island name → its chunk, export and stylesheets. */
	islands: Readonly<Record<string, IslandAsset>>;
}

/** One serialised island instance. */
export interface IslandPropsEntry {
	props: Record<string, unknown>;
}

/** A JSX value lifted out of an island's props. */
export interface SlotEntry {
	id: number;
	name: string;
	vnode: ComponentChildren;
}

// #endregion

// #region Render state

/** Everything one document render collects: islands, props, slots, stylesheets, the nonce. */
export class RenderState {
	/** The nonce every inline script and style of the document carries. */
	readonly nonce: string = crypto.randomUUID().replace(/-/g, "");
	/** Root island names, in first-rendered order. */
	readonly islands = new Set<string>();
	/** The props of each root island instance, in render order. */
	readonly islandProps: IslandPropsEntry[] = [];
	/** Slots; a rendered slot's entry is cleared to `null`. */
	readonly slots: (SlotEntry | null)[] = [];
	/** Stylesheets of nested islands and of the route itself. */
	readonly islandAssets = new Set<string>();
	/** Stylesheets already linked. */
	readonly injectedCss = new Set<string>();
	renderedHtmlTag = false;
	renderedHtmlHead = false;
	renderedHtmlBody = false;
	hasRuntimeScript = false;

	/** A state for one document of `url`, reading island assets from `assets`. */
	constructor(readonly url: URL, readonly assets: ClientAssets, readonly basePath: string) {}
}

let STATE: RenderState | null = null;

/** The state of the render in progress, or `null` outside one. */
export function currentRenderState(): RenderState | null {
	return STATE;
}

/**
 * Runs a synchronous render with `state` current. `renderToString` is synchronous, so one module
 * slot is enough even when requests interleave between renders; it is restored on the way out.
 */
export function withRenderState<T>(state: RenderState, fn: () => T): T {
	const previous = STATE;
	STATE = state;
	try {
		return fn();
	} finally {
		STATE = previous;
	}
}

// #endregion

// #region Markers

/** True inside an island's own tree; every slot resets it, since the server owns a slot's content. */
const InsideIsland = createContext(false);

const MARKED = Symbol.for("pj.island.marked");
const KEY_PROP = "__pjIslandKey";

/** A Fragment preact-render-to-string writes as `<!--text-->` (its `UNSTABLE_comment` prop). */
function comment(text: string): AnyVNode {
	return h(Fragment, { UNSTABLE_comment: text } as Record<string, unknown>);
}

/** A key as a marker writes it: `:` would split the marker, so it becomes `_`. */
function markerKey(key: unknown): string {
	const text = key === undefined || key === null ? "" : String(key);
	return text.replaceAll(":", "_");
}

/** Whether `component` is an island export {@link markIsland} wrapped. */
export function isMarkedIsland(component: unknown): boolean {
	return typeof component === "function" &&
		(component as unknown as Record<symbol, unknown>)[MARKED] === true;
}

/**
 * Wraps one island export. A value that is not a function passes through, as Fresh registers only
 * functions; a function already wrapped is returned as it is.
 */
export function markIsland<T>(component: T, name: string): T {
	if (typeof component !== "function" || isMarkedIsland(component)) return component;
	const Original = component as unknown as ComponentType<Record<string, unknown>>;

	function Marked(props: Record<string, unknown>): AnyVNode {
		const state = STATE;
		const { [KEY_PROP]: key, ...rest } = props;
		if (state === null) return h(Original, rest);
		const inside = useContext(InsideIsland);
		if (inside) {
			for (const css of state.assets.islands[name]?.css ?? []) state.islandAssets.add(css);
			return h(Original, rest);
		}
		state.islands.add(name);

		const next: Record<string, unknown> = {};
		for (const prop in rest) {
			const value = rest[prop];
			if (prop === "children" || (isValidElement(value) && !isSignal(value))) {
				const id = state.slots.length;
				state.slots.push({ id, name: prop, vnode: value as ComponentChildren });
				next[prop] = h(Slot, { name: prop, id }, value as ComponentChildren);
			} else {
				next[prop] = value;
			}
		}
		const index = state.islandProps.push({ props: next }) - 1;
		return h(
			Fragment,
			null,
			comment(`pj:island:${name}:${index}:${markerKey(key)}`),
			h(InsideIsland.Provider, { value: true }, h(Original, next)),
			comment("/pj:island"),
		);
	}
	const original = Original as { displayName?: string; name?: string };
	Marked.displayName = original.displayName ?? original.name ?? name;
	(Marked as unknown as Record<symbol, unknown>)[MARKED] = true;
	return Marked as unknown as T;
}

interface SlotProps {
	name: string;
	id: number;
	children?: ComponentChildren;
}

/** A slot's server rendering: its content between markers, outside the island again. */
function Slot(props: SlotProps): AnyVNode {
	if (STATE !== null) STATE.slots[props.id] = null;
	return h(
		InsideIsland.Provider,
		{ value: false },
		comment(`pj:slot:${props.id}:${props.name}`),
		props.children,
		comment("/pj:slot"),
	);
}

/** Signals travel as their current value, slots as their id and name. Computed is tried first. */
export const ISLAND_STRINGIFIERS: Stringifiers = {
	Computed: (
		value,
	) => (isComputed(value) ? { value: (value as { peek(): unknown }).peek() } : undefined),
	Signal: (value) => (isSignal(value) ? { value: value.peek() } : undefined),
	Slot: (value) => {
		if (isValidElement(value) && (value as VNode).type === Slot) {
			const props = (value as VNode<SlotProps>).props;
			return { value: { name: props.name, id: props.id } };
		}
		return undefined;
	},
};

// #endregion

// #region Element rules

const CLIENT_NAV_ATTR = "f-client-nav";
const DATA_FRESH_KEY = "data-frsh-key";
const HEAD_TYPES = new Set([
	"title",
	"meta",
	"link",
	"script",
	"style",
	"base",
	"noscript",
	"template",
]);

interface PatchedProps {
	type: string;
	elementKey: unknown;
	props: Record<string, unknown>;
}

/** True while {@link Patched} creates its element, so the hook leaves that vnode alone. */
let creatingPatched = false;

/** Appends the `<head>` extras: after an array of children or one vnode child, as Fresh does. */
function withHeadItems(children: unknown, items: AnyVNode[]): unknown {
	if (Array.isArray(children)) return [...children, ...items];
	if (children !== null && typeof children === "object") return [children, ...items];
	return items;
}

/**
 * An `html`, `head` or `body` element, or a keyed one, decided at render time as Fresh decides it:
 * the document records that it rendered its frame, `<head>` gains its extras, and a keyed element
 * gains `data-frsh-key` inside an island or a partial and `data-key` when it is a head element.
 * Outside a page render it is the plain element.
 */
function Patched({ type, elementKey, props }: PatchedProps): AnyVNode {
	const inIsland = useContext(InsideIsland);
	const inPartial = useContext(InsidePartial);
	const state = STATE;
	let out = props;
	if (state !== null) {
		if (type === "html") state.renderedHtmlTag = true;
		else if (type === "body") state.renderedHtmlBody = true;
		else if (type === "head") {
			state.renderedHtmlHead = true;
			out = { ...props, children: withHeadItems(props.children, headItems(state)) };
		}
		if (elementKey !== undefined) {
			out = { ...out };
			if (inIsland || inPartial) out[DATA_FRESH_KEY] = String(elementKey);
			if (HEAD_TYPES.has(type) && elementKey) out["data-key"] = elementKey;
		}
	}
	creatingPatched = true;
	try {
		return h(type, out);
	} finally {
		creatingPatched = false;
	}
}

/** Appends `child` to an element vnode’s children, as Fresh appends its scripts to `<body>`. */
function appendChild(vnode: AnyVNode, child: AnyVNode): void {
	const props = vnode.props as { children?: unknown };
	if (props.children == null) props.children = child;
	else if (Array.isArray(props.children)) props.children.push(child);
	else props.children = [props.children, child];
}

let installed = false;

/**
 * Installs this layer’s one server hook, `options.vnode`, chained to whatever hook was there. It is
 * idempotent; the renderer calls it before its first render.
 */
export function installServerHooks(): void {
	if (installed) return;
	installed = true;
	const previous = options.vnode;
	options.vnode = (vnode) => {
		if (!creatingPatched) patchVNode(vnode);
		previous?.(vnode);
	};
}

/** The creation-time rules: image pinning, island keys, nonces, `f-client-nav`, the body scripts. */
function patchVNode(vnode: VNode): void {
	const props = vnode.props as Record<string, unknown>;
	const type = vnode.type as unknown;
	pinImageAssets(type, props, BUILD_ID);
	if (typeof type === "function") {
		if (isMarkedIsland(type) && vnode.key != null) props[KEY_PROP] = vnode.key;
		return;
	}
	if (typeof type !== "string") return;
	const state = STATE;
	if (state !== null && (type === "script" || type === "style") && !props.nonce) {
		props.nonce = state.nonce;
	}
	if (type === "body") appendChild(vnode, h(BodyScripts, {}));
	if (CLIENT_NAV_ATTR in props) props[CLIENT_NAV_ATTR] = String(props[CLIENT_NAV_ATTR]);
	if (type === "html" || type === "head" || type === "body" || vnode.key !== undefined) {
		const patched: PatchedProps = { type, elementKey: vnode.key, props };
		(vnode as { type: unknown }).type = Patched;
		(vnode as { props: unknown }).props = patched;
	}
}

// #endregion

// #region Head and body

/** The entry's stylesheets, pinned to the build, then the island stylesheets component. */
function headItems(state: RenderState): AnyVNode[] {
	const items: AnyVNode[] = [];
	for (const id of state.assets.entryAssets) {
		if (id.endsWith(".css")) {
			items.push(h("link", { rel: "stylesheet", href: assetFor(id, BUILD_ID) }));
		}
	}
	items.push(h(RemainingHead, {}));
	return items;
}

/** Links each stylesheet not linked yet: root islands' first, then nested islands' and the route's. */
function pendingCss(state: RenderState): AnyVNode[] {
	const out: AnyVNode[] = [];
	const add = (href: string) => {
		if (state.injectedCss.has(href)) return;
		state.injectedCss.add(href);
		out.push(h("link", { rel: "stylesheet", href }));
	};
	state.islands.forEach((name) => state.assets.islands[name]?.css.forEach(add));
	state.islandAssets.forEach(add);
	return out;
}

/** The stylesheets of every island rendered before `<head>`, at the end of `<head>`. */
function RemainingHead(): AnyVNode | null {
	const state = STATE;
	if (state === null) return null;
	const links = pendingCss(state);
	return links.length > 0 ? h(Fragment, null, links) : null;
}

/** Late stylesheets, unrendered slots and the boot script, at the end of `<body>`, once. */
export function BodyScripts(): AnyVNode | null {
	const state = STATE;
	if (state === null || state.hasRuntimeScript) return null;
	state.hasRuntimeScript = true;
	const late = pendingCss(state);
	const templates = state.slots.map((slot) =>
		slot === null
			? null
			: h("template", { key: slot.id, id: `pj-slot-${slot.id}-${slot.name}` }, slot.vnode)
	);
	return h(Fragment, null, ...late, templates, h(BootScript, null));
}

/** Writes `</script` and `<!--` so they cannot end or open anything inside a script element. */
function escapeScript(content: string): string {
	return content.replaceAll(/<\/(style|script)/gi, "<\\/$1").replaceAll(/<!--/g, "\\u003C!--");
}

/** The boot module: imports the client entry's `boot` and each rendered island, then boots them. */
function BootScript(): AnyVNode | null {
	const state = STATE;
	if (state === null || state.islands.size === 0) return null;
	const names = [...state.islands];
	const imports = names.map((name, i) => {
		const island = state.assets.islands[name];
		return `import { ${island.exportName} as i${i} } from "${state.basePath}${island.file}";`;
	}).join("");
	const registry = `{${names.map((name, i) => `${JSON.stringify(name)}:i${i}`).join(",")}}`;
	const props = escapeScript(JSON.stringify(stringify(state.islandProps, ISLAND_STRINGIFIERS)));
	const code =
		`import { boot } from "${state.basePath}${state.assets.boot}";${imports}boot(${registry},${props});`;
	return h("script", {
		type: "module",
		nonce: state.nonce,
		dangerouslySetInnerHTML: { __html: code },
	});
}

// #endregion
