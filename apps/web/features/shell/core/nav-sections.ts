import type { ListingSummary } from "@projective/types/catalogue";
import type { ProjectSummary } from "@projective/types/projects";
import type { WorkspaceSummary } from "@projective/types/workspace";
import { LocalKeys } from "@web/utils/storage-keys.ts";

/**
 * nav-sections — the global rail's collapsible sub-menus (Decision #786): which destinations have one,
 * what each says when it has nothing to list, and how a device remembers the ones it left open.
 *
 * Every section starts closed, and nothing is read for a section until the reader opens it. An open one
 * is remembered with the number of rows it last drew, so the next page holds that much room at first
 * paint and the entries beneath it do not move when the rows arrive.
 *
 * Pure: no DOM and no fetch. The island writes the storage and `:root[data-nav-open]`; the reads are
 * `nav-section-reads.ts`.
 */

// #region Sections
/** The rail entries with a sub-menu, by nav-model key, in rail order. */
export const NAV_SECTIONS = ["projects", "catalogue", "teams", "business", "wallet"] as const;
export type NavSectionKey = (typeof NAV_SECTIONS)[number];

/** The sections whose rows are read. Wallet's are fixed links. */
export type NavReadSection = Exclude<NavSectionKey, "wallet">;

/** Most entities one section lists; the rest are behind its Show more row. */
export const NAV_SECTION_LIMIT = 5;

/** What a section says when it has nothing to list. */
export const NAV_SECTION_EMPTY: Readonly<Record<NavReadSection, string>> = {
	projects: "No recent projects",
	catalogue: "No listings need updates",
	teams: "No teams yet",
	business: "No businesses yet",
};
// #endregion

// #region Rows
/** The record behind a row, which its right-click menu is built from. */
export type NavEntity =
	| { section: "projects"; project: ProjectSummary }
	| { section: "catalogue"; listing: ListingSummary }
	| { section: "teams" | "business"; workspace: WorkspaceSummary };

/** One entity in a section. */
export interface NavSectionRow {
	key: string;
	href: string;
	title: string;
	/** Owner's picture, cover or logo; `null` draws the stand-in. */
	image: string | null;
	/** Something here is new or waits for the reader. */
	dot: boolean;
	entity: NavEntity;
}

/** A section's answer. */
export interface NavSectionList {
	rows: NavSectionRow[];
	/** More exist than {@link NAV_SECTION_LIMIT}. */
	more: boolean;
}

/** Lines a section draws for an answer: its rows and Show more, or the one that says it is empty. */
export function linesOf(list: NavSectionList): number {
	return Math.max(1, list.rows.length + (list.more ? 1 : 0));
}
// #endregion

// #region Remembered state
/** The open sections, each with the lines it last drew. A closed section is absent. */
export type OpenSections = Partial<Record<NavSectionKey, number>>;

/** Most lines a section can draw: a full list and its Show more row. */
const MAX_LINES = NAV_SECTION_LIMIT + 1;

/** Lines held for a section opened for the first time, before its answer is known. */
export const DEFAULT_LINES = 3;

/** The stored sections. Anything unreadable is closed, and an unlikely line count is brought in range. */
export function parseOpenSections(raw: string | null): OpenSections {
	let stored: unknown = null;
	try {
		stored = JSON.parse(raw ?? "null");
	} catch {
		return {};
	}
	if (!stored || typeof stored !== "object") return {};
	const open: OpenSections = {};
	for (const key of NAV_SECTIONS) {
		const lines = (stored as Record<string, unknown>)[key];
		if (typeof lines === "number" && lines >= 1) open[key] = Math.min(Math.round(lines), MAX_LINES);
	}
	return open;
}

/** The value of `:root[data-nav-open]`: the open sections' keys, which the stylesheet matches. */
export function openAttribute(open: OpenSections): string {
	return NAV_SECTIONS.filter((key) => open[key] !== undefined).join(" ");
}

/** The root property holding a section's remembered line count. */
export function linesProperty(key: NavSectionKey): string {
	return `--nav-lines-${key}`;
}

/**
 * The restorer `_app.tsx` inlines in `<head>`, so an open section is drawn open on the first frame. It
 * is {@link parseOpenSections} and {@link openAttribute} over the same keys, inlined because nothing
 * can be imported before first paint; the unit test runs it against a fake document to pin them.
 */
export const NAV_SECTIONS_PREPAINT_SCRIPT = `(()=>{try{const s=JSON.parse(localStorage.getItem(${
	JSON.stringify(LocalKeys.SIDEBAR_SECTIONS)
})||"null");if(!s||typeof s!=="object")return;const d=document.documentElement,o=[];for(const k of ${
	JSON.stringify(NAV_SECTIONS)
}){const n=s[k];if(typeof n==="number"&&n>=1){o.push(k);d.style.setProperty("--nav-lines-"+k,String(Math.min(Math.round(n),${MAX_LINES})))}}if(o.length)d.dataset.navOpen=o.join(" ");}catch(_){/* noop */}})();`;
// #endregion
