import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "../styles/button-content.css";
import { cx } from "../../core/cx.ts";
import { sameContent, SWAP_SETTLE_MS } from "../core/content-swap.ts";

/** Props for {@link ButtonContentTransition}. */
export interface ButtonContentTransitionProps {
	/** What the button shows now. A change of wording or glyph plays the swap; a figure does not. */
	children?: ComponentChildren;
	/**
	 * Every label this slot can show, when they are known and close in length ("Copy" · "Copied"). The
	 * slot is then as wide as the longest, so a swap moves nothing. Leave it out where the longest
	 * label would make the resting button look padded.
	 */
	reserve?: readonly string[];
	/** The content is an icon alone: the slot centres it and adds no line box around it. */
	glyph?: boolean;
	class?: string;
}

/** One rendered content and the identity its node is keyed by. */
interface Layer {
	id: number;
	content: ComponentChildren;
}

/**
 * ButtonContentTransition — the one swap for a button's label or icon (idle → saving → saved, copy →
 * copied, play → pause). The old content blurs out as the new one blurs in, inside this wrapper only:
 * the button's fill, border and shadow never carry a filter.
 *
 * `Button` and `ToggleButton` use it already. Wrap the changing part of a hand-written `<button>` in
 * it, and leave its `aria-label`, `aria-busy` and live region where they are — the wrapper announces
 * nothing, and the leaving copy is `aria-hidden`.
 *
 * At rest it draws no box, no filter and no `will-change`; the first render never animates. A swap that
 * interrupts another drops the content already leaving, so quick presses never stack. Under either
 * reduced-motion channel the swap is instant.
 */
export function ButtonContentTransition(props: ButtonContentTransitionProps): JSX.Element {
	const { children, reserve, glyph, class: className } = props;
	const settled = useSignal(0);
	const store = useRef<{ now: Layer; leaving?: Layer }>({ now: { id: 0, content: children } });

	const state = store.current;
	if (sameContent(state.now.content, children)) {
		state.now.content = children;
	} else {
		state.leaving = state.now.id === settled.value ? state.now : undefined;
		state.now = { id: state.now.id + 1, content: children };
	}

	const { now, leaving } = state;
	const swapping = now.id !== settled.value;

	useEffect(() => {
		if (now.id === settled.peek()) return;
		const timer = setTimeout(() => {
			store.current.leaving = undefined;
			settled.value = now.id;
		}, SWAP_SETTLE_MS);
		return () => clearTimeout(timer);
	}, [now.id]);

	return (
		<span
			class={cx("ui-swap", reserve && "ui-swap--reserved", glyph && "ui-swap--glyph", className)}
			data-swapping={swapping ? "" : undefined}
		>
			{reserve?.map((text) => (
				<span key={`r-${text}`} class="ui-swap__reserve" data-text={text} aria-hidden="true" />
			))}
			{swapping && leaving && (
				<span key={leaving.id} class="ui-swap__layer" data-phase="out" aria-hidden="true">
					{leaving.content}
				</span>
			)}
			<span key={now.id} class="ui-swap__layer" data-phase={swapping ? "in" : undefined}>
				{now.content}
			</span>
		</span>
	);
}
