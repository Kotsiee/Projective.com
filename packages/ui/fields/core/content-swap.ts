/**
 * content-swap — the pure rule behind `ButtonContentTransition`: whether what a button shows now is a
 * different thing from what it showed a render ago.
 *
 * It exists so a call site never names its states. `label={busy ? "Saving…" : "Save"}` is already a
 * complete description of a swap, and a hand-written key beside it is one more thing to forget.
 */
import type { VNode } from "preact";

/**
 * How long a swap holds its two layers, in ms. It outlasts `--dur-swap` by a frame or two, so the
 * layers are only ever cleared at rest. `content-swap.test.ts` holds the two together.
 */
export const SWAP_SETTLE_MS = 210;

/** The props that change what a glyph looks like; every other prop re-renders in place. */
const DRAWN_PROPS = ["name", "filled", "d", "src"] as const;

/** Text with every figure levelled, so a countdown or a price updates without a transition. */
function wording(value: string): string {
	return value.replace(/\d+(?:[.,:]\d+)*/g, "#");
}

/** Nothing on screen: what JSX renders as no node at all. */
function isBlank(node: unknown): boolean {
	return node === null || node === undefined || typeof node === "boolean" || node === "";
}

/** A renderable element, as opposed to text, a list or a signal. */
function isElement(node: unknown): node is VNode<Record<string, unknown>> {
	return typeof node === "object" && node !== null && "type" in node && "props" in node;
}

/**
 * Whether two contents read as the same label or glyph. Text compares by its wording (figures are
 * levelled); an element by its type, key, drawn props and children; a list item by item.
 */
export function sameContent(a: unknown, b: unknown): boolean {
	if (a === b || (isBlank(a) && isBlank(b))) return true;
	if (isBlank(a) || isBlank(b)) return false;
	if (Array.isArray(a) && Array.isArray(b)) {
		return a.length === b.length && a.every((item, i) => sameContent(item, b[i]));
	}
	if (isElement(a) && isElement(b)) {
		return a.type === b.type && a.key === b.key &&
			DRAWN_PROPS.every((prop) => a.props[prop] === b.props[prop]) &&
			sameContent(a.props.children, b.props.children);
	}
	if (typeof a === "object" || typeof b === "object") return false;
	return wording(String(a)) === wording(String(b));
}
