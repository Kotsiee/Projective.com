/**
 * entry-span — where an Event's two ends land when one of them is moved in the event modal's pickers.
 * Pure and dependency-free, so the rule is tested on its own.
 */

// #region Start and end together
/** The least an Event may run for once its two ends have been pushed into each other: five minutes. */
export const MIN_SPAN_MS = 5 * 60_000;

/** An entry's two ends. */
export interface Span {
	start: number;
	end: number;
}

/**
 * Where the two ends land when the START moves to `startMs`.
 *
 * The end is CARRIED, keeping the length: shifting a Monday meeting to Friday should not first ask
 * the host to lengthen it to Friday. Elapsed milliseconds, so a 60-minute call is 60 minutes on both
 * sides of a DST change. A length under {@link MIN_SPAN_MS} (an entry that arrived backwards, empty
 * or shorter) is raised to it, so a start pushed to or past its end always pushes the end at least
 * five minutes ahead of it.
 */
export function spanFromStart(span: Span, startMs: number): Span {
	return { start: startMs, end: startMs + Math.max(span.end - span.start, MIN_SPAN_MS) };
}

/**
 * Where the two ends land when the END moves to `endMs`.
 *
 * Every time stays pickable, the start's own day and earlier included: an end pulled to within
 * {@link MIN_SPAN_MS} of the start, or before it, takes the start with it to five minutes before the
 * new end, rather than the picker refusing the time or the entry going backwards.
 */
export function spanFromEnd(span: Span, endMs: number): Span {
	return endMs - span.start >= MIN_SPAN_MS
		? { start: span.start, end: endMs }
		: { start: endMs - MIN_SPAN_MS, end: endMs };
}
// #endregion
