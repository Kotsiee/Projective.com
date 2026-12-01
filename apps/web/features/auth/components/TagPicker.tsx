import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import type { Signal } from "@preact/signals";
import { TagCombobox } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	canonicalTags,
	matchSuggestions,
	restingSuggestions,
	type TagEntry,
	tagLabel,
} from "../core/tag-suggest.ts";

/** How many suggestions rest under the field: two short rows at most on the form column. */
const RESTING = 6;
/** How many taxonomy matches the typeahead offers beside the free-text row. */
const MATCHES = 6;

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
}

/**
 * TagPicker — an onboarding tag field: the `@projective/ui` {@link TagCombobox} holding the chosen
 * tags (removable tokens, the "2 of 5" count as meta text, a body-portalled suggestion list that never
 * grows the step), with one short row of suggestions beneath it. The row is the
 * best-suited unchosen entries ({@link restingSuggestions}): what an earlier step points at, then what
 * pairs with the tags already chosen, so picking one replaces it with the next best. Typing swaps to
 * the typeahead's ranked matches, led by "Add “…”" for new text. Tags are stored as taxonomy keys; a
 * typed label is stored as its key ({@link canonicalTags}).
 */
export function TagPicker(props: TagPickerProps): JSX.Element {
	const { id, describedBy, value, pool, boost, demote, max, placeholder, inputLabel } = props;
	const selected = value.value;
	const atLimit = selected.length >= max;
	const ctx = { selected, boost, demote };
	const resting = atLimit ? [] : restingSuggestions(pool, ctx, RESTING);

	const suggest = (query: string): Promise<string[]> =>
		Promise.resolve(
			matchSuggestions(pool, query, { ...ctx, selected: value.peek() }, { max, limit: MATCHES }),
		);

	const store = (next: string[]) => {
		const canonical = canonicalTags(pool, next);
		if (canonical.length !== next.length || canonical.some((t, i) => t !== next[i])) {
			value.value = canonical;
		}
	};

	const group = useRef<HTMLDivElement>(null);

	/**
	 * Add a suggestion. Its pill leaves the row, so focus moves to the pill that takes its place, or to
	 * the input once the row is empty or the cap is reached — never to the page body.
	 */
	const add = (tag: string, index: number) => {
		if (value.peek().length >= max) return;
		value.value = [...value.peek(), tag];
		setTimeout(() => {
			const pills = group.current?.querySelectorAll<HTMLButtonElement>("button");
			const next = pills?.[Math.min(index, pills.length - 1)];
			(next ?? document.getElementById(id))?.focus();
		}, 0);
	};

	return (
		<div class="join-tags">
			<TagCombobox
				id={id}
				aria-describedby={describedBy}
				aria-label={inputLabel}
				value={value}
				onValueChange={store}
				suggest={suggest}
				delay={0}
				max={max}
				labelFor={(tag) => tagLabel(pool, tag)}
				createLabel={(q) => `Add “${q}”`}
				placeholder={placeholder}
				fluid
			/>
			{atLimit
				? (
					<p class="join-tags__note" role="status">
						That's {max} — remove one to swap it out.
					</p>
				)
				: resting.length > 0
				? (
					<div ref={group} class="join-tags__suggest" role="group" aria-label="Suggestions">
						{resting.map((entry, index) => (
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
				: null}
		</div>
	);
}
