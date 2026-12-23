/**
 * line-list-model — what every key, blur and drop does to a {@link LineListEditor}'s lines, with no DOM.
 *
 * A line is addressed by its id, never by its position: a blank line removes itself when the reader
 * leaves it, so a position read a moment ago can already name the line below.
 */

// #region Types
/** One line of the list. */
export interface LineListItem {
	/** Stable for the line's whole life, so a rename or a move addresses the line itself. */
	id: string;
	text: string;
}

/** Where focus goes after a change: a line's own input, or the "add" input under the list. */
export type LineListFocus = { line: string } | "composer";

/** What a key did: the next lines, and the input to be in. */
export interface LineListStep {
	lines: LineListItem[];
	focus: LineListFocus;
}
// #endregion

// #region Edits
/** Whether a line holds nothing worth saving. */
export function isBlankLine(line: LineListItem): boolean {
	return line.text.trim() === "";
}

/** `lines` with `text` added at the end, or the same list when the text is blank or the list is full. */
export function appendLine(
	lines: readonly LineListItem[],
	text: string,
	id: string,
	max = Infinity,
): LineListItem[] {
	const clean = text.trim();
	if (clean === "" || lines.length >= max) return lines as LineListItem[];
	return [...lines, { id, text: clean }];
}

/** `lines` with one line's text replaced. */
export function renameLine(
	lines: readonly LineListItem[],
	id: string,
	text: string,
): LineListItem[] {
	return lines.map((line) => (line.id === id ? { ...line, text } : line));
}

/** `lines` without one line. */
export function removeLine(lines: readonly LineListItem[], id: string): LineListItem[] {
	return lines.filter((line) => line.id !== id);
}

/** `lines` without one line if it is blank, else the same list. Leaving a line runs this. */
export function pruneLine(lines: readonly LineListItem[], id: string): LineListItem[] {
	const line = lines.find((l) => l.id === id);
	return line && isBlankLine(line) ? removeLine(lines, id) : lines as LineListItem[];
}

/** `lines` with the line `from` moved to where the line `to` stands. An unknown id moves nothing. */
export function moveLine(lines: readonly LineListItem[], from: string, to: string): LineListItem[] {
	const start = lines.findIndex((l) => l.id === from);
	const end = lines.findIndex((l) => l.id === to);
	if (start < 0 || end < 0 || start === end) return lines as LineListItem[];
	const next = [...lines];
	const [line] = next.splice(start, 1);
	next.splice(end, 0, line);
	return next;
}
// #endregion

// #region Keys
/**
 * What a key pressed in line `id` does, or `null` when the input keeps the key.
 *
 * Enter carries on writing from where the reader is: a line below this one, or the "add" input after
 * the last line, after a blank one, or when the list is full. Backspace in an empty line removes it
 * and steps back.
 */
export function lineListKey(
	lines: readonly LineListItem[],
	id: string,
	key: string,
	newId: () => string,
	max = Infinity,
): LineListStep | null {
	const index = lines.findIndex((l) => l.id === id);
	if (index < 0) return null;
	const line = lines[index];

	if (key === "Enter") {
		if (isBlankLine(line)) return { lines: removeLine(lines, id), focus: "composer" };
		if (index === lines.length - 1 || lines.length >= max) {
			return { lines: lines as LineListItem[], focus: "composer" };
		}
		const added = newId();
		return {
			lines: [...lines.slice(0, index + 1), { id: added, text: "" }, ...lines.slice(index + 1)],
			focus: { line: added },
		};
	}

	if (key === "Backspace" && line.text === "") {
		const neighbour = lines[index - 1] ?? lines[index + 1];
		return {
			lines: removeLine(lines, id),
			focus: neighbour ? { line: neighbour.id } : "composer",
		};
	}

	return null;
}
// #endregion

// #region Plain strings
/**
 * `texts` as lines, keeping the ids `previous` gave them.
 *
 * For a caller whose stored shape is a bare list of strings. Positions keep their ids, so an edit made
 * outside the list (an undo, a reload) re-renders the lines it changed and moves none of them.
 */
export function keyLines(
	previous: readonly LineListItem[],
	texts: readonly string[],
	newId: () => string,
): LineListItem[] {
	if (previous.length === texts.length && previous.every((l, i) => l.text === texts[i])) {
		return previous as LineListItem[];
	}
	return texts.map((text, i) => ({ id: previous[i]?.id ?? newId(), text }));
}
// #endregion
