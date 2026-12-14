/**
 * The client boot module of the page and island layer (Decision #756 (C)(3), (E)(a); RT9). The boot
 * script the server writes at the end of `<body>` imports `boot` from here and every island the page
 * rendered, then calls `boot(islands, props)`. `boot` finds each root island in the server HTML,
 * rebuilds its props and slots, and mounts it with Preact's public `render()`, as Fresh's reviver
 * does, so an island's first render in the browser repairs whatever its server HTML differs in
 * (Decision #760 (c)):
 *
 * - An island is the range between `<!--pj:island:<name>:<index>:<key>-->` and `<!--/pj:island-->`.
 *   It mounts into a range root: a stand-in parent exposing only the members Preact reads on a render
 *   root (`firstChild`, `childNodes`, `insertBefore`, `appendChild`, `removeChild`, `namespaceURI`,
 *   `parentNode`, `nodeType`), the pattern Preact documents as `preact-root-fragment`.
 * - A slot (`<!--pj:slot:<id>:<name>-->` … `<!--/pj:slot-->`, or a `<template id="pj-slot-…">` when no
 *   island rendered it) is read back from the server DOM into vnodes, nested islands included, and
 *   handed to the island as that prop, so it is part of the island's own tree.
 * - Each island mounts in its own task, as Fresh's reviver defers its mounts.
 *
 * `globalThis.__pjMount = "hydrate"`, set before the page's scripts run, mounts with `hydrate()`
 * instead, for the hydration walk to measure what `hydrate()` would keep over the same URL. It
 * becomes the default once the walk finds no difference (#760 (c));
 * `globalThis.__pjBoot` counts the islands found and mounted.
 *
 * The module also installs the client half of the rules Fresh applies to every vnode: `<img>` and
 * `<source>` URLs pinned to the build, and a boolean `f-client-nav` written as a string.
 */

import {
	type ComponentChildren,
	type ComponentType,
	Fragment,
	h,
	hydrate,
	options,
	render,
	type VNode,
} from "preact";
import { computed, signal } from "@preact/signals";
import { type CustomParser, parse } from "./serialize.ts";
import { pinImageAssets } from "./runtime.ts";
import { BUILD_ID } from "./build-id.ts";

// #region Types

interface SlotRef {
	kind: typeof SLOT;
	name: string;
	id: number;
}

interface Range {
	start: Comment;
	end: Comment | null;
}

interface RootIsland extends Range {
	name: string;
	index: number;
}

/** One serialised island instance, as the server wrote it. */
interface PropsEntry {
	props: Record<string, unknown>;
}

const SLOT = Symbol.for("pj.slot");
const ISLAND_OPEN = "pj:island:";
const ISLAND_CLOSE = "/pj:island";
const SLOT_OPEN = "pj:slot:";
const SLOT_CLOSE = "/pj:slot";

// #endregion

// #region Client vnode rules

const previousVNode = options.vnode;
options.vnode = (vnode) => {
	const props = vnode.props as Record<string, unknown>;
	pinImageAssets(vnode.type, props, BUILD_ID);
	if (
		typeof vnode.type === "string" && "f-client-nav" in props &&
		typeof props["f-client-nav"] === "boolean"
	) {
		props["f-client-nav"] = String(props["f-client-nav"]);
	}
	previousVNode?.(vnode);
};

// #endregion

// #region Props

const PARSER: CustomParser = {
	Signal: (value) => signal(value),
	Computed: (value) => computed(() => value),
	Slot: (value) => ({ kind: SLOT, ...(value as { name: string; id: number }) }),
};

function isSlotRef(x: unknown): x is SlotRef {
	return typeof x === "object" && x !== null && (x as SlotRef).kind === SLOT;
}

// #endregion

// #region Range root

/** A stand-in parent for the nodes between two markers, so a Preact root owns just that range. */
function rangeRoot(parent: Node, start: Node, end: Node): Element {
	const root = {
		nodeType: 1,
		parentNode: parent,
		namespaceURI: (parent as Element).namespaceURI,
		get firstChild() {
			const next = start.nextSibling;
			return next === end ? null : next;
		},
		get childNodes() {
			const out: ChildNode[] = [];
			for (let n = start.nextSibling; n !== null && n !== end; n = n.nextSibling) out.push(n);
			return out;
		},
		insertBefore(node: Node, child: Node | null) {
			return parent.insertBefore(node, child ?? end);
		},
		appendChild(node: Node) {
			return parent.insertBefore(node, end);
		},
		removeChild(node: Node) {
			return parent.removeChild(node);
		},
	};
	return root as unknown as Element;
}

// #endregion

// #region Discovery

/** Root islands, and every slot range, found in document order. */
interface Found {
	roots: RootIsland[];
	slots: Map<number, Range>;
}

/** Walks the DOM for markers. Islands inside an island or a slot are not roots. */
function discover(node: Node, found: Found, islands: RootIsland[], slots: number[]): void {
	for (let n = node.firstChild; n !== null; n = n.nextSibling) {
		if (n.nodeType === 1) {
			const name = (n as Element).localName;
			if (name !== "script" && name !== "style" && name !== "template") {
				discover(n, found, islands, slots);
			}
			continue;
		}
		if (n.nodeType !== 8) continue;
		const text = (n as Comment).data;
		if (text.startsWith(ISLAND_OPEN)) {
			const [, , name, index] = text.split(":");
			const island: RootIsland = { name, index: Number(index), start: n as Comment, end: null };
			if (islands.length === 0 && slots.length === 0) found.roots.push(island);
			islands.push(island);
		} else if (text === ISLAND_CLOSE) {
			const open = islands.pop();
			if (open !== undefined) open.end = n as Comment;
		} else if (text.startsWith(SLOT_OPEN)) {
			const id = Number(text.split(":")[2]);
			found.slots.set(id, { start: n as Comment, end: null });
			slots.push(id);
		} else if (text === SLOT_CLOSE) {
			const id = slots.pop();
			if (id !== undefined) found.slots.get(id)!.end = n as Comment;
		}
	}
}

// #endregion

// #region DOM to vnodes

/** What reading the server DOM back into vnodes needs. */
interface Reader {
	registry: Readonly<Record<string, ComponentType>>;
	props: PropsEntry[];
	slots: Map<number, Range>;
}

/** Reads the server DOM from `first` up to (not including) `end` back into vnodes. */
function domToVNodes(first: Node | null, end: Node | null, reader: Reader): ComponentChildren[] {
	const out: ComponentChildren[] = [];
	for (let n = first; n !== null && n !== end; n = n.nextSibling) {
		if (n.nodeType === 3) {
			out.push((n as Text).data);
		} else if (n.nodeType === 1) {
			const el = n as Element;
			const props: Record<string, unknown> = {};
			for (const attr of Array.from(el.attributes)) {
				props[attr.name] =
					typeof (el as unknown as Record<string, unknown>)[attr.name] === "boolean"
						? true
						: attr.value;
			}
			out.push(h(el.localName, props, ...domToVNodes(el.firstChild, null, reader)));
		} else if (n.nodeType === 8) {
			const text = (n as Comment).data;
			if (text.startsWith(ISLAND_OPEN)) {
				const [, , name, index] = text.split(":");
				out.push(islandVNode(name, Number(index), reader));
				n = matchingEnd(n) ?? n;
			}
		}
	}
	return out;
}

/** The `<!--/pj:island-->` that closes the island opened at `start`. */
function matchingEnd(start: Node): Node | null {
	let depth = 0;
	for (let n = start.nextSibling; n !== null; n = n.nextSibling) {
		if (n.nodeType !== 8) continue;
		const text = (n as Comment).data;
		if (text.startsWith(ISLAND_OPEN)) depth++;
		else if (text === ISLAND_CLOSE) {
			if (depth === 0) return n;
			depth--;
		}
	}
	return null;
}

/** One island as a vnode, its slots resolved. */
function islandVNode(name: string, index: number, reader: Reader): VNode {
	const component = reader.registry[name];
	if (component === undefined) throw new Error(`Unknown island ${name}`);
	return h(component, resolveSlots(reader.props[index].props, reader));
}

/** An island's props with each slot reference replaced by the slot's content as vnodes. */
function resolveSlots(props: Record<string, unknown>, reader: Reader): Record<string, unknown> {
	const out: Record<string, unknown> = { ...props };
	for (const key in out) {
		const value = out[key];
		if (!isSlotRef(value)) continue;
		const range = reader.slots.get(value.id);
		if (range !== undefined) {
			out[key] = h(Fragment, null, ...domToVNodes(range.start.nextSibling, range.end, reader));
		} else {
			const template = document.getElementById(`pj-slot-${value.id}-${value.name}`) as
				| HTMLTemplateElement
				| null;
			out[key] = template === null
				? null
				: h(Fragment, null, ...domToVNodes(template.content.firstChild, null, reader));
		}
	}
	return out;
}

// #endregion

// #region Boot

/** Counts the boot module keeps for tests and the hydration walk. */
const marks = { islands: 0, mounted: 0 };
(globalThis as { __pjBoot?: typeof marks }).__pjBoot = marks;

/** Runs `fn` in a task of its own. */
function schedule(fn: () => void): void {
	const scheduler = (globalThis as { scheduler?: { postTask(f: () => void): unknown } }).scheduler;
	if (scheduler !== undefined) scheduler.postTask(fn);
	else setTimeout(fn, 0);
}

/**
 * Mounts every root island the page rendered. `registry` maps island names to components;
 * `propsJson` is the serialised props table the server wrote.
 */
export function boot(registry: Readonly<Record<string, ComponentType>>, propsJson: string): void {
	const props = parse<PropsEntry[]>(propsJson, PARSER);
	const found: Found = { roots: [], slots: new Map() };
	discover(document.body, found, [], []);
	const reader: Reader = { registry, props, slots: found.slots };
	const mount = (globalThis as { __pjMount?: string }).__pjMount === "hydrate" ? hydrate : render;
	marks.islands = found.roots.length;

	for (const root of found.roots) {
		const component = registry[root.name];
		if (component === undefined) continue;
		const islandProps = resolveSlots(props[root.index].props, reader);
		schedule(() => {
			const parent = root.start.parentNode;
			if (root.end !== null && parent !== null && parent === root.end.parentNode) {
				mount(h(component, islandProps), rangeRoot(parent, root.start, root.end));
			}
			marks.mounted++;
		});
	}
}

// #endregion
