import type { JSX } from "preact";
import { useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { DockTabs } from "@projective/ui/navigation";
import "../styles/profile.css";
import {
	activeTabOf,
	defaultTabFor,
	hostedTabHref,
	hostedTabOf,
	TAB_LABEL,
	tabHref,
	tabsFor,
} from "../core/profile-model.ts";
import {
	isEditModeTab,
	opensInPreview,
	type OwnerEdit,
	PREVIEW_PARAM,
} from "../core/owner-edit.ts";
import { activeSection, isOwnerPreview, ownerPreview } from "../core/profile-state.ts";
import { tabSwitchLanding } from "../core/tab-scroll.ts";
import { headerCondensed } from "@features/shell/core/migrating-header.ts";
import type { ProfileTab, ProfileView } from "../types/profile-types.ts";

/**
 * ProfileTabs — the section tab bar (root CLAUDE.md §8 Decision #96): Work · Experience · Reviews ·
 * Posts. Underlined text tabs on one shared hairline (§B.4 / §D.4): the active tab carries a 2px
 * `--on-surface` underline — monochrome, never the brand teal.
 *
 * # The tabs switch in place (Decision #689)
 *
 * Every section's panel is server-rendered beneath the bar (`ProfilePanels`, one
 * `[data-pf-panel]` each, all but the active one `hidden`), and a tab press shows the one it names:
 * the panels' `hidden` flips, the address moves with `pushState` (`/@handle/experience`, the same
 * address the server answers, so a refresh or a shared link lands on it), and the page title
 * follows. Nothing above the bar reloads, so there is no flicker and no jump; Back and Forward walk
 * the sections the same way. Fresh Partials stay retired (Decision #52) — this is the island acting
 * on server-rendered DOM, which a control that drives it must (§3 gate 11). Each tab is still a real
 * anchor: a modified or middle click opens the section in a new tab, and with no script the press is
 * an ordinary navigation.
 *
 * Where the reader lands is `tabSwitchLanding`'s rule: above the bar they stay put; inside the old
 * section they land at the top of the new one, the bar pinned.
 *
 * # The owner's two modes
 *
 * In Edit mode the owner's bar shows only the sections they edit on — Work and Experience
 * (`EDIT_MODE_TABS`); Visitor preview shows all four. Leaving Visitor preview while a visitor-only
 * section is open lands on Work.
 *
 * # The dock is shared
 *
 * The docking itself — the sentinel, the stuck measure, the glass pill — is `DockTabs` in
 * `@projective/ui/navigation` (Decision #680), which Home's tabs use too. This island hands it the
 * profile's pinned line (`profile-tabs.css`) and re-measures it a beat after the header band reveals
 * or collapses (`headerCondensed`: in the authenticated frame that reveal shifts the page with no
 * scroll event).
 */
export interface ProfileTabsProps {
	profile: ProfileView;
	/** The section the server rendered as active. */
	active: ProfileTab | null;
	/** The owner's edit rights; `null` for a visitor. */
	edit?: OwnerEdit | null;
	/**
	 * The path the page is hosted at when it is not `/@handle` — a team's or business's console Profile
	 * (Decision #715). Sections then live at `?tab=` on it (`hostedTabHref`), so switching never leaves
	 * the console.
	 */
	hostPath?: string | null;
}

/** The panel elements the layout rendered, by the section each holds. */
function panelOf(tab: ProfileTab): HTMLElement | null {
	return document.querySelector<HTMLElement>(`[data-pf-panel="${tab}"]`);
}

/** The document title the server gives a section (`index.tsx`, `[tab].tsx`). */
function titleFor(profile: ProfileView, tab: ProfileTab): string {
	return tab === "work"
		? `${profile.name} (${profile.handle}) · Projective`
		: `${TAB_LABEL[tab]} · ${profile.name} · Projective`;
}

export default function ProfileTabs(
	{ profile, active, edit = null, hostPath = null }: ProfileTabsProps,
): JSX.Element {
	const all = tabsFor(profile.kind);
	const editing = !!edit && !isOwnerPreview(edit);
	const tabs = editing ? all.filter(isEditModeTab) : all;
	const current = activeSection.value ?? active;
	const sentinel = useRef<HTMLDivElement>(null);
	const bar = useRef<HTMLElement>(null);

	/** The address a section lives at, keeping the owner's Visitor preview flag. */
	const addressOf = (tab: ProfileTab): string => {
		const href = hostPath ? hostedTabHref(hostPath, tab) : tabHref(profile.handle, tab);
		const joiner = href.includes("?") ? "&" : "?";
		return edit && isOwnerPreview(edit) ? `${href}${joiner}${PREVIEW_PARAM}=1` : href;
	};

	/**
	 * Show `tab`'s panel and say so: the panels, the scroll landing, the address and the title.
	 * `false` when the section has no panel on this page (it is then a full navigation).
	 */
	const show = (tab: ProfileTab, history: "push" | "replace" | "none"): boolean => {
		if (!panelOf(tab)) return false;
		for (const panel of document.querySelectorAll<HTMLElement>("[data-pf-panel]")) {
			panel.hidden = panel.dataset.pfPanel !== tab;
		}
		activeSection.value = tab;
		const mark = sentinel.current;
		const nav = bar.current;
		if (mark && nav) {
			const pinned = Number.parseFloat(getComputedStyle(nav).top);
			const root = document.documentElement;
			const landing = tabSwitchLanding({
				scrollY: globalThis.scrollY,
				barTop: mark.getBoundingClientRect().top + globalThis.scrollY,
				pinned: Number.isFinite(pinned) ? pinned : 0,
				maxScroll: Math.max(0, root.scrollHeight - globalThis.innerHeight),
			});
			if (landing !== null) globalThis.scrollTo({ top: landing, behavior: "auto" });
		}
		if (history !== "none") {
			const address = addressOf(tab);
			if (history === "push") globalThis.history.pushState({ pfTab: tab }, "", address);
			else globalThis.history.replaceState({ pfTab: tab }, "", address);
		}
		document.title = titleFor(profile, tab);
		return true;
	};

	const press = (e: MouseEvent, key: string): void => {
		// A modified or non-primary click opens a new tab ⁄ window: the anchor's own job.
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
			return;
		}
		const tab = key as ProfileTab;
		e.preventDefault();
		if (tab === (activeSection.peek() ?? active)) return;
		if (!show(tab, "push")) globalThis.location.assign(addressOf(tab));
	};

	// Back ⁄ Forward walk the sections in place, and the address's own mode comes with them.
	useEffect(() => {
		// Fresh stamps the document's first history entry `fClientNav: true`, and with client
		// navigation off (Decision #52) its own popstate listener RELOADS on landing back on such an
		// entry. The sections own this page's history, so the first entry is re-stamped as theirs.
		const first: unknown = globalThis.history.state;
		globalThis.history.replaceState(
			{ ...(first && typeof first === "object" ? first : {}), fClientNav: false, pfTab: active },
			"",
		);
		const onPop = () => {
			const url = new URL(globalThis.location.href);
			const tab = (hostPath ? hostedTabOf(url.search) : activeTabOf(url.pathname)) ??
				defaultTabFor(profile.kind);
			if (!all.includes(tab)) return;
			if (edit) ownerPreview.value = opensInPreview(url, tab);
			if (!show(tab, "none")) globalThis.location.reload();
		};
		globalThis.addEventListener("popstate", onPop);
		return () => globalThis.removeEventListener("popstate", onPop);
	}, []);

	// Leaving Visitor preview on a visitor-only section lands on Work.
	useSignalEffect(() => {
		if (!edit || isOwnerPreview(edit)) return;
		const now = activeSection.value ?? active;
		if (now && !isEditModeTab(now)) show("work", "replace");
	});

	return (
		<DockTabs
			class="pf-tabs"
			aria-label="Profile sections"
			items={tabs.map((tab) => ({ key: tab, label: TAB_LABEL[tab], href: addressOf(tab) }))}
			activeKey={current}
			onNavigate={press}
			sentinelRef={sentinel}
			barRef={bar}
			resettleOn={headerCondensed}
		/>
	);
}
