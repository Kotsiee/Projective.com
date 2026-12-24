import type { JSX, RefObject, TargetedKeyboardEvent, TargetedMouseEvent } from "preact";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { signal } from "@preact/signals";
import "../styles/field.css";
import "../styles/treeselect.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";
import { useControllable } from "../hooks/useControllable.ts";
import { useId } from "../hooks/useId.ts";
import { type FloatingState, useFloating } from "../hooks/useFloating.ts";
import { useDismiss } from "../hooks/useDismiss.ts";
import { useOverlayStack } from "../../hooks/useOverlayStack.ts";
import { useVirtualScroll } from "../../hooks/useVirtualScroll.ts";
import { BodyPortal } from "../../overlay/components/BodyPortal.tsx";
import { Icon } from "../../icons/components/Icon.tsx";
import { ariaInvalid, fieldModifiers } from "../core/field.ts";
import {
	ancestorsOf,
	bestRow,
	checkStates,
	indexTree,
	selectionSummary,
	toggleChecked,
	type TreeIndex,
	type TreeNode,
	type TreeRow,
	treeRows,
} from "../core/tree-select-model.ts";
import type { BaseFieldProps, Bindable, ValueChange } from "../types/mod.ts";

export type { TreeNode };

// #region Types
/**
 * Selection strategy: one value, several, or checkboxes where ticking a branch ticks all of it.
 *
 * A `checkbox` value is the shortest list that says what is ticked: a branch with everything in it
 * ticked is its own key, and only a partly ticked one is spelled out.
 */
export type TreeSelectionMode = "single" | "multiple" | "checkbox";

/** What a search the tree has no answer to can be added as, or why it cannot be. */
export type TreeSelectCreate = { key: string; label: string } | { refused: string };

export interface TreeSelectProps extends BaseFieldProps {
	/** The tree data. */
	options?: readonly TreeNode[];
	/** Selected key(s) — `string` (single) or `string[]` (multiple/checkbox). Raw or `Signal`. */
	value?: Bindable<string | string[]>;
	/** Fired whenever the selection changes. */
	onValueChange?: ValueChange<string | string[]>;
	/** Selection mode (default `single`). */
	selectionMode?: TreeSelectionMode;
	/** Trigger placeholder when nothing is selected. */
	placeholder?: string;
	/** Show a search box at the top of the panel, over every label and detail in the tree. */
	filter?: boolean;
	/** Placeholder and accessible name of the search box. */
	filterPlaceholder?: string;
	/** What an empty result says. */
	emptyLabel?: string;
	/** Show a clear (×) control on the trigger while something is selected. */
	showClear?: boolean;
	/**
	 * Offers a search as a new value. Return the key to add and the row's label ("Add .prproj"), a
	 * reason it cannot be added, or `null` when it is not something to add. `found` is how many rows
	 * the search already shows. The caller lists the new key in `options` from then on, and the panel
	 * shows it there.
	 */
	createOption?: (query: string, found: number) => TreeSelectCreate | null;
	class?: string;
}
// #endregion

// #region Panel
interface TreePanelProps {
	treeId: string;
	options: readonly TreeNode[];
	index: TreeIndex;
	mode: TreeSelectionMode;
	value: readonly string[];
	label?: string;
	filter: boolean;
	filterPlaceholder: string;
	emptyLabel: string;
	createOption?: TreeSelectProps["createOption"];
	panelRef: RefObject<HTMLDivElement | null>;
	float: FloatingState | null;
	zIndex: number;
	onPick: (node: TreeNode) => void;
	onCreate: (key: string) => void;
	onClose: () => void;
}

/** A row's height until the first one is measured: `--fld-opt-h` at the default text size. */
const ROW_HEIGHT = 36;
/** How far Page Up and Page Down move. */
const PAGE_ROWS = 7;

/**
 * The open panel: search, tree, and the row that adds what was typed.
 *
 * Its own component so everything it holds (what is open, what is searched, which row is active) starts
 * again each time the panel opens, and so the virtual window reads a scroller that is already there.
 */
function TreePanel(props: TreePanelProps): JSX.Element {
	const { options, index, mode, float, panelRef } = props;
	const query = useMemo(() => signal(""), []);
	const opened = useMemo(() => signal<ReadonlySet<string>>(new Set()), []);
	const flipped = useMemo(() => signal<ReadonlySet<string>>(new Set()), []);
	const active = useMemo(() => signal(0), []);
	const rowHeight = useMemo(() => signal(ROW_HEIGHT), []);

	const searchRef = useRef<HTMLInputElement>(null);
	const treeRef = useRef<HTMLDivElement>(null);
	const windowRef = useRef<HTMLDivElement>(null);
	/** Set by a key, never by the pointer: bring the active row into view once this render lands. */
	const reveal = useRef(false);
	/** A key just added, whose row arrives with the caller's next `options`. */
	const added = useRef<string | null>(null);

	const searching = query.value.trim() !== "";
	const rows = useMemo(
		() => treeRows(options, opened.value, query.value, flipped.value),
		[options, opened.value, query.value, flipped.value],
	);
	const states = useMemo(
		() => mode === "checkbox" ? checkStates(options, props.value) : null,
		[mode, options, props.value],
	);
	const offer = searching ? props.createOption?.(query.value, rows.length) ?? null : null;
	const create = offer && "key" in offer ? offer : null;
	const refused = offer && "refused" in offer ? offer.refused : null;
	// The row that adds a value is the last one, so the arrow keys reach it like any other.
	const count = rows.length + (create ? 1 : 0);
	const at = Math.min(active.value, count - 1);

	const virtual = useVirtualScroll({
		count,
		itemSize: rowHeight.value,
		overscan: 6,
		parentRef: treeRef,
	});
	const first = virtual.virtualItems[0]?.start ?? 0;
	const onScreen = virtual.virtualItems.some((item) => item.index === at);
	const rowId = (i: number) => `${props.treeId}-row-${i}`;

	// #region After a render
	useLayoutEffect(() => {
		(searchRef.current ?? treeRef.current)?.focus({ preventScroll: true });
		const height = windowRef.current?.querySelector<HTMLElement>("[role=treeitem]")?.offsetHeight;
		if (height) rowHeight.value = height;
	}, []);

	useLayoutEffect(() => {
		const key = added.current;
		if (key !== null && index.nodes.has(key)) {
			added.current = null;
			const next = new Set([...opened.peek(), ...ancestorsOf(index, key)]);
			opened.value = next;
			active.value = treeRows(options, next).findIndex((row) => row.node.key === key);
			reveal.current = true;
			return;
		}
		const box = treeRef.current;
		if (!reveal.current || !box) return;
		reveal.current = false;
		const inset = windowRef.current?.offsetTop ?? 0;
		const top = at * rowHeight.peek();
		const bottom = top + rowHeight.peek() + inset * 2;
		if (top < box.scrollTop) box.scrollTop = top;
		else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
	});
	// #endregion

	// #region Moves
	const moveTo = (i: number) => {
		active.value = Math.max(0, Math.min(count - 1, i));
		reveal.current = true;
	};

	const search = (text: string) => {
		query.value = text;
		flipped.value = new Set();
		added.current = null;
		const found = treeRows(options, opened.peek(), text);
		// With nothing found, the one row there is adds what was typed.
		active.value = text.trim() === "" ? 0 : Math.max(0, bestRow(found, text));
		reveal.current = true;
	};

	const toggleBranch = (row: TreeRow) => {
		const target = searching ? flipped : opened;
		const next = new Set(target.peek());
		if (!next.delete(row.node.key)) next.add(row.node.key);
		target.value = next;
	};

	const pickRow = (i: number) => {
		active.value = i;
		const row = rows[i];
		if (row) {
			if (!row.node.disabled) props.onPick(row.node);
			return;
		}
		if (!create) return;
		added.current = create.key;
		query.value = "";
		flipped.value = new Set();
		props.onCreate(create.key);
	};
	// #endregion

	const onKeyDown = (e: TargetedKeyboardEvent<HTMLElement>) => {
		if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
		const row = rows[at];
		const box = searchRef.current;
		// While there is text to edit, these keys belong to the caret until it reaches the end it is
		// heading for.
		const caretAt = (edge: number) =>
			!box || (box.selectionStart === box.selectionEnd && box.selectionStart === edge);
		const typed = (box?.value.length ?? 0) > 0;
		switch (e.key) {
			case "ArrowDown":
				moveTo(at + 1);
				break;
			case "ArrowUp":
				moveTo(at - 1);
				break;
			case "PageDown":
				moveTo(at + PAGE_ROWS);
				break;
			case "PageUp":
				moveTo(at - PAGE_ROWS);
				break;
			case "Home":
				if (typed) return;
				moveTo(0);
				break;
			case "End":
				if (typed) return;
				moveTo(count - 1);
				break;
			case "ArrowRight":
				if (e.shiftKey || !row?.branch || !caretAt(box?.value.length ?? 0)) return;
				if (row.expanded) moveTo(at + 1);
				else toggleBranch(row);
				break;
			case "ArrowLeft":
				if (e.shiftKey || !row || !caretAt(0)) return;
				if (row.expanded) toggleBranch(row);
				else if (row.parent !== null) moveTo(rows.findIndex((r) => r.node.key === row.parent));
				break;
			case " ":
				// A space is a character in the search box.
				if (box) return;
				if (at >= 0) pickRow(at);
				break;
			case "Enter":
				if (at >= 0) pickRow(at);
				break;
			case "Tab":
				// Focus goes back to the trigger first, so the browser's own move starts from there.
				props.onClose();
				return;
			default:
				return;
		}
		e.preventDefault();
	};

	// #region Rows
	const renderRow = (row: TreeRow, i: number) => {
		const { node, branch, expanded } = row;
		const picked = props.value.includes(node.key);
		const check = states?.get(node.key);
		return (
			<div
				key={node.key}
				id={rowId(i)}
				role="treeitem"
				// Named outright, or the chevron's own "Open Images" is read into the row's name.
				aria-label={node.detail ? `${node.label}, ${node.detail}` : node.label}
				aria-level={row.level}
				aria-posinset={row.position}
				aria-setsize={row.siblings}
				aria-expanded={branch ? expanded : undefined}
				aria-selected={check === undefined ? picked : undefined}
				aria-checked={check}
				aria-disabled={node.disabled || undefined}
				class={cx(
					"ui-treeselect__node",
					i === at && "ui-treeselect__node--active",
					check === undefined && picked && "ui-treeselect__node--selected",
					node.disabled && "ui-treeselect__node--disabled",
				)}
				style={styleVars({ "--ts-level": String(row.level) })}
				onClick={() => pickRow(i)}
				onPointerMove={() => (active.value = i)}
			>
				{branch
					? (
						<button
							type="button"
							class="ui-treeselect__toggle ui-hit"
							tabIndex={-1}
							aria-label={`${expanded ? "Close" : "Open"} ${node.label}`}
							onClick={(e) => {
								e.stopPropagation();
								active.value = i;
								toggleBranch(row);
							}}
						>
							<Icon
								name="chevron-right"
								size="xs"
								class={cx(
									"ui-treeselect__chevron",
									expanded && "ui-treeselect__chevron--open",
								)}
							/>
						</button>
					)
					: <span class="ui-treeselect__toggle ui-treeselect__toggle--leaf" aria-hidden="true" />}
				{check !== undefined && (
					<span class="ui-treeselect__checkbox" data-state={check} aria-hidden="true">
						{check === "true" && <Icon name="check" />}
					</span>
				)}
				<span class="ui-treeselect__label">{node.label}</span>
				{node.detail && <span class="ui-treeselect__detail">{node.detail}</span>}
			</div>
		);
	};

	const renderCreate = (i: number, label: string) => (
		<div
			key="create"
			id={rowId(i)}
			role="treeitem"
			aria-level={1}
			class={cx("ui-treeselect__node", i === at && "ui-treeselect__node--active")}
			onClick={() => pickRow(i)}
			onPointerMove={() => (active.value = i)}
		>
			<span class="ui-treeselect__toggle ui-treeselect__toggle--leaf" aria-hidden="true">
				<Icon name="plus" size="xs" />
			</span>
			<span class="ui-treeselect__label">{label}</span>
		</div>
	);
	// #endregion

	const focused = {
		"aria-activedescendant": at >= 0 && onScreen ? rowId(at) : undefined,
		onKeyDown,
	};

	return (
		<div
			ref={panelRef}
			class="ui-treeselect__panel ui-menu-surface"
			style={styleVars({
				"--ts-top": float ? `${float.top}px` : undefined,
				"--ts-left": float ? `${float.left}px` : undefined,
				"--ts-width": float ? `${float.width}px` : undefined,
				"--ts-available": float?.availableHeight == null ? undefined : `${float.availableHeight}px`,
				"--ts-nodes": String(index.nodes.size + (props.createOption ? 1 : 0)),
				"--z-portal": String(props.zIndex),
			})}
			onPointerDown={(e) => {
				// A press on a row must not take the caret out of the search box.
				if ((e.target as Element).closest(".ui-treeselect__node")) e.preventDefault();
			}}
			onMouseDown={(e) => {
				if ((e.target as Element).closest(".ui-treeselect__node")) e.preventDefault();
			}}
		>
			{props.filter && (
				<div class="ui-treeselect__filter">
					<Icon name="search" size="xs" class="ui-treeselect__filter-icon" />
					<input
						ref={searchRef}
						type="text"
						role="combobox"
						class="ui-treeselect__filter-input"
						placeholder={props.filterPlaceholder}
						value={query.value}
						autocomplete="off"
						autocapitalize="off"
						spellcheck={false}
						enterKeyHint="done"
						aria-label={props.filterPlaceholder}
						aria-expanded="true"
						aria-haspopup="tree"
						aria-autocomplete="list"
						aria-controls={props.treeId}
						onInput={(e) => search(e.currentTarget.value)}
						{...focused}
					/>
				</div>
			)}
			<div
				ref={treeRef}
				id={props.treeId}
				role="tree"
				tabIndex={props.filter ? -1 : 0}
				aria-label={props.label}
				aria-multiselectable={mode !== "single" || undefined}
				class="ui-treeselect__tree"
				{...(props.filter ? {} : focused)}
			>
				<div
					ref={windowRef}
					role="presentation"
					class="ui-treeselect__sizer"
					style={styleVars({
						"--ts-total": `${virtual.totalSize}px`,
						"--ts-offset": `${first}px`,
					})}
				>
					{virtual.virtualItems.map(({ index: i }) => {
						if (rows[i]) return renderRow(rows[i], i);
						return create ? renderCreate(i, create.label) : null;
					})}
				</div>
			</div>
			<p class="ui-treeselect__note" role="status">
				{refused ?? (count === 0 ? props.emptyLabel : "")}
			</p>
		</div>
	);
}
// #endregion

/**
 * TreeSelect — a field that opens a searchable tree (DESIGN_SYSTEM.md §C.1): one value, several, or
 * checkboxes where a branch can be ticked whole, in part or not at all.
 *
 * Every branch starts closed, each time the panel opens. A search looks through the whole tree and
 * opens the branches its matches sit in; the chevrons go on working through it. With `createOption`, a
 * search nothing answers can be added as a value of its own. Rows are windowed, so a tree of thousands
 * costs what a screenful does. What a click stores and what a search shows are decided in
 * `core/tree-select-model.ts`.
 *
 * WAI-ARIA tree popup: focus stays in the search box (or on the tree without one) and
 * `aria-activedescendant` moves. Up and Down walk the rows, Right and Left open and close a branch,
 * Enter ticks. Escape and Tab close and hand focus back to the trigger.
 *
 * The PANEL is projected into `document.body` via {@link BodyPortal} and claims a live stacking index
 * from {@link useOverlayStack}, so it escapes any ancestor that would clip it (`overflow: hidden`) or
 * re-base its `position: fixed` (`transform`/`filter`/`backdrop-filter`) — the trap a Dialog panel
 * sets. The trigger stays in place and the id-based ARIA wiring survives the move.
 *
 * @example
 * ```tsx
 * <TreeSelect
 * 	options={FILE_TYPES}
 * 	value={tokens}
 * 	onValueChange={(next) => save(next as string[])}
 * 	selectionMode="checkbox"
 * 	filter
 * 	showClear
 * 	createOption={(text) => ({ key: text, label: `Add ${text}` })}
 * 	aria-label="Accepted files"
 * />
 * ```
 */
export function TreeSelect(props: TreeSelectProps): JSX.Element {
	const {
		options = [],
		value,
		onValueChange,
		selectionMode: mode = "single",
		placeholder = "Select",
		filter = false,
		filterPlaceholder = "Search",
		emptyLabel = "No results",
		showClear = false,
		createOption,
		id,
		name,
		disabled,
		readOnly,
		required,
		status = "default",
		size = "md",
		fluid,
		class: className,
		"aria-label": ariaLabel,
		"aria-describedby": ariaDescribedby,
	} = props;

	const ctrl = useControllable<string | string[]>(
		value,
		mode === "single" ? "" : [],
		onValueChange,
	);
	const rootId = useId(id, "treeselect");
	const treeId = `${rootId}-tree`;
	const open = useMemo(() => signal(false), []);
	const index = useMemo(() => indexTree(options), [options]);

	const rootRef = useRef<HTMLSpanElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);

	const held = ctrl.signal.value;
	const selected = useMemo(
		() => Array.isArray(held) ? held : held === "" ? [] : [held],
		[held],
	);
	const summary = selectionSummary(selected.map((key) => index.nodes.get(key)?.label ?? key));

	const stack = useOverlayStack({ active: open.value, layer: "popover" });
	// Placed against the whole field, so the panel's edges line up with the field's own.
	const float = useFloating({
		open: open.value,
		triggerRef: rootRef,
		panelRef,
		placement: "bottom-start",
	});

	// #region Open / close
	const close = () => {
		// Focus inside a panel that is about to go would be dropped on the page body.
		if (panelRef.current?.contains(document.activeElement)) {
			triggerRef.current?.focus({ preventScroll: true });
		}
		open.value = false;
	};
	const toggleOpen = () => {
		if (disabled || readOnly) return;
		if (open.peek()) close();
		else open.value = true;
	};
	// `enabled` gates the ESCAPE channel only, so an open TreeSelect under a later overlay never takes
	// that overlay's Escape. Containment is measured against the whole box, not the trigger alone: the
	// chevron and the clear button sit beside it, and a press on them is not a press outside.
	useDismiss({
		open: open.value,
		enabled: stack.isTop,
		onDismiss: close,
		panelRef,
		triggerRef: rootRef,
	});

	/** The chevron and the padding open the panel too: the field is one control. */
	const onSurfaceClick = (e: TargetedMouseEvent<HTMLSpanElement>) => {
		const target = e.target as Element | null;
		if (target?.closest(".ui-treeselect__trigger, .ui-treeselect__clear")) return;
		toggleOpen();
	};
	// #endregion

	// #region Selection
	const pick = (node: TreeNode) => {
		if (mode === "single") {
			ctrl.set(node.key);
			close();
		} else if (mode === "multiple") {
			ctrl.set(
				selected.includes(node.key)
					? selected.filter((key) => key !== node.key)
					: [...selected, node.key],
			);
		} else ctrl.set(toggleChecked(options, selected, node));
	};

	const create = (key: string) => {
		if (mode === "single") {
			ctrl.set(key);
			close();
		} else if (!selected.includes(key)) ctrl.set([...selected, key]);
	};
	// #endregion

	return (
		<span
			ref={rootRef}
			class={cx(
				"ui-treeselect",
				"ui-field",
				...fieldModifiers("ui-field", {
					size,
					status,
					fluid,
					disabled,
					readOnly,
					open: open.value,
				}),
				className,
			)}
			onClick={onSurfaceClick}
		>
			<button
				ref={triggerRef}
				type="button"
				id={rootId}
				class="ui-treeselect__trigger"
				disabled={disabled}
				aria-haspopup="tree"
				aria-expanded={open.value}
				aria-controls={open.value ? treeId : undefined}
				aria-label={ariaLabel ? `${ariaLabel}: ${summary || placeholder}` : undefined}
				aria-describedby={ariaDescribedby}
				aria-invalid={ariaInvalid(status)}
				aria-required={required || undefined}
				onClick={toggleOpen}
				onKeyDown={(e) => {
					if (open.peek() || e.key !== "ArrowDown") return;
					e.preventDefault();
					toggleOpen();
				}}
			>
				<span class={cx("ui-treeselect__value", !summary && "ui-treeselect__value--placeholder")}>
					{summary || placeholder}
				</span>
			</button>
			{name && <input type="hidden" name={name} value={selected.join(",")} />}
			{showClear && summary && !disabled && !readOnly && (
				<button
					type="button"
					class="ui-treeselect__clear ui-hit"
					aria-label={ariaLabel ? `Clear ${ariaLabel}` : "Clear selection"}
					onClick={() => {
						ctrl.set(mode === "single" ? "" : []);
						triggerRef.current?.focus({ preventScroll: true });
					}}
				>
					<Icon name="close" />
				</button>
			)}
			<Icon name="chevron-down" class="ui-treeselect__arrow" />

			{open.value && (
				<BodyPortal>
					<TreePanel
						treeId={treeId}
						options={options}
						index={index}
						mode={mode}
						value={selected}
						label={ariaLabel ?? placeholder}
						filter={filter}
						filterPlaceholder={filterPlaceholder}
						emptyLabel={emptyLabel}
						createOption={createOption}
						panelRef={panelRef}
						float={float}
						zIndex={stack.zIndex}
						onPick={pick}
						onCreate={create}
						onClose={close}
					/>
				</BodyPortal>
			)}
		</span>
	);
}
