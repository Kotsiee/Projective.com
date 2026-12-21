import { useEffect, useRef } from "preact/hooks";

/** Why a menu closed without the reader touching it. */
export type LeaveReason = "scroll" | "blur" | "route";

/** Options for {@link useDismissOnLeave}. */
export interface DismissOnLeaveOptions {
	open: boolean;
	/** The element the menu was opened from. A scroll elsewhere on the page does not move the menu. */
	origin: () => Node | null;
	onLeave: (reason: LeaveReason) => void;
}

/** The slice of the Navigation API used here; older browsers fall back to `popstate` alone. */
interface NavigationLike {
	addEventListener(type: "currententrychange", listener: () => void): void;
	removeEventListener(type: "currententrychange", listener: () => void): void;
}

/** Whether a scroll of `scroller` (an element or the document) carries `origin` with it. */
export function scrollCarries(scroller: EventTarget | null, origin: Node | null): boolean {
	if (!scroller || !origin || !("contains" in scroller)) return false;
	return (scroller as Node).contains(origin);
}

/**
 * Close a menu once what it hangs from has gone: its scroller moves, the window loses focus, or the
 * page changes under it. Outside presses and Escape stay with `useDismiss` and the escape stack.
 *
 * A route change is a new path, a Back or Forward, or the page being put in the back/forward cache. A
 * changed query alone is not one: a filter ticked in the menu may write itself to the address.
 */
export function useDismissOnLeave(options: DismissOnLeaveOptions): void {
	const live = useRef(options);
	live.current = options;

	useEffect(() => {
		if (!options.open) return;
		const path = location.pathname;
		const leave = (reason: LeaveReason) => live.current.onLeave(reason);
		const onScroll = (e: Event) => {
			if (scrollCarries(e.target, live.current.origin())) leave("scroll");
		};
		const onBlur = () => leave("blur");
		const onRoute = () => leave("route");
		const onEntry = () => {
			if (location.pathname !== path) leave("route");
		};
		const navigation = (globalThis as { navigation?: NavigationLike }).navigation;

		globalThis.addEventListener("scroll", onScroll, { capture: true, passive: true });
		globalThis.addEventListener("blur", onBlur);
		globalThis.addEventListener("popstate", onRoute);
		globalThis.addEventListener("pagehide", onRoute);
		navigation?.addEventListener("currententrychange", onEntry);
		return () => {
			globalThis.removeEventListener("scroll", onScroll, { capture: true });
			globalThis.removeEventListener("blur", onBlur);
			globalThis.removeEventListener("popstate", onRoute);
			globalThis.removeEventListener("pagehide", onRoute);
			navigation?.removeEventListener("currententrychange", onEntry);
		};
	}, [options.open]);
}
