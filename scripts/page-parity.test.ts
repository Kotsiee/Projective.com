import { assert, assertEquals, assertNotEquals, assertThrows } from "@std/assert";
import { test } from "@projective/testing";
import { buildRouteTable } from "@features/http/core/route-table.ts";
import { stringify } from "@projective/render/serialize";
import {
	bootedIslands,
	canonicalProps,
	diffHunks,
	faults,
	linkedFiles,
	linksIn,
	matches,
	normaliseHtml,
	parseFlags,
	renumberIds,
	staticImports,
} from "./page-parity.ts";

// #region Flags

test("page-parity: flags default to both personas, two in flight and the two parity ports", () => {
	const flags = parseFlags([]);
	assertEquals(flags.personas, ["noor", "marisdelacroix"]);
	assertEquals(flags.concurrency, 2);
	assertEquals(flags.ports, { base: 13911, head: 13912 });
	assertEquals([flags.saveBase, flags.skipBuild, flags.jsGate], [false, false, false]);
	assertEquals(parseFlags(["--save-base"]).saveBase, true);
	assertEquals(parseFlags(["--js-gate"]).jsGate, true);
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
	assertThrows(() => parseFlags(["--save-base", "--skip-build"]), Error, "--save-base builds");
});

test("page-parity: a running server is asked as head, alone or against another", () => {
	const local = parseFlags(["--url", "http://127.0.0.1:3000"]);
	assertEquals([local.url?.port, local.against], ["3000", null]);
	assertEquals(local.personas, ["noor", "marisdelacroix"]);
	assertThrows(() => parseFlags(["--against", "http://127.0.0.1:1"]), Error, "needs --url");
	assertThrows(
		() => parseFlags(["--url", "http://127.0.0.1:1", "--save-base"]),
		Error,
		"--save-base or --skip-build",
	);
});

test("page-parity: a hosted origin is asked as a guest, or with a saved session of its own", () => {
	const hosted = ["--url", "https://staging.example"];
	assertEquals(parseFlags(hosted).personas, []);
	assertThrows(() => parseFlags([...hosted, "--as", "noor"]), Error, "use --session");
	assertEquals(parseFlags([...hosted, "--session", "state.json"]).session, "state.json");
	assertThrows(() => parseFlags(["--session", "state.json"]), Error, "goes with --url alone");
	assertThrows(
		() => parseFlags([...hosted, "--against", "https://b.example", "--session", "state.json"]),
		Error,
		"goes with --url alone",
	);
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

const TOOLTIP = "js:../../packages/ui/feedback/islands/Tooltip.tsx";
const BASE_ASSETS = new Map([
	["/assets/site-AbCdEf12.css", "css:0a1b2c3d4e5f"],
	["/assets/island__Tooltip-AbCdEf12.js", TOOLTIP],
]);
const HEAD_ASSETS = new Map([
	["/assets/site-ZyXwVu98.css", "css:0a1b2c3d4e5f"],
	["/assets/island__Tooltip-ZyXwVu98.js", TOOLTIP],
]);

/** One page as a build writes it: its own hashes, nonce and `useId` counter. */
function page(hash: string, nonce: string, id: number): string {
	const props = JSON.stringify(stringify([{ props: { id: `select-button-${id}`, n: undefined } }]));
	return `<!DOCTYPE html><html><head><link rel="stylesheet" href="/assets/site-${hash}.css"/></head><body>` +
		`<div data-frsh-key="row" class="c"><a href="/pricing" class="nav">Pricing</a>` +
		`<!--pj:island:Tip:0:--><button aria-busy="true" aria-hidden="false" class="x">Don't</button>` +
		`<!--/pj:island--><input id="select-button-${id}" value/><label for="select-button-${id}">L</label><br/></div>` +
		`<script type="module" nonce="${nonce}">import { boot } from "/assets/client-entry-${hash}.js";` +
		`import { default as i0 } from "/assets/island__Tooltip-${hash}.js";boot({"Tip":i0},${props});</script>` +
		`</body></html>`;
}

const BASE_PAGE = page("AbCdEf12", "abc", 473);
const HEAD_PAGE = page("ZyXwVu98", "def", 240);

test("page-parity: both builds' boot scripts name the same island by its module and export", () => {
	const base = bootedIslands(BASE_PAGE, BASE_ASSETS);
	const head = bootedIslands(HEAD_PAGE, HEAD_ASSETS);
	assertEquals(base.islands.map((i) => i.canon), [`${TOOLTIP}#default`]);
	assertEquals(head.islands.map((i) => i.canon), base.islands.map((i) => i.canon));
	assertEquals(base.boot, "/assets/client-entry-AbCdEf12.js");
});

test("page-parity: one page from two builds normalises to the same lines", () => {
	const base = normaliseHtml(BASE_PAGE, BASE_ASSETS);
	assertEquals(base, normaliseHtml(HEAD_PAGE, HEAD_ASSETS));
	assert(base.includes(`<input id="select-button-#1" value>`), base);
	assert(base.includes(`<!--pj:island:${TOOLTIP}#default:0:-->`), base);
	assert(base.includes(`<div data-frsh-key="row" class="c">`), base);
});

test("page-parity: what HTML parses the same compares equal", () => {
	assertEquals(
		normaliseHtml(`<INPUT tabIndex="0" value=""><p>Don&#39;t</p><br>`),
		normaliseHtml(`<input tabindex="0" value/><p>Don't</p><br/>`),
	);
});

test("page-parity: a real difference survives normalisation", () => {
	const base = normaliseHtml(BASE_PAGE, BASE_ASSETS);
	const changes: [string, string][] = [
		[`class="x"`, `class="y"`],
		[` aria-hidden="false"`, ""],
		[`aria-busy="true"`, "aria-busy"],
		[` data-frsh-key="row"`, ""],
		["<!--pj:island:Tip:0:-->", "<!--pj:island:Tip:0:k-->"],
	];
	for (const [from, to] of changes) {
		assertNotEquals(base, normaliseHtml(HEAD_PAGE.replace(from, to), HEAD_ASSETS), from);
	}
	const moved = HEAD_PAGE.replace("<br/>", "").replace(`class="c">`, `class="c"><br/>`);
	assertNotEquals(base, normaliseHtml(moved, HEAD_ASSETS));
	const partial = `<main><!--pj:partial:wallet-body--><p>x</p><!--/pj:partial--></main>`;
	assertNotEquals(normaliseHtml(partial), normaliseHtml(`<main><p>x</p></main>`));
});

const PROPS = JSON.stringify(stringify([{ props: { id: "select-button-240", n: undefined } }]));

test("page-parity: boot payloads are compared as the props the islands receive", () => {
	assertEquals(canonicalProps(PROPS), `[{"id":"select-button-240","n":@undefined}]`);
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

// #region One server alone

test("page-parity: a server asked alone fails on an error, a cut document or islands with no boot", () => {
	const html = new Map([["content-type", "text/html; charset=utf-8"]]);
	const of = (status: number, body: string, headers = html) =>
		faults({ status, headers, html: body });
	assertEquals(of(200, BASE_PAGE), []);
	assertEquals(of(404, "<!DOCTYPE html><html><body>none</body></html>\n"), []);
	assertEquals(of(503, BASE_PAGE), ["status 503"]);
	assertEquals(of(200, BASE_PAGE.slice(0, 400)), [
		"the document is cut short",
		"islands and no boot script",
	]);
	assertEquals(of(302, "", new Map([["location", "/login"]])), []);
});

test("page-parity: a page's linked files and a module's static imports are read from the text", () => {
	assertEquals(
		linkedFiles(
			`<link rel="stylesheet" href="/assets/a.css?v=1"/><link rel="modulepreload" href="/assets/b.js">` +
				`<link rel="icon" href="/assets/c.svg"><link rel="stylesheet" href="https://x.example/d.css">`,
		),
		["/assets/a.css", "/assets/b.js"],
	);
	assertEquals(
		staticImports(
			`import{a}from"./b.js";import"../c.js";const d=()=>import("./lazy.js");`,
			"/assets/a.js",
		),
		["/assets/b.js", "/c.js"],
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
