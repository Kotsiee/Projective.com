import type {
	ComponentChildren,
	JSX,
	RefObject,
	TargetedMouseEvent,
	TargetedPointerEvent,
	VNode,
} from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "../styles/action-menu.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { useId } from "../../hooks/useId.ts";
import { useFloating } from "../../hooks/useFloating.ts";
import type { BoundarySource, FloatingState } from "../../hooks/useFloating.ts";
import { useDismiss } from "../../hooks/useDismiss.ts";
import { pushEscapeLayer } from "../../hooks/escape-stack.ts";
import { registerOverlay } from "../../hooks/overlay-registry.ts";
import { useOverlayStack } from "../../hooks/useOverlayStack.ts";
import { useSyncCleanupEffect } from "../../hooks/useSyncCleanupEffect.ts";
import { useControllable } from "../../hooks/useControllable.ts";
import { BodyPortal } from "../../overlay/components/BodyPortal.tsx";
import { useDismissOnLeave } from "../hooks/useDismissOnLeave.ts";
import type { PopoverTriggerApi } from "../../feedback/islands/Popover.tsx";
import type { Bindable } from "../../fields/types/mod.ts";
import type { MenuItem, Placement } from "../../types/mod.ts";
import { activate, edgeFocusable } from "../core/menu.ts";
import {
	appendTypeahead,
	closeFrom,
	escapeStep,
	type HoverDecision,
	isEmptyRow,
	isReadable,
	isSplit,
	isSubmenu,
	type MenuPath,
	opensOnContextMenu,
	openSubmenu,
	type Point,
	resolveHover,
	resolveLevels,
	resolveMenuKey,
	submenuRows,
	type TypeaheadState,
	typeaheadTarget,
} from "../core/menu-tree.ts";
import {
	type ActionMenuRowHandlers,
	actionMenuRowId,
	ActionMenuRows,
} from "../components/ActionMenuRows.tsx";
import {
	claimSurface,
	type ContextPoint,
	type ContextSurfaceExclude,
	type ContextSurfaceSource,
	isContextMenuKey,
	isExcluded,
	KEYBOARD_CONTEXT_WINDOW_MS,
	resolveSurface,
	shouldOpenContextMenu,
} from "../core/context-surface.ts";

// #region Props
/** Options for {@link useActionMenu}: everything {@link ActionMenu} takes but its trigger. */
export interface UseActionMenuOptions {
	/**
	 * Rows; any row with `items` cascades into a flyout submenu, to any depth. A function is read as the
	 * menu opens and on each redraw while it is open, never while it is closed, so it may ask the
	 * document for state no signal carries.
	 */
	model: MenuItem[] | (() => MenuItem[]);
	/**
	 * The card or list item this menu belongs to. Right-click, the ContextMenu key and Shift+F10 on it
	 * open the same rows at the pointer (or under the focused element), instead of the browser's menu.
	 */
	surface?: ContextSurfaceSource;
	/**
	 * What in the `surface` keeps the browser's own menu, as a selector or a test — the header bar
	 * leaves its links and buttons to the browser, so only its empty space opens this menu.
	 */
	surfaceExclude?: ContextSurfaceExclude;
	/**
	 * Open the `surface`'s menu over a live text selection too, rather than leaving that right-click to
	 * the browser. For a surface whose own menu carries Copy (a document canvas). Default `false`.
	 */
	surfaceSelection?: boolean;
	/** Accessible name of the root `role="menu"`. */
	"aria-label": string;
	/** Root panel placement; flips on overflow (default `bottom-end`). */
	placement?: Placement;
	/** Layout zones the root panel must stay clear of (forwarded to `useFloating`). */
	avoid?: readonly BoundarySource[];
	/** Controlled/uncontrolled open state. */
	open?: Bindable<boolean>;
	/** Fired whenever the open state changes. */
	onOpenChange?: (open: boolean) => void;
	/** Extra class(es) merged onto every panel (root and flyouts). */
	class?: string;
}

/** Props for {@link ActionMenu}. */
export interface ActionMenuProps extends UseActionMenuOptions {
	/**
	 * Render-prop for the trigger — the same contract as `Popover`. Attach `api.ref` to a native element.
	 * Omit it for a surface that has no kebab but still opens this menu on right-click.
	 */
	trigger?: (api: PopoverTriggerApi) => VNode;
}

/** What {@link useActionMenu} hands back. */
export interface ActionMenuBinding<T extends HTMLElement = HTMLElement> {
	/** Attach to the item, unless `surface` was given: a right-click on it opens the menu. */
	surfaceRef: RefObject<T | null>;
	/** Spread on the item's native kebab `<button>`: a click on it opens the same menu. */
	triggerProps: {
		ref: RefObject<HTMLButtonElement | null>;
		type: "button";
		"aria-label": string;
		"aria-haspopup": "menu";
		"aria-expanded": boolean;
		"aria-controls": string | undefined;
		onClick: () => void;
	};
	/** The trigger contract itself, for a control that is not a native button. */
	api: PopoverTriggerApi;
	/** The menu. Render it once, anywhere inside the item. */
	menu: JSX.Element;
}
// #endregion

interface HoverState {
	trail: Point[];
	timer: ReturnType<typeof setTimeout> | undefined;
	pending: { depth: number; signature: string } | null;
	row: { depth: number; index: number } | null;
}

interface FlyoutProps {
	id: string;
	anchorId: string;
	rtl: boolean;
	zIndex: number;
	rootId: string;
	class?: string;
	onPointerMove: (e: TargetedPointerEvent<HTMLDivElement>) => void;
	onPointerDown: (e: TargetedPointerEvent<HTMLDivElement>) => void;
	onPointerEnter: (e: TargetedPointerEvent<HTMLDivElement>) => void;
	onContextMenu: (e: TargetedMouseEvent<HTMLDivElement>) => void;
	children: ComponentChildren;
}

const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

function selectingText(): boolean {
	return (globalThis.getSelection?.()?.toString().trim().length ?? 0) > 0;
}

function keepInsideMenu(e: TargetedMouseEvent<HTMLDivElement>): void {
	e.preventDefault();
	e.stopPropagation();
}

function floatVars(floating: FloatingState | null, zIndex: number) {
	return styleVars({
		"--float-top": floating ? `${floating.top}px` : undefined,
		"--float-left": floating ? `${floating.left}px` : undefined,
		"--float-available-h": floating?.availableHeight != null
			? `${floating.availableHeight}px`
			: undefined,
		"--z-portal": String(zIndex),
	});
}

function ActionMenuFlyout(props: FlyoutProps): JSX.Element {
	const panelRef = useRef<HTMLDivElement>(null);
	const anchorRef = useRef<HTMLElement>(null);
	anchorRef.current = typeof document === "undefined"
		? null
		: document.getElementById(props.anchorId);

	const floating = useFloating({
		open: true,
		triggerRef: anchorRef,
		panelRef,
		placement: props.rtl ? "left-start" : "right-start",
		offset: 2,
	});

	useSyncCleanupEffect(() => {
		if (typeof document === "undefined") return;
		return registerOverlay(props.id, {
			panel: () => panelRef.current,
			trigger: () => document.getElementById(props.anchorId),
		});
	}, [props.id, props.anchorId]);

	return (
		<BodyPortal>
			<div
				ref={panelRef}
				id={props.id}
				role="menu"
				aria-labelledby={props.anchorId}
				data-action-menu={props.rootId}
				class={cx("ui-action-menu ui-menu-surface", "ui-action-menu--sub", props.class)}
				style={floatVars(floating, props.zIndex)}
				onPointerMove={props.onPointerMove}
				onPointerDown={props.onPointerDown}
				onPointerEnter={props.onPointerEnter}
				onContextMenu={props.onContextMenu}
			>
				{props.children}
			</div>
		</BodyPortal>
	);
}

/**
 * ActionMenu — the kebab/action menu primitive: a trigger render-prop opening a portalled
 * `role="menu"` whose parent rows cascade into flyout submenus to any depth.
 *
 * Every panel (root and each flyout) renders through `BodyPortal`, so a menu opened inside a card, a
 * scroll container or the sticky lane is never clipped. Flyouts sit `right-start` (`left-start` in
 * RTL), flip when there is no room and clamp into the viewport. Each flyout registers as owned by its
 * parent row, so presses inside any flyout are inside the menu and an outside press closes the tree.
 *
 * An open menu closes on an outside press, when the scroller it hangs in moves, when the window loses
 * focus and when the page changes under it (`useDismissOnLeave`). A `choice` row draws a tick while
 * `checked`, and a `keepOpen` row runs with the menu left open.
 *
 * Keyboard: Up/Down/Home/End rove (disabled rows included, so their reason is readable), typeahead
 * jumps, Right/Enter/Space open a submenu onto its first row, Left closes one level, Escape closes
 * one level and at the root returns focus to the trigger, Tab closes everything. Escape is taken
 * through the shared escape stack, so only the top overlay ever sees it. Mouse hover opens submenus
 * with aim tolerance; touch taps toggle them. A terminal row runs its `command`, closes the tree and
 * returns focus to the trigger. A split row (a parent with its own `url` or `command`) runs on a click,
 * Enter or Space and unfolds on hover, ArrowRight or a touch tap; with `submenuOn: "contextmenu"` it
 * draws no caret, ignores hover and a touch tap runs it, and only a right-click on the row (or
 * ArrowRight / the ContextMenu key) unfolds it. `surfaceExclude` leaves chosen descendants of the
 * surface (links, buttons) to the browser's own menu. Every `url` row is an anchor, so a
 * middle-click opens it in a new tab. Rows may change while the menu is open (a list read on demand);
 * if that drops focus, it returns to the first row.
 *
 * Given a `surface` (the card or list item), the same rows open on right-click at the pointer, and on
 * the ContextMenu key or Shift+F10 under the focused element — one menu per entity, whichever way it
 * is asked for. A right-click this menu takes stops there, so no surface around it opens a second one.
 * The browser keeps the event in editable text, over a selection, on Shift+right-click and when an
 * inner surface already took it; a right-click inside the open menu never reaches the browser's menu.
 * Focus returns to whatever held it before the right-click.
 *
 * @example
 * ```tsx
 * <ActionMenu
 *   aria-label={`Actions for ${name}`}
 *   model={[
 *     { label: "Invite to stage", icon: "user-plus", emptyLabel: "No open stages",
 *       items: stages.map((s) => ({ label: s.name, command: () => invite(s.id) })) },
 *     { separator: true },
 *     { label: "Remove", icon: "trash", danger: true, command: remove },
 *   ]}
 *   trigger={(api) => (
 *     <button ref={api.ref as RefObject<HTMLButtonElement | null>} aria-haspopup="menu"
 *       aria-expanded={api.expanded} aria-controls={api.panelId} onClick={api.toggle}>…</button>
 *   )}
 * />
 * ```
 */
export function ActionMenu(props: ActionMenuProps): JSX.Element {
	const { api, menu } = useActionMenu(props);
	return (
		<>
			{props.trigger?.(api)}
			{menu}
		</>
	);
}

/**
 * useActionMenu — {@link ActionMenu} without the render-prop: one model behind an item's kebab and its
 * right-click, as a ref, a set of button props and the menu itself.
 *
 * The caller re-renders as the menu opens and as a submenu opens or closes. Where that is dear, a long
 * list or a whole page, use the component, which keeps those renders to itself.
 *
 * @example
 * ```tsx
 * const { surfaceRef, triggerProps, menu } = useActionMenu<HTMLLIElement>({
 *   model: folderRows(folder),
 *   "aria-label": `Actions for ${folder.name}`,
 * });
 * return (
 *   <li ref={surfaceRef}>
 *     {folder.name}
 *     <button {...triggerProps} class="row__kebab"><Icon name="kebab" size="sm" /></button>
 *     {menu}
 *   </li>
 * );
 * ```
 */
export function useActionMenu<T extends HTMLElement = HTMLElement>(
	options: UseActionMenuOptions,
): ActionMenuBinding<T> {
	const {
		surfaceExclude,
		surfaceSelection = false,
		placement = "bottom-end",
		avoid,
		open,
		onOpenChange,
		class: className,
	} = options;
	const ariaLabel = options["aria-label"];
	const surfaceRef = useRef<T>(null);
	const surface: ContextSurfaceSource = options.surface ?? surfaceRef;

	const ctrl = useControllable<boolean>(open, false, onOpenChange);
	const isOpen = ctrl.signal.value;
	const readModel = (): MenuItem[] =>
		typeof options.model === "function" ? options.model() : options.model;
	const model = isOpen ? readModel() : [];
	const path = useSignal<MenuPath>([]);
	const rootId = useId(undefined, "action-menu");
	const triggerRef = useRef<HTMLElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const hover = useRef<HoverState>({ trail: [], timer: undefined, pending: null, row: null });
	const typeahead = useRef<TypeaheadState>({ buffer: "", at: 0 });
	const pointerType = useRef<string>("mouse");
	const point = useSignal<ContextPoint | null>(null);
	const pointRef = useRef<HTMLSpanElement>(null);
	const returnFocus = useRef<HTMLElement | null>(null);
	const pressedOn = useRef<Element | null>(null);
	const anchorRef = useMemo<RefObject<HTMLElement | null>>(
		() => ({
			get current() {
				return point.peek() ? pointRef.current : triggerRef.current;
			},
		}),
		[],
	);

	const tree = resolveLevels(model, path.value);
	const levelId = (depth: number, p: MenuPath = tree.path): string =>
		depth === 0 ? `${rootId}-menu` : `${rootId}-sub-${p.slice(0, depth).join("-")}`;
	const rowEl = (depth: number, index: number): HTMLElement | null =>
		typeof document === "undefined"
			? null
			: document.getElementById(actionMenuRowId(levelId(depth, path.peek()), index));
	// Only while open: a getter surface reads the DOM, which a server render does not have.
	const directionSource = isOpen ? (triggerRef.current ?? resolveSurface(surface)) : null;
	const rtl = typeof getComputedStyle === "function" && directionSource
		? getComputedStyle(directionSource).direction === "rtl"
		: false;

	const stack = useOverlayStack({ active: isOpen, layer: "popover" });
	const atPoint = point.value !== null;
	const floating = useFloating({
		open: isOpen,
		triggerRef: anchorRef,
		panelRef,
		placement: atPoint ? (rtl ? "bottom-end" : "bottom-start") : placement,
		offset: atPoint ? 2 : undefined,
		avoid,
	});

	// #region Open / close
	const clearHover = () => {
		const h = hover.current;
		if (h.timer !== undefined) clearTimeout(h.timer);
		h.timer = undefined;
		h.pending = null;
	};

	const focusReturnTarget = (): HTMLElement | null => {
		const prior = returnFocus.current;
		if (point.peek() && prior?.isConnected) return prior;
		return triggerRef.current;
	};

	const closeAll = (restoreFocus: boolean, preventScroll = false) => {
		clearHover();
		hover.current.row = null;
		if (path.peek().length > 0) path.value = [];
		const target = restoreFocus ? focusReturnTarget() : null;
		if (ctrl.get()) ctrl.set(false);
		point.value = null;
		target?.focus({ preventScroll });
	};

	const openFromTrigger = () => {
		point.value = null;
		ctrl.set(true);
	};

	const setPath = (next: MenuPath) => {
		path.value = next;
	};

	const withinTree = (node: Element | null): boolean =>
		!!node?.closest?.(`[data-action-menu="${rootId}"]`);

	const focusLater = (depth: number, index: number) => {
		if (index < 0) return;
		setTimeout(() => {
			const active = document.activeElement;
			const free = !active || active === document.body || active === triggerRef.current ||
				withinTree(active) || !!resolveSurface(surface)?.contains(active);
			if (free) rowEl(depth, index)?.focus();
		}, 0);
	};

	const onEscape = () => {
		const step = escapeStep(tree.path);
		if (step.type === "close-all") {
			closeAll(true);
			return;
		}
		clearHover();
		setPath(step.path);
		rowEl(step.focus.depth, step.focus.index)?.focus();
	};

	useDismiss({
		open: isOpen,
		enabled: stack.isTop,
		onDismiss: () => closeAll(false),
		panelRef,
		triggerRef,
		closeOnEscape: false,
	});

	useDismissOnLeave({
		open: isOpen,
		origin: () => (point.peek() ? pressedOn.current : triggerRef.current),
		// A blur with the document still focused is an iframe taking it, which must keep it.
		onLeave: (reason) =>
			closeAll(reason === "scroll" || (reason === "blur" && !document.hasFocus()), true),
	});

	const live = useRef({ isTop: stack.isTop, onEscape });
	live.current = { isTop: stack.isTop, onEscape };

	useSyncCleanupEffect(() => {
		if (!isOpen) return;
		return pushEscapeLayer({
			enabled: () => live.current.isTop,
			closeOnEscape: () => true,
			dismiss: () => live.current.onEscape(),
		});
	}, [isOpen]);

	useEffect(() => {
		if (!isOpen) {
			clearHover();
			hover.current.row = null;
			if (path.peek().length > 0) path.value = [];
			return;
		}
		typeahead.current = { buffer: "", at: 0 };
		focusLater(0, edgeFocusable(resolveLevels(model, []).levels[0], "first", isReadable));
	}, [isOpen]);

	useEffect(() => () => clearHover(), []);

	// Rows may arrive after the menu opens (a list read on demand). When they replace the row that held
	// focus, the cursor falls to the page; put it back on the first row so the keyboard keeps working.
	useEffect(() => {
		if (isOpen && document.activeElement === document.body) {
			focusLater(0, edgeFocusable(tree.levels[0], "first", isReadable));
		}
	});
	// #endregion

	// #region Context surface
	const openAt = (at: ContextPoint) => {
		const active = document.activeElement;
		returnFocus.current = active instanceof HTMLElement && active !== document.body ? active : null;
		const show = () => {
			point.value = at;
			ctrl.set(true);
		};
		if (!ctrl.get()) {
			show();
			return;
		}
		closeAll(false);
		setTimeout(show, 0);
	};

	const surfaceLive = useRef({ openAt, readModel, surfaceExclude, surfaceSelection });
	surfaceLive.current = { openAt, readModel, surfaceExclude, surfaceSelection };
	const boundSurface = useRef<{ el: HTMLElement; unbind: () => void } | null>(null);

	useEffect(() => {
		const el = resolveSurface(surface);
		if (boundSurface.current?.el === el) return;
		boundSurface.current?.unbind();
		boundSurface.current = null;
		if (!el) return;
		const release = claimSurface(el);

		let keyboardAt = Number.NEGATIVE_INFINITY;
		const onKeyDown = (e: KeyboardEvent) => {
			if (isContextMenuKey(e.key, e.shiftKey)) keyboardAt = e.timeStamp;
		};
		const onContextMenu = (e: MouseEvent) => {
			const keyboard = e.timeStamp - keyboardAt < KEYBOARD_CONTEXT_WINDOW_MS;
			const target = e.target instanceof Element ? e.target : null;
			const pointer = keyboard ? null : { x: e.clientX, y: e.clientY };
			const open = shouldOpenContextMenu({
				excluded: isExcluded(surfaceLive.current.surfaceExclude, el, target, pointer),
				handled: e.defaultPrevented,
				keyboard,
				shiftKey: e.shiftKey,
				editable: !!target?.closest(EDITABLE),
				selecting: !keyboard && !surfaceLive.current.surfaceSelection && selectingText(),
			});
			if (!open || surfaceLive.current.readModel().length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			keyboardAt = Number.NEGATIVE_INFINITY;
			pressedOn.current = target;
			if (pointer) {
				surfaceLive.current.openAt(pointer);
				return;
			}
			const focused = document.activeElement;
			const box = (focused instanceof HTMLElement && el.contains(focused) ? focused : el)
				.getBoundingClientRect();
			surfaceLive.current.openAt({ x: box.left, y: box.bottom });
		};

		el.addEventListener("keydown", onKeyDown);
		el.addEventListener("contextmenu", onContextMenu);
		boundSurface.current = {
			el,
			unbind: () => {
				release();
				el.removeEventListener("keydown", onKeyDown);
				el.removeEventListener("contextmenu", onContextMenu);
			},
		};
	});

	useEffect(() => () => {
		boundSurface.current?.unbind();
		boundSurface.current = null;
	}, []);
	// #endregion

	// #region Activation
	const openChild = (depth: number, index: number, focusChild: boolean) => {
		const item = tree.levels[depth]?.[index];
		if (!item) return;
		clearHover();
		setPath(openSubmenu(tree.path, depth, index));
		if (focusChild) focusLater(depth + 1, edgeFocusable(submenuRows(item), "first", isReadable));
	};

	const runCommand = (item: MenuItem, event: Event) => {
		if (!item.keepOpen) closeAll(true);
		activate(item, event);
	};
	// #endregion

	// #region Keyboard
	const handlersFor = (depth: number): ActionMenuRowHandlers => ({
		onKeyDown: (e, index) => {
			if (e.key === "Escape") return;
			const items = tree.levels[depth] ?? [];
			const action = resolveMenuKey({
				key: e.key,
				items,
				index,
				depth,
				rtl,
				modifier: e.ctrlKey || e.metaKey || e.altKey,
			});
			if (action.type === "none") return;
			if (action.type === "tab") {
				closeAll(true);
				return;
			}
			e.preventDefault();
			switch (action.type) {
				case "focus":
					if (tree.path.length > depth) setPath(closeFrom(tree.path, depth));
					rowEl(depth, action.index)?.focus();
					break;
				case "open":
					openChild(depth, action.index, true);
					break;
				case "activate": {
					const item = items[action.index];
					if (item.url) rowEl(depth, action.index)?.click();
					else runCommand(item, e);
					break;
				}
				case "close-level": {
					const parent = tree.path[depth - 1];
					setPath(closeFrom(tree.path, depth - 1));
					rowEl(depth - 1, parent)?.focus();
					break;
				}
				case "close-all":
					closeAll(true);
					break;
				case "typeahead": {
					typeahead.current = appendTypeahead(typeahead.current, action.char, Date.now());
					const target = typeaheadTarget(items, index, typeahead.current.buffer);
					if (target < 0) break;
					if (tree.path.length > depth) setPath(closeFrom(tree.path, depth));
					rowEl(depth, target)?.focus();
					break;
				}
			}
		},
		onKeyUp: (e) => {
			if (e.key === " ") e.preventDefault();
		},
		onClick: (e, index) => {
			const item = tree.levels[depth]?.[index];
			if (!item) return;
			if (item.disabled || isEmptyRow(item)) {
				e.preventDefault();
				return;
			}
			if (isSubmenu(item)) {
				// A keyboard press (`detail` 0) or a mouse press runs a split row; touch has no hover to
				// unfold it, so a tap unfolds it and its first row opens it.
				const touch = pointerType.current !== "mouse" && e.detail !== 0;
				if (isSplit(item) && (!touch || opensOnContextMenu(item))) {
					if (item.url) closeAll(true);
					else runCommand(item, e);
					return;
				}
				e.preventDefault();
				if (touch && tree.path[depth] === index) {
					clearHover();
					setPath(closeFrom(tree.path, depth));
				} else {
					openChild(depth, index, false);
				}
				return;
			}
			if (item.url) {
				closeAll(true);
				return;
			}
			runCommand(item, e);
		},
	});
	// #endregion

	// #region Hover intent
	const flyoutBox = (depth: number) => {
		if (tree.path.length <= depth) return null;
		return document.getElementById(levelId(depth + 1))?.getBoundingClientRect() ?? null;
	};

	const commit = (decision: HoverDecision, depth: number) => {
		if (decision.type === "open") setPath(openSubmenu(tree.path, depth, decision.index));
		else if (decision.type === "close") setPath(closeFrom(tree.path, depth));
	};

	const settle = () => {
		const h = hover.current;
		h.timer = undefined;
		h.pending = null;
		const row = h.row;
		if (!row) return;
		const current = resolveLevels(model, path.peek());
		const item = current.levels[row.depth]?.[row.index];
		if (!item) return;
		const last = h.trail[h.trail.length - 1];
		const decision = resolveHover({
			index: row.index,
			item,
			openIndex: current.path[row.depth] ?? -1,
			submenu: null,
			trail: last ? [last] : [],
		});
		const next = decision.type === "open"
			? openSubmenu(current.path, row.depth, decision.index)
			: decision.type === "close"
			? closeFrom(current.path, row.depth)
			: null;
		if (next) path.value = next;
		const active = document.activeElement;
		if (!active || active === document.body || withinTree(active)) {
			document.getElementById(actionMenuRowId(levelId(row.depth, current.path), row.index))
				?.focus({ preventScroll: true });
		}
	};

	const hoverRow = (depth: number, index: number) => {
		const item = tree.levels[depth]?.[index];
		if (!item) return;
		const h = hover.current;
		const sameRow = h.row?.depth === depth && h.row?.index === index;
		h.row = { depth, index };
		const decision = resolveHover({
			index,
			item,
			openIndex: tree.path[depth] ?? -1,
			submenu: flyoutBox(depth),
			trail: h.trail,
		});
		if (decision.type !== "defer" && !sameRow) rowEl(depth, index)?.focus({ preventScroll: true });
		if (decision.type === "idle") {
			clearHover();
			return;
		}
		const signature = decision.type === "open" ? `open:${decision.index}` : decision.type;
		if (
			decision.type !== "defer" && h.pending?.depth === depth && h.pending.signature === signature
		) {
			return;
		}
		clearHover();
		h.pending = { depth, signature };
		h.timer = setTimeout(() => {
			if (decision.type === "defer") {
				settle();
				return;
			}
			h.timer = undefined;
			h.pending = null;
			commit(decision, depth);
		}, decision.delay);
	};

	const panelHandlers = (depth: number) => ({
		onPointerMove: (e: TargetedPointerEvent<HTMLDivElement>) => {
			pointerType.current = e.pointerType;
			if (e.pointerType !== "mouse") return;
			const trail = hover.current.trail;
			trail.push({ x: e.clientX, y: e.clientY });
			if (trail.length > 4) trail.shift();
			const row = e.target instanceof Element
				? e.target.closest<HTMLElement>("[data-index]")
				: null;
			if (!row || !e.currentTarget.contains(row)) return;
			hoverRow(depth, Number(row.dataset.index));
		},
		onPointerDown: (e: TargetedPointerEvent<HTMLDivElement>) => {
			pointerType.current = e.pointerType;
		},
		onPointerEnter: (e: TargetedPointerEvent<HTMLDivElement>) => {
			const pending = hover.current.pending;
			if (e.pointerType === "mouse" && pending && pending.depth < depth) clearHover();
		},
		// A right-click inside the menu never reaches the browser; on a row whose submenu opens that
		// way, it opens it.
		onContextMenu: (e: TargetedMouseEvent<HTMLDivElement>) => {
			keepInsideMenu(e);
			const row = e.target instanceof Element
				? e.target.closest<HTMLElement>("[data-index]")
				: null;
			if (!row || !e.currentTarget.contains(row)) return;
			const index = Number(row.dataset.index);
			const item = tree.levels[depth]?.[index];
			if (item && !item.disabled && opensOnContextMenu(item)) openChild(depth, index, true);
		},
	});
	// #endregion

	const api: PopoverTriggerApi = {
		ref: triggerRef,
		toggle: () => (ctrl.get() ? closeAll(false) : openFromTrigger()),
		open: openFromTrigger,
		close: () => closeAll(false),
		expanded: isOpen,
		panelId: levelId(0),
	};

	const rowsFor = (depth: number) => {
		const openIndex = tree.path[depth] ?? -1;
		return (
			<ActionMenuRows
				items={tree.levels[depth]}
				levelId={levelId(depth)}
				openIndex={openIndex}
				flyoutId={openIndex >= 0 ? levelId(depth + 1) : null}
				handlers={handlersFor(depth)}
				onClose={() => closeAll(true)}
			/>
		);
	};

	const menu = (
		<>
			{isOpen && (
				<BodyPortal>
					{point.value && (
						<span
							ref={pointRef}
							class="ui-action-menu__point"
							aria-hidden="true"
							style={styleVars({
								"--point-x": `${point.value.x}px`,
								"--point-y": `${point.value.y}px`,
							})}
						/>
					)}
					<div
						ref={panelRef}
						id={levelId(0)}
						role="menu"
						aria-label={ariaLabel}
						data-action-menu={rootId}
						class={cx("ui-action-menu ui-menu-surface", className)}
						style={floatVars(floating, stack.zIndex)}
						{...panelHandlers(0)}
					>
						{rowsFor(0)}
					</div>
				</BodyPortal>
			)}
			{isOpen && tree.path.map((index, d) => {
				const depth = d + 1;
				const id = levelId(depth);
				return (
					<ActionMenuFlyout
						key={id}
						id={id}
						anchorId={actionMenuRowId(levelId(d), index)}
						rtl={rtl}
						zIndex={stack.zIndex + depth}
						rootId={rootId}
						class={className}
						{...panelHandlers(depth)}
					>
						{rowsFor(depth)}
					</ActionMenuFlyout>
				);
			})}
		</>
	);

	return {
		surfaceRef,
		triggerProps: {
			ref: triggerRef as RefObject<HTMLButtonElement | null>,
			type: "button",
			"aria-label": ariaLabel,
			"aria-haspopup": "menu",
			"aria-expanded": isOpen,
			"aria-controls": isOpen ? levelId(0) : undefined,
			onClick: api.toggle,
		},
		api,
		menu,
	};
}
