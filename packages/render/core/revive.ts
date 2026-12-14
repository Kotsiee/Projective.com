/**
 * Reading a page's server HTML back into what the browser mounts (Decision #756 (E)(a), RT9; RT10
 * step 1). The boot module (`boot.ts`) reads the page it booted on, and the client navigation
 * runtime (`navigation.ts`) reads each page it fetches, both through this module:
 *
 * - {@link discover} finds the roots: each island and each partial range that no island, slot or
 *   other partial encloses, plus every slot range, and every partial range no other partial encloses,
 *   wherever it sits (a fetched page's partials usually sit in the slot of the app's root island).
 * - {@link domToVNodes} turns server DOM back into vnodes. An island range becomes its component,
 *   keyed by its marker's key, with its slots resolved; a partial range becomes a {@link PartialHost};
 *   a keyed element (`data-frsh-key`) gets its key back; other comments are dropped. So a partial
 *   swapped in from a fetched page diffs against the one on screen by key, as Fresh's runtime diffs it.
 * - {@link rangeRoot} is the stand-in parent a root mounts into, the pattern Preact documents as
 *   `preact-root-fragment`.
 *
 * Only Preact's public API is used: `h`, `Fragment`, `Component` and the components the registry
 * names.
 */

import {
	Component,
	type ComponentChildren,
	type ComponentType,
	Fragment,
	h,
	type VNode,
} from "preact";
import { computed, signal } from "@preact/signals";
import type { CustomParser } from "./serialize.ts";
import {
	DATA_KEY_ATTR,
	ISLAND_CLOSE,
	ISLAND_OPEN,
	PARTIAL_CLOSE,
	PARTIAL_OPEN,
	SLOT_CLOSE,
	SLOT_OPEN,
} from "./markers.ts";

// #region Types

/** A slot reference as the props serialiser hands it back. */
interface SlotRef {
	kind: typeof SLOT;
	name: string;
	id: number;
}

/** The nodes between two marker comments. */
export interface Range {
	start: Comment;
	end: Comment | null;
}

/** An island range no other range encloses. */
export interface RootIsland extends Range {
	kind: "island";
	name: string;
	/** Its entry in the props table. */
	index: number;
}

/** A partial range no other range encloses. */
export interface RootPartial extends Range {
	kind: "partial";
	name: string;
}

/** A range that mounts as a Preact root of its own. */
export type Root = RootIsland | RootPartial;

/** One serialised island instance, as the server wrote it. */
export interface PropsEntry {
	props: Record<string, unknown>;
}

const SLOT = Symbol.for("pj.slot");

// #endregion

// #region Props

/** How the props serialiser rebuilds a signal, a computed signal and a slot reference. */
export const PARSER: CustomParser = {
	Signal: (value) => signal(value),
	Computed: (value) => computed(() => value),
	Slot: (value) => ({ kind: SLOT, ...(value as { name: string; id: number }) }),
};

function isSlotRef(x: unknown): x is SlotRef {
	return typeof x === "object" && x !== null && (x as SlotRef).kind === SLOT;
}

// #endregion

// #region Range root

/** `Node.DOCUMENT_POSITION_PRECEDING`, as `compareDocumentPosition` reports it. */
const PRECEDING = 2;

/**
 * A stand-in parent for the nodes between two markers, so a Preact root owns just that range.
 *
 * Preact steps past comment nodes when it looks for the node after the one it placed, so after a
 * range's last node it steps over the closing marker to whatever follows it. A node it then inserts
 * "before" that one would land outside the range; any reference node that is not inside the range
 * therefore becomes the closing marker.
 */
export function rangeRoot(parent: Node, start: Node, end: Node): Element {
	const inside = (node: Node | null): node is Node =>
		node !== null && node !== start && node !== end && node.parentNode === parent &&
		(end.compareDocumentPosition(node) & PRECEDING) !== 0 &&
		(start.compareDocumentPosition(node) & PRECEDING) === 0;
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
			return parent.insertBefore(node, inside(child) ? child : end);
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

/** The roots of a document body, in document order, every slot range and the outermost partials. */
export interface Found {
	roots: Root[];
	slots: Map<number, Range>;
	/** Every partial range no other partial encloses, in document order, inside islands or not. */
	partials: RootPartial[];
}

/**
 * Walks `body` for markers. A range inside an island, a slot or a partial is not a root: its
 * enclosing root renders it.
 */
export function discover(body: Node): Found {
	const found: Found = { roots: [], slots: new Map(), partials: [] };
	walk(body, found, [], []);
	return found;
}

function walk(node: Node, found: Found, open: Root[], slots: number[]): void {
	for (let n = node.firstChild; n !== null; n = n.nextSibling) {
		if (n.nodeType === 1) {
			const name = (n as Element).localName;
			if (name !== "script" && name !== "style" && name !== "template") {
				walk(n, found, open, slots);
			}
			continue;
		}
		if (n.nodeType !== 8) continue;
		const text = (n as Comment).data;
		if (text.startsWith(ISLAND_OPEN)) {
			const [, , name, index] = text.split(":");
			const island: RootIsland = {
				kind: "island",
				name,
				index: Number(index),
				start: n as Comment,
				end: null,
			};
			if (open.length === 0 && slots.length === 0) found.roots.push(island);
			open.push(island);
		} else if (text.startsWith(PARTIAL_OPEN)) {
			const partial: RootPartial = {
				kind: "partial",
				name: text.slice(PARTIAL_OPEN.length),
				start: n as Comment,
				end: null,
			};
			if (open.length === 0 && slots.length === 0) found.roots.push(partial);
			if (!open.some((range) => range.kind === "partial")) found.partials.push(partial);
			open.push(partial);
		} else if (text === ISLAND_CLOSE || text === PARTIAL_CLOSE) {
			const closed = open.pop();
			if (closed !== undefined) closed.end = n as Comment;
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

// #region Partial hosts

/** The props of {@link PartialHost}. */
export interface PartialHostProps {
	/** The partial's name, as its `<Partial name>` gave it. */
	name: string;
	children?: ComponentChildren;
}

interface PartialHostState {
	/** The content the last swap brought; until one, the server's. */
	swapped?: ComponentChildren[];
}

/** The partials on screen, by name. */
const HOSTS = new Map<string, PartialHost>();

/**
 * One partial on screen, wherever its range sat (its own root, or inside an island's slot): it
 * renders the range's content and registers under its name, and the client navigation runtime
 * swaps that content in place ({@link PartialHost.swap}). A swap is kept in state, so a re-render of
 * whatever encloses the partial keeps it, and Preact diffs it against what is on screen by key, as
 * Fresh's partial component diffs its new children.
 */
export class PartialHost extends Component<PartialHostProps, PartialHostState> {
	override componentDidMount(): void {
		HOSTS.set(this.props.name, this);
	}

	override componentWillUnmount(): void {
		if (HOSTS.get(this.props.name) === this) HOSTS.delete(this.props.name);
	}

	/** Shows `children` in place of the partial's content. */
	swap(children: ComponentChildren[]): void {
		this.setState({ swapped: children });
	}

	render(): ComponentChildren {
		return h(Fragment, null, this.state.swapped ?? this.props.children);
	}
}

/** The partial named `name` on screen, or `undefined` when none is. */
export function partialHost(name: string): PartialHost | undefined {
	return HOSTS.get(name);
}

// #endregion

// #region DOM to vnodes

/** What reading server DOM back into vnodes needs. */
export interface Reader {
	/** Island name → its component. */
	registry: Readonly<Record<string, ComponentType>>;
	/** The props table of the document the DOM belongs to. */
	props: PropsEntry[];
	/** That document's slot ranges. */
	slots: Map<number, Range>;
	/** That document, for the `<template>` of a slot no island rendered. */
	doc: Document;
}

/** Reads server DOM from `first` up to (not including) `end` back into vnodes. */
export function domToVNodes(
	first: Node | null,
	end: Node | null,
	reader: Reader,
): ComponentChildren[] {
	const out: ComponentChildren[] = [];
	for (let n = first; n !== null && n !== end; n = n.nextSibling) {
		if (n.nodeType === 3) {
			out.push((n as Text).data);
		} else if (n.nodeType === 1) {
			const el = n as Element;
			const props: Record<string, unknown> = {};
			for (const attr of Array.from(el.attributes)) {
				if (attr.name === DATA_KEY_ATTR) {
					props.key = attr.value;
					continue;
				}
				props[attr.name] =
					typeof (el as unknown as Record<string, unknown>)[attr.name] === "boolean"
						? true
						: attr.value;
			}
			out.push(h(el.localName, props, ...domToVNodes(el.firstChild, null, reader)));
		} else if (n.nodeType === 8) {
			const text = (n as Comment).data;
			if (text.startsWith(ISLAND_OPEN)) {
				const [, , name, index, key] = text.split(":");
				out.push(islandVNode(name, Number(index), key, reader));
				n = matchingEnd(n, ISLAND_OPEN, ISLAND_CLOSE) ?? n;
			} else if (text.startsWith(PARTIAL_OPEN)) {
				const close = matchingEnd(n, PARTIAL_OPEN, PARTIAL_CLOSE);
				const name = text.slice(PARTIAL_OPEN.length);
				out.push(h(PartialHost, { name }, ...domToVNodes(n.nextSibling, close, reader)));
				if (close === null) break;
				n = close;
			}
		}
	}
	return out;
}

/** The closing marker (`close`) of the range whose opening marker (`open…`) is `start`. */
function matchingEnd(start: Node, open: string, close: string): Node | null {
	let depth = 0;
	for (let n = start.nextSibling; n !== null; n = n.nextSibling) {
		if (n.nodeType !== 8) continue;
		const text = (n as Comment).data;
		if (text.startsWith(open)) depth++;
		else if (text === close) {
			if (depth === 0) return n;
			depth--;
		}
	}
	return null;
}

/** One island as a vnode, its slots resolved and its marker's key, when it has one, applied. */
export function islandVNode(
	name: string,
	index: number,
	key: string | undefined,
	reader: Reader,
): VNode {
	const component = reader.registry[name];
	if (component === undefined) throw new Error(`Unknown island ${name}`);
	const props = resolveSlots(reader.props[index].props, reader);
	if (key) props.key = key;
	return h(component, props);
}

/** An island's props with each slot reference replaced by the slot's content as vnodes. */
export function resolveSlots(
	props: Record<string, unknown>,
	reader: Reader,
): Record<string, unknown> {
	const out: Record<string, unknown> = { ...props };
	for (const key in out) {
		const value = out[key];
		if (!isSlotRef(value)) continue;
		const range = reader.slots.get(value.id);
		if (range !== undefined) {
			out[key] = h(Fragment, null, ...domToVNodes(range.start.nextSibling, range.end, reader));
		} else {
			const template = reader.doc.getElementById(`pj-slot-${value.id}-${value.name}`) as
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
