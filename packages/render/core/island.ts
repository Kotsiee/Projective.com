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
 * Everything else goes through the one documented hook this layer installs, `options.vnode`, and
 * contexts. No mangled Preact field is read or written:
 * - `<head>` gains the entry stylesheets, then each island's stylesheets in first-rendered order,
 *   then those of nested islands; `<body>` gains the stylesheets of islands met later, the slot
 *   templates and the boot script, at its end;
 * - an inline `<script>` or `<style>` without a nonce gets the request's nonce;
 * - `<img>` and `<source>` URLs are pinned to the build (`?__frsh_c=`);
 * - a boolean `f-client-nav` is written as a string;
 * - a keyed element inside an island or a `<Partial>` carries `data-frsh-key`;
 * - a `<Partial>` inside an island, or a second one of the same name, fails the render.
 *
 * A partial request (`?fresh-partial=true`) is answered with the whole page, but where the boot
 * script would go the body ends with a JSON state script, `<script type="application/json"
 * id="pj-partial-<id>">`, which `X-Partial-Id` names: the build, each root island's chunk and
 * export, and the props table. The client navigation runtime (`navigation.ts`) reads it to mount
 * the answer's partials; nothing runs it.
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
import { assetFor, InsidePartial, Partial, type PartialProps, pinImageAssets } from "./runtime.ts";
import { BUILD_ID } from "./build-id.ts";
import {
	CLIENT_NAV_ATTR,
	DATA_KEY_ATTR,
	ISLAND_CLOSE,
	ISLAND_OPEN,
	PARTIAL_SEARCH_PARAM,
	PARTIAL_STATE_PREFIX,
	SLOT_CLOSE,
	SLOT_OPEN,
} from "./markers.ts";

// #region Types

/** A vnode of any props: what a component built from `h()` hands back. */
// oxlint-disable-next-line typescript/no-explicit-any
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
	/** The names of the partials rendered so far. */
	readonly partials = new Set<string>();
	/**
	 * A partial request's id, which the answer's `X-Partial-Id` header and state script carry;
	 * `null` for an ordinary page request.
	 */
	readonly partialId: string | null;
	renderedHtmlTag = false;
	renderedHtmlHead = false;
	renderedHtmlBody = false;
	hasRuntimeScript = false;

	/** A state for one document of `url`, reading island assets from `assets`. */
	constructor(readonly url: URL, readonly assets: ClientAssets, readonly basePath: string) {
		this.partialId = url.searchParams.has(PARTIAL_SEARCH_PARAM) ? crypto.randomUUID() : null;
	}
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
 * Whether `value` is a context. In Preact 11 a context is a function, its own provider, so an
 * `islands/` module that exports one looks to the build like one that exports a component.
 */
function isContext(value: unknown): boolean {
	return typeof value === "function" && "Provider" in value && "Consumer" in value;
}

/**
 * Wraps one island export. A value that is not a function passes through, as does a context, whose
 * readers and provider must stay one object; a function already wrapped is returned as it is.
 */
export function markIsland<T>(component: T, name: string): T {
	if (typeof component !== "function" || isContext(component) || isMarkedIsland(component)) {
		return component;
	}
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
			comment(`${ISLAND_OPEN}${name}:${index}:${markerKey(key)}`),
			h(InsideIsland.Provider, { value: true }, h(Original, next)),
			comment(ISLAND_CLOSE),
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
		comment(`${SLOT_OPEN}${props.id}:${props.name}`),
		props.children,
		comment(SLOT_CLOSE),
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

interface PatchedProps {
	type: string;
	elementKey: unknown;
	props: Record<string, unknown>;
}

/** True while {@link Patched} creates its element, so the hook leaves that vnode alone. */
let creatingPatched = false;

/** Appends the `<head>` extras: after an array of children or one vnode child. */
function withHeadItems(children: unknown, items: AnyVNode[]): unknown {
	if (Array.isArray(children)) return [...children, ...items];
	if (children !== null && typeof children === "object") return [children, ...items];
	return items;
}

/**
 * An `html`, `head` or `body` element, or a keyed one, decided at render time: the document
 * records that it rendered its frame, `<head>` gains its extras, and a keyed element inside an
 * island or a partial gains `data-frsh-key`.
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
		if (elementKey !== undefined && (inIsland || inPartial)) {
			out = { ...out, [DATA_KEY_ATTR]: String(elementKey) };
		}
	}
	creatingPatched = true;
	try {
		return h(type, out);
	} finally {
		creatingPatched = false;
	}
}

/** Appends `child` to an element vnode’s children. */
function appendChild(vnode: AnyVNode, child: AnyVNode): void {
	const props = vnode.props as { children?: unknown };
	if (props.children == null) props.children = child;
	else if (Array.isArray(props.children)) props.children.push(child);
	else props.children = [props.children, child];
}

/** True while {@link PartialFrame} creates its `Partial`, so the hook leaves that vnode alone. */
let creatingPartial = false;

/**
 * A `<Partial>` as a page render meets it: it fails the render inside an island or under a name
 * already rendered, because the browser could never swap either.
 */
function PartialFrame(props: PartialProps): AnyVNode {
	const state = STATE;
	if (state !== null) {
		if (useContext(InsideIsland)) {
			throw new Error(`<Partial> components cannot be used inside islands.`);
		}
		if (state.partials.has(props.name)) {
			throw new Error(`Rendered response contains duplicate partial name: "${props.name}"`);
		}
		state.partials.add(props.name);
	}
	creatingPartial = true;
	try {
		return h(Partial, props);
	} finally {
		creatingPartial = false;
	}
}

/** Where the installed hook keeps the rules it runs: on Preact's `options`, under a registry key. */
const RULES_KEY = Symbol.for("projective.render.vnodeRules");

/** This module's creation-time rules, which {@link Patched}'s own element skips. */
function applyRules(vnode: VNode): void {
	if (!creatingPatched) patchVNode(vnode);
}

/**
 * Installs this layer’s one server hook, `options.vnode`, chained to whatever hook was there, and
 * makes it run this module's rules. The renderer calls it before each render.
 *
 * The hook is installed once per Preact, not once per module: the dev server loads this module anew
 * when it restarts or the file changes, and keeps Preact loaded. Two hooks would each wrap the
 * element the other just made, without end, so a newer module takes over the hook that is there.
 */
export function installServerHooks(): void {
	const held = options as unknown as Record<symbol, { apply(vnode: VNode): void } | undefined>;
	const rules = held[RULES_KEY];
	if (rules !== undefined) {
		rules.apply = applyRules;
		return;
	}
	const installed = held[RULES_KEY] = { apply: applyRules };
	const previous = options.vnode;
	options.vnode = (vnode) => {
		installed.apply(vnode);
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
		else if (type === Partial && !creatingPartial) (vnode as { type: unknown }).type = PartialFrame;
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

/** The serialised props table of the document. */
function propsTable(state: RenderState): string {
	return stringify(state.islandProps, ISLAND_STRINGIFIERS);
}

/**
 * A partial answer's state script: the build, each root island's chunk and export, and the props
 * table, as `navigation.ts`'s `PartialState` reads them.
 */
function PartialStateScript({ state }: { state: RenderState }): AnyVNode {
	const islands = [...state.islands].map((name) => {
		const island = state.assets.islands[name];
		return { name, file: `${state.basePath}${island.file}`, exportName: island.exportName };
	});
	const json = JSON.stringify({ build: BUILD_ID, islands, props: propsTable(state) });
	return h("script", {
		type: "application/json",
		id: `${PARTIAL_STATE_PREFIX}${state.partialId}`,
		nonce: state.nonce,
		dangerouslySetInnerHTML: { __html: escapeScript(json) },
	});
}

/**
 * The boot module: imports the client entry's `boot` and each rendered island, then boots them. A
 * page with a partial and no island boots too, so its partial can be swapped. A partial answer gets
 * its state script instead.
 */
function BootScript(): AnyVNode | null {
	const state = STATE;
	if (state === null) return null;
	if (state.partialId !== null) return h(PartialStateScript, { state });
	if (state.islands.size === 0 && state.partials.size === 0) return null;
	const names = [...state.islands];
	const imports = names.map((name, i) => {
		const island = state.assets.islands[name];
		return `import { ${island.exportName} as i${i} } from "${state.basePath}${island.file}";`;
	}).join("");
	const registry = `{${names.map((name, i) => `${JSON.stringify(name)}:i${i}`).join(",")}}`;
	const props = escapeScript(JSON.stringify(propsTable(state)));
	const code =
		`import { boot } from "${state.basePath}${state.assets.boot}";${imports}boot(${registry},${props});`;
	return h("script", {
		type: "module",
		nonce: state.nonce,
		dangerouslySetInnerHTML: { __html: code },
	});
}

// #endregion
