import type { JSX, TargetedKeyboardEvent } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "../styles/field.css";
import "../styles/line-list.css";
import { cx } from "../../core/cx.ts";
import DndContext from "../../dnd/islands/DndContext.tsx";
import { DropIndicator } from "../../dnd/components/DropIndicator.tsx";
import { useSortable } from "../../dnd/hooks/useSortable.ts";
import { Icon } from "../../icons/components/Icon.tsx";
import {
	appendLine,
	type LineListFocus,
	type LineListItem,
	lineListKey,
	moveLine,
	pruneLine,
	removeLine,
	renameLine,
} from "../core/line-list-model.ts";

// #region Props
/** Props for {@link LineListEditor}. */
export interface LineListEditorProps {
	/** The lines, in order. Controlled: every edit arrives through {@link LineListEditorProps.onChange}. */
	lines: readonly LineListItem[];
	onChange: (lines: LineListItem[]) => void;
	/** Mints the id of a line written here. Unique within the list. */
	newId: () => string;
	/** Names the list to a screen reader ("Default task list"). */
	label: string;
	/** What one line is ("step", "item"), in the names of its controls: "Remove step 3". */
	itemLabel?: string;
	/** The add field's prompt, e.g. "Add a step…". */
	placeholder: string;
	/** The most lines the list holds. */
	max?: number;
	/** The most characters one line holds. */
	maxLength?: number;
	class?: string;
}
// #endregion

// #region After a press
/**
 * Runs work once the pointer press that is under way has been let go, or at once when there is none.
 *
 * Leaving a field can add or remove a line, which moves everything below it. A blur happens on the way
 * DOWN, so doing that straight away would slide the button being pressed out from under the pointer
 * and lose the click. On the way up, the browser has already settled what was clicked.
 */
function useAfterPress(): (work: () => void) => void {
	const pressed = useRef(false);
	const waiting = useRef<(() => void)[]>([]);

	useEffect(() => {
		const down = () => {
			pressed.current = true;
		};
		const up = () => {
			pressed.current = false;
			for (const work of waiting.current.splice(0)) work();
		};
		addEventListener("pointerdown", down, true);
		addEventListener("pointerup", up, true);
		addEventListener("pointercancel", up, true);
		return () => {
			removeEventListener("pointerdown", down, true);
			removeEventListener("pointerup", up, true);
			removeEventListener("pointercancel", up, true);
		};
	}, []);

	return (work) => {
		if (pressed.current) waiting.current.push(work);
		else work();
	};
}
// #endregion

// #region Line
interface LineProps {
	line: LineListItem;
	/** The line's spoken name, e.g. "Step 3". */
	name: string;
	maxLength?: number;
	inputRef: (el: HTMLInputElement | null) => void;
	removeRef: (el: HTMLButtonElement | null) => void;
	onText: (text: string) => void;
	onKey: (event: TargetedKeyboardEvent<HTMLInputElement>) => void;
	onLeave: () => void;
	onRemove: () => void;
}

/** One line: grip, mark, the text itself, and a remove button that appears on hover or focus. */
function Line(props: LineProps): JSX.Element {
	const { line, name } = props;
	const spoken = name.toLowerCase();
	const sortable = useSortable({
		id: line.id,
		data: { type: "line", accepts: ["line"] },
		roleDescription: "line",
	});
	return (
		<div
			// oxlint-disable-next-line typescript/no-explicit-any
			ref={sortable.setNodeRef as any}
			class="ui-linelist__line"
			data-dragging={sortable.isDragging.value || undefined}
		>
			<button
				type="button"
				class="ui-linelist__grip"
				aria-label={`Reorder ${spoken}`}
				aria-roledescription={sortable.attributes["aria-roledescription"]}
				tabIndex={sortable.attributes.tabIndex}
				onPointerDown={sortable.listeners.onPointerDown}
				onKeyDown={sortable.listeners.onKeyDown}
			>
				<Icon name="grip" size="xs" />
			</button>
			<Icon name="check" size="xs" class="ui-linelist__mark" />
			<input
				ref={props.inputRef}
				type="text"
				class="ui-linelist__input"
				value={line.text}
				maxLength={props.maxLength}
				aria-label={name}
				enterKeyHint="next"
				onInput={(e) => props.onText(e.currentTarget.value)}
				onKeyDown={props.onKey}
				onBlur={props.onLeave}
			/>
			<button
				ref={props.removeRef}
				type="button"
				class="ui-linelist__remove"
				aria-label={`Remove ${spoken}`}
				onClick={props.onRemove}
			>
				<Icon name="close" size="xs" />
			</button>
		</div>
	);
}
// #endregion

/**
 * LineListEditor — short written lines as an editable checklist: a stage's default steps, what a
 * listing includes (DESIGN_SYSTEM.md §C.1).
 *
 * One field under the list adds a line on Enter and keeps the caret, so a list is written without
 * touching the pointer. Each line is its own inline input: Enter opens a line below it, Backspace in an
 * empty one removes it, and a line left blank removes itself. Lines reorder from the grip, by pointer
 * or keyboard, through `@projective/ui/dnd`. The check mark is a mark, not a checkbox: nothing here is
 * done yet, so there is nothing to tick.
 *
 * Text still in the add field when focus leaves is added, never dropped. Every key and blur rule lives
 * in `core/line-list-model.ts`.
 *
 * @example
 * ```tsx
 * <LineListEditor
 * 	lines={stage.tasks}
 * 	onChange={(tasks) => onPatch({ tasks })}
 * 	newId={() => newRowId("task")}
 * 	label="Default task list"
 * 	itemLabel="step"
 * 	placeholder="Add a step…"
 * />
 * ```
 */
export function LineListEditor(props: LineListEditorProps): JSX.Element {
	const { newId, itemLabel = "item", max = Infinity, maxLength } = props;
	const draft = useSignal("");
	const dragging = useSignal<string | null>(null);
	const over = useSignal<string | null>(null);
	const afterPress = useAfterPress();

	/*
	 * The list as of the last edit, not of the last render. A press that leaves one line and removes
	 * another runs both edits before the parent has rendered either.
	 */
	const lines = useRef(props.lines);
	lines.current = props.lines;

	const inputs = useRef(new Map<string, HTMLInputElement>());
	const removes = useRef(new Map<string, HTMLButtonElement>());
	const composer = useRef<HTMLInputElement>(null);
	const pending = useRef<LineListFocus | null>(null);

	const commit = (next: LineListItem[]) => {
		if (next === lines.current) return;
		lines.current = next;
		props.onChange(next);
	};

	const focusOn = (target: LineListFocus): boolean => {
		const el = target === "composer" ? composer.current : inputs.current.get(target.line);
		if (!el) return false;
		el.focus();
		// The reader is carrying on with a line they wrote, so the caret goes to its end.
		el.setSelectionRange(el.value.length, el.value.length);
		return true;
	};

	// The line to focus may only exist once this render has landed.
	useLayoutEffect(() => {
		if (pending.current && focusOn(pending.current)) pending.current = null;
	});

	const addDraft = () => {
		const next = appendLine(lines.current, draft.peek(), newId(), max);
		if (next === lines.current) return;
		draft.value = "";
		commit(next);
	};

	const onLineKey = (id: string) => (event: TargetedKeyboardEvent<HTMLInputElement>) => {
		if (event.isComposing) return;
		if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
		const step = lineListKey(lines.current, id, event.key, newId, max);
		if (!step) return;
		event.preventDefault();
		if (step.lines === lines.current) {
			focusOn(step.focus);
			return;
		}
		pending.current = step.focus;
		commit(step.lines);
	};

	const onRemove = (id: string) => {
		const index = lines.current.findIndex((l) => l.id === id);
		const neighbour = lines.current[index + 1] ?? lines.current[index - 1];
		// Before the line goes, so focus is never left on a button that no longer exists.
		if (neighbour) removes.current.get(neighbour.id)?.focus();
		else composer.current?.focus();
		commit(removeLine(lines.current, id));
	};

	const keep = <E extends HTMLElement>(map: Map<string, E>, id: string) => (el: E | null) => {
		if (el) map.set(id, el);
		else map.delete(id);
	};

	const from = props.lines.findIndex((l) => l.id === dragging.value);
	const onto = props.lines.findIndex((l) => l.id === over.value);
	const full = props.lines.length >= max;
	const title = `${itemLabel[0].toUpperCase()}${itemLabel.slice(1)}`;

	return (
		<div class={cx("ui-linelist", props.class)}>
			{props.lines.length > 0 && (
				<DndContext
					onDragStart={(e) => (dragging.value = String(e.active.id))}
					onDragOver={(e) => (over.value = e.over === null ? null : String(e.over))}
					onDragEnd={(e) => {
						const line = dragging.value;
						dragging.value = null;
						over.value = null;
						if (e.canceled || e.over === null || line === null) return;
						commit(moveLine(lines.current, line, String(e.over)));
					}}
				>
					<ul class="ui-linelist__lines" role="list" aria-label={props.label}>
						{props.lines.map((line, i) => (
							<li key={line.id} class="ui-linelist__slot">
								<DropIndicator active={from > onto && onto === i} />
								<Line
									line={line}
									name={`${title} ${i + 1}`}
									maxLength={maxLength}
									inputRef={keep(inputs.current, line.id)}
									removeRef={keep(removes.current, line.id)}
									onText={(text) => commit(renameLine(lines.current, line.id, text))}
									onKey={onLineKey(line.id)}
									onLeave={() => afterPress(() => commit(pruneLine(lines.current, line.id)))}
									onRemove={() => onRemove(line.id)}
								/>
								<DropIndicator active={from >= 0 && from < onto && onto === i} />
							</li>
						))}
					</ul>
				</DndContext>
			)}

			<div
				class={cx("ui-field", "ui-field--fluid", "ui-linelist__add", full && "ui-field--readonly")}
			>
				<span class="ui-linelist__add-mark" aria-hidden="true">
					<Icon name="plus" size="xs" />
				</span>
				<input
					ref={composer}
					type="text"
					class="ui-field__input"
					value={draft.value}
					readOnly={full}
					maxLength={maxLength}
					placeholder={full ? `That's the limit of ${max}` : props.placeholder}
					aria-label={`Add to ${props.label}`}
					enterKeyHint="enter"
					onInput={(e) => (draft.value = e.currentTarget.value)}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.isComposing) return;
						// Enter inside a form would submit it.
						event.preventDefault();
						addDraft();
					}}
					onBlur={() => afterPress(addDraft)}
				/>
			</div>

			{Number.isFinite(max) && props.lines.length >= max * 0.75 && (
				<p class="ui-linelist__count">{props.lines.length} of {max}</p>
			)}
		</div>
	);
}
