import type { RefObject } from "preact";
import { type ReadonlySignal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { useDismiss } from "../../hooks/useDismiss.ts";
import { getTabbable } from "../../hooks/useFocusTrap.ts";

export interface UseLaneDrawerOptions {
	/** Whether the lane is a drawer here: the tablet tier, on a lane that can open at all. */
	enabled: boolean;
	/** The lane's root. Its rail and its open drawer are one element at two widths. */
	rootRef: RefObject<HTMLElement | null>;
	/**
	 * The window `CustomEvent` the lane's own toggle dispatches, as `useSplitter` hears it on a desktop: a
	 * `detail.collapsed` boolean forces a direction, none toggles.
	 */
	eventName?: string;
}

export interface LaneDrawer {
	/** Whether the drawer is open. Always `false` while the lane is not a drawer. */
	open: ReadonlySignal<boolean>;
	close: () => void;
}

/**
 * The lane's own toggle: `LaneCollapseButton`, or a lane's own control marked `data-lane-toggle`. A lane
 * may draw one for its rail and another for its open form.
 */
const LANE_TOGGLE = ".ui-lane-collapse, [data-lane-toggle]";

/** A press that follows its link in this tab, so the reader has chosen where to go. */
function followsLink(e: MouseEvent): boolean {
	if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
	const link = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
	return !!link && link.target !== "_blank" && !link.hasAttribute("download");
}

/**
 * The lane as a drawer (DESIGN_SYSTEM.md §D.2, "On a tablet"): at rest it is its icon rail, and its toggle
 * opens it over the page.
 *
 * A control on the page may open it too, by the same event. Focus then goes into the drawer, which covers
 * that control, and back to it when the drawer is closed from inside. A row of a menu is not such a control:
 * the menu puts focus back itself.
 *
 * Nothing about it is remembered. It starts closed on every page, and it closes on Escape, on a press or
 * a Tab that leaves it, on following one of its links, and when the window stops being a tablet's. The
 * width a reader chose on a desktop is never written.
 */
export function useLaneDrawer({ enabled, rootRef, eventName }: UseLaneDrawerOptions): LaneDrawer {
	const open = useSignal(false);
	/** The lane's control that had focus as the drawer turned, which its other width may not draw. */
	const held = useRef<HTMLElement | null>(null);
	/** The page's control that opened the drawer. */
	const opener = useRef<HTMLElement | null>(null);

	const turn = (next: boolean) => {
		if (next === open.peek()) return;
		const active = document.activeElement;
		const focused = active instanceof HTMLElement && active !== document.body ? active : null;
		held.current = focused && rootRef.current?.contains(focused) ? focused : null;
		if (next) {
			opener.current = held.current || focused?.closest("[data-ui-portal]") ? null : focused;
		}
		open.value = next;
	};
	const close = () => turn(false);

	useEffect(() => {
		if (!enabled || !eventName) return;
		const onToggle = (e: Event) => {
			const detail = (e as CustomEvent<{ collapsed?: boolean } | null>).detail;
			turn(!(detail?.collapsed ?? open.peek()));
		};
		globalThis.addEventListener(eventName, onToggle);
		return () => {
			globalThis.removeEventListener(eventName, onToggle);
			open.value = false;
		};
	}, [enabled, eventName]);

	useEffect(() => {
		const root = rootRef.current;
		const from = held.current;
		held.current = null;
		if (!root) return;
		if (open.value && opener.current) {
			getTabbable(root)[0]?.focus({ preventScroll: true });
		} else if (from && opener.current?.getClientRects().length) {
			opener.current.focus({ preventScroll: true });
		} else if (from && from.getClientRects().length === 0) {
			// The control in use went with the width it belonged to, so the keyboard stands on the toggle.
			[...root.querySelectorAll<HTMLElement>(LANE_TOGGLE)]
				.find((toggle) => toggle.getClientRects().length > 0)
				?.focus({ preventScroll: true });
		}
		if (!open.value) {
			opener.current = null;
			return;
		}
		const onClick = (e: MouseEvent) => {
			if (followsLink(e)) close();
		};
		root.addEventListener("click", onClick);
		return () => root.removeEventListener("click", onClick);
	}, [open.value]);

	useDismiss({ open: open.value, onDismiss: close, panelRef: rootRef, closeOnFocusOutside: true });

	return { open, close };
}
