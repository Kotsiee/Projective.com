import type { ComponentChildren } from "preact";
import { Fragment, h, render } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

// #region Props
/** Props for {@link BodyPortal}. */
export interface BodyPortalProps {
	/** Content projected into a detached container appended to `document.body`. */
	children: ComponentChildren;
	/**
	 * The id of an element to project into instead of `document.body`: a slot another part of the page
	 * draws for this one, such as the phone top bar's `PHONE_ACTIONS_ID`. The server must render the slot
	 * outside any island, or that island's own render would clear what is projected here. With no such
	 * element on the page nothing is drawn.
	 */
	slotId?: string;
}
// #endregion

/**
 * BodyPortal — a **real** DOM portal that projects its children into a container appended directly to
 * `document.body`, escaping every ancestor's stacking, `overflow`, and — crucially — any `transform`
 * / `filter` / `backdrop-filter` that would otherwise re-base a descendant's `position: fixed` onto
 * that ancestor's box instead of the viewport (the "glass-blur fixed-overlay trap").
 *
 * This is the deliberate exception to the package's usual non-DOM `Portal` (which stays in the tree
 * and only relies on a z-index token): a fixed-layer that *stays* in the tree cannot escape a
 * transformed ancestor, so anchored micro-popups (Tooltip) that may live inside a transformed
 * Popover must genuinely leave the subtree. Built on Preact core's imperative `render` — no
 * `preact/compat`, so the package stays dependency-light and copy-paste-portable.
 *
 * SSR-safe: with no `document` it renders nothing (transient hover surfaces are client-only anyway).
 * On unmount the container leaves `document.body` in the same commit, and the projected subtree is
 * unmounted a microtask later (`render(null, …)`, running its cleanups), leaving no orphaned nodes.
 *
 * **The subtree never unmounts synchronously.** BodyPortal unmounts inside its parent's diff, while
 * `@preact/signals` is still tracking the component that is rendering. A host may run unmount work
 * in another signals context (the Partials surfaces run every unmount `untracked()`). A nested
 * `render()` there ends that component's tracking from the wrong context: signals throws
 * "Out-of-order effect" and leaves the component marked as running, so each later render of it
 * throws "Cycle detected". The microtask runs once the render is over, still before the next paint
 * or input event. Detaching the container at once keeps the DOM changing in the same commit as
 * before, so focus capture and overlay ownership, both read from the DOM, see the panel gone.
 */
export function BodyPortal(props: BodyPortalProps): null {
	const containerRef = useRef<HTMLDivElement | null>(null);

	// Lazily create the host container once, on the client only.
	if (containerRef.current === null && typeof document !== "undefined") {
		containerRef.current = document.createElement("div");
		// `data-ui-portal` marks a layer over the page (the focus rings and the focus trap read it), which a
		// slot is not.
		containerRef.current.setAttribute(props.slotId ? "data-ui-slot-portal" : "data-ui-portal", "");
	}

	// Attach on mount. On cleanup detach at once and unmount the subtree once the render is over: a
	// `render()` inside this cleanup would run inside the parent's diff (see the component docs).
	useLayoutEffect(() => {
		const el = containerRef.current;
		if (!el) return;
		const target = props.slotId ? document.getElementById(props.slotId) : document.body;
		target?.appendChild(el);
		return () => {
			el.remove();
			queueMicrotask(() => render(null, el));
		};
	}, []);

	// Keep the projected subtree in sync with the latest children on every render.
	useLayoutEffect(() => {
		const el = containerRef.current;
		if (el) render(h(Fragment, null, props.children), el);
	});

	return null;
}
