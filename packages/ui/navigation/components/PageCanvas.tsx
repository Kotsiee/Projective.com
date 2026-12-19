import type { ComponentChildren, JSX } from "preact";
import "../styles/page-canvas.css";
import { ShellFrame } from "./ShellFrame.tsx";

/** The `id` the canvas's main landmark carries unless told otherwise — the guest shell's skip-link target. */
export const PAGE_CANVAS_MAIN_ID = "main-content";

export interface PageCanvasProps {
	/** See {@link ShellFrame.flushBottom}. */
	flushBottom?: boolean;
	/** The main landmark's `id`, which a "Skip to content" link targets. Defaults to `main-content`. */
	mainId?: string;
	/**
	 * The page's site footer — rendered AFTER `</main>`, still inside the canvas frame, so a `<footer>`
	 * passed here is the page's `contentinfo` landmark rather than a footer of the main content
	 * (Decision #295). The slot is positioned like the body, which is what keeps it visible: the
	 * shell's viewport-fixed surface fills paint over any in-flow, unpositioned sibling. Below
	 * `--bp-md` it takes over the body's BottomNav clearance, so the reservation stays at the canvas's
	 * foot. Omitted → no slot is rendered.
	 */
	footer?: ComponentChildren;
	/**
	 * Play the route entrance on the main landmark (`ui-route-in`, Decision #775): the body slides in
	 * from the inline-end side by `--space-2` while it fades in, on `--dur-route` and the
	 * over-damped `--spring-standard`. Off by default; the host decides which routes take it. Both
	 * reduced-motion channels drop it.
	 */
	entrance?: boolean;
	/** The actual page — feeds, boards, master-detail views. */
	children?: ComponentChildren;
}

/**
 * PageCanvas — the Green zone: the central stage where pages render. A `--surface` ShellFrame nested
 * within the Blue lane (or directly within the Red shell when no MiddleNav is present). Flows in the
 * native window scroll (Part D, Decision #31) — the inner `.ui-page-canvas__body` is a plain content
 * wrapper, NOT a scroll container (the window owns the single main scrollbar).
 *
 * The inner body is the page's `<main>` landmark (Decision #144): the one region assistive technology
 * should be able to jump to (the signed-in shell has no skip link since Decision #776; the guest
 * shell's still targets it). `tabIndex={-1}` makes it focusable by script without adding a Tab stop,
 * so a jump moves the keyboard's starting point into the page rather than only scrolling to it. The optional
 * {@link PageCanvasProps.footer} follows it as a sibling, the same arrangement the guest shell uses.
 *
 * A route-configured sticky header/footer BAND is NOT a PageCanvas concern: they mount one level up, as
 * the MiddleNav frame's `header`/`footer` bands (DESIGN_SYSTEM.md §D.4), so they span flush against the
 * lane and read as connected strips across the whole middle-nav frame rather than floating inside this
 * pane.
 */
export function PageCanvas(
	{ flushBottom = true, mainId = PAGE_CANVAS_MAIN_ID, footer, entrance = false, children }:
		PageCanvasProps,
): JSX.Element {
	return (
		<ShellFrame surface={0} flushBottom={flushBottom} class="ui-page-canvas">
			<main
				id={mainId}
				class="ui-page-canvas__body"
				tabIndex={-1}
				data-entrance={entrance ? "route" : undefined}
			>
				{children}
			</main>
			{footer ? <div class="ui-page-canvas__footer">{footer}</div> : null}
		</ShellFrame>
	);
}
