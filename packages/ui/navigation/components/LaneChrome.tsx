import type {
	ComponentChildren,
	HTMLAttributes,
	JSX,
	RefObject,
	TargetedMouseEvent,
	VNode,
} from "preact";
import "../styles/lane.css";
import { cx } from "../../core/cx.ts";
import { Icon } from "../../icons/mod.ts";
import { Tooltip } from "../../feedback/islands/Tooltip.tsx";
import { EmptyState } from "../../utils/components/EmptyState.tsx";
import { TabStrip } from "./TabStrip.tsx";

/**
 * Lane chrome — the shared control set every middle-nav lane is built from, so the `/projects` feed,
 * the `/projects/[id]` details sidebar, and the `/messages` inbox render ONE vocabulary rather than
 * three lookalikes: {@link LaneHead} / {@link LaneFooter} bands (the footer's slot contract is
 * {@link LaneFooterSlots}), {@link LaneTabs}, {@link LaneSearch},
 * {@link LaneIconButton}, {@link LaneBackLink}, {@link LaneToggleRow}, {@link LaneSection},
 * {@link LaneCollapseButton}, and {@link LaneEmpty}.
 *
 * Every control is icon-first and labelled by a portal {@link Tooltip} + `aria-label` — never a native
 * `title` (DESIGN_SYSTEM.md §B.6). Presentation lives entirely in `styles/lane.css` (`.ui-lane-*`), so
 * a consumer never restyles a control locally; it composes one.
 *
 * These are dumb, fully-controlled components: they own no state and read no app data, keeping the
 * package portable (packages/ui CLAUDE.md).
 */

// #region Bands
/** The lane's pinned header band — tabs, search, and filter rows stack inside it. */
export function LaneHead(
	{ class: className, children }: { class?: string; children: ComponentChildren },
): JSX.Element {
	return <div class={cx("ui-lane-head", className)}>{children}</div>;
}

/** The lane's pinned footer band — the collapse toggle (leading) + an action cluster (trailing). */
export function LaneFooter(
	{ class: className, children }: { class?: string; children: ComponentChildren },
): JSX.Element {
	return <div class={cx("ui-lane-footer", className)}>{children}</div>;
}

/** The trailing action cluster inside a {@link LaneFooter}. */
export function LaneFooterActions(
	{ children }: { children: ComponentChildren },
): JSX.Element {
	return <div class="ui-lane-footer__actions">{children}</div>;
}

/** Props for {@link LaneFooterSlots}. */
export interface LaneFooterSlotsProps {
	/** Leading: the lane's {@link LaneCollapseButton}, which docks to the splitter's corner. */
	collapse: VNode;
	/**
	 * The lane's context utilities — icon-only {@link LaneIconButton}s (settings, incoming requests) in
	 * reading order. Omit when the lane has none.
	 */
	utilities?: ComponentChildren;
	/**
	 * At most ONE secondary action after the utilities (an acting switch, a tier-4 outlined button).
	 * Never the lane's primary create: that is a {@link LaneCreateButton} in the lane's head
	 * (`presentation="icon"`).
	 */
	action?: ComponentChildren;
	class?: string;
}

/**
 * LaneFooterSlots — the one footer contract of a workspace lane (Decision #775):
 * `[collapse] [context utilities] [optional secondary action]`. The collapse leads; the utilities and
 * the action share the trailing cluster, the action last. It holds no create: a lane's primary create
 * sits in its head, so the footer stays a strip of utilities on every surface. Below the strip a
 * lane may keep a designated block of its own (the Files storage meter), never a control.
 */
export function LaneFooterSlots(props: LaneFooterSlotsProps): JSX.Element {
	const trailing = props.utilities || props.action;
	return (
		<LaneFooter class={props.class}>
			{props.collapse}
			{trailing && (
				<LaneFooterActions>
					{props.utilities}
					{props.action && <span class="ui-lane-footer__action">{props.action}</span>}
				</LaneFooterActions>
			)}
		</LaneFooter>
	);
}

/**
 * The lane's scrolling body between the two bands. Extra attributes are spread onto the root so a
 * consumer can, for example, opt the whole list into its framework's client-side navigation.
 */
export function LaneList(
	{ label, busy, class: className, children, ...rest }:
		& { label?: string; busy?: boolean; class?: string; children: ComponentChildren }
		& Omit<HTMLAttributes<HTMLDivElement>, "class" | "children">,
): JSX.Element {
	return (
		<div
			class={cx("ui-lane-list", className)}
			aria-label={label}
			aria-busy={busy ? "true" : undefined}
			{...rest}
		>
			{children}
		</div>
	);
}
// #endregion

// #region Tabs
/** One option in a {@link LaneTabs} strip. */
export interface LaneTabOption<T extends string = string> {
	value: T;
	label: string;
	/** A quiet unseen-activity dot after the label (§D.1 — a dot, never a count). */
	dot?: boolean;
	/** Words added to the tab's accessible name only — the count a dot stands for ("3 unread"). */
	hint?: string;
}

export interface LaneTabsProps<T extends string = string> {
	/** Accessible name for the tablist. */
	label: string;
	/** Currently-selected tab value. */
	value: T;
	options: readonly LaneTabOption<T>[];
	onSelect: (value: T) => void;
	/**
	 * The id of the `role="tabpanel"` region the tabs switch. When set, each tab gets the id
	 * `{panelId}-tab-{value}` and `aria-controls={panelId}`, so the panel can name itself with
	 * `aria-labelledby` the selected tab's id. Omit it when the tabs filter a list in place.
	 */
	panelId?: string;
	class?: string;
}

/**
 * LaneTabs — the plain-language tab strip at the peak of a lane: the {@link TabStrip} `lane` tone in
 * its in-place (`role="tablist"`) form, styled exactly as the header strip. An underline marks the
 * active tab; no filled pill, no count (§B.4). A tab may carry an unseen-activity dot, with the count it stands for spoken
 * in its name. When the lane is too narrow for the strip it collapses to the shared ghost dropdown
 * between step chevrons.
 */
export function LaneTabs<T extends string = string>(props: LaneTabsProps<T>): JSX.Element {
	return (
		<TabStrip<T>
			tone="lane"
			label={props.label}
			activeKey={props.value}
			items={props.options.map((o) => ({ key: o.value, label: o.label, dot: o.dot, hint: o.hint }))}
			onSelect={props.onSelect}
			panelId={props.panelId}
			class={props.class}
		/>
	);
}
// #endregion

// #region Back link
export interface LaneBackLinkProps {
	/** The parent surface the lane returns to. */
	href: string;
	/** Accessible name naming the destination ("Back to all projects"); it must contain {@link text}. */
	label: string;
	/** The visible word (default `"Back"`). */
	text?: string;
	tooltipPlacement?: "top" | "bottom" | "left" | "right";
	class?: string;
	onClick?: (event: TargetedMouseEvent<HTMLAnchorElement>) => void;
}

/**
 * LaneBackLink — the lane head's one way back to the parent surface: a quiet pill link of the
 * `chevron-left` glyph and the word "Back", the destination spoken in its accessible name and shown
 * in a portal {@link Tooltip}. In the compact and collapsed density bands the word folds away and the
 * chevron stays. A link, never a button that assigns `location`, so it opens in a new tab and shows
 * its URL.
 */
export function LaneBackLink(props: LaneBackLinkProps): JSX.Element {
	return (
		<Tooltip content={props.label} placement={props.tooltipPlacement ?? "bottom"}>
			<a
				class={cx("ui-lane-back", props.class)}
				href={props.href}
				aria-label={props.label}
				onClick={props.onClick}
			>
				<Icon name="chevron-left" class="ui-lane-back__icon" />
				<span class="ui-lane-back__label">{props.text ?? "Back"}</span>
			</a>
		</Tooltip>
	);
}
// #endregion

// #region Create action
/**
 * How a lane's create renders: `icon`, the accent-ink circle in the lane's head (Decision #775, every
 * lane of the six workspace surfaces), or `pill`, the tier-2 monochrome pill a footer still carries
 * where a lane has not moved its create (the Calendar's and the Wallet's).
 */
export type LaneCreatePresentation = "pill" | "icon";

export interface LaneCreateButtonProps {
	/** The action, as words ("New message", "Create project"); also its accessible name. */
	label: string;
	/** The leading glyph, supplied by the consumer so the package carries no icon set. */
	icon: VNode;
	/** Anchor ref when the button opens an overlay (see {@link LaneIconButtonProps.triggerRef}). */
	triggerRef?: RefObject<HTMLElement | null>;
	ariaHasPopup?: "menu" | "dialog";
	ariaExpanded?: boolean;
	ariaControls?: string;
	class?: string;
	onClick?: () => void;
	/** See {@link LaneCreatePresentation}. Default `pill`. */
	presentation?: LaneCreatePresentation;
	/** With `presentation="icon"`: where the Tooltip naming it opens (default `bottom`). */
	tooltipPlacement?: "top" | "bottom" | "left" | "right";
	/**
	 * Render a LINK instead of a button — for a create action that lands on another page (a lane whose
	 * create opens a modal only on the page that mounts it). A destination is a link, not a button that
	 * assigns `location`, exactly as {@link LaneIconButtonProps.href}; the popup props are ignored,
	 * since a link opens no overlay.
	 */
	href?: string;
}

/**
 * LaneCreateButton — a lane's ONE primary action, the tier-2 monochrome pill in its footer band ("New
 * message", "Create project"), so every lane spells its create action the same way (§B.8.1,
 * Decision #228 (D)). The fill is the §D.7.7 inverted pair `--on-surface` · `--surface`, the same tone
 * as `<Button structural>`; it takes the §B.12 zero tonal step (its hover is the border channel) and
 * a press compresses by scale only; in the collapsed rail the label folds away and the glyph stays,
 * named by `aria-label`. With `href` it is the same control as a link.
 *
 * With `presentation="icon"` it is the lane head's create instead (Decision #775): a
 * {@link LaneIconButton} in the accent ink `--primary-ink`, named by `aria-label` and a portal
 * Tooltip, sitting at the end of the head's {@link LaneBar} so the footer is left to utilities.
 */
export function LaneCreateButton(props: LaneCreateButtonProps): JSX.Element {
	if (props.presentation === "icon") {
		return (
			<LaneIconButton
				icon={props.icon}
				label={props.label}
				accent
				class={cx("ui-lane-create-icon", props.class)}
				tooltipPlacement={props.tooltipPlacement ?? "bottom"}
				triggerRef={props.triggerRef}
				ariaHasPopup={props.ariaHasPopup}
				ariaExpanded={props.ariaExpanded}
				ariaControls={props.ariaControls}
				href={props.href}
				onClick={props.onClick}
			/>
		);
	}
	const content = (
		<>
			<span class="ui-lane-create__icon" aria-hidden="true">{props.icon}</span>
			<span class="ui-lane-create__label" aria-hidden="true">{props.label}</span>
		</>
	);
	if (props.href !== undefined) {
		return (
			<a
				href={props.href}
				ref={props.triggerRef as RefObject<HTMLAnchorElement | null> | undefined}
				class={cx("ui-lane-create", props.class)}
				aria-label={props.label}
				onClick={props.onClick}
			>
				{content}
			</a>
		);
	}
	return (
		<button
			type="button"
			ref={props.triggerRef as RefObject<HTMLButtonElement | null> | undefined}
			class={cx("ui-lane-create", props.class)}
			aria-label={props.label}
			aria-haspopup={props.ariaHasPopup}
			aria-expanded={props.ariaExpanded}
			aria-controls={props.ariaControls}
			onClick={props.onClick}
		>
			{content}
		</button>
	);
}
// #endregion

// #region Search
export interface LaneSearchProps {
	value: string;
	placeholder: string;
	/** Accessible name (default `"Search"`). */
	label?: string;
	/** The leading magnifier glyph — supplied by the consumer so the package carries no icon set. */
	icon: VNode;
	onInput: (value: string) => void;
	/**
	 * The field's ref, for a host that focuses it from a keyboard shortcut. Named (not `ref`) for the
	 * same reason as {@link LaneIconButtonProps.triggerRef}.
	 */
	inputRef?: RefObject<HTMLInputElement | null>;
}

/**
 * LaneSearch — the lane's `sm` search field (`--fld-h-sm`, `--fld-r-sm`) with a leading,
 * pointer-transparent glyph; every {@link LaneIconButton} beside it
 * in a {@link LaneBar} shares its block size. The full border on focus is permitted: this is an
 * interactive control (§B.4).
 */
export function LaneSearch(props: LaneSearchProps): JSX.Element {
	return (
		<div class="ui-lane-search">
			<span class="ui-lane-search__icon" aria-hidden="true">{props.icon}</span>
			<input
				ref={props.inputRef}
				class="ui-lane-search__input"
				type="search"
				placeholder={props.placeholder}
				aria-label={props.label ?? "Search"}
				value={props.value}
				onInput={(e) => props.onInput((e.target as HTMLInputElement).value)}
			/>
		</div>
	);
}

/** The lane's search row — a growing {@link LaneSearch} beside its trailing icon actions. */
export function LaneBar({ children }: { children: ComponentChildren }): JSX.Element {
	return <div class="ui-lane-bar">{children}</div>;
}
// #endregion

// #region Icon button
export interface LaneIconButtonProps {
	icon: VNode;
	/** Accessible name — also the tooltip text unless {@link tooltip} overrides it. */
	label: string;
	/** Tooltip text (defaults to {@link label}); pass `null` to suppress the tooltip entirely. */
	tooltip?: string | null;
	tooltipPlacement?: "top" | "bottom" | "left" | "right";
	/** Accent (engaged) state — tints the glyph with `--primary`. */
	active?: boolean;
	/** Render the small corner dot (an active-filter/unseen signal, never a count — §D.1). */
	dot?: boolean;
	/**
	 * How many things the {@link dot} stands for. Drawn in its place only where the lane is compact or
	 * shut, because there it is the one sign of filters the lane has folded away (Decision #782). Say it
	 * in the {@link label} too: the figure itself is hidden from assistive technology.
	 */
	count?: number;
	/** Persistent accent styling (a primary action such as Compose), independent of {@link active}. */
	accent?: boolean;
	/**
	 * Draw the {@link active} state as a solid `--primary` fill with `--on-primary` ink instead of the
	 * tonal tint — for a link whose destination is a distinct mode (the lane footer's Edit project).
	 */
	fillWhenActive?: boolean;
	/**
	 * Anchor ref for an overlay trigger. Named (not `ref`) because Preact does not forward `ref`
	 * through a function component without `preact/compat`, which this package deliberately avoids.
	 */
	triggerRef?: RefObject<HTMLElement | null>;
	/** Reflected as `aria-pressed` for toggle semantics. */
	pressed?: boolean;
	ariaHasPopup?: "menu" | "dialog" | "listbox";
	ariaExpanded?: boolean;
	ariaControls?: string;
	class?: string;
	onClick?: () => void;
	/**
	 * Render a LINK instead of a button — for an icon-only control that navigates (a lane footer's
	 * "project details"). A destination is a link, not a button that assigns `location`: it opens in a
	 * new tab, shows its URL, and is announced as what it is. {@link active} then also marks it
	 * `aria-current="page"`; the toggle/popup props are ignored, since a link is neither.
	 */
	href?: string;
}

/**
 * LaneIconButton — the lane's circular icon-only control (search filters, compose, settings, kebab).
 * Always carries an `aria-label` and, unless suppressed, a portal {@link Tooltip} (§B.6). With `href`
 * it is the same control as a link.
 */
export function LaneIconButton(props: LaneIconButtonProps): JSX.Element {
	const button = props.href !== undefined
		? (
			<a
				href={props.href}
				ref={props.triggerRef as RefObject<HTMLAnchorElement | null> | undefined}
				class={cx(
					"ui-lane-iconbtn",
					props.accent && "ui-lane-iconbtn--accent",
					props.fillWhenActive && "ui-lane-iconbtn--fill-active",
					props.class,
				)}
				data-on={props.active ? "true" : undefined}
				aria-label={props.label}
				aria-current={props.active ? "page" : undefined}
				onClick={props.onClick}
			>
				{props.icon}
				{props.dot && <span class="ui-lane-iconbtn__dot" aria-hidden="true" />}
				{props.count
					? <span class="ui-lane-iconbtn__count" aria-hidden="true">{props.count}</span>
					: null}
			</a>
		)
		: (
			<button
				type="button"
				ref={props.triggerRef as RefObject<HTMLButtonElement | null> | undefined}
				class={cx(
					"ui-lane-iconbtn",
					props.accent && "ui-lane-iconbtn--accent",
					props.fillWhenActive && "ui-lane-iconbtn--fill-active",
					props.class,
				)}
				data-on={props.active ? "true" : undefined}
				data-open={props.ariaExpanded ? "true" : undefined}
				aria-label={props.label}
				aria-pressed={props.pressed}
				aria-haspopup={props.ariaHasPopup}
				aria-expanded={props.ariaExpanded}
				aria-controls={props.ariaControls}
				onClick={props.onClick}
			>
				{props.icon}
				{props.dot && <span class="ui-lane-iconbtn__dot" aria-hidden="true" />}
				{props.count
					? <span class="ui-lane-iconbtn__count" aria-hidden="true">{props.count}</span>
					: null}
			</button>
		);

	if (props.tooltip === null) return button;
	return (
		<Tooltip content={props.tooltip ?? props.label} placement={props.tooltipPlacement ?? "bottom"}>
			{button}
		</Tooltip>
	);
}
// #endregion

// #region Quick-filter toggle row
/** One toggle in a {@link LaneToggleRow}. */
export interface LaneToggleOption<T extends string = string> {
	key: T;
	label: string;
	icon: VNode;
}

/** One icon-toggle group — the primary group of a {@link LaneToggleRow}, or its opposite-side trailing group. */
export interface LaneToggleGroupSpec<T extends string = string> {
	/** Accessible name for the group. */
	label: string;
	options: readonly LaneToggleOption<T>[];
	/** Currently-engaged keys (OR-combined by the consumer). */
	active: readonly T[];
	onToggle: (key: T) => void;
}

export interface LaneToggleRowProps<T extends string = string, U extends string = string>
	extends LaneToggleGroupSpec<T> {
	/**
	 * An optional SECOND group rendered on the OPPOSITE side of the SAME horizontal row — the row then
	 * spreads the two groups `space-between` (a single group stays right-aligned). Lets a lane carry two
	 * related toggle sets (e.g. inbox partitions ⟷ quick filters) on one line rather than stacked rows.
	 */
	trailing?: LaneToggleGroupSpec<U>;
}

/** The inner `.ui-lane-toggles__group` — the buttons themselves. Shared by the primary + trailing groups. */
function LaneToggleGroup<T extends string>(group: LaneToggleGroupSpec<T>): JSX.Element {
	const set = new Set(group.active);
	return (
		<div class="ui-lane-toggles__group">
			{group.options.map((o) => {
				const on = set.has(o.key);
				return (
					<Tooltip key={o.key} content={o.label} placement="bottom">
						<button
							type="button"
							class="ui-lane-toggle"
							data-on={on ? "true" : undefined}
							aria-pressed={on}
							aria-label={`Show ${o.label.toLowerCase()} only`}
							onClick={() => group.onToggle(o.key)}
						>
							{o.icon}
						</button>
					</Tooltip>
				);
			})}
		</div>
	);
}

/**
 * LaneToggleRow — the permanent, icon-ONLY quick-filter row. Each toggle stays quiet until engaged
 * and is described by a portal {@link Tooltip}; no pills, no borders (§B.6 icon-first). Pass
 * {@link LaneToggleRowProps.trailing} to place a second group on the opposite side of the SAME row.
 */
export function LaneToggleRow<T extends string = string, U extends string = string>(
	props: LaneToggleRowProps<T, U>,
): JSX.Element {
	return (
		<div class="ui-lane-toggles" role="group" aria-label={props.label}>
			<LaneToggleGroup
				label={props.label}
				options={props.options}
				active={props.active}
				onToggle={props.onToggle}
			/>
			{props.trailing && <LaneToggleGroup {...props.trailing} />}
		</div>
	);
}
// #endregion

// #region Collapsible section
export interface LaneSectionProps {
	/** Stable id — derives the panel id the toggle controls. */
	id: string;
	icon: VNode;
	label: string;
	open: boolean;
	onToggle: () => void;
	/** Optional inline control in the header (e.g. a "＋" create action). */
	action?: ComponentChildren;
	/** Live-state dot when something inside is unread (§D.1 — a dot, never a count). */
	hasUnread?: boolean;
	/**
	 * The section's own page. The title becomes a link to it and the chevron a separate toggle, so
	 * following the title never folds the section and folding it never navigates.
	 */
	href?: string;
	/** With `href`: the section's page is the one being rendered (`aria-current="page"`). */
	current?: boolean;
	/** With `href`: the chevron toggle's accessible name (default "<label> contents"). */
	toggleLabel?: string;
	children: ComponentChildren;
}

/**
 * LaneSection — one collapsible group of a lane accordion (channels, stages, teams, conversations).
 * Reveals via a `grid-template-rows: 0fr → 1fr` transition so the height animates; the panel stays in
 * the DOM and is marked `inert` while closed, keeping its links out of the tab order and the a11y
 * tree. Reduced motion jumps straight to the final state. With `href` the title is a link and only
 * the chevron toggles.
 */
export function LaneSection(props: LaneSectionProps): JSX.Element {
	const panelId = `ui-lane-section-${props.id}`;
	const title = (
		<>
			<span class="ui-lane-section__icon" aria-hidden="true">{props.icon}</span>
			<span class="ui-lane-section__label">{props.label}</span>
			{props.hasUnread && (
				<span class="ui-lane-section__dot" role="status" aria-label="has unread items" />
			)}
		</>
	);
	return (
		<div class="ui-lane-section" data-open={props.open ? "true" : undefined}>
			<div class={cx("ui-lane-section__head", props.href && "ui-lane-section__head--linked")}>
				{props.href
					? (
						<>
							<button
								type="button"
								class="ui-lane-section__toggle ui-lane-section__toggle--chevron"
								aria-expanded={props.open}
								aria-controls={panelId}
								aria-label={props.toggleLabel ?? `${props.label} contents`}
								onClick={props.onToggle}
							>
								<span class="ui-lane-section__chevron" aria-hidden="true">{CHEVRON}</span>
							</button>
							<a
								class="ui-lane-section__link"
								href={props.href}
								aria-current={props.current ? "page" : undefined}
							>
								{title}
							</a>
						</>
					)
					: (
						<button
							type="button"
							class="ui-lane-section__toggle"
							aria-expanded={props.open}
							aria-controls={panelId}
							onClick={props.onToggle}
						>
							<span class="ui-lane-section__chevron" aria-hidden="true">{CHEVRON}</span>
							{title}
						</button>
					)}
				{props.action && <span class="ui-lane-section__action">{props.action}</span>}
			</div>
			<div
				id={panelId}
				class="ui-lane-section__body"
				role="region"
				aria-label={props.label}
				{...(props.open ? {} : { inert: true })}
			>
				<div class="ui-lane-section__body-inner">{props.children}</div>
			</div>
		</div>
	);
}

/** The disclosure chevron — rotated 90° by CSS when the section is open. */
const CHEVRON: VNode = (
	<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" aria-hidden="true">
		<path
			d="M9 6l6 6-6 6"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
		/>
	</svg>
);

/**
 * The container for a stack of {@link LaneSection}s. Extra attributes are spread onto the root so a
 * consumer can, for example, opt the whole tree into its framework's client-side navigation without the
 * package needing to know about it.
 */
export function LaneSections(
	{ class: className, children, ...rest }:
		& { class?: string; children: ComponentChildren }
		& Omit<HTMLAttributes<HTMLDivElement>, "class" | "children">,
): JSX.Element {
	return <div class={cx("ui-lane-sections", className)} {...rest}>{children}</div>;
}
// #endregion

// #region Collapse toggle
export interface LaneCollapseButtonProps {
	/** Whether the lane is currently collapsed — drives the glyph's morphing divider + the label. */
	collapsed: boolean;
	onToggle: () => void;
	/**
	 * The morphing toggle glyph. Supplied by the consumer (the app owns the rail's `SidebarToggleIcon`)
	 * so the package carries no icon set; `styles/lane.css` animates its `.shell-toggle__bar`.
	 */
	icon: VNode;
	/** Tooltip placement (default `top` — the button lives in the footer band). */
	tooltipPlacement?: "top" | "bottom" | "left" | "right";
}

/**
 * LaneCollapseButton — the lane's collapse/expand control, reusing the global rail's morphing glyph
 * and its divider slide so the two toggles read as the same control at two scales.
 *
 * Render it in BOTH presentations (the expanded footer and the collapsed rail): the visible button is
 * docked to the `.ui-splitter`'s block-end/inline-start corner, so every instance lands on the same
 * screen coordinates regardless of lane width, density, or an in-flight width transition. The
 * surrounding slot stays in flow to reserve the button's footprint in its host layout.
 */
export function LaneCollapseButton(props: LaneCollapseButtonProps): JSX.Element {
	const label = props.collapsed ? "Expand lane" : "Collapse lane";
	return (
		<span class="ui-lane-collapse-slot">
			<span class="ui-lane-collapse-dock">
				<Tooltip content={label} placement={props.tooltipPlacement ?? "top"}>
					<button
						type="button"
						class="ui-lane-collapse"
						data-collapsed={props.collapsed ? "true" : undefined}
						aria-label={label}
						aria-expanded={!props.collapsed}
						onClick={props.onToggle}
					>
						{props.icon}
					</button>
				</Tooltip>
			</span>
		</span>
	);
}
// #endregion

// #region Empty state
export interface LaneEmptyProps {
	title: string;
	note?: string;
	/** Glyph above the copy, and all a closed lane shows of the state. */
	icon?: VNode;
	/** One or two buttons under the copy ("Clear filters"). */
	actions?: ComponentChildren;
}

/**
 * LaneEmpty — the lane's calm zero-result state (no filters matched, nothing here yet): the shared
 * `EmptyState` at its lane size, centred in the lane's scrolling body.
 */
export function LaneEmpty(props: LaneEmptyProps): JSX.Element {
	return (
		<EmptyState
			class="ui-lane-empty"
			size="xs"
			icon={props.icon}
			title={props.title}
			description={props.note}
			actions={props.actions}
		/>
	);
}
// #endregion
