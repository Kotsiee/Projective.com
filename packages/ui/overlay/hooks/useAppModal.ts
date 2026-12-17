/**
 * `useAppModal` — the one assembly behind every hand-rolled app modal (DESIGN_SYSTEM §B.10.1, the
 * app-modal hook tier; Decision #341, ruling E3 Q17).
 *
 * A modal whose layout `Dialog` cannot hold (a splitter, a two-pane workspace, a full-viewport
 * stage) still needs the same six pieces `Dialog` composes: presence (enter and exit), a
 * {@link BodyPortal} root, a `Backdrop` whose press dismisses through `useBackdropPress`, a
 * claim on the MODAL band of {@link useOverlayStack} with a scroll lock, a {@link useFocusTrap}, and
 * Escape through {@link useDismiss}, owned only while this modal is top-most. This hook wires all six
 * once and returns the parts; it renders no layout, so each modal keeps its own markup and sheet.
 *
 * Two rules are fixed here on purpose, because every app modal needs them and each copy that got one
 * wrong was a defect:
 *  - `layer: "modal"`. `useOverlayStack` defaults to the popover band (1100), and a modal left there
 *    is outranked by the next popover that opens over it.
 *  - `closeOnOutside: false`. The scrim is the only outside-press channel. It lies beneath anything
 *    stacked above, so a press on it can only belong to this modal; an outside-pointer listener as
 *    well would fire twice for one gesture and read a press in a portalled child as "outside".
 *
 * One rule stays with each modal's sheet, because the hook renders no layout: the panel must be
 * positioned (`position: relative` at least). The scrim is `position: absolute`, so a static panel
 * paints beneath it once its enter transition settles: blurred by the scrim, with every press
 * landing on the scrim and dismissing.
 *
 * @example
 * const modal = useAppModal({ open, onClose, label: "Share" });
 * if (!modal.mounted) return null;
 * const z = String(modal.stack.zIndex);
 * return (
 *   <modal.Portal>
 *     <div class="fsh" data-state={modal.state} style={styleVars({ "--ovl-z": z })}>
 *       <Backdrop {...modal.backdrop} />
 *       <div {...modal.panel} class="fsh__panel">…</div>
 *     </div>
 *   </modal.Portal>
 * );
 */
import type { RefObject } from "preact";
import { useRef } from "preact/hooks";
import type { ReadonlySignal } from "@preact/signals";
import { BodyPortal } from "../components/BodyPortal.tsx";
import { type PresenceState, usePresence } from "../core/usePresence.ts";
import { type OverlayStackState, useOverlayStack } from "../../hooks/useOverlayStack.ts";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { useDismiss } from "../../hooks/useDismiss.ts";

// #region Options
/** Options for {@link useAppModal}. */
export interface AppModalOptions {
	/**
	 * Whether the owner wants the modal open. A Signal is read during render, so the component
	 * re-renders when it flips; a boolean is the caller's own derived state (a prop, or
	 * `open && subject !== null`). Nothing is seeded once, so both stay live (unlike `Dialog`'s
	 * `visible`). A modal its parent mounts only while open passes `true`.
	 */
	open: boolean | ReadonlySignal<boolean>;
	/** Called on Escape while this modal is top-most, and on a press on the scrim. */
	onClose: () => void;
	/** The dialog's accessible name (`aria-label`). Pass this or {@link labelledBy}. */
	label?: string;
	/** The id of the element that names the dialog (`aria-labelledby`), instead of {@link label}. */
	labelledBy?: string;
	/**
	 * Where focus enters on open, instead of the panel's first tabbable. A ref to a non-focusable
	 * wrapper is a scope: its first tabbable is used.
	 */
	initialFocus?: RefObject<HTMLElement | null>;
	/**
	 * Where focus goes on close instead of the element focused before the modal opened, when the
	 * ref holds a connected element at that moment.
	 */
	returnFocus?: RefObject<HTMLElement | null>;
	/**
	 * Return focus on close (default `true`). A modal that places focus itself once it is gone
	 * passes `false`.
	 */
	restoreFocus?: boolean;
	/**
	 * Whether a press on the scrim dismisses (default `true`). A modal holding unsaved choices passes
	 * `false` while they would be lost; Escape still closes it.
	 */
	dismissOnBackdrop?: boolean;
	/**
	 * An element the modal renders IN PLACE, inside the surface that opened it. It links this
	 * portalled modal to its opener in the overlay registry ({@link useDismiss}'s `hostRef`).
	 */
	hostRef?: RefObject<HTMLElement | null>;
	/**
	 * Play the enter and exit transition (default `true`): the modal stays mounted with `state`
	 * `"closed"` for the exit, then unmounts. `false` mounts and unmounts with `open` in the same
	 * render, for a modal whose sheet has no transition.
	 */
	presence?: boolean;
}
// #endregion

// #region Result
/**
 * Props for the scrim: spread them onto `Backdrop`. Declared here rather than picked from
 * `BackdropProps`, so the hook's module graph stays free of the scrim's stylesheet and the hook can
 * be imported where no CSS loads (a unit test).
 */
export interface AppModalBackdropProps {
	/** Opaque and interactive while the presence phase is `"open"`; fades out through the exit. */
	visible: boolean;
	/** The dismissing press; `undefined` for an inert scrim ({@link AppModalOptions.dismissOnBackdrop}). */
	onClick?: () => void;
}

/** Props for the dialog panel: spread them onto the element that holds the modal's content. */
export interface AppModalPanelProps {
	/** The focus-trap container and the dismiss panel. */
	ref: RefObject<HTMLDivElement | null>;
	role: "dialog";
	"aria-modal": "true";
	"aria-label"?: string;
	"aria-labelledby"?: string;
	/** Focusable by script, never by Tab: the trap's fallback when the panel holds no tabbable. */
	tabIndex: -1;
}

/** What {@link useAppModal} returns: everything the modal renders, and nothing about its layout. */
export interface AppModal {
	/** Whether the modal is in the DOM: open, or playing its exit. Render nothing while `false`. */
	mounted: boolean;
	/** The presence phase, for the sheet's `[data-state]` enter and exit transition. */
	state: PresenceState;
	/**
	 * The claim on the modal band: `zIndex` to publish on the layer root (through the sheet's own
	 * custom property), and `isTop`, whether this modal owns Escape and its own shortcuts right now.
	 */
	stack: OverlayStackState;
	/** The portal target. Render the whole layer, scrim and panel, inside it. */
	Portal: typeof BodyPortal;
	/** Spread onto `Backdrop`: the scrim's visibility and its dismissing press. */
	backdrop: AppModalBackdropProps;
	/** The panel element, for a caller that reads it (an initial-focus resolver, a scroll target). */
	panelRef: RefObject<HTMLDivElement | null>;
	/** Spread onto the dialog panel. */
	panel: AppModalPanelProps;
}
// #endregion

/**
 * Wire one app modal's presence, portal, scrim, stack claim, focus trap and Escape. See the module
 * documentation for the two rules it fixes.
 */
export function useAppModal(opts: AppModalOptions): AppModal {
	const {
		onClose,
		label,
		labelledBy,
		initialFocus,
		returnFocus,
		restoreFocus = true,
		dismissOnBackdrop = true,
		hostRef,
		presence = true,
	} = opts;
	const open = typeof opts.open === "boolean" ? opts.open : opts.open.value;

	// Without presence the hook still calls `usePresence` (hooks run unconditionally) but holds it
	// closed, so it schedules nothing and never re-renders the caller.
	const phase = usePresence(presence && open);
	const mounted = presence ? phase.mounted : open;
	const state: PresenceState = presence ? phase.state : open ? "open" : "closed";

	const panelRef = useRef<HTMLDivElement>(null);
	const stack = useOverlayStack({ active: mounted, lockScroll: true, layer: "modal" });
	useFocusTrap({
		active: mounted,
		containerRef: panelRef,
		initialFocusRef: initialFocus,
		returnFocusRef: returnFocus,
		restoreFocus,
	});
	useDismiss({
		open: mounted,
		enabled: stack.isTop,
		onDismiss: onClose,
		panelRef,
		hostRef,
		closeOnOutside: false,
	});

	return {
		mounted,
		state,
		stack,
		Portal: BodyPortal,
		backdrop: { visible: state === "open", onClick: dismissOnBackdrop ? onClose : undefined },
		panelRef,
		panel: {
			ref: panelRef,
			role: "dialog",
			"aria-modal": "true",
			"aria-label": label,
			"aria-labelledby": labelledBy,
			tabIndex: -1,
		},
	};
}
