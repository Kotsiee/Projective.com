import type { ComponentChildren, JSX } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { useLaneDrawer } from "@ui/navigation/hooks/useLaneDrawer.ts";
import { useTabletShell } from "@ui/navigation/hooks/useTabletShell.ts";
import { Backdrop } from "@ui/overlay/islands/Backdrop.tsx";
// The guest floating-shell CSS lives in a server component (GuestShell), whose CSS import is NOT in any
// island's client-bundle graph and so never ships. Riding it on this always-present-when-a-lane-exists
// island injects it (same pattern as user-shell.css on ShellSidebar).
import "@web/features/shell/styles/guest-shell.css";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import { MIDDLE_LANE_TOGGLE_EVENT, type MiddleLaneToggleDetail } from "@web/utils/lane-events.ts";

export interface GuestAsideProps {
	/** The route lane content (e.g. the profile `ProfileActionLane`). */
	children?: ComponentChildren;
}

/** Draw the panel at one of its two widths, which every rule about it reads off `:root`. */
function draw(expanded: boolean): void {
	document.documentElement.dataset.guestNav = expanded ? "expanded" : "collapsed";
}

/**
 * GuestAside — the guest floating side nav (DESIGN_SYSTEM.md Part D). It is the guest counterpart of the
 * authenticated middle-nav lane: a floating, glassmorphic panel that hosts the SAME route lane content,
 * but with **no drag-resize splitter handle** — collapse/expand is driven purely by the lane's own
 * footer toggle, which dispatches {@link MIDDLE_LANE_TOGGLE_EVENT} (shared with the authed
 * `MiddleNavSplitter`).
 *
 * Collapse state is cached under {@link LocalKeys.GUEST_NAV_COLLAPSED} and expressed on
 * `:root[data-guest-nav]`, mirroring the authenticated rail's `:root[data-sidebar]`: the `_app.tsx`
 * pre-paint applies it before first paint (no flash-of-wrong-width) and this island keeps it in sync,
 * so `guest-shell.css` (panel width) and `profile.css` (the lane's rail/full presentation) both resolve
 * off one pre-painted attribute. Dumb island — it only reconciles the cached preference and toggles it.
 *
 * **On a tablet it is a drawer**, as the signed-in lane is (`useLaneDrawer`, DESIGN_SYSTEM.md §D.2): it
 * starts at its rail on every page, the same toggle opens it over the page, and the cached preference is
 * neither used nor written.
 */
export default function GuestAside({ children }: GuestAsideProps): JSX.Element {
	const rootRef = useRef<HTMLElement>(null);
	const asDrawer = useTabletShell().value;
	const drawer = useLaneDrawer({
		enabled: asDrawer,
		rootRef,
		eventName: MIDDLE_LANE_TOGGLE_EVENT,
	});
	const open = drawer.open.value;

	// The _app.tsx pre-paint normally already drew the width this settles on. A layout effect, because the
	// drawer's own effects then look for the toggle that this width draws.
	useLayoutEffect(() => {
		draw(asDrawer ? open : readStored("local", LocalKeys.GUEST_NAV_COLLAPSED) !== "1");
	}, [asDrawer, open]);

	useEffect(() => {
		if (asDrawer) return;
		const onToggle = (e: Event) => {
			const detail = (e as CustomEvent<MiddleLaneToggleDetail>).detail;
			const isCollapsed = document.documentElement.dataset.guestNav === "collapsed";
			const next = detail?.collapsed ?? !isCollapsed;
			draw(!next);
			writeStored("local", LocalKeys.GUEST_NAV_COLLAPSED, next ? "1" : "0");
		};
		globalThis.addEventListener(MIDDLE_LANE_TOGGLE_EVENT, onToggle);
		return () => globalThis.removeEventListener(MIDDLE_LANE_TOGGLE_EVENT, onToggle);
	}, [asDrawer]);

	return (
		<aside ref={rootRef} class="ui-guest-aside" aria-label="Page navigation">
			{children}
			{asDrawer && <Backdrop class="ui-guest-aside__scrim" visible={open} onClick={drawer.close} />}
		</aside>
	);
}
