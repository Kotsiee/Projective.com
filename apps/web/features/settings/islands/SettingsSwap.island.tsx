import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import type { UserContext } from "@projective/types/auth";
import type { SettingsSectionKey } from "@projective/types/settings";
import { startPartialSwap } from "@web/utils/partial-swap.ts";
import { useEffectiveContext } from "@features/shell/core/effective-context.ts";
import {
	announceSettingsNavStart,
	isSettingsPath,
	onSettingsNav,
	settingsNavTarget,
	settingsViewLabel,
	settingsViewOf,
} from "../core/settings-nav.ts";
import {
	SettingsHubSkeleton,
	SettingsPageSkeleton,
} from "../components/SettingsSectionSkeleton.tsx";

// #region Stylesheet carrier
import "../styles/settings.css";
import "../styles/settings-home.css";
import "../styles/settings-swap.css";
// #endregion

/**
 * SettingsSwap — the Settings console's swap host (Decision #699). It sits first in `.stg-frame`,
 * OUTSIDE the `settings-body` partial, so it persists across every swap. The client navigation
 * runtime does the swap itself and the shared engine (`startPartialSwap`, Decision #704) runs
 * everything around it: starting only on a click the runtime took or a `popstate` onto its entry,
 * `aria-busy` and the progress line, the skeleton gate with the answered-skip, the full-load
 * fallback, the off-console and offline decline, and focus to the arriving heading. This island
 * gives it the console's parts:
 *
 * - **Start.** A polite status says what is loading, and `pj:settings-nav-start` tells the lane and the
 *   band's trail where the swap is going, so they point there at once.
 * - **Skeleton.** Past the gate, the old body leaves the flow (`data-swap="skeleton"` on the frame) and
 *   the destination's placeholder takes its place: the hub's, or the section's with its real title and
 *   lede.
 * - **End.** The new body's `SettingsNavSync` announces itself on mount; the engine settles and the
 *   status names the arrival.
 */

export interface SettingsSwapProps {
	/** The person's context, for which sections and entries the placeholder draws. */
	context: UserContext;
}

type SwapView = SettingsSectionKey | "index";

export default function SettingsSwap(props: SettingsSwapProps): JSX.Element {
	const effective = useEffectiveContext(props.context);
	const rootRef = useRef<HTMLDivElement>(null);
	/** What the placeholder draws while it shows; `null` when the old body or the answer is on screen. */
	const skeleton = useSignal<SwapView | null>(null);
	const said = useSignal("");

	useEffect(() => {
		const frame = rootRef.current?.parentElement ?? null;
		const viewOf = (dest: URL): SwapView => settingsViewOf(dest.pathname) ?? "index";

		const swap = startPartialSwap({
			frame,
			owns: (url) => isSettingsPath(url.pathname),
			onStart: (dest) => {
				const view = viewOf(dest);
				said.value = `Loading ${settingsViewLabel(view === "index" ? null : view)}`;
				const target = settingsNavTarget(dest);
				if (target) announceSettingsNavStart(target);
			},
			onSkeleton: (dest) => {
				skeleton.value = viewOf(dest);
			},
			onSettle: () => {
				skeleton.value = null;
			},
			heading: () => frame?.querySelector<HTMLElement>(":scope > :not(.stg-swap) h1") ?? null,
		});

		const offNav = onSettingsNav((detail) => {
			if (swap.arrive()) said.value = detail.label;
		});

		return () => {
			offNav();
			swap.dispose();
		};
	}, []);

	const ctx = effective.value.context;
	const view = skeleton.value;
	return (
		<div ref={rootRef} class="stg-swap">
			<p class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</p>
			{view === null
				? null
				: view === "index"
				? <SettingsHubSkeleton context={ctx} />
				: <SettingsPageSkeleton section={view} context={ctx} />}
		</div>
	);
}
