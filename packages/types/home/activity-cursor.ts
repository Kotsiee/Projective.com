/**
 * `home` activity cursor — the opaque `?before=` of `/home/activity`.
 *
 * The stream merges up to three sources, newest first: the principal's ledger (money), the
 * submissions sent on its projects, and — on a team's or business's home — its membership changes.
 * A page takes the newest events across them, so each source keeps its OWN position: the cursor
 * after the last event of that source the page showed. An event a source read but the page did not
 * show is read again on the next page, so nothing is skipped or repeated however they interleave. A
 * source that has given everything it holds is `end`.
 *
 * The cursor is the caller's to edit, so decoding is total: anything malformed is the first page,
 * and the services that use each position validate it again before it reaches a filter.
 */

// #region Shape
/**
 * A dated source's position: the `(at, id)` of the last event shown — for the submission stream,
 * `at` exactly as the database stored it (microseconds kept), so the next page starts strictly after
 * that row.
 */
export interface StreamPosition {
	at: string;
	id: string;
}

/** The stream's sources. */
export type ActivitySource = "ledger" | "submissions" | "members";

/** Where each source resumes: its cursor, `null` from its start, or `end` once exhausted. */
export interface ActivityCursor {
	/** The ledger's own opaque `k:` keyset cursor. */
	ledger: string | null | "end";
	submissions: StreamPosition | null | "end";
	members: StreamPosition | null | "end";
}

/** The first page: every source from its start. */
export const ACTIVITY_START: ActivityCursor = { ledger: null, submissions: null, members: null };
// #endregion

// #region Codec
function toBase64Url(text: string): string {
	let binary = "";
	for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): string | null {
	try {
		const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
		return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
	} catch {
		return null;
	}
}

/** Whether every source is spent — there is no next page. */
export function isActivityEnd(cursor: ActivityCursor): boolean {
	return cursor.ledger === "end" && cursor.submissions === "end" && cursor.members === "end";
}

/** The `?before=` value for `cursor`, or `null` when nothing is left to read. */
export function encodeActivityCursor(cursor: ActivityCursor): string | null {
	if (isActivityEnd(cursor)) return null;
	const body = { l: cursor.ledger, s: cursor.submissions, m: cursor.members };
	return `a:${toBase64Url(JSON.stringify(body))}`;
}

const MAX_CURSOR = 600;

function positionOf(raw: unknown): StreamPosition | null | "end" {
	if (raw === "end") return "end";
	const p = raw as { at?: unknown; id?: unknown } | null | undefined;
	return p && typeof p === "object" && typeof p.at === "string" && typeof p.id === "string"
		? { at: p.at, id: p.id }
		: null;
}

/** The position a `?before=` names; the first page for anything absent or malformed. */
export function decodeActivityCursor(value: string | null | undefined): ActivityCursor {
	if (!value || value.length > MAX_CURSOR || !value.startsWith("a:")) return ACTIVITY_START;
	const json = fromBase64Url(value.slice(2));
	if (!json) return ACTIVITY_START;
	try {
		const raw = JSON.parse(json) as { l?: unknown; s?: unknown; m?: unknown };
		const ledger = raw.l === "end" || raw.l === null || typeof raw.l === "string" ? raw.l : null;
		return {
			ledger: ledger as ActivityCursor["ledger"],
			submissions: positionOf(raw.s),
			members: positionOf(raw.m),
		};
	} catch {
		return ACTIVITY_START;
	}
}
// #endregion

// #region Merge
/** One event of any source, reduced to what ordering needs. */
export interface MergeableEvent {
	source: ActivitySource;
	/** ISO instant. */
	at: string;
	id: string;
}

/** Newest first; a tie broken by id, descending, as the sources' keysets break it. */
export function compareNewestFirst(a: MergeableEvent, b: MergeableEvent): number {
	const byTime = Date.parse(b.at) - Date.parse(a.at);
	if (byTime !== 0) return byTime;
	return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** One source's page: its events newest first, whether it holds more, and where it started. */
export interface SourcePage<T, P> {
	events: readonly T[];
	more: boolean;
	from: P | null;
}

/**
 * Merge newest-first source pages into one page of `limit`, and the cursor each source resumes from.
 * A source given as `null` is not read (spent, or outside the filter) and reads `end`. `resume`
 * turns the last shown event of a source into that source's cursor.
 */
export function mergeActivity<T extends MergeableEvent>(input: {
	ledger: SourcePage<T, string> | null;
	submissions: SourcePage<T, StreamPosition> | null;
	members?: SourcePage<T, StreamPosition> | null;
	limit: number;
	resumeLedger: (last: T) => string;
	resumeSubmissions: (last: T) => StreamPosition;
	resumeMembers?: (last: T) => StreamPosition;
}): { events: T[]; next: ActivityCursor } {
	// A k-way merge over each source's own order, never a re-sort: the last event shown from a source
	// is always the one its next page must start after.
	const lists: Record<ActivitySource, readonly T[]> = {
		ledger: input.ledger?.events ?? [],
		submissions: input.submissions?.events ?? [],
		members: input.members?.events ?? [],
	};
	const taken: Record<ActivitySource, number> = { ledger: 0, submissions: 0, members: 0 };
	const order: ActivitySource[] = ["ledger", "submissions", "members"];
	const limit = Math.max(1, input.limit);
	const events: T[] = [];
	while (events.length < limit) {
		let pick: ActivitySource | null = null;
		for (const key of order) {
			const head = lists[key][taken[key]];
			if (!head) continue;
			if (pick === null || compareNewestFirst(head, lists[pick][taken[pick]]) < 0) pick = key;
		}
		if (pick === null) break;
		events.push(lists[pick][taken[pick]]);
		taken[pick] += 1;
	}

	const nextOf = <P>(
		key: ActivitySource,
		page: SourcePage<T, P> | null | undefined,
		resume: ((last: T) => P) | undefined,
	): P | null | "end" => {
		if (!page) return "end";
		const shown = taken[key];
		if (shown === page.events.length && !page.more) return "end";
		const last = page.events[shown - 1];
		return last && resume ? resume(last) : page.from;
	};
	return {
		events,
		next: {
			ledger: nextOf("ledger", input.ledger, input.resumeLedger),
			submissions: nextOf("submissions", input.submissions, input.resumeSubmissions),
			members: nextOf("members", input.members, input.resumeMembers),
		},
	};
}

/**
 * A page of an in-memory source already held whole (newest first): the events strictly after
 * `from` in its own order, `limit` of them, and whether any are left.
 */
export function pageInMemory<T extends MergeableEvent>(
	all: readonly T[],
	from: StreamPosition | null,
	limit: number,
): { events: T[]; more: boolean } {
	const start = from
		? all.findIndex((e) =>
			compareNewestFirst(e, { source: e.source, at: from.at, id: from.id }) > 0
		)
		: 0;
	const rest = start < 0 ? [] : all.slice(start);
	return { events: rest.slice(0, limit), more: rest.length > limit };
}
// #endregion
