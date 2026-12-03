/**
 * TopNavigationProgress — the thin brand line pinned to the top edge of the viewport while a page
 * navigation or a tracked async transition is in flight.
 *
 * Purely presentational: it renders a {@link TopLoader}'s two signals (the shared `topLoader` unless
 * one is passed) and owns no timers, listeners or navigation logic. Mount it ONCE, inside an island,
 * near the root of the document — the app's navigation bridge does exactly that. It is
 * `pointer-events: none`, `aria-hidden` while idle, and exposes no `aria-valuenow`: the trickle is a
 * reassurance, not a measurement, and a progress bar that reported invented numbers to a screen
 * reader on every route change would be noise.
 */
import type { JSX } from "preact";
import "../styles/top-progress.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { type TopLoader, topLoader } from "../core/top-loader.ts";

// #region Props
export interface TopNavigationProgressProps {
	/** The controller to render (default: the shared `topLoader`). */
	loader?: TopLoader;
	/** Accessible name while the bar is showing (default "Page loading"). */
	label?: string;
	class?: string;
}
// #endregion

export function TopNavigationProgress(props: TopNavigationProgressProps): JSX.Element {
	const { loader = topLoader, label = "Page loading", class: className } = props;
	const phase = loader.phase.value;
	const idle = phase === "idle";

	return (
		<div
			class={cx("ui-top-progress", className)}
			data-phase={phase}
			role="progressbar"
			aria-label={label}
			aria-hidden={idle ? "true" : undefined}
			aria-busy={phase === "loading" ? "true" : undefined}
			style={styleVars({ "--top-progress": loader.value.value })}
		>
			<div class="ui-top-progress__bar" />
		</div>
	);
}
