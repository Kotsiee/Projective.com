import type { ComponentChildren, JSX, RefObject } from "preact";
import { type ReadonlySignal, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/dock-tabs.css";
import { cx } from "../../core/cx.ts";
import { TAB_TRACK_CLASS, TabScroller } from "./TabScroller.tsx";

// #region Types
/** One tab of a {@link DockTabs} bar: a real address, so deep links and refresh land on it. */
export interface DockTabItem {
	key: string;
	label: ComponentChildren;
	href: string;
	/** A leading glyph (an `Icon`), drawn before the label. */
	icon?: ComponentChildren;
	/**
	 * Something behind this tab is unfinished (Decision #781), said in a few words ("not finished").
	 * Drawn as a small dot on the glyph's corner and read out after the label. It takes no room, so a tab
	 * never moves as the mark comes and goes. A tab with no `icon` shows it after the label.
	 */
	pending?: string;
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
	/**
	 * Section-rail mode (Decision #776) — for a page's IN-PAGE sections (a setup form's), not its pages.
	 * On a wide host the bar is a sticky vertical rail beside the content (ink plus a leading mark); on a
	 * narrow one it is this component's own docking strip, and it floats into the same glass pill once
	 * scrolled past the header band. "Wide" is the nearest size container's inline size above 52rem, so
	 * the host gives an ancestor `container-type: inline-size`; the rail is a direct grid item beside
	 * the content. The active tab is `aria-current="location"` (a place in this page, not a page), and
	 * the rail pins under the middle-nav header band rather than the top bar alone.
	 */
	rail?: boolean;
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
 *
 * Tabs that do not fit scroll inside the pill between two chevrons ({@link TabScroller}).
 *
 * A {@link DockTabsProps.rail} renders no sentinel: it is a grid item beside the content, where a
 * sentinel would take a grid cell of its own. It measures itself instead — stuck exactly when the
 * page has scrolled and the bar sits ON its pinned line (below it, it is still in flow; above it, its
 * container has carried it off).
 */
export function DockTabs(props: DockTabsProps): JSX.Element {
	const ownSentinel = useRef<HTMLDivElement>(null);
	const ownBar = useRef<HTMLElement>(null);
	const sentinel = props.sentinelRef ?? ownSentinel;
	const bar = props.barRef ?? ownBar;
	const list = useRef<HTMLUListElement>(null);
	const stuck = useSignal(false);
	const withEnd = props.end !== undefined && props.end !== null && props.end !== false;
	const rail = props.rail === true;

	const measure = (): void => {
		const nav = bar.current;
		if (!nav) return;
		const pinned = Number.parseFloat(getComputedStyle(nav).top);
		if (!Number.isFinite(pinned)) return;
		if (rail) {
			const top = nav.getBoundingClientRect().top;
			stuck.value = globalThis.scrollY > 0 && Math.abs(top - pinned) <= 0.5;
			return;
		}
		const mark = sentinel.current;
		if (!mark) return;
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
			{rail ? null : <div ref={sentinel} class="ui-docktabs__sentinel" aria-hidden="true" />}
			<nav
				ref={bar}
				class={cx(
					"ui-docktabs",
					withEnd && "ui-docktabs--with-end",
					rail && "ui-docktabs--rail",
					props.class,
				)}
				data-stuck={stuck.value ? "true" : "false"}
				aria-label={props["aria-label"]}
			>
				<div class="ui-docktabs__pill">
					<TabScroller trackRef={list} activeKey={props.activeKey} seam>
						<ul ref={list} class={cx("ui-docktabs__list", TAB_TRACK_CLASS)} role="list">
							{props.items.map((item) => {
								const active = props.activeKey === item.key;
								return (
									<li class="ui-docktabs__item" key={item.key}>
										<a
											class="ui-docktab"
											href={item.href}
											data-active={active ? "true" : undefined}
											aria-current={active ? (rail ? "location" : "page") : undefined}
											onClick={props.onNavigate ? (e) => props.onNavigate!(e, item.key) : undefined}
										>
											{item.icon
												? (
													<span
														class="ui-docktab__icon"
														data-pending={item.pending ? "true" : undefined}
														aria-hidden="true"
													>
														{item.icon}
													</span>
												)
												: null}
											{item.label}
											{item.pending
												? (
													<>
														{item.icon ? null : <span class="ui-docktab__dot" aria-hidden="true" />}
														<span class="ui-visually-hidden">, {item.pending}</span>
													</>
												)
												: null}
										</a>
									</li>
								);
							})}
						</ul>
					</TabScroller>
				</div>
				{withEnd ? <div class="ui-docktabs__end">{props.end}</div> : null}
			</nav>
		</div>
	);
}

/**
 * Where a docked {@link DockTabsProps.rail} strip's lower edge sits in the viewport while it is pinned
 * (its pinned line plus its own height), so a host's in-page jump can land a section BELOW the
 * floating strip rather than under it. `0` when there is nothing to clear: no bar, or a rail laid out
 * as the vertical column beside the content, which covers none of it.
 */
export function dockedStripBottom(bar: HTMLElement | null): number {
	try {
		if (!bar) return 0;
		const list = bar.querySelector(".ui-docktabs__list");
		if (list && getComputedStyle(list).flexDirection.startsWith("column")) return 0;
		const pinned = Number.parseFloat(getComputedStyle(bar).top);
		if (!Number.isFinite(pinned)) return 0;
		return pinned + bar.getBoundingClientRect().height;
	} catch {
		return 0;
	}
}

/** Props for {@link DockTabsPlaceholder}. */
export interface DockTabsPlaceholderProps {
	/** The tabs to draw, by label (and glyph); nothing is active and nothing is a link. */
	items: readonly Omit<DockTabItem, "href">[];
	/** Draw the {@link DockTabsProps.rail} layout. */
	rail?: boolean;
	class?: string;
}

/**
 * DockTabsPlaceholder — the same bar in a loading skeleton: identical geometry (so the real bar
 * replaces it without a shift), hidden from assistive technology, no links, nothing active. Living in
 * this module keeps the bar's stylesheet travelling with any island that draws the placeholder before
 * the real bar has loaded.
 */
export function DockTabsPlaceholder(props: DockTabsPlaceholderProps): JSX.Element {
	return (
		<nav
			class={cx("ui-docktabs", props.rail && "ui-docktabs--rail", props.class)}
			data-stuck="false"
			aria-hidden="true"
		>
			<div class="ui-docktabs__pill">
				<ul class="ui-docktabs__list" role="list">
					{props.items.map((item) => (
						<li class="ui-docktabs__item" key={item.key}>
							<span class="ui-docktab">
								{item.icon ? <span class="ui-docktab__icon">{item.icon}</span> : null}
								{item.label}
							</span>
						</li>
					))}
				</ul>
			</div>
		</nav>
	);
}
