import type { VNode } from "preact";

/**
 * The canonical glyph registry (DESIGN_SYSTEM.md §B.7.1).
 *
 * Every entry is drawn on the 24-unit grid with the artwork inset ~2 units per side, as pure
 * geometry — no `stroke-width`, no `fill`, no `stroke`, no cap/join. Those are the contract's job
 * ({@link Icon} + icon.css), which is precisely why a glyph added here cannot drift from the set.
 *
 * NAMES ARE THE POINT. The audit that produced this file found one identifier resolving to two
 * unrelated concepts (`PinIcon` was a map pin in auth and a push-pin in projects; `XIcon` was the X
 * brand mark in marketing and a close cross in auth) and one concept drawn eleven separate times
 * (`search`). A registry name is therefore specific enough that it cannot be reused for a second
 * meaning: `pin-location` and `pin-fixed` are different entries, and neither is called `pin`.
 *
 * Feature-local domain glyphs — file-kind marks, wallet fund states, session archetypes — stay in
 * their feature. They are not shared vocabulary and moving them here would make this file a dumping
 * ground. They still render through {@link Icon}, so they still obey the one contract.
 */

// #region Navigation & structure
const NAVIGATION = {
	/** Explore / discovery — a compass. */
	"explore": () => (
		<path d="M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM15 9l-1.8 4.2L9 15l1.8-4.2z" />
	),
	/**
	 * Projects — a briefcase. THE single Projects mark: the desktop rail and the mobile bottom nav
	 * were shipping two different glyphs (a briefcase and an architectural arch) for the same
	 * destination, so a user moving between form factors saw a different mark for the same place.
	 */
	"projects": () => (
		<>
			<rect x="3" y="7.5" width="18" height="12.5" rx="2.4" />
			<path d="M8.5 7.5V6a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v1.5M3 12.5h18" />
		</>
	),
	/** Dashboard — panelled tiles. */
	"dashboard": () => (
		<>
			<rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
			<rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
			<rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
			<rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
		</>
	),
	/** Analytics — a rising bar series. */
	"analytics": () => <path d="M4 20V13M9.5 20V8M15 20v-5M20.5 20V4" />,
	/**
	 * A share of a whole — a disc with one slice drawn out: how money or work is divided (a team's
	 * payout split). Not `analytics`, a trend over time.
	 */
	"pie-chart": () => (
		<>
			<path d="M11.5 4.5A8 8 0 1 0 19.5 12.5H11.5z" />
			<path d="M13.5 3a7.5 7.5 0 0 1 7.5 7.5h-7.5z" />
		</>
	),
	/** Wallet / finance. */
	"wallet": () => (
		<>
			<rect x="3.5" y="6" width="17" height="13" rx="2.5" />
			<path d="M3.5 10h17" />
			<circle cx="16.5" cy="14" r="1.1" fill="currentColor" stroke="none" />
		</>
	),
	/** Catalogue — stacked cards, the seller's listings. */
	"catalogue": () => (
		<>
			<rect x="3.5" y="7.5" width="17" height="12" rx="2.2" />
			<path d="M6.5 4.5h11M5 7.5V6" />
		</>
	),
	/** Messages / inbox — a tray. */
	"inbox": () => (
		<>
			<path d="M3.5 13h4l1.5 3h6l1.5-3h4" />
			<path d="M5.6 5.5h12.8l2.1 7.5v4.5a2 2 0 0 1-2 2H5.5a2 2 0 0 1-2-2V13z" />
		</>
	),
	/** A hash-marked channel. */
	"channel": () => <path d="M9 4L7 20M17 4l-2 16M4 9h16M3 15h16" />,
	/** Stages — stacked layers. */
	"stages": () => (
		<>
			<path d="M12 3l8 4.5-8 4.5-8-4.5z" />
			<path d="M4 12l8 4.5 8-4.5M4 16.5l8 4.5 8-4.5" />
		</>
	),
	/** A pipeline / Kanban board — columns. */
	"board": () => (
		<>
			<rect x="3" y="4" width="5" height="16" rx="1.2" />
			<rect x="10" y="4" width="5" height="11" rx="1.2" />
			<rect x="17" y="4" width="4" height="7" rx="1.2" />
		</>
	),
	/** A timeline — a track with milestone nodes. */
	"timeline": () => (
		<>
			<path d="M3 12h18" />
			<circle cx="7" cy="12" r="2" />
			<circle cx="13" cy="12" r="2" />
			<circle cx="19" cy="12" r="2" />
		</>
	),
	/**
	 * The Timeline (Gantt) VIEW — three bars stepping right, a cascade of work over time. NOT
	 * `timeline`, which is a history track of milestone nodes.
	 */
	"timeline-cascade": () => (
		<>
			<rect x="3" y="4.5" width="10" height="3.5" rx="1.2" />
			<rect x="7" y="10.25" width="10" height="3.5" rx="1.2" />
			<rect x="11" y="16" width="10" height="3.5" rx="1.2" />
		</>
	),
	/** Settings — a gear. */
	"settings": () => (
		<>
			<circle cx="12" cy="12" r="3" />
			<path d="M9.89 5.11L10.19 2.67A9.5 9.5 0 0 1 13.81 2.67L14.11 5.11A7.2 7.2 0 0 1 16.91 6.73L19.17 5.77A9.5 9.5 0 0 1 20.98 8.91L19.02 10.38A7.2 7.2 0 0 1 19.02 13.62L20.98 15.09A9.5 9.5 0 0 1 19.17 18.23L16.91 17.27A7.2 7.2 0 0 1 14.11 18.89L13.81 21.33A9.5 9.5 0 0 1 10.19 21.33L9.89 18.89A7.2 7.2 0 0 1 7.09 17.27L4.83 18.23A9.5 9.5 0 0 1 3.02 15.09L4.98 13.62A7.2 7.2 0 0 1 4.98 10.38L3.02 8.91A9.5 9.5 0 0 1 4.83 5.77L7.09 6.73A7.2 7.2 0 0 1 9.89 5.11Z" />
		</>
	),
} as const;
// #endregion

// #region Direction — the family that replaced 85 Unicode characters
const DIRECTION = {
	"chevron-left": () => <path d="M15 6l-6 6 6 6" />,
	"chevron-right": () => <path d="M9 6l6 6-6 6" />,
	"chevron-up": () => <path d="M6 15l6-6 6 6" />,
	"chevron-down": () => <path d="M6 9l6 6 6-6" />,
	/**
	 * A DOUBLED chevron — one step of a LARGER unit than its single partner (a year beside a month, a
	 * page beside a row).
	 *
	 * Two copies of `chevron-left` on the same 6-unit vertical extent, spanning x 6→18 so the pair
	 * stays centred on the box and sits on the same grid as the single. Drawing it wider would make a
	 * year button look heavier than the month button beside it, which is a claim about emphasis where
	 * the only real difference is distance.
	 */
	"chevrons-left": () => <path d="M18 6l-6 6 6 6M12 6l-6 6 6 6" />,
	/** The trailing partner of {@link DIRECTION["chevrons-left"]}. */
	"chevrons-right": () => <path d="M6 6l6 6-6 6M12 6l6 6-6 6" />,
	"arrow-left": () => <path d="M20 12H4M10 6l-6 6 6 6" />,
	"arrow-right": () => <path d="M4 12h16M14 6l6 6-6 6" />,
	"arrow-up": () => <path d="M12 20V4M6 10l6-6 6 6" />,
	"arrow-down": () => <path d="M12 4v16M6 14l6 6 6-6" />,
	/** Diagonal movement out — value sent on (not `external-link`, which leaves a box). */
	"arrow-up-right": () => <path d="M7 17L17 7M8.5 7H17v8.5" />,
	/** Diagonal movement in — the inbound partner of `arrow-up-right`. */
	"arrow-down-left": () => <path d="M17 7L7 17M15.5 17H7V8.5" />,
	/** A small solid disclosure marker — the tree/menu triangle, drawn rather than typed. */
	"caret-right": () => <path d="M10 6.5l5.5 5.5-5.5 5.5z" fill="currentColor" stroke="none" />,
	/** The open state of {@link DIRECTION["caret-right"]}. */
	"caret-down": () => <path d="M6.5 10h11L12 15.5z" fill="currentColor" stroke="none" />,
	/** Expand to fill — four corners pushing out. */
	"expand": () => <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
	/** Collapse from full — four corners pulling in. */
	"collapse": () => <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
} as const;
// #endregion

// #region Controls
const CONTROLS = {
	/** The close cross. NOT `x` — `XIcon` already means the X brand mark in marketing. */
	"close": () => <path d="M6 6l12 12M18 6L6 18" />,
	"plus": () => <path d="M12 5v14M5 12h14" />,
	"minus": () => <path d="M5 12h14" />,
	"check": () => <path d="M4.5 12.5l5 5 10-11" />,
	/** An open ring: a step not yet done, beside `check` in a checklist. */
	"circle": () => <circle cx="12" cy="12" r="7.5" />,
	"search": () => (
		<>
			<circle cx="11" cy="11" r="6.5" />
			<path d="M15.8 15.8L20.5 20.5" />
		</>
	),
	/** Filter — a funnel. Supersedes the parallel `sliders` drawing of the same concept. */
	"filter": () => <path d="M3.5 5.5h17l-6.5 7.5v6l-4 2v-8z" />,
	/** The funnel struck through — filters hidden/off. Same slash as `eye-off` / `bell-off`. */
	"filter-off": () => (
		<>
			<path d="M3.5 5.5h17l-6.5 7.5v6l-4 2v-8z" />
			<path d="M3 3l18 18" />
		</>
	),
	/** Overflow menu, vertical. The set has ONE overflow mark; `more` is not a second one. */
	"kebab": () => (
		<>
			<circle cx="12" cy="5.5" r="1.4" fill="currentColor" stroke="none" />
			<circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
			<circle cx="12" cy="18.5" r="1.4" fill="currentColor" stroke="none" />
		</>
	),
	/** Overflow menu, horizontal — the same concept laid along a row. */
	"kebab-horizontal": () => (
		<>
			<circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
			<circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
			<circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
		</>
	),
	/** A stacked-lines menu trigger. */
	"menu": () => <path d="M4 7h16M4 12h16M4 17h16" />,
	/** A drag handle — six dots. Replaces the typed braille `⠿`, which rendered in the system font. */
	"grip": () => (
		<>
			<circle cx="9" cy="6" r="1.2" fill="currentColor" stroke="none" />
			<circle cx="15" cy="6" r="1.2" fill="currentColor" stroke="none" />
			<circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" />
			<circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none" />
			<circle cx="9" cy="18" r="1.2" fill="currentColor" stroke="none" />
			<circle cx="15" cy="18" r="1.2" fill="currentColor" stroke="none" />
		</>
	),
	/** Grid density — the card view of a zoom-driven explorer. */
	"grid": () => (
		<>
			<rect x="4" y="4" width="7" height="7" rx="1.6" />
			<rect x="13" y="4" width="7" height="7" rx="1.6" />
			<rect x="4" y="13" width="7" height="7" rx="1.6" />
			<rect x="13" y="13" width="7" height="7" rx="1.6" />
		</>
	),
	/** List density — the table view. */
	"list": () => <path d="M4 6.5h16M4 12h16M4 17.5h16" />,
	/**
	 * Show or hide a companion panel on the trailing edge. The frame is the surface and the divided
	 * column is the panel, so the glyph states WHERE the thing appears rather than merely that
	 * something toggles — which a chevron cannot.
	 */
	"panel-right": () => (
		<>
			<rect x="3.5" y="4.5" width="17" height="15" rx="2.4" />
			<path d="M14.5 4.5v15" />
		</>
	),
	/** Sort, no direction chosen. Replaces the typed `⇅`. */
	"sort": () => <path d="M8 4v16M8 4L5 7.5M8 4l3 3.5M16 20V4M16 20l-3-3.5M16 20l3-3.5" />,
	"sort-asc": () => <path d="M12 20V5M12 5L6.5 10.5M12 5l5.5 5.5" />,
	"sort-desc": () => <path d="M12 4v15M12 19l-5.5-5.5M12 19l5.5-5.5" />,
	"edit": () => (
		<>
			<path d="M4 20h4l10-10a2.4 2.4 0 0 0-3.4-3.4L4.6 16.6z" />
			<path d="M14.5 7.5l2.6 2.6" />
		</>
	),
	/** Pen over a rounded square — editing a whole entity (project configuration, a name). */
	"square-pen": () => (
		<>
			<path d="M12 3.5H6a2.5 2.5 0 0 0-2.5 2.5v12A2.5 2.5 0 0 0 6 20.5h12a2.5 2.5 0 0 0 2.5-2.5v-6" />
			<path d="M18.4 3.1a2 2 0 0 1 2.8 2.8L12.5 14.6 9 15.5l.9-3.5z" />
		</>
	),
	"trash": () => (
		<>
			<path d="M4.5 6.5h15M9.5 6.5V4.8a1.3 1.3 0 0 1 1.3-1.3h2.4a1.3 1.3 0 0 1 1.3 1.3v1.7" />
			<path d="M6.5 6.5l.9 12.2a1.8 1.8 0 0 0 1.8 1.6h5.6a1.8 1.8 0 0 0 1.8-1.6l.9-12.2" />
		</>
	),
	"download": () => <path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14" />,
	"upload": () => <path d="M12 19V8M7.5 12L12 7.5 16.5 12M5 4.5h14" />,
	"copy": () => (
		<>
			<rect x="8.5" y="8.5" width="11" height="11" rx="2.2" />
			<path d="M15.5 8.5v-2a2 2 0 0 0-2-2H6.5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
		</>
	),
	"external-link": () => (
		<path d="M14 4.5h5.5V10M19.5 4.5L11 13M17 14v4.2a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 18.2V8.8A1.8 1.8 0 0 1 5.8 7H10" />
	),
	/** Copy link — two chain links. */
	"link": () => (
		<>
			<path d="M9.5 13.5l5-5" />
			<path d="M8 11l-2 2a3 3 0 0 0 4.2 4.2l2-2" />
			<path d="M16 13l2-2a3 3 0 0 0-4.2-4.2l-2 2" />
		</>
	),
	"share": () => (
		<>
			<circle cx="18" cy="5.5" r="2.5" />
			<circle cx="6" cy="12" r="2.5" />
			<circle cx="18" cy="18.5" r="2.5" />
			<path d="M8.3 10.8l7.4-4M8.3 13.2l7.4 4" />
		</>
	),
	/** Refresh / retry — a closed cycle. */
	"refresh": () => <path d="M20 12a8 8 0 1 1-2.4-5.7M20 4.5V10h-5.5" />,
	/** Recurring — two arrows round one loop (not `refresh`, a single retry arc). */
	"repeat": () => (
		<path d="M17 3.5l3 3-3 3M4 11.5v-2a3 3 0 0 1 3-3h13M7 20.5l-3-3 3-3M20 12.5v2a3 3 0 0 1-3 3H4" />
	),
	/** Switch context — two paths trading places. */
	"switch": () => <path d="M4 8.5h13M13.5 5l3.5 3.5-3.5 3.5M20 15.5H7M10.5 12L7 15.5l3.5 3.5" />,
	/** Sign out. */
	"logout": () => (
		<path d="M15 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-2.5M10.5 12H21M17.5 8.5L21 12l-3.5 3.5" />
	),
} as const;
// #endregion

// #region State & meaning
const STATE = {
	/** A circled i. */
	"info": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M12 11v5" />
			<circle cx="12" cy="7.8" r="0.6" fill="currentColor" stroke="none" />
		</>
	),
	/** A triangular caution. */
	"warning": () => (
		<>
			<path d="M12 3.6l9 15.4H3z" />
			<path d="M12 9.5v4" />
			<circle cx="12" cy="16.4" r="0.6" fill="currentColor" stroke="none" />
		</>
	),
	/** A circled cross — an error, not a close control. */
	"error": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M9 9l6 6M15 9l-6 6" />
		</>
	),
	/**
	 * A circled exclamation — something needs the person's attention on the thing it sits beside: a
	 * message that failed to send or was blocked (Decision #684). Not `error`'s cross, which reads as
	 * "close".
	 */
	"alert-circle": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M12 7.6v5.2" />
			<circle cx="12" cy="16.2" r="0.6" fill="currentColor" stroke="none" />
		</>
	),
	/** A circled tick. */
	"success": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M8 12.3l2.7 2.7L16 9.5" />
		</>
	),
	/**
	 * No connection — a cloud struck through.
	 *
	 * A distinct entry rather than a second meaning for `globe` (a language / a website) or for
	 * `warning` (something needs attention). Neither is what this says: the network is absent, which
	 * is a state of the machine and not a fault the reader has to act on — and §B.7.7 makes one name
	 * for two concepts a merge gate rather than a preference.
	 *
	 * The bar is drawn corner-to-corner across the whole 24-unit box so it reads as a strike at every
	 * size on the ramp; at 12px a shorter one closes up into the cloud's own outline.
	 */
	"cloud-off": () => (
		<>
			<path d="M7.5 18.5h9.2a3.8 3.8 0 0 0 .8-7.5 5.6 5.6 0 0 0-9.4-3" />
			<path d="M7.5 18.5a3.8 3.8 0 0 1-.6-7.55" />
			<path d="M3.5 3.5l17 17" />
		</>
	),
	/** A circled question. */
	"help": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M9.4 9.4a2.6 2.6 0 1 1 3.8 2.3c-.75.4-1.2 1.1-1.2 1.85v.35" />
			<circle cx="12" cy="16.6" r="0.6" fill="currentColor" stroke="none" />
		</>
	),
	/** Locked — a closed padlock. One concept: a password field and a frozen column are both "locked". */
	"lock": () => (
		<>
			<rect x="4.5" y="10.5" width="15" height="9.5" rx="2.2" />
			<path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
		</>
	),
	"unlock": () => (
		<>
			<rect x="4.5" y="10.5" width="15" height="9.5" rx="2.2" />
			<path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7" />
		</>
	),
	"clock": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M12 7.5V12l3 2" />
		</>
	),
	/**
	 * A video call — the camera body with its lens barrel angled off one side.
	 *
	 * Distinct from `image` (a still) and from `play` (a transport control): this names a MEETING, and
	 * it is what a booked session's conferencing provider is labelled with. Drawn on the 24-unit grid
	 * with the same 2.2 corner radius the other rounded-rectangle bodies use, so it sits in a row
	 * beside `document` and `basket` without reading as a different family.
	 */
	"video": () => (
		<>
			<rect x="3" y="6.5" width="12.5" height="11" rx="2.2" />
			<path d="M15.5 10.5l4.2-2.6a.7.7 0 0 1 1.05.6v7a.7.7 0 0 1-1.05.6l-4.2-2.6z" />
		</>
	),
	/**
	 * What has already happened — a clock face with the counter-clockwise arrow that distinguishes an
	 * ARCHIVE from a plain `clock` (a time) or `refresh` (a repeat).
	 */
	"history": () => (
		<>
			<path d="M3.6 12a8.4 8.4 0 1 0 2.5-6" />
			<path d="M3.2 3.6v4.2h4.2" />
			<path d="M12 7.8V12l2.9 1.8" />
		</>
	),
	/** Time running out — an hourglass. */
	"hourglass": () => (
		<path d="M7 4h10M7 20h10M7.5 4c0 4 4.5 5.2 4.5 8s-4.5 4-4.5 8M16.5 4c0 4-4.5 5.2-4.5 8s4.5 4 4.5 8" />
	),
	"eye": () => (
		<>
			<path d="M2.5 12S6 6 12 6s9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" />
			<circle cx="12" cy="12" r="2.8" />
		</>
	),
	"eye-off": () => (
		<>
			<path d="M6.3 6.6C3.9 8.3 2.5 12 2.5 12s3.5 6 9.5 6c2 0 3.7-.7 5.1-1.6M9.8 6.4A9.4 9.4 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-2.6 3.2" />
			<path d="M3 3l18 18" />
		</>
	),
	"bell": () => (
		<>
			<path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6z" />
			<path d="M10 20a2 2 0 0 0 4 0" />
		</>
	),
	"bell-off": () => (
		<>
			<path d="M8.5 4.5A6 6 0 0 1 18 9c0 3 1 4.5 1.6 5.3M6 9c0 5-2 6-2 6h11" />
			<path d="M10 20a2 2 0 0 0 4 0" />
			<path d="M3 3l18 18" />
		</>
	),
	/** Light colour mode — the theme toggle's mark while the page is light. */
	"sun": () => (
		<>
			<circle cx="12" cy="12" r="3.75" />
			<path d="M12 2.75v2M12 19.25v2M5.46 5.46l1.41 1.41M17.13 17.13l1.41 1.41M2.75 12h2M19.25 12h2M5.46 18.54l1.41-1.41M17.13 6.87l1.41-1.41" />
		</>
	),
	/** Dark colour mode — a crescent; the theme toggle's mark while the page is dark. */
	"moon": () => <path d="M20 13.4A8 8 0 0 1 10.6 4a7.5 7.5 0 1 0 9.4 9.4z" />,
	/** Favourite / rate. `data-filled` gives the solid state — never a second component. */
	"star": () => (
		<path d="M12 3.8l2.65 5.37 5.93.86-4.29 4.18 1.01 5.9L12 17.32l-5.3 2.79 1.01-5.9-4.29-4.18 5.93-.86z" />
	),
	/**
	 * A celebrated gain — a four-point spark with a small companion (Decision #687): the Discovery
	 * Score's completion toast. Not a rating (that is `star`) and not a status.
	 */
	"sparkle": () => (
		<path d="M10 3.5l1.6 4.9 4.9 1.6-4.9 1.6L10 16.5l-1.6-4.9L3.5 10l4.9-1.6zM17.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
	),
	/**
	 * The three VERIFICATION CRESTS (Decision #155) — one per authority, told apart by silhouette so the
	 * claim survives every colour-vision overlay: a scalloped seal (a check by Projective — identity, or
	 * a credential), a shield (identity AND a verified payout account), an octagonal keystone (a
	 * business's corporate KYB). They replaced the single `verified` crest, which drew all three claims
	 * identically; a crest is never drawn outside this registry (§B.7.7).
	 *
	 * Each check is marked `data-knockout` — the one two-tone channel in the set (`icon.css`). Unfilled,
	 * that attribute does nothing and the crest is an ordinary outlined glyph. FILLED, the body floods
	 * with `currentColor` while the check keeps its stroke and takes `--icon-knockout`, so the solid
	 * badge with a cut-out tick is expressible without a glyph naming a single colour: it declares only
	 * which part is the knockout, and the CALL SITE says what ground that part is cut out of.
	 *
	 * Drawn on the 24-unit grid inside §B.7.2's 2-unit inset: the seal runs 2.4→21.6 (centre 12,12;
	 * outer R 9.6, inner r 6.9, corner trim 1.25), the shield 4.4→19.6 × 2.6→21.4, the keystone
	 * 3.13→20.87 with 1-unit rounded corners.
	 */
	"seal-check": () => (
		<>
			<path d="M12.79 3.37L13.85 4.66Q14.64 5.63 15.88 5.5L17.54 5.34Q18.79 5.21 18.66 6.46L18.5 8.12Q18.37 9.36 19.34 10.15L20.63 11.21Q21.6 12 20.63 12.79L19.34 13.85Q18.37 14.64 18.5 15.88L18.66 17.54Q18.79 18.79 17.54 18.66L15.88 18.5Q14.64 18.37 13.85 19.34L12.79 20.63Q12 21.6 11.21 20.63L10.15 19.34Q9.36 18.37 8.12 18.5L6.46 18.66Q5.21 18.79 5.34 17.54L5.5 15.88Q5.63 14.64 4.66 13.85L3.37 12.79Q2.4 12 3.37 11.21L4.66 10.15Q5.63 9.36 5.5 8.12L5.34 6.46Q5.21 5.21 6.46 5.34L8.12 5.5Q9.36 5.63 10.15 4.66L11.21 3.37Q12 2.4 12.79 3.37Z" />
			<path data-knockout d="M8.5 12.2l2.5 2.5 4.6-5.1" />
		</>
	),
	"shield-check": () => (
		<>
			<path d="M11.26 2.9Q12 2.6 12.74 2.9L19 5.4Q19.6 5.65 19.6 6.3V11.5C19.6 16.3 16.5 19.8 12 21.4C7.5 19.8 4.4 16.3 4.4 11.5V6.3Q4.4 5.65 5 5.4Z" />
			<path data-knockout d="M8.6 11.9l2.4 2.4 4.4-4.9" />
		</>
	),
	"keystone-check": () => (
		<>
			<path d="M9.33 3.13H14.67Q15.67 3.13 16.38 3.84L20.16 7.62Q20.87 8.33 20.87 9.33V14.67Q20.87 15.67 20.16 16.38L16.38 20.16Q15.67 20.87 14.67 20.87H9.33Q8.33 20.87 7.62 20.16L3.84 16.38Q3.13 15.67 3.13 14.67V9.33Q3.13 8.33 3.84 7.62L7.62 3.84Q8.33 3.13 9.33 3.13Z" />
			<path data-knockout d="M8.5 12.2l2.5 2.5 4.6-5.1" />
		</>
	),
	/** Protected — a shield. */
	"shield": () => <path d="M12 3.5l7 2.8v5.4c0 4.2-2.9 7.4-7 8.8-4.1-1.4-7-4.6-7-8.8V6.3z" />,
	/** A flag — report, or a priority marker. */
	"flag": () => <path d="M5.5 21V4.5h11l-1.6 3.4 1.6 3.4h-11" />,
	/** Save for later. `data-filled` gives the saved state. */
	"bookmark": () => <path d="M6 4.5h12v15l-6-4-6 4z" />,
	/** A push-pin — pin a channel or a message. NOT `pin-location`. */
	"pin-fixed": () => (
		<>
			<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3-1-6z" />
			<path d="M12 18v3" />
		</>
	),
	/** A map marker — a physical place. NOT `pin-fixed`. */
	"pin-location": () => (
		<>
			<path d="M12 21s-7-6.5-7-11a7 7 0 0 1 14 0c0 4.5-7 11-7 11z" />
			<circle cx="12" cy="10" r="2.5" />
		</>
	),
	/** A marker with a clock face — "you are here" in TIME: go to now. NOT `pin-location`. */
	"pin-clock": () => (
		<>
			<path d="M12 21.5s-7.5-6.7-7.5-11.5a7.5 7.5 0 0 1 15 0c0 4.8-7.5 11.5-7.5 11.5z" />
			<circle cx="12" cy="10" r="4" />
			<path d="M12 7.9V10l1.5 1" />
		</>
	),
} as const;
// #endregion

// #region People & entities
const PEOPLE = {
	/** One person. */
	"user": () => (
		<>
			<circle cx="12" cy="8" r="3.6" />
			<path d="M4.8 20a7.2 7.2 0 0 1 14.4 0" />
		</>
	),
	/** Several people — members of anything. The set has ONE people mark; `teams` is not a second. */
	"members": () => (
		<>
			<circle cx="9" cy="9" r="3" />
			<path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
			<path d="M16 6.2a3 3 0 0 1 0 5.6M17.5 19a5.5 5.5 0 0 0-3-4.9" />
		</>
	),
	"user-plus": () => (
		<>
			<circle cx="9.5" cy="8.5" r="3.4" />
			<path d="M3.5 19.5a6 6 0 0 1 12 0" />
			<path d="M18 8v6M15 11h6" />
		</>
	),
	"user-minus": () => (
		<>
			<circle cx="9.5" cy="8.5" r="3.4" />
			<path d="M3.5 19.5a6 6 0 0 1 12 0" />
			<path d="M15 11h6" />
		</>
	),
	/** A business or enterprise — a building. */
	"building": () => (
		<>
			<path d="M4 20.5V6.2l8-2.7v17M4 20.5h16M20 20.5V10l-8-2.6" />
			<path d="M7 9.5v.01M7 13v.01M7 16.5v.01" />
		</>
	),
	/**
	 * A school, college or university — a mortarboard with its tassel. The institution, not the
	 * Educate category (`category-educate`, no tassel); the Education rows' stand-in logo.
	 */
	"graduation-cap": () => (
		<>
			<path d="M3 9.5 12 5l9 4.5-9 4.5z" />
			<path d="M7 11.5v3.8c0 1.3 2.2 2.7 5 2.7s5-1.4 5-2.7v-3.8M19 10.5v4" />
			<circle cx="19" cy="15.8" r="1" />
		</>
	),
	/**
	 * An award — a rosette on two ribbon tails: a certification or a prize someone holds. Not a
	 * verification: the platform's checks are `seal-check` and its kin.
	 */
	"award": () => (
		<>
			<circle cx="12" cy="9" r="5.5" />
			<path d="M8.6 13.3 7 20.5l5-2.4 5 2.4-1.6-7.2" />
		</>
	),
	/** A smiling face — an emoji or an expression, not `user`, a person. */
	"smile": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M9 10h.01M15 10h.01" />
			<path d="M8.5 14a4.5 4.5 0 0 0 7 0" />
		</>
	),
	/** A chat bubble — a direct message. */
	"message": () => <path d="M5 5h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3.5V7a2 2 0 0 1 2-2z" />,
	/** An envelope. */
	"mail": () => (
		<>
			<rect x="3" y="5.5" width="18" height="13" rx="2.2" />
			<path d="M3.6 7l8.4 6 8.4-6" />
		</>
	),
} as const;
// #endregion

// #region Objects & work
const OBJECTS = {
	/** A keyboard — keyboard shortcuts and typing, not `command`, an action. */
	"keyboard": () => (
		<>
			<rect x="2.5" y="6" width="19" height="12" rx="2.2" />
			<path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14.5h8" />
		</>
	),
	/** A leaf with its midrib — nature, the outdoors. */
	"leaf": () => (
		<>
			<path d="M5 19c0-8 5-14 14-14 0 9-6 14-14 14z" />
			<path d="M5 19 14 10" />
		</>
	),
	/** A cup with a handle — food and drink, not `box`, a product. */
	"coffee": () => (
		<>
			<path d="M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z" />
			<path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5v2.5M12 3.5v2.5" />
		</>
	),
	/** A sports ball — activities and play. */
	"ball": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M5.5 6.5a12 12 0 0 1 0 11M18.5 6.5a12 12 0 0 0 0 11" />
		</>
	),
	/** A car seen from the side — travel and places, not `send`, a delivery. */
	"car": () => (
		<>
			<path d="M5.2 17H3.5v-4l2-5h11l3 5v4h-1.7M8.8 17h6.4M3.5 13h17" />
			<circle cx="7" cy="17" r="1.8" />
			<circle cx="17" cy="17" r="1.8" />
		</>
	),
	/** A heart — symbols and feelings, not `star`, a favourite. */
	"heart": () => (
		<path d="M12 19.5s-7.5-4.4-7.5-9.7A4.2 4.2 0 0 1 12 7.4a4.2 4.2 0 0 1 7.5 2.4c0 5.3-7.5 9.7-7.5 9.7z" />
	),
	"calendar": () => (
		<>
			<rect x="4" y="5" width="16" height="15" rx="2" />
			<path d="M4 9h16M8 3v4M16 3v4" />
		</>
	),
	"calendar-plus": () => (
		<>
			<rect x="4" y="5" width="16" height="15" rx="2" />
			<path d="M4 9h16M8 3v4M16 3v4M12 12v5M9.5 14.5h5" />
		</>
	),
	/** A document. */
	"document": () => (
		<>
			<rect x="5" y="3.5" width="14" height="17" rx="2" />
			<path d="M8.5 8h7M8.5 12h7M8.5 16h4" />
		</>
	),
	/** A receipt — `document`'s slip with a torn foot: a bill, an invoice, a statement. */
	"receipt": () => (
		<>
			<path d="M6 3.5h12a1 1 0 0 1 1 1v16l-2.33-1.5-2.34 1.5L12 19l-2.33 1.5L7.33 19 5 20.5v-16a1 1 0 0 1 1-1z" />
			<path d="M8.5 8h7M8.5 11.5h7M8.5 15h4" />
		</>
	),
	"folder": () => (
		<path d="M3.5 7.5a2 2 0 0 1 2-2h3.3l2 2.5h7.7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
	),
	/** Make a folder — `folder` with `plus` inside it. */
	"folder-plus": () => (
		<>
			<path d="M3.5 7.5a2 2 0 0 1 2-2h3.3l2 2.5h7.7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
			<path d="M12 11v5.6M9.2 13.8h5.6" />
		</>
	),
	/** An attachment — a paperclip. */
	"attachment": () => <path d="M8 12.5l6.5-6.5a3 3 0 0 1 4.2 4.2l-8 8a5 5 0 0 1-7-7l7.5-7.5" />,
	/** A submission — an outbox tray with an up arrow. */
	"submission": () => (
		<>
			<path d="M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
			<path d="M12 16V4M8 8l4-4 4 4" />
		</>
	),
	/** A ticket. */
	"ticket": () => (
		<>
			<path d="M3.5 9.5V7a1.5 1.5 0 0 1 1.5-1.5h14A1.5 1.5 0 0 1 20.5 7v2.5a2.5 2.5 0 0 0 0 5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17v-2.5a2.5 2.5 0 0 0 0-5z" />
			<path d="M14 5.5v13" />
		</>
	),
	/** A product — a box. */
	"box": () => (
		<>
			<path d="M12 3.2l8.5 4.4v8.8L12 20.8l-8.5-4.4V7.6z" />
			<path d="M3.8 7.8L12 12l8.2-4.2M12 12v8.6" />
		</>
	),
	/** A service — layered planes. */
	"service": () => <path d="M12 3 3 8l9 5 9-5zM3 13l9 5 9-5M3 8v5m18-5v5" />,
	/** Archive an item — a lidded storage box. A compressed-file glyph is a FILE KIND, not this. */
	"archive-box": () => (
		<>
			<path d="M4 7.5h16V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z" />
			<path d="M3 4h18v3.5H3zM10 11.5h4" />
		</>
	),
	/** A shopping basket. */
	"basket": () => (
		<>
			<path d="M3.5 9h17l-1.6 9.2a1.8 1.8 0 0 1-1.8 1.5H6.9a1.8 1.8 0 0 1-1.8-1.5z" />
			<path d="M8.5 9l2-5M15.5 9l-2-5" />
		</>
	),
	"tag": () => (
		<>
			<path d="M11.4 3.5H20v8.6l-8.5 8.5a1.6 1.6 0 0 1-2.3 0l-6.3-6.3a1.6 1.6 0 0 1 0-2.3z" />
			<circle cx="16.3" cy="7.7" r="1.3" fill="currentColor" stroke="none" />
		</>
	),
	"image": () => (
		<>
			<rect x="3.5" y="4.5" width="17" height="15" rx="2.4" />
			<circle cx="8.8" cy="9.8" r="1.6" />
			<path d="M4 17l4.8-4.6a1.8 1.8 0 0 1 2.5 0L16 17M14.2 15.2l1.6-1.5a1.8 1.8 0 0 1 2.5 0l2.2 2.1" />
		</>
	),
	/** A colour of one's own — the swatch row's Custom colour cell (Decision #701). */
	"palette": () => (
		<>
			<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.9-.8 1.9-1.8 0-.5-.2-.9-.5-1.3-.3-.3-.5-.8-.5-1.2 0-1 .8-1.8 1.8-1.8h2.1a3.7 3.7 0 0 0 3.7-3.7C20.5 6.9 16.7 3.5 12 3.5z" />
			<circle cx="7.6" cy="11.6" r="1.1" />
			<circle cx="9.8" cy="7.6" r="1.1" />
			<circle cx="14.3" cy="7.6" r="1.1" />
		</>
	),
	"play": () => <path d="M8 5.4l10 6.6-10 6.6z" />,
	"pause": () => <path d="M9.5 5v14M14.5 5v14" />,
	/** Sound on — a speaker horn with two waves. The video player's unmuted state. */
	"volume": () => (
		<>
			<path d="M4 9.5h3.5l4.5-3.7v12.4L7.5 14.5H4z" />
			<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />
		</>
	),
	/** The speaker struck through — muted. Same slash as `eye-off` / `bell-off` / `filter-off`. */
	"volume-off": () => (
		<>
			<path d="M4 9.5h3.5l4.5-3.7v12.4L7.5 14.5H4z" />
			<path d="M3 3l18 18" />
		</>
	),
	/** A video call — a camera body with a lens spout. A video FILE is a file-kind glyph, not this. */
	"video-camera": () => (
		<>
			<rect x="3" y="6.5" width="12.5" height="11" rx="2.2" />
			<path d="M15.5 10.5L21 7.5v9l-5.5-3z" />
		</>
	),
	"mic": () => (
		<>
			<rect x="9" y="3" width="6" height="11" rx="3" />
			<path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
		</>
	),
	"send": () => <path d="M20.5 3.5L10.5 13.5M20.5 3.5l-6.4 17-3.6-7-7-3.6z" />,
	"globe": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M3.5 12h17M12 3.5c2.2 2.4 3.4 5.4 3.4 8.5S14.2 18.1 12 20.5c-2.2-2.4-3.4-5.4-3.4-8.5S9.8 5.9 12 3.5z" />
		</>
	),
} as const;
// #endregion

// #region Inspector & canvas tools
const CANVAS = {
	/** Zoom in — the `search` lens with a plus. */
	"zoom-in": () => (
		<>
			<circle cx="11" cy="11" r="6.5" />
			<path d="M15.8 15.8L20.5 20.5M11 8.5v5M8.5 11h5" />
		</>
	),
	/** Zoom out — the `search` lens with a minus. */
	"zoom-out": () => (
		<>
			<circle cx="11" cy="11" r="6.5" />
			<path d="M15.8 15.8L20.5 20.5M8.5 11h5" />
		</>
	),
	/** Fit to view — a frame held inside four corners (not `expand`, which fills the screen). */
	"zoom-fit": () => (
		<>
			<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" />
			<rect x="8" y="8.5" width="8" height="7" rx="1.4" />
		</>
	),
	/** Rotate a quarter turn clockwise — an arrow bending over a tile (not `refresh`, a retry). */
	"rotate-cw": () => (
		<>
			<rect x="3.5" y="10.5" width="10" height="10" rx="2" />
			<path d="M7.5 7.5v-1a3 3 0 0 1 3-3h3a5 5 0 0 1 5 5v5M16 11l2.5 2.5L21 11" />
		</>
	),
	/** Rotate a quarter turn counter-clockwise — the mirror of `rotate-cw`. */
	"rotate-ccw": () => (
		<>
			<rect x="10.5" y="10.5" width="10" height="10" rx="2" />
			<path d="M16.5 7.5v-1a3 3 0 0 0-3-3h-3a5 5 0 0 0-5 5v5M8 11l-2.5 2.5L3 11" />
		</>
	),
	/** Mirror left-to-right — two triangles across a vertical axis. */
	"flip-horizontal": () => <path d="M12 3.5v17M9.5 6.5l-6 11h6zM14.5 6.5l6 11h-6z" />,
	/** Mirror top-to-bottom — two triangles across a horizontal axis. */
	"flip-vertical": () => <path d="M3.5 12h17M6.5 9.5l11-6v6zM6.5 14.5l11 6v-6z" />,
	/** Print — a printer with the sheet it feeds out. */
	"print": () => (
		<>
			<path d="M7 9V3.5h10V9" />
			<path d="M7 17H5a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 5 9h14a1.5 1.5 0 0 1 1.5 1.5v5A1.5 1.5 0 0 1 19 17h-2" />
			<rect x="7" y="13.5" width="10" height="7" rx="1" />
		</>
	),
	/** Pan / move freely — arrows out along both axes (not `grip`, a drag handle). */
	"move": () => (
		<path d="M12 3.5v17M3.5 12h17M9.5 6L12 3.5 14.5 6M9.5 18l2.5 2.5 2.5-2.5M6 9.5L3.5 12 6 14.5M18 9.5l2.5 2.5-2.5 2.5" />
	),
	/** A 3D object — an oblique cube (not `box`, a product). */
	"cube-3d": () => <path d="M3.5 8.5h12v12h-12zM3.5 8.5l5-5h12l-5 5M20.5 3.5v12l-5 5" />,
	/** Lighting — a light bulb. */
	"light-bulb": () => (
		<path d="M9 17.5v-1.6c0-1-.5-1.8-1.3-2.6A6 6 0 1 1 16.3 13.3c-.8.8-1.3 1.6-1.3 2.6v1.6M9 17.5h6M10 20.5h4" />
	),
	/** A viewpoint camera — look through a scene's camera (not `video-camera`, a call). */
	"camera-scene": () => (
		<>
			<path d="M3.5 9a2 2 0 0 1 2-2h2.2l1.5-2.5h5.6L16.3 7h2.2a2 2 0 0 1 2 2v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
			<circle cx="12" cy="13" r="3.5" />
		</>
	),
	/** A ground grid in perspective (not `grid`, a density choice). */
	"grid-floor": () => (
		<path d="M7 8.5h10l4 11H3zM12 8.5v11M9.5 8.5l-2 11M14.5 8.5l2 11M5.6 12.4h12.8M4.4 15.6h15.2" />
	),
	/** Coordinate axes — three arrows from one origin. */
	"axes-3d": () => (
		<path d="M8 16V4M5.5 6.5L8 4l2.5 2.5M8 16h12M17.5 13.5L20 16l-2.5 2.5M8 16l-4.5 4.5M3.5 17v3.5H7" />
	),
	/** Wireframe — a subdivided triangle mesh. */
	"wireframe": () => <path d="M4 19.5l8-15 8 15zM8 12h8l-4 7.5z" />,
	/** An environment map — a sphere with a horizon and a light source (not `globe`, a language). */
	"globe-environment": () => (
		<>
			<circle cx="12" cy="12" r="8.5" />
			<path d="M3.5 12.5c2.5 1.6 5.3 2.4 8.5 2.4s6-.8 8.5-2.4" />
			<circle cx="15" cy="8" r="1.8" />
		</>
	),
	/** Wrap long lines — a line returning under itself. */
	"text-wrap": () => (
		<path d="M4 6h16M4 12h13a3 3 0 0 1 0 6h-4.5M15 15.5l-2.5 2.5 2.5 2.5M4 18h5" />
	),
	/** Source code — angle brackets around a slash. */
	"code-brackets": () => <path d="M8.5 7l-5 5 5 5M15.5 7l5 5-5 5M13.5 5l-3 14" />,
	/** Line numbers / a numbered list. */
	"list-numbers": () => (
		<path d="M11 6h9.5M11 12h9.5M11 18h9.5M4.5 5L6 4v6M4.5 10h3M4.5 14.8a1.5 1.5 0 0 1 3 .2c0 1.5-3 2.5-3 4.5h3" />
	),
	/** One page at a time — a single sheet with a folded corner. */
	"page-single": () => (
		<path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8zM14 3.5V8h4.5" />
	),
	/** A page-thumbnail rail beside the current page. */
	"page-thumbnails": () => (
		<>
			<rect x="3.5" y="3.5" width="5" height="4.5" rx="1" />
			<rect x="3.5" y="9.75" width="5" height="4.5" rx="1" />
			<rect x="3.5" y="16" width="5" height="4.5" rx="1" />
			<rect x="11" y="3.5" width="9.5" height="17" rx="1.8" />
		</>
	),
	/** A typeface — the type tool's T. */
	"font-type": () => <path d="M5 7V4.5h14V7M12 4.5v15M9 19.5h6" />,
	/** Tabular data — a ruled table. */
	"table-grid": () => (
		<>
			<rect x="3.5" y="4.5" width="17" height="15" rx="2.2" />
			<path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15M15 4.5v15" />
		</>
	),
	/** Orbit the view — a ring circling an object, with its direction of travel. */
	"orbit-rotate": () => (
		<>
			<circle cx="12" cy="11" r="3.5" />
			<path d="M17 8.6c2.4.9 3.8 2.1 3.5 3.4-.4 2.2-4.4 4-9 4s-8.6-1.8-8.5-4c.1-1.4 1.6-2.6 4-3.4M4.8 7.7L7 8.6l-1.25 2.05" />
		</>
	),
} as const;
// #endregion

// #region CREATE framework categories
/**
 * The six CREATE categories (PRODUCT_SPEC §The CREATE Framework). Each is prefixed `category-` so a
 * category is never confused with the verb it is named after (`category-create` is not `plus`).
 */
const CREATE_FRAMEWORK = {
	/** Create — asset production: a pen nib. */
	"category-create": () => (
		<>
			<path d="M12 3.5 17.5 9 12 20.5 6.5 9z" />
			<path d="M12 20.5v-7" />
			<circle cx="12" cy="11.5" r="1.8" />
		</>
	),
	/** Run — operations and upkeep: a loop around a play mark. */
	"category-run": () => (
		<>
			<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 3.8v3.2h-3.2" />
			<path d="M10.5 9.5v5l4-2.5z" />
		</>
	),
	/** Educate — knowledge transfer: a mortarboard. */
	"category-educate": () => (
		<>
			<path d="M2.5 9 12 4.5 21.5 9 12 13.5z" />
			<path d="M6.5 11.2v4.3c0 1.4 2.5 3 5.5 3s5.5-1.6 5.5-3v-4.3M21.5 9v5" />
		</>
	),
	/** Advise — guidance: a signpost pointing both ways. */
	"category-advise": () => (
		<>
			<path d="M12 3v18" />
			<path d="M5 5.5h11l2.5 2.5-2.5 2.5H5zM19 12.5H8l-2.5 2.5L8 17.5h11z" />
		</>
	),
	/** Test — validation: a flask with a fill line. */
	"category-test": () => (
		<>
			<path d="M9.5 3.5h5M10.5 3.5v5.2L5.2 18a1.7 1.7 0 0 0 1.5 2.5h10.6a1.7 1.7 0 0 0 1.5-2.5l-5.3-9.3V3.5" />
			<path d="M7.6 14.5h8.8" />
		</>
	),
	/** Empower — handover: a key. */
	"category-empower": () => (
		<>
			<circle cx="8" cy="16" r="4" />
			<path d="M10.9 13.1 19.5 4.5M16.5 7.5l2 2M14.3 9.7l1.5 1.5" />
		</>
	),
} as const;
// #endregion

/**
 * The complete registry, flattened.
 *
 * Values are THUNKS, not VNode constants. Preact mutates a VNode during diff (`_parent`, `_dom`,
 * `_depth`), so mounting one constant in two places at once corrupts the first mount's reference —
 * the reuse hazard this codebase already hit once, and worked around at a call site with
 * `cloneElement`. A thunk hands every call site its own tree and removes the hazard at the source.
 */
export const ICON_PATHS = {
	...NAVIGATION,
	...DIRECTION,
	...CONTROLS,
	...STATE,
	...PEOPLE,
	...OBJECTS,
	...CANVAS,
	...CREATE_FRAMEWORK,
} as const satisfies Record<string, () => VNode>;

/** Every canonical glyph name. Adding a glyph widens this union automatically. */
export type IconName = keyof typeof ICON_PATHS;
