import type { ComponentChildren, JSX, RefObject, VNode } from "preact";
import { useRef } from "preact/hooks";
import "../styles/drawer.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { Portal } from "../../overlay/components/Portal.tsx";
import { Backdrop } from "../../overlay/islands/Backdrop.tsx";
import { usePresence } from "../../overlay/core/usePresence.ts";
import { useControllable } from "../../hooks/useControllable.ts";
import { useOverlayStack } from "../../hooks/useOverlayStack.ts";
import { useFocusTrap } from "../../hooks/useFocusTrap.ts";
import { useDismiss } from "../../hooks/useDismiss.ts";
import { useId } from "../../hooks/useId.ts";
import type { Edge } from "../../types/mod.ts";
import type { Bindable } from "../../fields/types/mod.ts";
import { Icon } from "../../icons/mod.ts";
import { DrawerRegions } from "../components/DrawerRegions.tsx";

// #region Props
/** Props for {@link Drawer} (aliased as {@link Sidebar}). */
export interface DrawerProps {
	/** Visibility — raw boolean (uncontrolled) or `Signal<boolean>` (controlled). */
	visible: Bindable<boolean>;
	/** Edge the panel docks to; `full` covers the viewport (default `left`). */
	position?: Edge;
	/** Header content — plain title string or a full node. */
	header?: string | VNode;
	/**
	 * Controls for the header bar, placed before the close button — never inside the title heading
	 * (e.g. a record viewer's previous/next stepper).
	 */
	actions?: ComponentChildren;
	/**
	 * Icon-only tools placed immediately before the close button (e.g. Share and Save on a record
	 * viewer). Text-variant `Button`s here take the close button's size and muted ink (§B.8.5).
	 */
	tools?: ComponentChildren;
	/**
	 * Focus this element itself on open instead of the first tabbable — a `tabindex="-1"` reading
	 * region can take focus without entering the tab order.
	 */
	initialFocusRef?: RefObject<HTMLElement | null>;
	/**
	 * Where focus goes when the drawer closes, instead of back to the element that opened it — read
	 * at close, so set `.current` just before closing (a table-of-contents sheet points it at the
	 * heading the reader chose). Empty, focus returns to the opener as usual.
	 */
	returnFocusRef?: RefObject<HTMLElement | null>;
	/**
	 * Id of the element that names the dialog when the name lives in the body rather than in
	 * `header` — a detail panel whose own title is the one heading. Wins over `header`.
	 */
	labelledBy?: string;
	/** Render a backdrop + trap focus + lock scroll (default `true`). */
	modal?: boolean;
	/** Allow outside-pointer / backdrop dismissal (default `true`). */
	dismissable?: boolean;
	/** Show the header close (×) button (default `true`). */
	closable?: boolean;
	/** Lock body scroll while open (default `true`). */
	blockScroll?: boolean;
	/** Close on Escape when top-most (default `true`). */
	closeOnEscape?: boolean;
	/**
	 * Panel extent along its docking axis (CSS length; width for left/right, height for top/bottom).
	 * Omit it: the default is the `--drawer-w` / `--drawer-h` contract every drawer shares (§B.10.1).
	 */
	size?: string;
	/**
	 * Draw it as the phone's small sheet (§D.3): glass, rounded at the top, as tall as what it holds up to
	 * a cap, clear of the notch and the home indicator, with a 44px close. For `position="bottom"` with
	 * `size="auto"`.
	 */
	sheet?: boolean;
	/** Fired whenever visibility changes. */
	onVisibleChange?: (visible: boolean) => void;
	/** Extra class(es) merged onto the panel. */
	class?: string;
	/** Drawer body. */
	children?: ComponentChildren;
	/**
	 * Actions pinned below the scrolling body, behind one `--hairline` — never inside it, so a commit
	 * button cannot scroll out of view (§B.10.8).
	 */
	footer?: ComponentChildren;
}
// #endregion

/**
 * Drawer — a panel that slides in from an {@link Edge} (a.k.a. Sidebar). Built on the shared overlay
 * pattern: {@link Portal} layer, {@link Backdrop}, managed z-index + scroll-lock, focus trap, and
 * Escape/outside dismissal (top-most only). `role="dialog"` with `aria-modal` + `aria-labelledby`
 * (when a header is given). Slide direction and resting axis follow `position`; `full` fills the
 * viewport. Token-duration enter/exit that collapses under reduced motion.
 *
 * It lets go of the page the moment it is told to close, not when it has finished leaving: focus, scroll
 * and presses go back to the page, and the panel on its way out takes none. So the control that opened it
 * can be pressed again at once, and the panel turns round from where it is.
 */
export function Drawer(props: DrawerProps): JSX.Element | null {
	const {
		visible,
		position = "left",
		header,
		actions,
		tools,
		initialFocusRef,
		returnFocusRef,
		labelledBy,
		modal = true,
		dismissable = true,
		closable = true,
		blockScroll = true,
		closeOnEscape = true,
		size,
		sheet = false,
		onVisibleChange,
		class: className,
		children,
		footer,
	} = props;

	const ctrl = useControllable<boolean>(visible, false, onVisibleChange);
	const isOpen = ctrl.signal.value;
	const { mounted, state } = usePresence(isOpen);
	const live = mounted && isOpen;

	const panelRef = useRef<HTMLDivElement>(null);
	const rootId = useId(undefined, "drawer");
	const titleId = `${rootId}-title`;

	const stack = useOverlayStack({
		active: live,
		lockScroll: blockScroll && modal,
		layer: "modal",
	});
	const close = () => ctrl.set(false);

	useFocusTrap({
		active: live && modal,
		containerRef: panelRef,
		initialFocusRef,
		initialFocusSelf: true,
		returnFocusRef,
		inertBackground: modal,
	});
	useDismiss({
		open: live,
		enabled: stack.isTop,
		onDismiss: close,
		panelRef,
		closeOnEscape,
		closeOnOutside: false,
	});

	if (!mounted) return null;

	const axis = position === "left" || position === "right" ? "inline" : "block";
	const sizeVars = size
		? styleVars(axis === "inline" ? { "--drawer-size": size } : { "--drawer-size-block": size })
		: undefined;

	return (
		<Portal zIndex={stack.zIndex}>
			{modal && <Backdrop visible={state === "open"} onClick={dismissable ? close : undefined} />}
			<div
				ref={panelRef}
				role="dialog"
				aria-modal={modal || undefined}
				aria-labelledby={labelledBy ?? (header !== undefined ? titleId : undefined)}
				data-state={state}
				inert={!isOpen}
				class={cx(
					"ui-drawer",
					`ui-drawer--${position}`,
					sheet && "ui-drawer--sheet",
					className,
				)}
				style={sizeVars}
				tabIndex={-1}
			>
				{(header !== undefined || closable || actions != null || tools != null) && (
					<div class="ui-drawer__header">
						{header !== undefined && <h2 id={titleId} class="ui-drawer__title">{header}</h2>}
						{actions != null && <div class="ui-drawer__actions">{actions}</div>}
						{tools != null && <div class="ui-drawer__tools">{tools}</div>}
						{closable && (
							<button
								type="button"
								class="ui-drawer__close"
								aria-label="Close"
								onClick={close}
							>
								<Icon name="close" />
							</button>
						)}
					</div>
				)}
				<DrawerRegions footer={footer}>{children}</DrawerRegions>
			</div>
		</Portal>
	);
}

/** PrimeReact-parity alias for {@link Drawer}. */
export const Sidebar = Drawer;
