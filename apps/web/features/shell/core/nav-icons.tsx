import type { SVGAttributes, VNode } from "preact";
import { IconShell } from "@projective/ui/icons";
import type { IconName } from "./nav-icon-names.ts";

/**
 * nav-icons — the shell's inline SVG glyph set. `@projective/ui` is deliberately icon-library
 * agnostic (no `Icon` component; components take `VNode` icon slots), so the app owns its own
 * stroke-consistent set here and references glyphs by a typed {@link IconName}. Every glyph is a
 * 24×24 line icon using `currentColor` so it inherits the nav item's text color and theme crossfade.
 */

// #region Names
export type { IconName } from "./nav-icon-names.ts";
// #endregion

const PATHS: Record<IconName, VNode> = {
	home: <path d="M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />,
	// The /saved destination — a bookmark, so it never reads as a rating star.
	saved: <path d="M6 4.5h12v15l-6-4-6 4z" />,
	// The feedback board (/feedback) — a megaphone: speaking up, never `messages` (a conversation).
	feedback: (
		<path d="M3.5 10.5v3A1.5 1.5 0 0 0 5 15h2l8 4.5v-15L7 9H5a1.5 1.5 0 0 0-1.5 1.5zM7.5 15l1.5 4.5h2.5L10 15M18.5 9.5a3.5 3.5 0 0 1 0 5" />
	),
	explore: (
		<>
			<circle cx="12" cy="12" r="9" />
			<polygon points="15.6 8.4 13.3 13.3 8.4 15.6 10.7 10.7" />
		</>
	),
	messages: <path d="M4 5h16v11H9l-4 3v-3H4z" />,
	projects: (
		<>
			<path d="M4 21V10a8 8 0 0 1 16 0v11" />
			<path d="M4 21h16" />
			<path d="M9.5 21v-5.5a2.5 2.5 0 0 1 5 0V21" />
		</>
	),
	// A sleek briefcase — the Projects destination (LucideBriefcase equivalent, inline per this set).
	briefcase: (
		<>
			<rect x="3" y="7.5" width="18" height="12.5" rx="2.4" />
			<path d="M8.5 7.5V6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1.5M3 12.5h18" />
		</>
	),
	services: <path d="M12 3 3 8l9 5 9-5zM3 13l9 5 9-5M3 8v5m18-5v5" />,
	teams: (
		<>
			<circle cx="9" cy="8" r="3" />
			<path d="M3 20a6 6 0 0 1 12 0M16 6a3 3 0 0 1 0 6m1 8a6 6 0 0 0-3-5" />
		</>
	),
	business: (
		<>
			<path d="M4 21V5l8-2v18M12 9h8v12M8 8v0M8 12v0M8 16v0" />
			<path d="M15 13v0M15 17v0" />
		</>
	),
	dashboard: (
		<>
			<path d="M4 13a8 8 0 0 1 16 0" />
			<path d="M12 13 15 9" />
			<path d="M4 13v4h16v-4" />
		</>
	),
	// Analytics — a compact bar chart (replaces the generic Dashboard gauge).
	analytics: (
		<>
			<path d="M4 20h16" />
			<path d="M7 20v-6M12 20V8M17 20v-9" />
		</>
	),
	wallet: (
		<>
			<rect x="3" y="6" width="18" height="13" rx="2" />
			<path d="M3 10h18M16 14h2" />
		</>
	),
	settings: (
		<>
			<circle cx="12" cy="12" r="3" />
			<path d="M9.89 5.11L10.19 2.67A9.5 9.5 0 0 1 13.81 2.67L14.11 5.11A7.2 7.2 0 0 1 16.91 6.73L19.17 5.77A9.5 9.5 0 0 1 20.98 8.91L19.02 10.38A7.2 7.2 0 0 1 19.02 13.62L20.98 15.09A9.5 9.5 0 0 1 19.17 18.23L16.91 17.27A7.2 7.2 0 0 1 14.11 18.89L13.81 21.33A9.5 9.5 0 0 1 10.19 21.33L9.89 18.89A7.2 7.2 0 0 1 7.09 17.27L4.83 18.23A9.5 9.5 0 0 1 3.02 15.09L4.98 13.62A7.2 7.2 0 0 1 4.98 10.38L3.02 8.91A9.5 9.5 0 0 1 4.83 5.77L7.09 6.73A7.2 7.2 0 0 1 9.89 5.11Z" />
		</>
	),
	create: <path d="M12 5v14M5 12h14" />,
	notifications: <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6M10 21a2 2 0 0 0 4 0" />,
	basket: <path d="M5 8h14l-1.2 10.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8zM9 8 12 3l3 5" />,
	search: (
		<>
			<circle cx="11" cy="11" r="7" />
			<path d="m20 20-3.2-3.2" />
		</>
	),
	chevron: <path d="m9 6 6 6-6 6" />,
	// The phone's Menu sheet (§D.3). Three bars and nothing else: it opens places, not a list or a sort.
	menu: <path d="M4 7h16M4 12h16M4 17h16" />,
	sidebar: (
		<>
			<rect x="3" y="4" width="18" height="16" rx="2" />
			<path d="M9 4v16" />
		</>
	),
	product: (
		<>
			<path d="M12 3 4 7v10l8 4 8-4V7z" />
			<path d="M4 7l8 4 8-4M12 11v10" />
		</>
	),
	article: (
		<>
			<rect x="5" y="3" width="14" height="18" rx="2" />
			<path d="M8 8h8M8 12h8M8 16h5" />
		</>
	),
	user: (
		<>
			<circle cx="12" cy="8" r="4" />
			<path d="M4 20a8 8 0 0 1 16 0" />
		</>
	),
	logout: (
		<>
			<path d="M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3" />
			<path d="M10 8l-4 4 4 4M6 12h9" />
		</>
	),
	/**
	 * Files — a tabbed folder. Added rather than borrowed: `article` is a document PAGE and `briefcase`
	 * is Projects, so reusing either would give one glyph two destinations — the exact collision the
	 * iconography audit resolved (§B.7, Decision #62). A folder is the one shape a person already reads
	 * as "where my things are kept", and it agrees with the mark the hub's own tree gives a folder node.
	 */
	files: (
		<>
			<path d="M3 7.5a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
		</>
	),
	/**
	 * Calendar — a month page with its two binding rings. Added rather than borrowed: `article` is a
	 * document PAGE and `dashboard` is a gauge, so reusing either would give one glyph two
	 * destinations, which is the exact collision the iconography audit resolved (§B.7, Decision #62).
	 * Geometrically the same shape as the shared registry's `calendar`, redrawn on this set's own
	 * 24×24 grid because the sidebar renders through `NavIcon`, not `Icon`.
	 */
	calendar: (
		<>
			<rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
			<path d="M3.5 10h17M8 3.5v3M16 3.5v3" />
		</>
	),
	// Context switch — two counter-facing arrows (swap between workspaces).
	switch: (
		<>
			<path d="M17 3.5 20.5 7 17 10.5M20.5 7H9a4 4 0 0 0-4 4" />
			<path d="M7 20.5 3.5 17 7 13.5M3.5 17H15a4 4 0 0 0 4-4" />
		</>
	),
	// Check — a selected status/context marker.
	check: <path d="M4.5 12.5 9 17l10.5-11" />,
	// Back — a left-pointing arrow for sub-view headers.
	arrowLeft: <path d="M11 5l-7 7 7 7M4 12h16" />,
	// Sun — the light theme preference (the account popover's theme control shows the CURRENT choice).
	sun: (
		<>
			<circle cx="12" cy="12" r="4" />
			<path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
		</>
	),
	// Moon — the dark theme preference.
	moon: <path d="M21 13a8.5 8.5 0 0 1-10-10 8.5 8.5 0 1 0 10 10z" />,
	// Monitor — the "follow the system" theme preference (a display on its stand).
	monitor: (
		<>
			<rect x="3" y="4" width="18" height="12.5" rx="2.5" />
			<path d="M9 20.5h6M12 16.5v4" />
		</>
	),
	// Clock — working hours (Availability & Hours). Distinct from `calendar`, which is the /calendar
	// destination: one glyph, one destination (§B.7).
	clock: (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M12 7.5V12l3 2" />
		</>
	),
};

/**
 * The filled twin of a glyph, for the state it marks as current: the same silhouette with its inner
 * lines cut out of it. Only the bottom bar's five items have one (§D.3).
 */
const SOLID_PATHS: Partial<Record<IconName, VNode>> = {
	home: (
		<path fill="currentColor" d="M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" />
	),
	explore: (
		<path
			fill="currentColor"
			fill-rule="evenodd"
			stroke="none"
			d="M12 2.25a9.75 9.75 0 1 1 0 19.5 9.75 9.75 0 0 1 0-19.5zM16.6 7.4 10.3 10.3 7.4 16.6 13.7 13.7z"
		/>
	),
	briefcase: (
		<>
			<path d="M8.5 7V6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1" />
			<path
				fill="currentColor"
				d="M5.4 7.5h13.2A2.4 2.4 0 0 1 21 9.9v1.2H3V9.9a2.4 2.4 0 0 1 2.4-2.4zM3 14.2h18v3.4a2.4 2.4 0 0 1-2.4 2.4H5.4A2.4 2.4 0 0 1 3 17.6z"
			/>
		</>
	),
	messages: <path fill="currentColor" d="M4 5h16v11H9l-4 3v-3H4z" />,
	// Three bars have no inside to fill, so they thicken.
	menu: <path stroke-width="2.75" d="M4 7h16M4 12h16M4 17h16" />,
};

/**
 * NavIcon — renders a shell glyph by name, or its filled twin with `solid` where it has one. Stroke-based, `currentColor`, `aria-hidden` (the label
 * carries the accessible name). Extra SVG props (e.g. `class`) are forwarded to the root `<svg>`.
 */
export function NavIcon(
	{ name, solid, ...svg }: { name: IconName; solid?: boolean } & SVGAttributes<SVGSVGElement>,
): VNode {
	return <IconShell {...svg}>{(solid && SOLID_PATHS[name]) || PATHS[name]}</IconShell>;
}

/**
 * SidebarToggleIcon — the custom sidebar collapse/expand glyph: a rounded square framing a vertical
 * dotted divider. The divider **morphs** between the left (collapsed) and right (expanded) edges via a
 * CSS transform on `.shell-toggle__bar`, keyed off `:root[data-sidebar]` (sidebar.css) — not a static
 * icon swap. Reduced-motion collapses the transition to an instant jump (global rule).
 */
export function SidebarToggleIcon(): VNode {
	return (
		<IconShell class="shell-toggle">
			<rect x="3" y="4" width="18" height="16" rx="3.5" />
			<line class="shell-toggle__bar" x1="9" y1="7.5" x2="9" y2="16.5" stroke-dasharray="0.1 3" />
		</IconShell>
	);
}
