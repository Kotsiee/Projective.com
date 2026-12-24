import type { ComponentChildren, HTMLAttributes, JSX, RefObject } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "../styles/hint-popover.css";
import { cx } from "../../core/cx.ts";
import { Icon } from "../../icons/components/Icon.tsx";
import { onPhone } from "../core/hint-press.ts";
import { HintSheet } from "./HintSheet.tsx";
import { Popover } from "./Popover.tsx";
import type { Placement } from "../../types/mod.ts";

// #region Props
/** Props for {@link HintPopover}. */
export interface HintPopoverProps {
	/**
	 * The explanation. Rich content is allowed — prose, a list, and crucially a LINK — which is the
	 * whole reason this is not a Tooltip.
	 */
	children: ComponentChildren;
	/**
	 * The trigger's accessible name and the panel's. Defaults to a generic phrase, but a caller that
	 * knows the field should name it ("About project visibility"): a page of eleven buttons all called
	 * "More information" is a rotor listing eleven identical entries.
	 */
	label?: string;
	/** Preferred side; flips on overflow (default `top`). */
	placement?: Placement;
	/** Extra class(es) merged onto the panel. */
	class?: string;
	/**
	 * Also reveal the panel while the trigger is HOVERED or has KEYBOARD focus (default `false`, click
	 * only). The reveal is a preview: focus stays on the trigger, the panel stays open while the
	 * pointer travels onto it, and a click (or Enter) on the trigger then moves focus into the panel so
	 * its link is a Tab away. A touch still opens it with a tap, and a phone, where nothing hovers, only so.
	 */
	openOnHover?: boolean;
}

/** The trigger's handlers while a preview shows on hover or focus. */
type PreviewHandlers = Pick<
	HTMLAttributes<HTMLButtonElement>,
	"onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur"
>;

/** Hover intent before a preview opens, so a pointer crossing the glyph does not flash it (ms). */
const OPEN_DELAY = 150;
/** Grace before a preview closes, long enough for the pointer to travel onto the panel (ms). */
const CLOSE_DELAY = 200;
// #endregion

/**
 * HintPopover — the inline "?" affordance that discloses a field's explanation on demand.
 *
 * **It is built on {@link Popover}, and the choice is forced rather than stylistic.** A hint that can
 * carry a link cannot be a `Tooltip`: `.ui-tooltip` is `pointer-events: none`, so the link is
 * unclickable; the panel hides on `pointerleave`/`focusout`, so it is gone before a pointer can travel
 * to it; and `role="tooltip"` may not contain interactive content at all, because a tooltip is a
 * description of its anchor rather than a place to go. Popover is `role="dialog"` with a focus trap,
 * Escape dismissal, and a real tab order, which is what a disclosure holding a link needs.
 *
 * On a phone (below 768px) the press opens the shell's small bottom sheet ({@link HintSheet}) instead, with
 * the label as its title: a box beside the thumb that opened it is under it. Links work there the same.
 *
 * The relationship is `aria-expanded` + `aria-controls`, NOT `aria-describedby`. A body-portalled panel
 * that is not mounted while closed cannot be the target of a description — the IDREF would resolve to
 * nothing and the description would be silently dropped from the accessibility tree for most of the
 * control's life. **A caller must therefore keep the field's own explanation in the DOM** (visually
 * hidden is fine) and point `aria-describedby` at THAT, so the description is always resolvable and
 * this button is a purely visual progressive disclosure of text the field already carries.
 *
 * The trigger is icon-only, so it carries a real `aria-label` (§B.7.5) and `.ui-hit` to reach the 24px
 * target floor (WCAG 2.2 SC 2.5.8) without inflating the 14px glyph. It deliberately carries no
 * `Tooltip` of its own: the panel IS the disclosure, and a hover tip that says "Help" above a panel
 * that says the actual thing is noise on the way to the content.
 *
 * @example
 * ```tsx
 * <span class="ui-visually-hidden" id="vis-hint">Who can find this project once it is published.</span>
 * <Select aria-describedby="vis-hint" … />
 * <HintPopover label="About project visibility">
 *   Who can find this project once it is published. <a href="/help/visibility">Find out more</a>
 * </HintPopover>
 * ```
 */
export function HintPopover(props: HintPopoverProps): JSX.Element {
	const {
		children,
		label = "More information",
		placement = "top",
		class: className,
		openOnHover = false,
	} = props;
	const open = useSignal(false);
	/** The phone's sheet, and whether it has been asked for yet. */
	const sheetOpen = useSignal(false);
	const sheetUsed = useSignal(false);
	/** Opened by a click: focus moves in. A hover or focus PREVIEW leaves focus on the trigger. */
	const engaged = useSignal(false);
	const timer = useRef<number | undefined>(undefined);
	const panelId = useRef("");

	const clear = () => {
		if (timer.current !== undefined) clearTimeout(timer.current);
		timer.current = undefined;
	};
	const later = (run: () => void, ms: number) => {
		clear();
		timer.current = setTimeout(run, ms) as unknown as number;
	};
	const panel = () => (panelId.current ? document.getElementById(panelId.current) : null);
	/** Close a preview — unless the pointer is now over the panel, in which case once it leaves it. */
	const leave = () =>
		later(() => {
			if (engaged.peek()) return;
			const el = panel();
			if (el?.matches(":hover")) {
				el.addEventListener("pointerleave", leave, { once: true });
				return;
			}
			open.value = false;
		}, CLOSE_DELAY);
	useEffect(() => clear, []);

	const preview: PreviewHandlers = openOnHover
		? {
			onPointerEnter: (e) => {
				if (e.pointerType === "mouse" && !onPhone()) later(() => (open.value = true), OPEN_DELAY);
			},
			onPointerLeave: (e) => {
				if (e.pointerType === "mouse" && !engaged.peek()) leave();
			},
			onFocus: (e) => {
				if (!e.currentTarget.matches(":focus-visible") || onPhone()) return;
				clear();
				open.value = true;
			},
			onBlur: (e) => {
				const to = e.relatedTarget as Node | null;
				if (engaged.peek() || (to && panel()?.contains(to))) return;
				leave();
			},
		}
		: {};

	return (
		<>
			{sheetUsed.value && <HintSheet open={sheetOpen} title={label}>{children}</HintSheet>}
			<Popover
				label={label}
				placement={placement}
				class={cx("ui-hint__panel", className)}
				open={open}
				trapFocus={!openOnHover || engaged.value}
				onOpenChange={(next) => {
					if (!next) engaged.value = false;
				}}
				trigger={(api) => {
					panelId.current = api.panelId;
					return (
						<button
							type="button"
							ref={api.ref as RefObject<HTMLButtonElement | null>}
							class="ui-hint__trigger ui-hit"
							aria-label={label}
							aria-expanded={api.expanded || sheetOpen.value ? "true" : "false"}
							aria-controls={api.panelId}
							onClick={() => {
								clear();
								if (onPhone()) {
									sheetUsed.value = true;
									sheetOpen.value = true;
									return;
								}
								// A preview already showing is ENGAGED by the click rather than closed by it.
								if (openOnHover && open.peek() && !engaged.peek()) {
									engaged.value = true;
									return;
								}
								engaged.value = !open.peek();
								api.toggle();
							}}
							{...preview}
						>
							<Icon name="help" size="xs" />
						</button>
					);
				}}
			>
				<div class="ui-hint__body">{children}</div>
			</Popover>
		</>
	);
}
