import type { ComponentChildren, JSX, RefObject, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import "../styles/popover.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { useFloating } from "../../hooks/useFloating.ts";
import { useDismiss } from "../../hooks/useDismiss.ts";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { usePresence } from "../../overlay/core/usePresence.ts";
import { BodyPortal } from "../../overlay/components/BodyPortal.tsx";
import { useControllable } from "../../hooks/useControllable.ts";
import { useOverlayStack } from "../../hooks/useOverlayStack.ts";
import { useId } from "../../hooks/useId.ts";
import type { Placement } from "../../types/mod.ts";
import type { BoundarySource, Side } from "../../hooks/useFloating.ts";
import type { Bindable } from "../../fields/types/mod.ts";

// #region Props
/** Imperative handle passed to the {@link PopoverProps.trigger} render-prop. */
export interface PopoverTriggerApi {
	/** Attach to the trigger element so the popover can anchor to it. */
	ref: RefObject<HTMLElement | null>;
	/** Toggle open/closed. */
	toggle: () => void;
	/** Open the popover. */
	open: () => void;
	/** Close the popover. */
	close: () => void;
	/** Current open state (wire to `aria-expanded`). */
	expanded: boolean;
	/** Id of the popover panel (wire to `aria-controls`). */
	panelId: string;
}

/** Props for {@link Popover} (aliased as {@link OverlayPanel}). */
export interface PopoverProps {
	/** Controlled/uncontrolled open state. */
	open?: Bindable<boolean>;
	/** Render-prop for the trigger; receives {@link PopoverTriggerApi}. Mutually exclusive with `targetRef`. */
	trigger?: (api: PopoverTriggerApi) => VNode;
	/** Anchor an external element instead of a render-prop trigger; clicking it toggles the panel. */
	targetRef?: RefObject<HTMLElement | null>;
	/**
	 * Accessible name for the panel. Supplying one promotes it to `role="dialog"`; without it the panel
	 * stays an unlabelled generic container, because an unnamed `dialog` announces worse than no role
	 * at all — and most popovers hold a menu or a form whose own semantics already describe them.
	 */
	label?: string;
	/** Preferred side/alignment; flips on overflow (default `bottom-start`). */
	placement?: Placement;
	/**
	 * Higher-level layout zones the panel must never intersect (the site-nav sidebar, the header). It
	 * shifts clear of each — e.g. avoiding a left sidebar pushes the panel right, past a
	 * `bottom-end`/viewport clamp that would otherwise let it slide under the rail. Accepts CSS
	 * selectors (re-measured live), refs, or rects (see `BoundarySource`).
	 */
	avoid?: readonly BoundarySource[];
	/**
	 * Viewport edges the panel MAY overflow into a lower-level zone (e.g. a header search dropping into
	 * the body). Relaxes the viewport clamp on those sides; `avoid` zones still constrain.
	 */
	allowOverflow?: readonly Side[];
	/** Render a small directional arrow toward the anchor. */
	arrow?: boolean;
	/** Match the panel width to the anchor. */
	matchWidth?: boolean;
	/** Outside-pointer dismissal (default `true`). */
	dismissable?: boolean;
	/** Close on Escape (default `true`). */
	closeOnEscape?: boolean;
	/**
	 * Focus this element on open instead of the panel's first tabbable — a picker lands on the CURRENT
	 * choice rather than on whichever item happens to be listed first.
	 */
	initialFocusRef?: RefObject<HTMLElement | null>;
	/** Focus `initialFocusRef` itself even when it is not tabbable (a `tabindex="-1"` panel root). */
	initialFocusSelf?: boolean;
	/**
	 * Return focus to the element focused before opening when the panel closes (default `true`).
	 * `false` for a panel whose owner places focus itself — an emoji picker hands it back to the
	 * message field at its caret, and an outside click leaves it where the click put it.
	 */
	restoreFocus?: boolean;
	/**
	 * Move focus into the panel and keep Tab inside it while open (default `true`). `false` for a
	 * panel shown as a PREVIEW — a hint revealed on hover or on keyboard focus of its trigger — where
	 * pulling focus away from the trigger would hijack the reader's place; it may flip to `true` while
	 * open (the reader then clicks the trigger), which moves focus in at that moment.
	 */
	trapFocus?: boolean;
	/** Fired whenever the open state changes. */
	onOpenChange?: (open: boolean) => void;
	/** Extra class(es) merged onto the panel. */
	class?: string;
	/** Panel contents. */
	children?: ComponentChildren;
}
// #endregion

/**
 * Popover — a click-triggered, anchored flyout holding arbitrary content (also exported as
 * {@link OverlayPanel}). Anchored by {@link useFloating} (flips on overflow), dismissed on
 * outside-pointer/Escape ({@link useDismiss}), and focus-managed by {@link useFocusTrap} (initial
 * focus in, restore out, Tab cycles). `role="dialog"`; the trigger wires `aria-expanded`/`aria-controls`
 * via the render-prop api. An optional arrow points at the anchor. Presence animates the exit.
 *
 * The PANEL is projected into `document.body` via {@link BodyPortal} while the trigger stays in place.
 * A `position: fixed` panel that stays in the tree is not safe: an ancestor with `overflow: clip`
 * clips it outright, one with `transform`/`filter`/`backdrop-filter` re-bases it, and one that is a
 * stacking context (a `position: sticky` nav lane) caps its paint order. The authenticated shell's
 * middle-nav lane is all three, so panels opened from the lane were clipped to nothing.
 */
export function Popover(props: PopoverProps): JSX.Element {
	const {
		open,
		trigger,
		targetRef,
		label,
		placement = "bottom-start",
		avoid,
		allowOverflow,
		arrow = false,
		matchWidth = false,
		dismissable = true,
		closeOnEscape = true,
		initialFocusRef,
		initialFocusSelf = false,
		restoreFocus = true,
		trapFocus = true,
		onOpenChange,
		class: className,
		children,
	} = props;

	const ctrl = useControllable<boolean>(open, false, onOpenChange);
	const isOpen = ctrl.signal.value;
	const { mounted, state } = usePresence(isOpen, 150);

	const localTriggerRef = useRef<HTMLElement>(null);
	const anchorRef = targetRef ?? localTriggerRef;
	const panelRef = useRef<HTMLDivElement>(null);
	const panelId = useId(undefined, "popover");

	const stack = useOverlayStack({ active: mounted, layer: "popover" });
	const floating = useFloating({
		open: mounted,
		triggerRef: anchorRef,
		panelRef,
		placement,
		matchWidth,
		avoid,
		allowOverflow,
	});

	const openFn = () => ctrl.set(true);
	const closeFn = () => ctrl.set(false);
	const toggle = () => ctrl.set(!ctrl.get());

	// A popover is non-modal — the page beneath stays scrollable and clickable — so focus is confined
	// for keyboard convenience only and the background is NOT marked inert. Hiding a live page from
	// assistive tech would misdescribe what is actually interactive.
	useFocusTrap({
		active: mounted && trapFocus,
		containerRef: panelRef,
		initialFocusRef,
		initialFocusSelf,
		restoreFocus,
		inertBackground: false,
	});
	useDismiss({
		open: mounted,
		enabled: stack.isTop,
		onDismiss: closeFn,
		panelRef,
		triggerRef: anchorRef,
		closeOnEscape,
		closeOnOutside: dismissable,
	});

	// #region External-anchor wiring
	useEffect(() => {
		const el = targetRef?.current;
		if (!el) return;
		const onClick = () => toggle();
		el.addEventListener("click", onClick);
		el.setAttribute("aria-haspopup", "dialog");
		el.setAttribute("aria-controls", panelId);
		return () => el.removeEventListener("click", onClick);
	}, [targetRef?.current]);

	useEffect(() => {
		targetRef?.current?.setAttribute("aria-expanded", String(isOpen));
	}, [isOpen, targetRef?.current]);
	// #endregion

	const api: PopoverTriggerApi = {
		ref: localTriggerRef,
		toggle,
		open: openFn,
		close: closeFn,
		expanded: isOpen,
		panelId,
	};

	return (
		<>
			{trigger?.(api)}
			{mounted && (
				<BodyPortal>
					<div
						ref={panelRef}
						id={panelId}
						role={label ? "dialog" : undefined}
						aria-label={label}
						data-state={state}
						class={cx(
							"ui-popover ui-menu-surface",
							arrow && "ui-popover--arrow",
							`ui-popover--${floating?.placement ?? placement}`,
							className,
						)}
						style={styleVars({
							"--float-top": floating ? `${floating.top}px` : undefined,
							"--float-left": floating ? `${floating.left}px` : undefined,
							"--float-width": floating && matchWidth ? `${floating.width}px` : undefined,
							"--float-available-h": floating?.availableHeight != null
								? `${floating.availableHeight}px`
								: undefined,
							"--z-portal": String(stack.zIndex),
						})}
						tabIndex={-1}
					>
						{arrow && <span class="ui-popover__arrow" aria-hidden="true" />}
						<div class="ui-popover__content">{children}</div>
					</div>
				</BodyPortal>
			)}
		</>
	);
}

/** PrimeReact-parity alias for {@link Popover}. */
export const OverlayPanel = Popover;
