import type { ComponentChildren, JSX, RefObject } from "preact";
import { type ReadonlySignal, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/dock-tabs.css";
import { cx } from "../../core/cx.ts";

// #region Types
/** One tab of a {@link DockTabs} bar: a real address, so deep links and refresh land on it. */
export interface DockTabItem {
	key: string;
	label: ComponentChildren;
	href: string;
	/** A leading glyph (an `Icon`), drawn before the label. */
	icon?: ComponentChildren;
}

/** Props for {@link DockTabs}. */
export interface DockTabsProps {
	items: readonly DockTabItem[];
	/** The current tab's key (`aria-current="page"`); `null` when none is. */
	activeKey: string | null;
	/** The navigation landmark's name ("Profile sections"). */
	"aria-label": string;
	/** Hears a tab pressed, before the browser follows it (to note the reader's place, say). */
	onNavigate?: (event: MouseEvent, key: string) => void;
	/** The zero-height sentinel at the bar's natural position, for a host that measures from it. */
	sentinelRef?: RefObject<HTMLDivElement | null>;
	/** The sticky bar itself, for a host that reads its pinned line. */
	barRef?: RefObject<HTMLElement | null>;
	/**
	 * A signal whose change moves the page without a scroll event — a header band revealing, say. The
	 * bar re-measures a beat after it changes.
	 */
	resettleOn?: ReadonlySignal<unknown>;
	/**
	 * A page utility at the strip's inline end, on the tabs' own line (Settings, say). The tabs stay
	 * centred on the strip; the slot steps aside while the bar is stuck, since only the tabs float.
	 */
	end?: ComponentChildren;
	class?: string;
}
// #endregion

/** How long after {@link DockTabsProps.resettleOn} changes to re-measure — past a band's reveal. */
const RESETTLE_MS = 320;

/**
 * DockTabs — a page's section tabs that dock into a floating glass pill once scrolled to their pinned
 * line (Decision #680, extracted from the `/[handle]` profile's bar, Decision #96). Underlined text
 * tabs on one shared hairline in flow; once stuck the strip lets go of its hairline and the pill
 * around the tabs takes chrome glass. Each tab is a real anchor (URL-driven active state).
 *
 * CSS has no `:stuck`. A zero-height sentinel sits at the bar's natural position, and the bar is stuck
 * exactly when that sentinel has scrolled above the bar's pinned line — read from the bar's own
 * computed `top`, so this never restates the offset the stylesheet owns (`--ui-docktabs-top`).
 * Measured on mount, on every scroll and resize, and a beat after {@link DockTabsProps.resettleOn}
 * changes. A scroll listener rather than an IntersectionObserver, because neither observer callbacks
 * nor scroll events are guaranteed in a backgrounded preview, and the listener re-measures on the next
 * real scroll regardless. The flag toggles `data-stuck`; the stylesheet does the rest.
 */
export function DockTabs(props: DockTabsProps): JSX.Element {
	const ownSentinel = useRef<HTMLDivElement>(null);
	const ownBar = useRef<HTMLElement>(null);
	const sentinel = props.sentinelRef ?? ownSentinel;
	const bar = props.barRef ?? ownBar;
	const stuck = useSignal(false);
	const withEnd = props.end !== undefined && props.end !== null && props.end !== false;

	const measure = (): void => {
		const mark = sentinel.current;
		const nav = bar.current;
		if (!mark || !nav) return;
		const pinned = Number.parseFloat(getComputedStyle(nav).top);
		if (!Number.isFinite(pinned)) return;
		stuck.value = mark.getBoundingClientRect().top < pinned - 0.5;
	};

	useEffect(() => {
		measure();
		globalThis.addEventListener("scroll", measure, { passive: true });
		globalThis.addEventListener("resize", measure);
		return () => {
			globalThis.removeEventListener("scroll", measure);
			globalThis.removeEventListener("resize", measure);
		};
	}, []);

	useSignalEffect(() => {
		void props.resettleOn?.value;
		const id = setTimeout(measure, RESETTLE_MS);
		return () => clearTimeout(id);
	});

	return (
		<div class="ui-docktabs-dock">
			<div ref={sentinel} class="ui-docktabs__sentinel" aria-hidden="true" />
			<nav
				ref={bar}
				class={cx("ui-docktabs", withEnd && "ui-docktabs--with-end", props.class)}
				data-stuck={stuck.value ? "true" : "false"}
				aria-label={props["aria-label"]}
			>
				<div class="ui-docktabs__pill">
					<ul class="ui-docktabs__list" role="list">
						{props.items.map((item) => {
							const active = props.activeKey === item.key;
							return (
								<li class="ui-docktabs__item" key={item.key}>
									<a
										class="ui-docktab"
										href={item.href}
										data-active={active ? "true" : undefined}
										aria-current={active ? "page" : undefined}
										onClick={props.onNavigate ? (e) => props.onNavigate!(e, item.key) : undefined}
									>
										{item.icon
											? <span class="ui-docktab__icon" aria-hidden="true">{item.icon}</span>
											: null}
										{item.label}
									</a>
								</li>
							);
						})}
					</ul>
				</div>
				{withEnd ? <div class="ui-docktabs__end">{props.end}</div> : null}
			</nav>
		</div>
	);
}
