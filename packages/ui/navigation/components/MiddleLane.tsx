import type { JSX, RefObject, VNode } from "preact";
import { useEffect, useRef } from "preact/hooks";
import "../styles/middle-lane.css";
import { cx } from "../../core/cx.ts";
import { Icon } from "../../icons/mod.ts";
import { Button } from "../../fields/components/Button.tsx";
import type { ButtonProps } from "../../fields/types/button.ts";
import { Tooltip } from "../../feedback/islands/Tooltip.tsx";
import { useLaneState } from "../hooks/useLaneState.ts";
import type {
	LaneRowProps,
	MiddleLaneActionTarget,
	MiddleLanePrimaryAction,
	MiddleLaneProps,
	MiddleLaneSecondaryAction,
	MiddleLaneSettingsAction,
	MiddleLaneTabs,
} from "../types/middle-lane.ts";
import { LaneCollapseButton, LaneIconButton } from "./LaneChrome.tsx";
import { LaneMenuPopover } from "./LaneCreateMenu.tsx";
import { TabStrip } from "./TabStrip.tsx";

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
} from "../types/middle-lane.ts";

// #region Header
function LaneHeaderTabs<K extends string>(
	{ tabs, rail }: { tabs: MiddleLaneTabs<K>; rail: boolean },
): JSX.Element {
	const shared = {
		tone: "lane",
		label: tabs.label,
		activeKey: tabs.activeKey,
		tips: rail ? "right" : "bottom",
	} as const;
	return tabs.onSelect
		? (
			<TabStrip<K>
				{...shared}
				items={tabs.items}
				onSelect={tabs.onSelect}
				panelId={tabs.panelId ?? tabs.controls}
			/>
		)
		: <TabStrip<K> {...shared} items={tabs.items} />;
}
// #endregion

// #region Footer actions
interface LaneActionProps {
	/** Which of the footer's three actions this is; it names the class of the box around the button. */
	part: "primary" | "secondary" | "settings";
	target: MiddleLaneActionTarget;
	/** Accessible name. */
	label: string;
	tip: string;
	/** Why the action is locked: shown in place of {@link tip}, and read with the name. */
	lockedReason?: string;
	/** Show the tooltip only while the button's own words are folded away or cut short. */
	tipWhenTruncated?: boolean;
	rail: boolean;
	button: ButtonProps;
}

/** One footer button and whatever it opens. The same element in every width state. */
function LaneAction(props: LaneActionProps): JSX.Element {
	const { part, target, label, rail, button } = props;
	const draw = (
		opens?: {
			ref: RefObject<HTMLElement | null>;
			kind: "menu" | "dialog";
			expanded: boolean;
			controls?: string;
			onClick?: () => void;
		},
	): VNode => (
		<Tooltip
			content={props.lockedReason ?? props.tip}
			placement={rail ? "right" : "top"}
			whenTruncated={props.tipWhenTruncated && !props.lockedReason}
			describes={props.lockedReason !== undefined}
		>
			<Button
				{...button}
				size="sm"
				rounded
				class="ui-middle-lane__action"
				aria-label={label}
				href={target.href}
				triggerRef={opens?.ref}
				aria-haspopup={opens?.kind}
				aria-expanded={opens?.expanded}
				aria-controls={opens?.controls}
				onClick={opens?.onClick ?? target.onClick}
			/>
		</Tooltip>
	);

	const { menu, popup } = target;
	return (
		<span class={`ui-middle-lane__${part}`}>
			{menu
				? (
					<LaneMenuPopover
						open={menu.open}
						label={label}
						items={menu.items}
						heading={menu.heading}
						placement={rail ? "right-end" : "top-end"}
						allowOverflow={rail ? undefined : ["top"]}
						trigger={(api) =>
							draw({
								ref: api.ref,
								kind: "menu",
								expanded: api.expanded,
								controls: api.panelId,
								onClick: api.toggle,
							})}
					/>
				)
				: draw(
					popup && {
						ref: popup.triggerRef,
						kind: popup.kind,
						expanded: popup.expanded,
						controls: popup.controls,
					},
				)}
		</span>
	);
}

function PrimaryAction(
	{ action, rail }: { action: MiddleLanePrimaryAction; rail: boolean },
): JSX.Element {
	return (
		<LaneAction
			part="primary"
			target={action}
			label={action.label}
			tip={action.label}
			lockedReason={action.lockedReason}
			tipWhenTruncated
			rail={rail}
			button={{
				icon: action.icon ?? <Icon name="plus" />,
				disabled: action.disabled || action.lockedReason !== undefined,
				loading: action.loading,
				children: (
					<>
						<span class="ui-middle-lane__words">{action.label}</span>
						{action.shortLabel && (
							<span class="ui-middle-lane__words ui-middle-lane__words--short">
								{action.shortLabel}
							</span>
						)}
					</>
				),
			}}
		/>
	);
}

/** Past this a corner count reads "99+", so the badge stays a badge on a 36px circle. */
const COUNT_CEILING = 99;

function countText(count: number): string {
	return count > COUNT_CEILING ? `${COUNT_CEILING}+` : String(count);
}

function SecondaryAction(
	{ action, rail }: { action: MiddleLaneSecondaryAction; rail: boolean },
): JSX.Element {
	const count = action.count ?? 0;
	return (
		<LaneAction
			part="secondary"
			target={action}
			label={count > 0 ? `${action.label}, ${count}` : action.label}
			tip={action.label}
			lockedReason={action.lockedReason}
			rail={rail}
			button={{
				structural: true,
				iconOnly: true,
				icon: action.icon,
				disabled: action.disabled || action.lockedReason !== undefined,
				badge: count > 0 ? countText(count) : undefined,
				"aria-pressed": action.pressed,
			}}
		/>
	);
}

function SettingsAction(
	{ action, rail }: { action: MiddleLaneSettingsAction; rail: boolean },
): JSX.Element {
	const label = action.label ?? "Settings";
	return (
		<LaneAction
			part="settings"
			target={action}
			label={label}
			tip={label}
			rail={rail}
			button={{
				variant: "text",
				severity: "secondary",
				iconOnly: true,
				icon: action.icon ?? <Icon name="settings" />,
				"aria-current": action.current ? "page" : undefined,
			}}
		/>
	);
}
// #endregion

// #region Lane
/** As many tabs as the open lane's narrowest width shows as words; past it the inactive ones are glyphs. */
const MAX_WORD_TABS = 3;

/**
 * MiddleLane — the one anatomy of a middle-nav lane (DESIGN_SYSTEM.md §D.2, Decision #782): a pinned
 * header (tabs first, then the lane's context, then search with its filter and sort controls, then any
 * quick-filter chips), the one scrolling body, and a pinned footer (the close toggle and settings at the
 * start, then secondary · primary at the end). It fills the {@link MiddleNavSplitter} it sits in and takes its layout from that frame's
 * `data-lane-state`, in CSS alone, so each of the four width states is right in the server's first
 * byte and a resize re-renders nothing.
 *
 * Every control is one element that the stylesheet re-lays: closing the lane never remounts a button,
 * drops focus or loses the anchor of an open menu. Words that a narrower state folds away stay in the
 * document as the accessible name, and a portal `Tooltip` shows them.
 *
 * Dumb and fully controlled. Outside a splitter (a phone's drawer) it draws its open state, without the
 * close toggle.
 */
export function MiddleLane<K extends string = string>(props: MiddleLaneProps<K>): JSX.Element {
	const { tabs, context, search, tools, filters, footnote } = props;
	const { primary, secondary, settings, collapse } = props;
	const ref = useRef<HTMLElement>(null);
	const state = useLaneState(ref);
	const rail = state.value === "rail";
	/** The rail's search was pressed, so the field takes the focus once the lane has opened on it. */
	const searching = useRef(false);

	useEffect(() => {
		if (rail || !searching.current) return;
		searching.current = false;
		ref.current?.querySelector<HTMLInputElement>(".ui-middle-lane__search input")
			?.focus({ preventScroll: true });
	}, [rail]);

	const hasHeader = tabs || context || search || tools || filters;
	const hasActions = primary || secondary || settings || collapse;
	const panel = tabs?.panelId
		? {
			id: tabs.panelId,
			role: "tabpanel",
			"aria-labelledby": `${tabs.panelId}-tab-${tabs.activeKey}`,
		} as const
		: undefined;

	return (
		<section
			ref={ref}
			class={cx("ui-middle-lane", props.class)}
			aria-label={props.label}
			data-many-tabs={tabs && tabs.items.length > MAX_WORD_TABS ? "true" : undefined}
		>
			{hasHeader && (
				<div class="ui-middle-lane__header">
					{tabs && <LaneHeaderTabs<K> tabs={tabs} rail={rail} />}
					{context && <div class="ui-middle-lane__context">{context}</div>}
					{(search || tools) && (
						<div class="ui-middle-lane__bar">
							{search && (
								<div class="ui-middle-lane__search">
									<Tooltip
										content={state.value === "compact" ? "Search" : ""}
										placement="bottom"
										describes={false}
									>
										{search}
									</Tooltip>
								</div>
							)}
							{search && collapse && (
								<div class="ui-middle-lane__reopen">
									<LaneIconButton
										icon={<Icon name="search" />}
										label="Search"
										tooltipPlacement="right"
										onClick={() => {
											searching.current = true;
											collapse.onToggle();
										}}
									/>
								</div>
							)}
							{tools && <div class="ui-middle-lane__tools">{tools}</div>}
						</div>
					)}
					{filters && <div class="ui-middle-lane__filters">{filters}</div>}
				</div>
			)}

			<div
				{...props.bodyProps}
				{...panel}
				class="ui-middle-lane__body"
				data-has-rail={props.rail ? "true" : undefined}
				aria-busy={props.busy ? "true" : undefined}
			>
				{props.rail && <div class="ui-middle-lane__rail">{props.rail}</div>}
				<div class="ui-middle-lane__content">{props.children}</div>
			</div>

			{(hasActions || footnote) && (
				<div class="ui-middle-lane__footer">
					{footnote && <div class="ui-middle-lane__footnote">{footnote}</div>}
					{hasActions && (
						<div class="ui-middle-lane__actions">
							{collapse && (
								<span class="ui-middle-lane__collapse">
									<LaneCollapseButton
										collapsed={rail}
										icon={collapse.icon}
										tooltipPlacement={rail ? "right" : "top"}
										onToggle={collapse.onToggle}
									/>
								</span>
							)}
							{settings && <SettingsAction action={settings} rail={rail} />}
							{secondary && <SecondaryAction action={secondary} rail={rail} />}
							{primary && <PrimaryAction action={primary} rail={rail} />}
						</div>
					)}
				</div>
			)}
		</section>
	);
}
// #endregion

// #region Row
/**
 * LaneRow — one entry in a {@link MiddleLane}'s body, with a form for each width state: the leading
 * avatar or icon alone in the rail, one line of label when compact, label and subtitle when open, and a
 * two-line preview with inline metadata when expanded. A label or subtitle the state folds away stays in
 * the row's accessible name and is shown by a tooltip; a count becomes a dot.
 */
export function LaneRow(props: LaneRowProps): JSX.Element {
	const { label, leading, subtitle, preview, meta, count = 0, dot, hint, actions } = props;
	const face = (
		<>
			<span class="ui-lane-row__lead" aria-hidden="true">{leading}</span>
			<span class="ui-lane-row__text">
				<span class="ui-lane-row__head">
					<span class="ui-lane-row__label">{label}</span>
					{meta && <span class="ui-lane-row__meta">{meta}</span>}
				</span>
				{subtitle && <span class="ui-lane-row__subtitle">{subtitle}</span>}
				{preview && <span class="ui-lane-row__preview">{preview}</span>}
			</span>
			{(count > 0 || dot) && (
				<span
					class={count > 0 ? "ui-lane-row__count" : "ui-lane-row__dot"}
					role={hint ? "img" : undefined}
					aria-label={hint}
				>
					{count > 0 && countText(count)}
				</span>
			)}
		</>
	);

	return (
		<div
			class={cx("ui-lane-row", props.class)}
			data-preview={preview ? "true" : undefined}
			data-compact-leading={props.compactLeading ? "true" : undefined}
		>
			<Tooltip
				content={[label, subtitle, hint].filter(Boolean).join(" · ")}
				placement="right"
				whenTruncated
				describes={false}
			>
				{props.href !== undefined
					? (
						<a
							class="ui-lane-row__target"
							href={props.href}
							aria-current={props.current ? "page" : undefined}
							onClick={props.onClick}
						>
							{face}
						</a>
					)
					: (
						<button
							type="button"
							class="ui-lane-row__target"
							aria-pressed={props.pressed}
							onClick={props.onClick}
						>
							{face}
						</button>
					)}
			</Tooltip>
			{actions && <div class="ui-lane-row__actions">{actions}</div>}
		</div>
	);
}
// #endregion
