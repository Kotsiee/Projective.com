/**
 * @projective/ui/display — the media slot grid's pure model (`MediaSlotGrid`).
 *
 * A grid of N fixed slots holding a sparse set of items; slot 1 (index 0) is the cover. A move takes
 * the item out of the FILLED sequence and re-inserts it at another filled slot's place, so every
 * filled slot stays filled and every gap stays a gap. A dense list (items in the first n slots) is
 * the special case where that is a plain insert-at-index — the Add work tray — while the showcase's
 * sparse six keep their gaps. The live preview a drag draws is this same function applied to the
 * hovered slot, so what the owner sees while dragging is exactly what a drop commits. Nothing here
 * reads the DOM.
 */

// #region Reading
/** The indices holding an item, ascending. */
export function filledIndices<T>(cells: readonly (T | null | undefined)[]): number[] {
	const out: number[] = [];
	cells.forEach((cell, i) => {
		if (cell != null) out.push(i);
	});
	return out;
}

/** The empty indices, ascending. */
export function emptyIndices<T>(cells: readonly (T | null | undefined)[]): number[] {
	const out: number[] = [];
	cells.forEach((cell, i) => {
		if (cell == null) out.push(i);
	});
	return out;
}

/** The cells laid out dense: `items` in the first slots, then empties up to `count`. */
export function denseCells<T>(items: readonly T[], count: number): (T | null)[] {
	return Array.from({ length: count }, (_, i) => items[i] ?? null);
}
// #endregion

// #region Moves
/**
 * The cells after the item at `from` is re-inserted at `to`'s place in the filled sequence. Both
 * must be filled; anything else (an empty or out-of-range index, or `from === to`) answers the same
 * cells, copied.
 */
export function moveCells<T>(cells: readonly (T | null)[], from: number, to: number): (T | null)[] {
	const filled = filledIndices(cells);
	const a = filled.indexOf(from);
	const b = filled.indexOf(to);
	if (a < 0 || b < 0 || a === b) return [...cells];
	const sequence = filled.map((i) => cells[i] as T);
	const [moved] = sequence.splice(a, 1);
	sequence.splice(b, 0, moved);
	const next = [...cells];
	filled.forEach((index, k) => (next[index] = sequence[k]));
	return next;
}

/**
 * Where a lifted item's keyboard target goes next, in reading order: ← and ↑ step to the previous
 * filled slot, → and ↓ to the next, Home and End to the ends. The target never leaves the filled
 * sequence. `null` for any other key, or when `current` is not filled.
 */
export function nextSlotTarget(
	filled: readonly number[],
	current: number,
	key: string,
): number | null {
	const i = filled.indexOf(current);
	if (i < 0 || filled.length === 0) return null;
	switch (key) {
		case "ArrowLeft":
		case "ArrowUp":
			return filled[Math.max(0, i - 1)];
		case "ArrowRight":
		case "ArrowDown":
			return filled[Math.min(filled.length - 1, i + 1)];
		case "Home":
			return filled[0];
		case "End":
			return filled[filled.length - 1];
		default:
			return null;
	}
}
// #endregion
