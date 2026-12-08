import type { SettingsSectionKey } from "@projective/types/settings";
import { partialNavChannel } from "@web/utils/partial-swap.ts";
import type { AttentionTone } from "./attention-model.ts";
import { entryByAnchor, sectionMeta, sectionOfPath } from "./settings-registry.ts";

/**
 * settings-nav — the Settings console's in-place navigation (Decision #699): the names of its two
 * Fresh Partials, the addresses it swaps, and the event that tells the persistent parts of the page
 * (the lane, the swap host) which section a swap brought in. The swap itself runs on the shared engine
 * (`@web/utils/partial-swap.ts`, Decision #704), as every surface's does, and these are the console's
 * channel on it (`pj:settings-nav`, `pj:settings-nav-start`).
 *
 * The lane sits outside both partials, so a swap never re-renders it: its section and attention marks
 * would go stale. Every page body therefore carries a `SettingsNavSync` island, keyed per request, that
 * announces the section it rendered (with the marks the server just read) when it mounts — on the
 * first paint and after every swap alike.
 *
 * A second event says where a swap is GOING, the moment it starts: the lane's highlight and the
 * band's trail point at the destination at once, so a slow swap never shows the arriving page's
 * skeleton under the departing page's location. The arrival event then settles both.
 */

// #region Partials
/** The header band's partial: the trail and the seller's compact Discovery Score strip. */
export const SETTINGS_HEADER_PARTIAL = "settings-header";
/** The page body's partial: the hub, a section's console, or Verification & payouts. */
export const SETTINGS_BODY_PARTIAL = "settings-body";
// #endregion

// #region Addresses
/** Whether `pathname` is the console: `/settings` or anything under it. */
export function isSettingsPath(pathname: string): boolean {
	const path = pathname.replace(/\/+$/, "");
	return path === "/settings" || path.startsWith("/settings/");
}

/**
 * What a console address shows, for the swap's placeholder: `"index"` for the hub, a section key for a
 * section (Verification & payouts included), `null` for anything the console would redirect.
 */
export function settingsViewOf(pathname: string): SettingsSectionKey | "index" | null {
	return isSettingsPath(pathname) ? sectionOfPath(pathname) : null;
}

/** The name a section is announced by when it arrives: its label, or "Settings" for the hub. */
export function settingsViewLabel(section: SettingsSectionKey | null): string {
	return section ? sectionMeta(section).label : "Settings";
}
// #endregion

// #region Event
/** What a page body rendered. */
export interface SettingsNavDetail {
	/** The section the body shows, or `null` on the hub. */
	section: SettingsSectionKey | null;
	/** Each section's attention mark, read for this request. */
	marks: Partial<Record<SettingsSectionKey, AttentionTone>>;
	/** The name the arrival is announced by. */
	label: string;
}

/** Tell the page's persistent parts which section its body now shows. */
export function announceSettingsNav(detail: SettingsNavDetail): void {
	settingsNav.announceArrival(detail);
}

/** Listen for {@link announceSettingsNav}; returns the unsubscribe. */
export function onSettingsNav(listener: (detail: SettingsNavDetail) => void): () => void {
	return settingsNav.onArrival(listener);
}
// #endregion

// #region Start event
/** Where a swap is going, so the persistent parts can point there before it lands. */
export interface SettingsNavTarget {
	/** The section the swap brings in, or `null` for the hub. */
	section: SettingsSectionKey | null;
	/** The destination's entry anchor (its hash, decoded), only when that entry is in `section`. */
	anchor: string | null;
}

/**
 * The location a swap to `url` will show, or `null` for an address the console would redirect (its
 * destination is the server's to decide, so nothing points ahead of it).
 */
export function settingsNavTarget(url: URL): SettingsNavTarget | null {
	const view = settingsViewOf(url.pathname);
	if (view === null) return null;
	const section = view === "index" ? null : view;
	let hash = "";
	try {
		hash = decodeURIComponent(url.hash.replace(/^#/, ""));
	} catch {
		hash = "";
	}
	const anchor = section && hash && entryByAnchor(hash)?.section === section ? hash : null;
	return { section, anchor };
}

/** Tell the page's persistent parts where a swap that just started is going. */
export function announceSettingsNavStart(target: SettingsNavTarget): void {
	settingsNav.announceStart(target);
}

/** Listen for {@link announceSettingsNavStart}; returns the unsubscribe. */
export function onSettingsNavStart(listener: (target: SettingsNavTarget) => void): () => void {
	return settingsNav.onStart(listener);
}
// #endregion

// #region Channel
/**
 * The console's channel on the shared swap engine: arrival is `pj:settings-nav` (a page body's
 * `SettingsNavSync`, on mount), start is `pj:settings-nav-start` (the swap host, as a swap starts).
 */
const settingsNav = partialNavChannel<SettingsNavDetail, SettingsNavTarget>("settings");

/** The arrival event's name. */
export const SETTINGS_NAV_EVENT = settingsNav.arrivalEvent;
/** The start event's name. */
export const SETTINGS_NAV_START_EVENT = settingsNav.startEvent;
// #endregion
