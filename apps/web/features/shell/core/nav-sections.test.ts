import { assertEquals } from "@std/assert";
import { LocalKeys } from "@web/utils/storage-keys.ts";
import {
	linesOf,
	linesProperty,
	NAV_SECTIONS,
	NAV_SECTIONS_PREPAINT_SCRIPT,
	type NavSectionRow,
	openAttribute,
	parseOpenSections,
} from "./nav-sections.ts";
import { test } from "@projective/testing";

const STORED: Array<string | null> = [
	null,
	"",
	"{",
	"null",
	"[]",
	"true",
	'{"projects":5}',
	'{"wallet":2,"projects":3}',
	'{"projects":99,"teams":0,"business":-1}',
	'{"projects":"5","catalogue":null,"unknown":4}',
	'{"catalogue":2.6}',
];

test("nothing stored, or nothing readable, leaves every section closed", () => {
	for (const raw of [null, "", "{", "null", "[]", "true", '{"projects":"5","unknown":4}']) {
		assertEquals(parseOpenSections(raw), {}, String(raw));
	}
});

test("an open section keeps its lines, capped at a full list and Show more", () => {
	assertEquals(parseOpenSections('{"wallet":2,"projects":3}'), { projects: 3, wallet: 2 });
	assertEquals(parseOpenSections('{"projects":99,"teams":0}'), { projects: 6 });
	assertEquals(openAttribute({ wallet: 2, projects: 3 }), "projects wallet");
	assertEquals(openAttribute({}), "");
});

test("the pre-paint restorer draws exactly what the island restores", () => {
	for (const raw of STORED) {
		const dataset: Record<string, string> = {};
		const props: Record<string, string> = {};
		const run = new Function("localStorage", "document", NAV_SECTIONS_PREPAINT_SCRIPT);
		run(
			{ getItem: (key: string) => (key === LocalKeys.SIDEBAR_SECTIONS ? raw : null) },
			{
				documentElement: {
					dataset,
					style: { setProperty: (name: string, value: string) => (props[name] = value) },
				},
			},
		);
		const open = parseOpenSections(raw);
		assertEquals(dataset.navOpen ?? "", openAttribute(open), String(raw));
		assertEquals(
			props,
			Object.fromEntries(
				NAV_SECTIONS.filter((k) => open[k] !== undefined).map((
					k,
				) => [linesProperty(k), String(open[k])]),
			),
			String(raw),
		);
	}
});

test("a section draws its rows and Show more, or one line that says it is empty", () => {
	const rows = Array.from({ length: 5 }, () => ({}) as NavSectionRow);
	assertEquals(linesOf({ rows, more: false }), 5);
	assertEquals(linesOf({ rows, more: true }), 6);
	assertEquals(linesOf({ rows: [], more: false }), 1);
});
