import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { type Signal, useSignal } from "@preact/signals";
import { TagCombobox } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import {
	canonicalTags,
	matchSuggestions,
	restingSuggestions,
	type TagEntry,
	tagLabel,
} from "../core/tag-suggest.ts";

/** How many suggestions the row shows: two short rows at most on the form column. */
const SUGGESTIONS = 6;

/** Props for {@link TagPicker}. */
export interface TagPickerProps {
	/** The input's id — the `FormControl` label points at it. */
	id: string;
	/** The `FormControl`'s described-by ids (the hint behind its "?"). */
	describedBy?: string;
	/** The chosen tags: taxonomy keys, or free text the reader typed. */
	value: Signal<string[]>;
	/** The taxonomy the suggestions come from. */
	pool: readonly TagEntry[];
	/** Entries an earlier step points at, ranked up. */
	boost?: readonly string[];
	/** Entries an earlier step rules out for this reader, ranked last. */
	demote?: readonly string[];
	/** The most tags. */
	max: number;
	placeholder: string;
	/** The input's accessible name when no visible label names it. */
	inputLabel?: string;
	/**
	 * Reserve one row for the chosen chips instead of two — for a picker on a crowded step (an
	 * enterprise's departments) where the cap is high and a second row may push the step down.
	 */
	compact?: boolean;
}

/**
 * TagPicker — an onboarding tag field in three stacked parts (Decision #664):
 *
 * 1. **Chosen** — the tags picked so far as high-contrast chips, each with its own remove control.
 *    The area holds two rows of height from the start, so the first tags appear without shifting
 *    anything below them.
 * 2. **Suggestions** — up to six unchosen entries. At rest they are {@link restingSuggestions}
 *    (what an earlier step points at, then what pairs with the chosen tags); while the reader types
 *    they are the taxonomy matches for the query ({@link matchSuggestions}), re-ranked on every key.
 * 3. **Input** — the `@projective/ui` {@link TagCombobox} with `tokens={false}`, so the field is for
 *    typing only: its body-portalled list offers just the free-text row "Add “…”", and the "2 of 5"
 *    count is meta text under it.
 *
 * Tags are stored as taxonomy keys; a typed label is stored as its key ({@link canonicalTags}).
 */
export function TagPicker(props: TagPickerProps): JSX.Element {
	const { id, describedBy, value, pool, boost, demote, max, placeholder, inputLabel, compact } =
		props;
	const query = useSignal("");
	const chosenRef = useRef<HTMLUListElement>(null);
	const suggestRef = useRef<HTMLDivElement>(null);

	const selected = value.value;
	const atLimit = selected.length >= max;
	const ctx = { selected, boost, demote };
	const typed = query.value.trim();
	const shown: TagEntry[] = atLimit
		? []
		: typed === ""
		? restingSuggestions(pool, ctx, SUGGESTIONS)
		: matchSuggestions(pool, typed, ctx, { max, limit: SUGGESTIONS })
			.map((v) => pool.find((e) => e.value === v))
			.filter((e): e is TagEntry => e !== undefined);

	/** The portalled list: only the free-text row — the matches are the suggestion pills above. */
	const suggest = (q: string): Promise<string[]> => {
		const rows = matchSuggestions(pool, q, { ...ctx, selected: value.peek() }, { max, limit: 0 });
		return Promise.resolve(rows.filter((r) => !pool.some((e) => e.value === r)));
	};

	const store = (next: string[]) => {
		const canonical = canonicalTags(pool, next);
		if (canonical.length !== next.length || canonical.some((t, i) => t !== next[i])) {
			value.value = canonical;
		}
	};

	/** Clear the typed query the way the reader would, so the combobox's own state follows. */
	const clearQuery = () => {
		const input = document.getElementById(id);
		if (!(input instanceof HTMLInputElement) || input.value === "") return;
		const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		setValue?.call(input, "");
		input.dispatchEvent(new Event("input", { bubbles: true }));
	};

	/** Move focus after the control the reader pressed has left the page. */
	const refocus = (list: HTMLElement | null, index: number) => {
		setTimeout(() => {
			const buttons = list?.querySelectorAll<HTMLButtonElement>("button");
			const next = buttons?.[Math.min(index, buttons.length - 1)];
			(next ?? document.getElementById(id))?.focus();
		}, 0);
	};

	/** Add a suggestion; focus moves to the pill that takes its place, else to the input. */
	const add = (tag: string, index: number) => {
		if (value.peek().length >= max) return;
		value.value = [...value.peek(), tag];
		clearQuery();
		refocus(suggestRef.current, index);
	};

	/** Remove a chosen tag; focus moves to the neighbouring chip's remove control, else the input. */
	const remove = (index: number) => {
		value.value = value.peek().filter((_, i) => i !== index);
		refocus(chosenRef.current, index);
	};

	return (
		<div class={`join-tags${compact ? " join-tags--compact" : ""}`}>
			<div class="join-tags__chosen">
				{selected.length === 0
					? <p class="join-tags__empty">None chosen yet.</p>
					: (
						<ul ref={chosenRef} class="join-tags__chips" aria-label="Chosen">
							{selected.map((tag, index) => {
								const label = tagLabel(pool, tag);
								return (
									<li key={tag} class="join-tags__chip">
										<span class="join-tags__chip-label">{label}</span>
										<Tooltip content={`Remove ${label}`} placement="top">
											<button
												type="button"
												class="join-tags__chip-remove ui-hit"
												aria-label={`Remove ${label}`}
												onClick={() => remove(index)}
											>
												<Icon name="close" size="xs" />
											</button>
										</Tooltip>
									</li>
								);
							})}
						</ul>
					)}
			</div>

			<div class="join-tags__suggestions">
				{atLimit
					? (
						<p class="join-tags__note" role="status">
							That's {max} — remove one to swap it out.
						</p>
					)
					: shown.length > 0
					? (
						<div ref={suggestRef} class="join-tags__suggest" role="group" aria-label="Suggestions">
							{shown.map((entry, index) => (
								<button
									key={entry.value}
									type="button"
									class="join-tags__pill"
									aria-label={`Add ${entry.label}`}
									onClick={() => add(entry.value, index)}
								>
									<Icon name="plus" size="xs" />
									<span>{entry.label}</span>
								</button>
							))}
						</div>
					)
					: <p class="join-tags__note">Nothing in the list matches — press Enter to add it.</p>}
			</div>

			<TagCombobox
				id={id}
				aria-describedby={describedBy}
				aria-label={inputLabel}
				value={value}
				onValueChange={store}
				onQueryChange={(q) => (query.value = q)}
				suggest={suggest}
				delay={0}
				max={max}
				tokens={false}
				labelFor={(tag) => tagLabel(pool, tag)}
				createLabel={(q) => `Add “${q}”`}
				placeholder={placeholder}
				fluid
			/>
		</div>
	);
}
