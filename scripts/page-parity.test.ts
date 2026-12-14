import { assert, assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import { test } from "@projective/testing";
import { buildRouteTable } from "@features/http/core/route-table.ts";
import { stringify } from "@projective/render/serialize";
import {
	bootedIslands,
	canonicalProps,
	diffHunks,
	knownDeltas,
	linksIn,
	matches,
	normaliseHtml,
	parseFlags,
	renumberIds,
	unstamp,
} from "./page-parity.ts";

// #region Flags

test("page-parity: flags default to both personas, two in flight and the two parity ports", () => {
	const flags = parseFlags([]);
	assertEquals(flags.personas, ["noor", "marisdelacroix"]);
	assertEquals(flags.concurrency, 2);
	assertEquals(flags.ports, { fresh: 13911, own: 13912 });
	assertEquals(parseFlags(["--guest-only", "--as", "juno"]).personas, []);
	assertEquals(parseFlags(["--as", "juno", "--route", "explore"]).routes, ["explore"]);
});

test("page-parity: a bad flag is refused", () => {
	assertThrows(() => parseFlags(["--nope"]), Error, "unknown flag");
	assertThrows(() => parseFlags(["--ports", "13911,13911"]), Error, "two different ports");
	assertThrows(() => parseFlags(["--ports", "80,13912"]), Error, "1024 to 65535");
	assertThrows(() => parseFlags(["--concurrency", "0"]), Error, "positive integer");
	assertThrows(() => parseFlags(["--as", "Not A Handle"]), Error, "seed handle");
	assertThrows(() => parseFlags(["--route"]), Error, "needs a value");
});

// #endregion

// #region Routes

test("page-parity: a route matches its own paths, segment by segment", () => {
	const noop = () => Promise.resolve({});
	const { routes } = buildRouteTable({
		root: "/routes",
		scope: "",
		routes: {
			"/routes/(public)/pricing.tsx": noop,
			"/routes/[handle]/index.tsx": noop,
			"/routes/(public)/help/[...slug].tsx": noop,
		},
		middlewares: {},
	});
	const byId = (id: string) => routes.find((r) => r.id === id)!;
	assert(matches(byId("/(public)/pricing"), "/pricing"));
	assert(!matches(byId("/(public)/pricing"), "/pricing/annual"));
	assert(matches(byId("/[handle]/index"), "/@marisdelacroix"));
	assert(!matches(byId("/[handle]/index"), "/"));
	assert(matches(byId("/(public)/help/[...slug]"), "/help/a/b"));
	assert(!matches(byId("/(public)/help/[...slug]"), "/help"));
});

test("page-parity: only same-site page links are followed", () => {
	const html = `<a href="/explore?q=x"></a><a href="/@noor/"></a><a href="/api/me"></a>` +
		`<a href="/assets/a.css"></a><a href="//cdn.example/x"></a><a href="#top"></a><a href="/logo.svg"></a><a href="/@vite/client"></a>`;
	assertEquals(linksIn(html).sort(), ["/@noor", "/explore"]);
});

// #endregion

// #region Normalisation

const FRESH_ASSETS = new Map([
	["/assets/site-AbCdEf12.css", "css:0a1b2c3d4e5f"],
	[
		"/assets/fresh-island__Tooltip_3-AbCdEf12.js",
		"js:../../packages/ui/feedback/islands/Tooltip.tsx",
	],
]);
const OWN_ASSETS = new Map([
	["/assets/site-ZyXwVu98.css", "css:0a1b2c3d4e5f"],
	["/assets/island__Tooltip-ZyXwVu98.js", "js:../../packages/ui/feedback/islands/Tooltip.tsx"],
]);

/** Each side's boot payload: Fresh's entries carry a `slots` list, own's only `props`. */
const FRESH_PROPS = JSON.stringify(
	stringify([{ slots: [], props: { id: "select-button-473", n: undefined } }]),
);
const OWN_PROPS = JSON.stringify(stringify([{ props: { id: "select-button-240", n: undefined } }]));

/** The same page as Fresh 2.3.3 writes it: precompiled booleans, its key range, its stamping. */
const FRESH_PAGE =
	`<!DOCTYPE html><html><head><link rel="stylesheet" href="/assets/site-AbCdEf12.css"></head><body>` +
	`<!--frsh:key:a_b--><div data-frsh-key="row" class="c">` +
	`<a href="/pricing" class="nav" data-current="true" aria-current="page">Pricing</a>` +
	`<!--frsh:island:Tip:0:--><button aria-busy data-on class="x">Don&#39;t</button><!--/frsh:island-->` +
	`<input id="select-button-473" value=""><label for="select-button-473">L</label><br></div><!--/frsh:key-->` +
	`<script type="module" nonce="abc">import { boot } from "/assets/fresh-runtime-AbCdEf12.js";` +
	`import Tip from "/assets/fresh-island__Tooltip_3-AbCdEf12.js";boot({Tip},${FRESH_PROPS});</script>` +
	`</body></html>`;

/** The same page as own writes it on the automatic runtime. */
const OWN_PAGE =
	`<!DOCTYPE html><html><head><link rel="stylesheet" href="/assets/site-ZyXwVu98.css"/></head><body>` +
	`<div class="c"><a href="/pricing" class="nav">Pricing</a>` +
	`<!--pj:island:Tip:0:--><button aria-busy data-on="true" aria-hidden="false" class="x">Don't</button>` +
	`<!--/pj:island--><input id="select-button-240" value/><label for="select-button-240">L</label><br/></div>` +
	`<script type="module" nonce="def">import { boot } from "/assets/client-entry-ZyXwVu98.js";` +
	`import { default as i0 } from "/assets/island__Tooltip-ZyXwVu98.js";boot({"Tip":i0},${OWN_PROPS});</script>` +
	`</body></html>`;

test("page-parity: both boot scripts name the same island by its module and export", () => {
	const fresh = bootedIslands(FRESH_PAGE, FRESH_ASSETS);
	const own = bootedIslands(OWN_PAGE, OWN_ASSETS);
	assertEquals(fresh.islands.map((i) => i.canon), [
		"js:../../packages/ui/feedback/islands/Tooltip.tsx#default",
	]);
	assertEquals(own.islands.map((i) => i.canon), fresh.islands.map((i) => i.canon));
	assertEquals(fresh.boot, "/assets/fresh-runtime-AbCdEf12.js");
	assertEquals(own.boot, "/assets/client-entry-ZyXwVu98.js");
});

test("page-parity: Fresh's stamping comes off its anchors and is kept for the audit", () => {
	const { html, stamped } = unstamp(FRESH_PAGE);
	assertEquals(stamped, [{ href: "/pricing", class: "nav", current: "page" }]);
	assert(html.includes(`<a href="/pricing" class="nav">`));
	const ancestor = unstamp(
		`<a class="o" aria-current="true" data-ancestor="true" href="/pricing?plane=individual">x</a>`,
	);
	assertEquals(ancestor.stamped, [{
		href: "/pricing?plane=individual",
		class: "o",
		current: "true",
	}]);
	assertEquals(ancestor.html, `<a class="o" href="/pricing?plane=individual">x</a>`);
	const source =
		`<li data-current="true" aria-current="true">x</li><a href="/x" aria-current="page">y</a>`;
	assertEquals(unstamp(source), { html: source, stamped: [] });
});

test("page-parity: the two renderers' writing of one page normalises to the same lines", () => {
	const fresh = normaliseHtml(unstamp(FRESH_PAGE).html, FRESH_ASSETS);
	const own = normaliseHtml(OWN_PAGE, OWN_ASSETS);
	assertEquals(fresh, own);
	assert(!fresh.includes("frsh"), fresh);
	assert(fresh.includes(`<input id="select-button-#1" value>`), fresh);
	assert(
		fresh.includes(`<!--island:js:../../packages/ui/feedback/islands/Tooltip.tsx#default:0:-->`),
		fresh,
	);
});

test("page-parity: a partial range compares in one form, and a missing one survives", () => {
	const fresh = normaliseHtml(
		`<main><!--frsh:partial:wallet-body:0:--><p>x</p><!--/frsh:partial--></main>`,
	);
	const own = normaliseHtml(`<main><!--pj:partial:wallet-body--><p>x</p><!--/pj:partial--></main>`);
	assertEquals(fresh, own);
	assert(own.includes("<!--partial:wallet-body-->"), own);
	assertNotEquals(fresh, normaliseHtml(`<main><p>x</p></main>`));
});

test("page-parity: a real difference survives normalisation", () => {
	const own = OWN_PAGE.replace(`class="x"`, `class="y"`);
	assertNotEquals(
		normaliseHtml(unstamp(FRESH_PAGE).html, FRESH_ASSETS),
		normaliseHtml(own, OWN_ASSETS),
	);
	const moved = OWN_PAGE.replace(`<br/>`, "").replace(`<div class="c">`, `<div class="c"><br/>`);
	assertNotEquals(
		normaliseHtml(unstamp(FRESH_PAGE).html, FRESH_ASSETS),
		normaliseHtml(moved, OWN_ASSETS),
	);
});

test("page-parity: boot payloads are compared as the props the islands receive", () => {
	assertEquals(canonicalProps(FRESH_PROPS).replace("473", "240"), canonicalProps(OWN_PROPS));
	assertEquals(canonicalProps(OWN_PROPS), `[{"id":"select-button-240","n":@undefined}]`);
	const typed = JSON.stringify(
		stringify([{ props: { at: new Date(0), tags: new Set([1n]), big: -0 } }]),
	);
	assertEquals(
		canonicalProps(typed),
		`[{"at":@date(1970-01-01T00:00:00.000Z),"tags":@set[@1n],"big":@-0}]`,
	);
	assertEquals(canonicalProps(null), "");
	assertEquals(canonicalProps('"not a payload"'), '"not a payload"');
});

test("page-parity: a delta no ruling covers is named, never passed as equal", () => {
	const fresh = normaliseHtml(
		`<body><img src="/a.png" alt><input placeholder="" value=""><button aria-pressed>x</button></body>`,
	).split("\n");
	const own = normaliseHtml(
		`<body><img src="/a.png?__frsh_c=0123abcd" alt/><input spellcheck="false" placeholder=" " value/><button aria-pressed="true">x</button></body>`,
	).split("\n");
	assertNotEquals(fresh, own);
	assertEquals(knownDeltas(fresh, own)?.sort(), [
		"aria-true",
		"blank-string",
		"false-attribute",
		"image-pinning",
	]);
	assertEquals(
		knownDeltas([`<link rel="alternate" href="/rss.xml">`], [
			`<link rel="alternate" href="/rss.xml" data-key="/rss.xml">`,
		]),
		["head-data-key"],
	);
	assertEquals(knownDeltas([`<svg style aria-hidden>`], [`<svg aria-hidden>`]), ["empty-style"]);
	assertEquals(knownDeltas([`<span aria-hidden>`], [`<span data-done="false" aria-hidden>`]), [
		"false-attribute",
	]);
	assertEquals(knownDeltas([`<p class="a">`], [`<p class="b">`]), null);
	assertEquals(knownDeltas([`<p>`], [`<p>`, `<p>`]), null);
});

test("page-parity: counter ids are numbered in document order, in references too", () => {
	assertEquals(
		renumberIds(
			`<i id="tip-9"></i><b id="ui-field-12-label" aria-describedby="tip-9 ui-field-12-hint"></b>`,
		),
		`<i id="tip-#1"></i><b id="ui-field-#2-label" aria-describedby="tip-#1 ui-field-#2-hint"></b>`,
	);
	assertEquals(
		renumberIds(`<i id="tip-9"></i><i id="tip-90"></i>`),
		`<i id="tip-#1"></i><i id="tip-#2"></i>`,
	);
	assertEquals(renumberIds(`<i id="plain"></i>`), `<i id="plain"></i>`);
	assertEquals(
		renumberIds(`<button aria-controls="action-menu-17311-menu"></button><i id="tip-4"></i>`),
		`<button aria-controls="action-menu-#1-menu"></button><i id="tip-#2"></i>`,
	);
});

// #endregion

// #region Diff

test("page-parity: hunks are the runs of lines that differ, in order", () => {
	assertEquals(diffHunks([], []), []);
	assertEquals(diffHunks(["a", "b"], ["a", "b"]), []);
	assertEquals(diffHunks(["a", "b", "c"], ["a", "x", "c"]), [{ a: 1, aEnd: 2, b: 1, bEnd: 2 }]);
	assertEquals(diffHunks(["a", "c"], ["a", "b", "c"]), [{ a: 1, aEnd: 1, b: 1, bEnd: 2 }]);
	assertEquals(diffHunks(["a"], []), [{ a: 0, aEnd: 1, b: 0, bEnd: 0 }]);
	assertEquals(diffHunks(["a", "b", "c", "d"], ["a", "x", "c", "y"]), [
		{ a: 1, aEnd: 2, b: 1, bEnd: 2 },
		{ a: 3, aEnd: 4, b: 3, bEnd: 4 },
	]);
	assert(
		diffHunks(["a", "b", "c"], ["b", "a", "c"]).length > 0,
		"a line that moved is a difference",
	);
});

// #endregion
