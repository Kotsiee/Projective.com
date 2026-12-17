/// <reference lib="dom" />
import type { RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

/** The id every glide this hook starts carries, so it only ever cancels its own. */
const GLIDE = "ui-flip-glide";

/**
 * useFlipReorder — glide a keyed list's children to their new places when its ORDER changes (FLIP:
 * first, last, invert, play). Each child that should glide carries `data-flip-key`; after a render
 * that changed `order`, a child whose box moved is drawn back where it was and animated home with
 * the Web Animations API — a transform only, so layout, hit-testing by offset and the reading order
 * are already final while it plays.
 *
 * The duration and curve are read from the tokens on the list (`--dur-medium`, `--spring-standard`
 * by default), never hard-coded. Nothing moves under either reduced-motion channel (the OS setting
 * or `:root[data-motion="reduced"]`), nor when the token resolves to 0ms.
 *
 * Boxes are layout boxes read from offsets, so neither scrolling nor a glide still under way is
 * mistaken for a move; the list should be its children's offset parent (`position: relative`) or
 * share theirs. When the order changes again mid-glide, the card continues from where it is drawn
 * rather than jumping.
 */
export function useFlipReorder(
	listRef: RefObject<HTMLElement | null>,
	order: string,
	tokens: { duration?: string; easing?: string } = {},
): void {
	const boxes = useRef<Map<string, DOMRect>>(new Map());
	const lastOrder = useRef(order);

	useLayoutEffect(() => {
		const list = listRef.current;
		if (!list) return;
		const nodes = [...list.querySelectorAll<HTMLElement>(":scope > [data-flip-key]")];
		const next = new Map<string, DOMRect>();
		for (const node of nodes) next.set(node.dataset.flipKey!, layoutBox(node, list));
		const changed = order !== lastOrder.current;
		const previous = boxes.current;
		boxes.current = next;
		lastOrder.current = order;
		if (!changed || previous.size === 0) return;

		const style = getComputedStyle(list);
		const duration = reducedMotion()
			? 0
			: parseDuration(style.getPropertyValue(tokens.duration ?? "--dur-medium"));
		const easing = style.getPropertyValue(tokens.easing ?? "--spring-standard").trim() || "ease";

		for (const node of nodes) {
			const key = node.dataset.flipKey!;
			const glides = typeof node.getAnimations === "function"
				? node.getAnimations().filter((a) => a.id === GLIDE)
				: [];
			// Where the eye sees the card now: its last layout box, moved by a glide still under way.
			let from = previous.get(key);
			if (from && glides.length > 0) {
				const m = new DOMMatrixReadOnly(getComputedStyle(node).transform);
				from = new DOMRect(from.x + m.e, from.y + m.f, from.width * m.a, from.height * m.d);
			}
			glides.forEach((a) => a.cancel());
			const to = next.get(key);
			if (!from || !to || duration <= 0 || typeof node.animate !== "function") continue;
			const dx = from.x - to.x;
			const dy = from.y - to.y;
			const sx = to.width ? from.width / to.width : 1;
			const sy = to.height ? from.height / to.height : 1;
			if (
				Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.01 &&
				Math.abs(sy - 1) < 0.01
			) {
				continue;
			}
			const glide = node.animate(
				[
					{ transformOrigin: "0 0", transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
					{ transformOrigin: "0 0", transform: "none" },
				],
				{ duration, easing },
			);
			glide.id = GLIDE;
		}
	});
}

/** A child's layout box relative to the list, from offsets: no transform or scroll moves it. */
function layoutBox(node: HTMLElement, list: HTMLElement): DOMRect {
	const own = node.offsetParent === list;
	return new DOMRect(
		node.offsetLeft - (own ? 0 : list.offsetLeft),
		node.offsetTop - (own ? 0 : list.offsetTop),
		node.offsetWidth,
		node.offsetHeight,
	);
}

/** A CSS time (`250ms`, `0.25s`) in milliseconds; 0 when it does not parse. */
export function parseDuration(value: string): number {
	const v = value.trim();
	const n = parseFloat(v);
	if (!Number.isFinite(n)) return 0;
	return v.endsWith("ms") ? n : v.endsWith("s") ? n * 1000 : n;
}

function reducedMotion(): boolean {
	try {
		if (document.documentElement.dataset.motion === "reduced") return true;
		return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
	} catch {
		return false;
	}
}
