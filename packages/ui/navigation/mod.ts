/**
 * @projective/ui/navigation — the nested shell layout engine + wayfinding atoms (DESIGN_SYSTEM.md
 * Part D). Structure (unified convention): `components/` · `islands/` · `hooks/` · `styles/` ·
 * `types/`.
 *
 * The three-zone nested frame:
 *   - AppShell     (Red)   — permanent outer shell: top utility bar + global sidebar (user/desktop).
 *   - MiddleNav    (Blue)  — page-level nav lane, nested within Red, framing the canvas.
 *   - PageCanvas   (Green) — central stage, nested within Blue (or directly within Red).
 *
 * Curvature: each nested frame curves its top-left always, and its bottom-left only when a parent
 * track remains beneath it (`flushBottom={false}` / `useFlushBottom`). Persona/device gates hide the
 * sidebar for guests + mobile and switch the top bar to a glass (`backdrop-filter`) header.
 *
 * Interactive pieces (`islands/`) are named exports — hydrate them via a `features/<group>/islands/`
 * wrapper in the app.
 *
 * Wayfinding atoms (PrimeNG parity): Menu, Menubar, MegaMenu, TieredMenu, PanelMenu, SlideMenu,
 * ContextMenu, Breadcrumb, Steps, TabMenu, TabView/TabPanel, Paginator — plus ActionMenu, the
 * portalled kebab/action menu with cascading submenus. Every menu-shaped control consumes the shared
 * `MenuItem` model, re-exported here.
 */

// #region Components
export { AppShell, type AppShellProps, type ShellChrome } from "./components/AppShell.tsx";
export {
	PHONE_ACTIONS_ID,
	type ShellPhoneBar,
	ShellTopBar,
	type ShellTopBarProps,
} from "./components/ShellTopBar.tsx";
export { ShellSidebar, type ShellSidebarProps } from "./components/ShellSidebar.tsx";
export { ShellFrame, type ShellFrameProps } from "./components/ShellFrame.tsx";
export { MiddleNav, type MiddleNavProps } from "./components/MiddleNav.tsx";
export { PAGE_CANVAS_MAIN_ID, PageCanvas, type PageCanvasProps } from "./components/PageCanvas.tsx";
export { NavItem, type NavItemProps } from "./components/NavItem.tsx";
export {
	BottomNav,
	type BottomNavItem,
	type BottomNavLink,
	type BottomNavProps,
	type BottomNavTrigger,
} from "./components/BottomNav.tsx";
export { Link, type LinkProps } from "./components/Link.tsx";
export {
	ChecklistMark,
	type ChecklistMarkProps,
	ChecklistRow,
	type ChecklistRowProps,
} from "./components/ChecklistRow.tsx";
export {
	dockedStripBottom,
	type DockTabItem,
	DockTabs,
	DockTabsPlaceholder,
	type DockTabsPlaceholderProps,
	type DockTabsProps,
} from "./components/DockTabs.tsx";
export {
	ProgressStrip,
	type ProgressStripNext,
	type ProgressStripProps,
} from "./components/ProgressStrip.tsx";
export {
	TabStrip,
	type TabStripItem,
	type TabStripLinkItem,
	type TabStripLinkProps,
	type TabStripProps,
	type TabStripSelectProps,
	type TabStripTone,
} from "./components/TabStrip.tsx";
// #endregion

// #region Lane chrome — the shared control set every middle-nav lane composes
export {
	LaneBackLink,
	type LaneBackLinkProps,
	LaneBar,
	LaneCollapseButton,
	type LaneCollapseButtonProps,
	LaneCreateButton,
	type LaneCreateButtonProps,
	type LaneCreatePresentation,
	LaneEmpty,
	type LaneEmptyProps,
	LaneFooter,
	LaneFooterActions,
	LaneFooterSlots,
	type LaneFooterSlotsProps,
	LaneHead,
	LaneIconButton,
	type LaneIconButtonProps,
	LaneList,
	LaneSearch,
	type LaneSearchProps,
	LaneSection,
	type LaneSectionProps,
	LaneSections,
	type LaneTabOption,
	LaneTabs,
	type LaneTabsProps,
	type LaneToggleOption,
	LaneToggleRow,
	type LaneToggleRowProps,
} from "./components/LaneChrome.tsx";
export {
	LaneCreateMenu,
	type LaneCreateMenuItem,
	type LaneCreateMenuProps,
} from "./components/LaneCreateMenu.tsx";
export { LaneRow, MiddleLane } from "./components/MiddleLane.tsx";
export type {
	LaneRowProps,
	MiddleLaneActionMenu,
	MiddleLaneActionPopup,
	MiddleLaneActionTarget,
	MiddleLaneCollapse,
	MiddleLaneLinkTab,
	MiddleLanePrimaryAction,
	MiddleLaneProps,
	MiddleLaneSecondaryAction,
	MiddleLaneSettingsAction,
	MiddleLaneTab,
	MiddleLaneTabs,
} from "./types/middle-lane.ts";
export {
	type LaneFilterChoice,
	LaneFilterChoices,
	type LaneFilterChoicesProps,
	LaneFilterFacet,
	type LaneFilterIconOption,
	LaneFilterIcons,
	type LaneFilterIconsProps,
	LaneFilterPopover,
	type LaneFilterPopoverProps,
	type LaneFilterSortOption,
	type LaneFilterSortSpec,
} from "./components/LaneFilter.tsx";
export {
	LaneFilterCombo,
	type LaneFilterComboOption,
	type LaneFilterComboProps,
} from "./islands/LaneFilterCombo.tsx";
// #endregion

// #region Islands (interactive — hydrate via app wrappers)
export { MiddleNavSplitter, type MiddleNavSplitterProps } from "./islands/MiddleNavSplitter.tsx";
export { MiddleNavPanel, type MiddleNavPanelProps } from "./islands/MiddleNavPanel.tsx";
export { MobileMenu, type MobileMenuProps } from "./islands/MobileMenu.tsx";
export { TreeNav, type TreeNavNode, type TreeNavProps } from "./islands/TreeNav.tsx";
// #endregion

// #region Menus (popup + inline, cascading submenus over the shared MenuItem model)
export { Menu, type MenuProps } from "./islands/Menu.tsx";
export { Menubar, type MenubarProps } from "./islands/Menubar.tsx";
export { MegaMenu, type MegaMenuProps } from "./islands/MegaMenu.tsx";
export { TieredMenu, type TieredMenuProps } from "./islands/TieredMenu.tsx";
export { PanelMenu, type PanelMenuProps } from "./islands/PanelMenu.tsx";
export { SlideMenu, type SlideMenuProps } from "./islands/SlideMenu.tsx";
export { ContextMenu, type ContextMenuProps } from "./islands/ContextMenu.tsx";
export {
	ActionMenu,
	type ActionMenuBinding,
	type ActionMenuProps,
	useActionMenu,
	type UseActionMenuOptions,
} from "./islands/ActionMenu.tsx";
export {
	CanvasContextMenu,
	type CanvasContextMenuProps,
	type CanvasRegion,
} from "./islands/CanvasContextMenu.tsx";
export type { ContextSurfaceExclude, ContextSurfaceSource } from "./core/context-surface.ts";
export {
	type MenuActionOptions,
	menuActions,
	type MenuCommandInput,
	type MenuEditInput,
} from "./core/menu-actions.ts";
export {
	canvasActions,
	canvasMenu,
	type CanvasMenuGroups,
	type MenuChoice,
	type MenuChoiceInput,
	type MenuFilterInput,
	type MenuSortInput,
} from "./core/canvas-actions.ts";
export {
	absoluteHref,
	composeMenu,
	copyLink,
	type LinkAction,
	linkActionItems,
	type LinkActionsInput,
	type LinkOpenInput,
	linkOpenItem,
	openInNewWindow,
} from "./core/link-actions.ts";
export type { MenuItem, MenuItemCommandEvent } from "../types/mod.ts";
// #endregion

// #region Trails, steps & tabs
export { TAB_TRACK_CLASS, TabScroller, type TabScrollerProps } from "./components/TabScroller.tsx";
export { Breadcrumb, type BreadcrumbProps } from "./components/Breadcrumb.tsx";
export { Steps, type StepsProps } from "./islands/Steps.tsx";
export { TabMenu, type TabMenuProps } from "./islands/TabMenu.tsx";
export { TabPanel, type TabPanelProps, TabView, type TabViewProps } from "./islands/TabView.tsx";
export {
	Pagination,
	Paginator,
	type PaginatorPageEvent,
	type PaginatorProps,
} from "./islands/Paginator.tsx";
// #endregion

// #region Hooks
export { useMediaQuery } from "./hooks/useMediaQuery.ts";
export { useFlushBottom } from "./hooks/useFlushBottom.ts";
export { useLaneState } from "./hooks/useLaneState.ts";
export { useTabletShell } from "./hooks/useTabletShell.ts";
export { useFoldPane } from "./hooks/useFoldPane.ts";
export { NARROW_PAGE_QUERY } from "./core/shell-tier.ts";
// `Splitter` (the useSplitter return type) is aliased to avoid colliding with layout's Splitter
// component in the umbrella `export *`.
export {
	type Splitter as SplitterController,
	type SplitterTrack,
	useSplitter,
	type UseSplitterOptions,
} from "./hooks/useSplitter.ts";
// #endregion

// #region Frame measurement
export { FOOTER_BAND_HEIGHT_VAR, publishFooterBandHeight } from "./core/footer-band.ts";
// #endregion

// #region Lane widths
export {
	LANE_BANDS,
	LANE_DEFAULT_WIDTH,
	LANE_WIDTH_RANGE,
	laneStateOf,
	snapLaneWidth,
} from "./core/lane-width.ts";
// #endregion

// #region Types
export type { FrameSurface, LaneMode, LaneState, Persona } from "./types/mod.ts";
// #endregion
