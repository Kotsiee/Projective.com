import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { LaneCollapseButton, LaneFooter, LaneHead, LaneList } from "@projective/ui/navigation";
import type { UserContext } from "@projective/types/auth";
import type { SettingsSectionKey } from "@projective/types/settings";
import { SidebarToggleIcon } from "@web/features/shell/core/nav-icons.tsx";
import { MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { clientNavigate } from "@web/utils/client-nav.ts";
import { useEffectiveContext } from "@features/shell/core/effective-context.ts";
import { entryByAnchor, settingsHref, visibleSections } from "../core/settings-registry.ts";
import { requestSettingsFocus } from "../core/settings-bridge.ts";
import { onSettingsNav, onSettingsNavStart, type SettingsNavTarget } from "../core/settings-nav.ts";
import type { AttentionTone } from "../core/attention-model.ts";
import { type SettingsLocation, SettingsNavigator } from "../components/SettingsNavigator.tsx";

// #region Stylesheet carrier
import "../styles/settings.css";
import "../styles/settings-lane.css";
// #endregion

/**
 * SettingsLane — the `/settings` console's middle-nav lane (Decision #150), resolved by
 * `settingsLaneFor`: the search field and the section tree (the same `SettingsNavigator` the modal
 * uses), each section marked when it needs attention, and the shell's collapse to an icon rail.
 *
 * Choosing a section NAVIGATES to its page; choosing an entry of the section already open asks the
 * page body to bring it into view (the two are separate islands). Ctrl/Cmd+Shift+/ focuses the search,
 * as it does every lane's (Decision #418).
 *
 * The lane is the console's persistent half (Decision #699): it sits outside the header and body
 * partials and opts its links into client navigation, so moving between sections swaps the body while
 * the lane keeps its search, its open groups and its scroll. Because a swap never re-renders it, the
 * section it marks and each section's attention mark come from the body's `SettingsNavSync` after the
 * first paint, not from these props. The tree's rows are buttons, so a move to another section goes
 * through `clientNavigate`, the same path a link takes.
 *
 * While a swap runs, the lane already marks its destination (`pj:settings-nav-start`): the highlight
 * moves with the click, not with the answer. Only the drawing follows it; deciding whether a choice is
 * the section already open still reads the body's own section, so choosing the destination again
 * mid-swap asks for it again rather than scrolling a page that has not arrived.
 */

export interface SettingsLaneProps {
	context: UserContext;
	/** The section the first paint shows, or `null` on the console root. */
	section: SettingsSectionKey | null;
	/** Each section's attention mark at the first paint. */
	marks: Partial<Record<SettingsSectionKey, AttentionTone>>;
}

export default function SettingsLane(props: SettingsLaneProps): JSX.Element {
	const effective = useEffectiveContext(props.context);
	const collapsed = useSignal(false);
	const query = useSignal("");
	const anchor = useSignal<string | null>(null);
	/** The section the body shows now — the first paint's, then each swap's. */
	const current = useSignal<SettingsSectionKey | null>(props.section);
	/** Where a running swap is going; `null` once the body has arrived. */
	const pending = useSignal<SettingsNavTarget | null>(null);
	const marks = useSignal(props.marks);

	useEffect(() => {
		try {
			const el = globalThis.document?.querySelector(".ui-splitter");
			collapsed.value = (el as HTMLElement | null)?.dataset.mode === "collapsed";
		} catch { /* no DOM — non-fatal */ }
		const readHash = () => {
			const hash = decodeURIComponent(location.hash.replace(/^#/, ""));
			anchor.value = hash && entryByAnchor(hash)?.section === current.peek() ? hash : null;
		};
		readHash();
		const offNav = onSettingsNav((detail) => {
			pending.value = null;
			current.value = detail.section;
			marks.value = detail.marks;
			readHash();
		});
		const offStart = onSettingsNavStart((target) => {
			pending.value = target;
		});
		globalThis.addEventListener("hashchange", readHash);
		return () => {
			offNav();
			offStart();
			globalThis.removeEventListener("hashchange", readHash);
		};
	}, []);

	const setCollapsed = (next: boolean) => {
		collapsed.value = next;
		try {
			globalThis.dispatchEvent(
				new CustomEvent(MIDDLE_LANE_TOGGLE_EVENT, { detail: { collapsed: next } }),
			);
		} catch { /* no window — non-fatal */ }
	};

	function select(location: SettingsLocation, focus: boolean): void {
		if (location.section === current.peek()) {
			const hash = location.anchor ? `#${location.anchor}` : "";
			const state = history.state && typeof history.state === "object" ? history.state : {};
			history.replaceState(
				{ ...state, fClientNav: false },
				"",
				`${globalThis.location.pathname}${globalThis.location.search}${hash}`,
			);
			anchor.value = location.anchor;
			requestSettingsFocus(location.anchor, focus);
			return;
		}
		clientNavigate(settingsHref(location.section, location.anchor));
	}

	const ctx = effective.value.context;
	const going = pending.value;
	const section = going ? going.section : current.value;
	const marked = marks.value;
	const selected = section ? { section, anchor: going ? going.anchor : anchor.value } : null;

	return (
		// Every link in the lane stays in the console, so all of it opts into client navigation.
		<div class="stg-lane" f-client-nav>
			<div class="stg-rail" aria-label="Settings (collapsed)">
				<nav class="stg-rail__group" aria-label="Settings sections">
					{visibleSections(ctx).map((item) => (
						<Tooltip key={item.key} content={item.label} placement="right">
							<a
								class="stg-rail__item"
								href={settingsHref(item.key)}
								aria-label={marked[item.key] ? `${item.label}, needs attention` : item.label}
								aria-current={item.key === section ? "page" : undefined}
							>
								<Icon name={item.icon} size="md" />
								{marked[item.key]
									? (
										<span
											class={`stg-rail__pip stg-rail__pip--${marked[item.key]}`}
											aria-hidden="true"
										/>
									)
									: null}
							</a>
						</Tooltip>
					))}
				</nav>
				<div class="stg-rail__bottom">
					<LaneCollapseButton
						collapsed
						icon={<SidebarToggleIcon />}
						tooltipPlacement="right"
						onToggle={() => setCollapsed(false)}
					/>
				</div>
			</div>

			<div class="stg-lane__full">
				<LaneHead>
					<a
						class="stg-lane__title"
						href="/settings"
						aria-current={section === null ? "page" : undefined}
					>
						Settings
					</a>
				</LaneHead>
				<LaneList label="Settings">
					<div class="stg-lane__body">
						<SettingsNavigator
							context={ctx}
							selected={selected}
							query={query}
							marks={marked}
							onSelect={select}
						/>
					</div>
				</LaneList>
				<LaneFooter>
					<LaneCollapseButton
						collapsed={collapsed.value}
						icon={<SidebarToggleIcon />}
						onToggle={() => setCollapsed(!collapsed.value)}
					/>
				</LaneFooter>
			</div>
		</div>
	);
}
