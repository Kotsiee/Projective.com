/**
 * The keyboard model of a segmented group — `SelectButton`'s radiogroup, after the WAI-ARIA radio
 * group pattern. One segment holds the group's only tab stop, so Tab leaves the group; inside it the
 * arrows step (Right/Down forward, Left/Up back), wrapping and stepping over disabled segments, and
 * Home and End jump to the first and last enabled one. Framework-free so the model is testable.
 */

// #region Model
/**
 * The segment a key moves to from segment `from`, or `undefined` when the key is not the group's
 * (Tab, Enter, Space, letters) or no segment is enabled. `enabled[i]` says whether segment `i` can
 * take the cursor.
 */
export function segmentKey(
	key: string,
	from: number,
	enabled: readonly boolean[],
): number | undefined {
	switch (key) {
		case "ArrowRight":
		case "ArrowDown":
			return stepFrom(from, 1, enabled);
		case "ArrowLeft":
		case "ArrowUp":
			return stepFrom(from, -1, enabled);
		case "Home":
			return stepFrom(-1, 1, enabled);
		case "End":
			return stepFrom(enabled.length, -1, enabled);
		default:
			return undefined;
	}
}

/** The next enabled segment from `from` in direction `delta`, wrapping; `undefined` when none is. */
function stepFrom(from: number, delta: 1 | -1, enabled: readonly boolean[]): number | undefined {
	const n = enabled.length;
	if (n === 0) return undefined;
	let i = from;
	for (let s = 0; s < n; s++) {
		i = (((i + delta) % n) + n) % n;
		if (enabled[i]) return i;
	}
	return undefined;
}
// #endregion
