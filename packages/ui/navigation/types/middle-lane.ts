import type {
	ComponentChildren,
	HTMLAttributes,
	RefObject,
	TargetedMouseEvent,
	VNode,
} from "preact";
import type { Signal } from "@preact/signals";
import type { LaneCreateMenuItem } from "../components/LaneCreateMenu.tsx";

/** The prop contract of `MiddleLane` (`components/MiddleLane.tsx`, DESIGN_SYSTEM.md §D.2). */

// #region Tabs
/**
 * One top-level tab. The icon is required because it is all a closed lane shows of the tab, and all a
 * compact one shows of a tab with no {@link shortLabel}.
 */
export interface MiddleLaneTab<K extends string = string> {
	key: K;
	label: string;
	icon: VNode;
	/** The word shown in the compact state instead of the icon; the {@link label} must contain it. */
	shortLabel?: string;
	/** A quiet unseen-activity dot (§D.1 — a dot, never a count). */
	dot?: boolean;
	/** Words added to the accessible name and the tooltip — the count a dot stands for ("3 unread"). */
	hint?: string;
	/** Why the tab cannot be chosen yet; it stays visible but locked. */
	lockedReason?: string;
}

/** A tab that is a page of its own. */
export interface MiddleLaneLinkTab<K extends string = string> extends MiddleLaneTab<K> {
	href: string;
}

interface MiddleLaneTabsBase<K extends string> {
	/** Accessible name of the tab set. */
	label: string;
	activeKey: K;
}

/**
 * The lane's tabs: links into pages, or in-place tabs that switch or filter the lane's body, or switch
 * the page beside it.
 */
export type MiddleLaneTabs<K extends string = string> =
	| (MiddleLaneTabsBase<K> & {
		items: readonly MiddleLaneLinkTab<K>[];
		onSelect?: undefined;
		panelId?: undefined;
		controls?: undefined;
	})
	| (MiddleLaneTabsBase<K> & {
		items: readonly MiddleLaneTab<K>[];
		onSelect: (key: K) => void;
		/**
		 * Set when the tabs switch the body rather than filter it: the body takes this id and becomes the
		 * `role="tabpanel"` the active tab names.
		 */
		panelId?: string;
		/** The id of the region outside the lane the tabs switch, when that is what they do. */
		controls?: string;
	});
// #endregion

// #region Footer actions
/** A menu of choices an action opens, beside the rail or above the footer. */
export interface MiddleLaneActionMenu {
	open: Signal<boolean>;
	items: readonly LaneCreateMenuItem[];
	/** The caption above the rows (default `"Create"`). */
	heading?: string;
}

/** An overlay the consumer renders itself, anchored to the action through `triggerRef`. */
export interface MiddleLaneActionPopup {
	/** Attach the overlay here. The button is one element in every width state, so the ref is stable. */
	triggerRef: RefObject<HTMLElement | null>;
	kind: "menu" | "dialog";
	expanded: boolean;
	/** The overlay's id. */
	controls?: string;
}

/** What pressing an action does: run something, go somewhere, open a menu, or open an overlay. */
export type MiddleLaneActionTarget =
	| { onClick: () => void; href?: undefined; menu?: undefined; popup?: undefined }
	| { href: string; onClick?: () => void; menu?: undefined; popup?: undefined }
	| { menu: MiddleLaneActionMenu; onClick?: undefined; href?: undefined; popup?: undefined }
	| { popup: MiddleLaneActionPopup; onClick?: () => void; href?: undefined; menu?: undefined };

/** The lane's one primary action: the solid teal pill, a teal circle when the lane has no room. */
export type MiddleLanePrimaryAction = MiddleLaneActionTarget & {
	/** The words on the pill ("New project"), and the accessible name in every state. */
	label: string;
	/** The word on the compact pill ("New"); {@link label} must contain it. Default: the label. */
	shortLabel?: string;
	/** Default: the `plus` glyph. */
	icon?: VNode;
	disabled?: boolean;
	/** Why the action cannot run here: it stays in place, disabled, and its tooltip says this. */
	lockedReason?: string;
	loading?: boolean;
};

/** The action beside it: a solid `--on-surface` circle (black in light mode), icon-only throughout. */
export type MiddleLaneSecondaryAction = MiddleLaneActionTarget & {
	/** Accessible name and tooltip ("Incoming requests"). */
	label: string;
	icon: VNode;
	/** Items waiting, drawn as a corner count above zero and spoken with the name. */
	count?: number;
	/** Toggle semantics: the action filters or switches the lane and is currently on. */
	pressed?: boolean;
	disabled?: boolean;
	/** Why the action cannot run here: it stays in place, disabled, and its tooltip says this. */
	lockedReason?: string;
};

/** The lane's settings: a ghost circle at the footer's start, after the close toggle. */
export type MiddleLaneSettingsAction = MiddleLaneActionTarget & {
	/** Accessible name and tooltip (default `"Settings"`). */
	label?: string;
	/** Default: the `settings` glyph. */
	icon?: VNode;
	/** With `href`: the settings page is the one on screen. */
	current?: boolean;
};

/** The close / reopen toggle. A resizable lane has one; a fixed rail hides it. */
export interface MiddleLaneCollapse {
	/** Shut or reopen the lane — the host dispatches the splitter's `collapseEventName`. */
	onToggle: () => void;
	/** The morphing toggle glyph (the app's `SidebarToggleIcon`). */
	icon: VNode;
}
// #endregion

// #region Lane
/** Props for `MiddleLane`. Width states and `mode` belong to the `MiddleNavSplitter` around it. */
export interface MiddleLaneProps<K extends string = string> {
	/** Accessible name of the lane region ("Projects"). */
	label: string;

	/** Top-level tabs, always first in the lane. */
	tabs?: MiddleLaneTabs<K>;
	/**
	 * The lane's own context under the tabs — a `LaneBackLink`, an entity's mark and name. It must have
	 * an icon-only form for the rail (`LaneBackLink` folds by itself).
	 */
	context?: ComponentChildren;
	/**
	 * The lane's `LaneSearch` (the app's `LaneSearchField`). Folds to an icon in the compact state, and
	 * in the rail to one that reopens the lane on the field (with {@link collapse}).
	 */
	search?: VNode;
	/** Filter and sort controls beside the search: icon-only controls, which a closed lane stacks. */
	tools?: ComponentChildren;
	/**
	 * Quick-filter chips under the search, which wrap onto as many rows as they need. Open and expanded
	 * only: a narrower lane folds them, so count what they hold in the filter popover's `active`, whose
	 * number stands for them there.
	 */
	filters?: ComponentChildren;

	/** The scrolling body: `LaneRow`s, `LaneSections`, or a `LaneEmpty`. */
	children?: ComponentChildren;
	/**
	 * What the body shows in the rail instead of {@link children}, for content with no icon-only form of
	 * its own. `LaneRow` and `LaneEmpty` have one, so a list of rows needs none.
	 */
	rail?: ComponentChildren;
	/** The body is refreshing: it recedes, takes no clicks and is announced `aria-busy`. */
	busy?: boolean;
	/** Attributes for the scrolling body (a client-navigation opt-in, a scroll handler, a `ref`). */
	bodyProps?: Omit<HTMLAttributes<HTMLDivElement>, "class" | "children">;

	/** One block above the footer's buttons that is not a control (a storage meter). Not in the rail. */
	footnote?: ComponentChildren;
	primary?: MiddleLanePrimaryAction;
	secondary?: MiddleLaneSecondaryAction;
	settings?: MiddleLaneSettingsAction;
	collapse?: MiddleLaneCollapse;

	class?: string;
}
// #endregion

// #region Row
interface LaneRowBase {
	label: string;
	/** An avatar or icon: the whole row in the rail, its leading edge when open, hidden when compact. */
	leading: VNode;
	/** Keeps {@link leading} in the compact state too, for rows told apart by a face or a logo. */
	compactLeading?: boolean;
	/** One quiet line under the label. Open and expanded. */
	subtitle?: string;
	/** Up to two lines of content in place of the subtitle. Expanded only. */
	preview?: string;
	/** Inline metadata at the end of the label's line (a time, a price). Expanded only. */
	meta?: string;
	/** Items waiting. Open and expanded. */
	count?: number;
	/** Unseen activity, in every state (§D.1 — a dot, never a count). */
	dot?: boolean;
	/** Words for what the {@link dot} or {@link count} means ("3 unread"), added to the name. */
	hint?: string;
	/** Trailing controls, outside the row's own press target. Open and expanded. */
	actions?: ComponentChildren;
	class?: string;
}

/** A row's press, with the event, so a link row may open in place and leave modified clicks alone. */
type LaneRowPress = (event: TargetedMouseEvent<HTMLElement>) => void;

/** Props for `LaneRow`: a link to a page (`current` marks it), or a button that selects in place. */
export type LaneRowProps =
	| (LaneRowBase & {
		href: string;
		current?: boolean;
		onClick?: LaneRowPress;
		pressed?: undefined;
	})
	| (LaneRowBase & {
		onClick: LaneRowPress;
		pressed?: boolean;
		href?: undefined;
		current?: undefined;
	});
// #endregion
