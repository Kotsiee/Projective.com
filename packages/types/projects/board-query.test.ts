import { assertEquals } from "@std/assert";
import {
	BOARD_SEARCH_MAX,
	BoardQuerySchema,
	boardQuerySearch,
	EMPTY_BOARD_QUERY,
	parseBoardQuery,
} from "./board.ts";

/**
 * The board's address (Decision #338, ruling P7; audit D13): `?view=&group=&q=&sort=&dir=` on
 * `/board` and the stage Tasks board. Every value is dropped or normalised rather than thrown, and the
 * parse says so through `corrected`, which is what the route answers its `303` on.
 */

const parse = (search: string, scope: "project" | "channel" = "project") =>
	parseBoardQuery(new URLSearchParams(search), scope);

// #region Canonical addresses pass untouched
Deno.test("a bare board and every canonical value parse uncorrected", () => {
	assertEquals(parse(""), { value: EMPTY_BOARD_QUERY, corrected: false });
	assertEquals(parse("view=list&group=statuses&q=logo&sort=title&dir=desc"), {
		value: { view: "list", group: "statuses", q: "logo", sort: "title", dir: "desc" },
		corrected: false,
	});
});

Deno.test("an explicit default is canonical, not corrected", () => {
	assertEquals(parse("view=kanban&group=stages&sort=priority&dir=asc"), {
		value: { view: "kanban", group: "stages", q: null, sort: "priority", dir: "asc" },
		corrected: false,
	});
});

Deno.test("params the board does not name are neither read nor judged", () => {
	assertEquals(parse("tkv=tkt-abcdefgh23&notice=x"), {
		value: EMPTY_BOARD_QUERY,
		corrected: false,
	});
});
// #endregion

// #region Corrected cases
Deno.test("an unknown view, group or sort is dropped and corrected", () => {
	for (const search of ["view=grid", "group=teams", "sort=manual", "sort=due"]) {
		const { value, corrected } = parse(search);
		assertEquals(corrected, true, search);
		assertEquals(value, EMPTY_BOARD_QUERY, search);
	}
});

Deno.test("a mis-spelled value is normalised and corrected", () => {
	assertEquals(parse("view=List&sort=%20Title%20&dir=DESC"), {
		value: { view: "list", group: null, q: null, sort: "title", dir: "desc" },
		corrected: true,
	});
});

Deno.test("a padded, empty or overlong search is trimmed, dropped or cut, and corrected", () => {
	assertEquals(parse("q=%20logo%20").value.q, "logo");
	assertEquals(parse("q=%20logo%20").corrected, true);
	assertEquals(parse("q=").value.q, null);
	assertEquals(parse("q=").corrected, true);
	const long = parse(`q=${"a".repeat(BOARD_SEARCH_MAX + 5)}`);
	assertEquals(long.value.q?.length, BOARD_SEARCH_MAX);
	assertEquals(long.corrected, true);
});

Deno.test("a direction with no sort, or an unknown direction, is dropped and corrected", () => {
	assertEquals(parse("dir=desc"), { value: EMPTY_BOARD_QUERY, corrected: true });
	assertEquals(parse("sort=title&dir=sideways"), {
		value: { ...EMPTY_BOARD_QUERY, sort: "title" },
		corrected: true,
	});
});

Deno.test("a group on a stage board is dropped and corrected: its columns are the statuses", () => {
	assertEquals(parse("group=statuses", "channel"), { value: EMPTY_BOARD_QUERY, corrected: true });
	assertEquals(parse("view=list", "channel"), {
		value: { ...EMPTY_BOARD_QUERY, view: "list" },
		corrected: false,
	});
});

Deno.test("only the first of a repeated param is read", () => {
	assertEquals(parse("view=list&view=kanban"), {
		value: { ...EMPTY_BOARD_QUERY, view: "list" },
		corrected: false,
	});
});

Deno.test("the schema itself never throws on any string", () => {
	for (const raw of [{}, { view: "" }, { q: " " }, { sort: "TITLE", dir: "" }]) {
		BoardQuerySchema.parse(raw);
	}
});
// #endregion

// #region The canonical query string
Deno.test("the canonical search is in a fixed order, drops absent fields and keeps unnamed params", () => {
	const base = new URLSearchParams("tkv=tkt-abcdefgh23&view=grid&notice=x");
	assertEquals(
		boardQuerySearch({ view: "list", group: null, q: "a b", sort: "title", dir: "desc" }, base),
		"view=list&q=a+b&sort=title&dir=desc&tkv=tkt-abcdefgh23&notice=x",
	);
	assertEquals(boardQuerySearch(EMPTY_BOARD_QUERY), "");
	assertEquals(boardQuerySearch({ ...EMPTY_BOARD_QUERY, dir: "desc" }), "");
});

Deno.test("a corrected address re-parses as canonical", () => {
	for (const search of ["view=List&q=%20x%20&dir=desc", "group=statuses&sort=Title&dir=DESC"]) {
		const once = parse(search);
		const again = parse(boardQuerySearch(once.value));
		assertEquals(again, { value: once.value, corrected: false }, search);
	}
});
// #endregion
