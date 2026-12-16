import { assert, assertEquals, assertThrows } from "@std/assert";
import { test } from "@projective/testing";
import {
	type IslandSnapshot,
	judge,
	mismatches,
	parseFlags,
	partialNames,
} from "./hydration-walk.ts";

// #region Flags

test("hydration-walk: --url is required and the default walk is ten routes, five signed in", () => {
	assertThrows(() => parseFlags([]), Error, "--url is required");
	const flags = parseFlags(["--url", "http://127.0.0.1:13912"]);
	assertEquals(flags.guest.length + flags.signedIn.length, 10);
	assertEquals(flags.signedIn.length, 5);
	assertEquals(flags.persona, "marisdelacroix");
	assertEquals(flags.against, null);
	assertEquals(flags.hydrateGate, false);
	assertEquals(parseFlags(["--url", "http://127.0.0.1:13912", "--hydrate-gate"]).hydrateGate, true);
});

test("hydration-walk: a named route replaces the default ten, and a bad flag is refused", () => {
	const flags = parseFlags(["--url", "http://parity.localhost:13912", "--route", "/explore"]);
	assertEquals(flags.guest, ["/explore"]);
	assertEquals(flags.signedIn, []);
	assertThrows(() => parseFlags(["--url", "http://example.com"]), Error, "local http server");
	assertThrows(
		() => parseFlags(["--url", "http://127.0.0.1:1", "--route", "explore"]),
		Error,
		"path from /",
	);
	assertThrows(
		() => parseFlags(["--url", "http://127.0.0.1:1", "--as", "../x"]),
		Error,
		"seed handle",
	);
	assertThrows(() => parseFlags(["--url", "http://127.0.0.1:1", "--nope"]), Error, "unknown flag");
});

test("hydration-walk: a hosted origin is walked as a guest, or with a saved session", () => {
	const hosted = ["--url", "https://staging.example"];
	const guest = parseFlags(hosted);
	assert(guest.guest.length > 0);
	assertEquals([guest.signedIn, guest.partials], [[], []]);
	assertThrows(() => parseFlags([...hosted, "--as", "noor"]), Error, "no seed persona");
	assertThrows(() => parseFlags([...hosted, "--signed-in", "/home"]), Error, "no seed persona");
	assertThrows(() => parseFlags([...hosted, "--partial", "/home"]), Error, "no seed persona");
	const session = ["--session", "state.json"];
	assertEquals(parseFlags([...hosted, ...session, "--signed-in", "/home"]).signedIn, ["/home"]);
	assertThrows(
		() => parseFlags([...hosted, ...session, "--against", "http://127.0.0.1:1"]),
		Error,
		"neither --as nor --against",
	);
});

test("hydration-walk: the local walk swaps partials too, and --partial names its own start", () => {
	assert(parseFlags(["--url", "http://127.0.0.1:1"]).partials.length > 0);
	const own = parseFlags(["--url", "http://127.0.0.1:1", "--partial", "/wallet"]);
	assertEquals(own.partials, [{ path: "/wallet", names: [] }]);
	assertEquals([own.guest, own.signedIn], [[], []]);
});

test("hydration-walk: a page's partials are read from its markers, each once", () => {
	assertEquals(
		partialNames(
			"<!--pj:partial:wallet-body--><p>x</p><!--/pj:partial--><!--pj:partial:rail--><!--/pj:partial-->",
		),
		["wallet-body", "rail"],
	);
	assertEquals(partialNames("<main></main>"), []);
});

// #endregion

// #region Mismatches

test("hydration-walk: a difference only in an id's number is an id mismatch, anything else a dom one", () => {
	const ids = mismatches(
		"Search #0",
		`<div><input id="autocomplete-1281" aria-controls="autocomplete-1281-list"></div>`,
		`<div><input id="autocomplete-3" aria-controls="autocomplete-3-list"></div>`,
	);
	assertEquals(ids.map((m) => m.kind), ["id"]);
	assert(ids[0].hydrate.includes("autocomplete-1281"));
	const dom = mismatches(
		"Card #1",
		`<p class="a">One</p><p>Two</p>`,
		`<p class="b">One</p><p>Two</p>`,
	);
	assertEquals(dom.map((m) => m.kind), ["dom"]);
	assertEquals(mismatches("Same #2", `<p>x</p>`, `<p>x</p>`), []);
});

// #endregion

// #region Judging

const island = (
	name: string,
	html: string,
	listeners: Record<string, number> = { click: 1 },
): IslandSnapshot => ({
	name,
	html,
	listeners,
});

const snapshot = (islands: IslandSnapshot[], errors: string[] = [], mounted = islands.length) => ({
	islands,
	boot: { islands: islands.length, mounted },
	bodyListeners: { click: islands.length },
	errors,
});

test("hydration-walk: equal mounts, the other build's listeners and no new console error pass", () => {
	const page = snapshot([island("Nav", "<nav>a</nav>")]);
	const against = snapshot([island("Nav", "<nav>a</nav>")], ["Failed to load resource: 404"]);
	const result = judge(
		"/",
		"guest",
		{ ...page, errors: ["Failed to load resource: 404"] },
		page,
		against,
	);
	assertEquals(result.failures, []);
	assertEquals(result.mismatches, []);
});

test("hydration-walk: an unmounted island, a lost listener and a new console error each fail", () => {
	const served = snapshot([island("Nav", "<nav>a</nav>", {})], ["TypeError: x is undefined"], 0);
	const against = snapshot([island("Nav", "<nav>a</nav>")]);
	const result = judge("/", "guest", served, snapshot([island("Nav", "<nav>a</nav>")]), against);
	assertEquals(result.failures.length, 3);
	assert(result.failures[0].includes("never mounted"));
	assert(result.failures[1].includes("click 1 → 0"));
	assert(result.failures[2].startsWith("console: TypeError"));
});

test("hydration-walk: a page with another island count fails, named as such", () => {
	const page = snapshot([island("Nav", "<nav>a</nav>")]);
	const result = judge("/", "guest", page, page, snapshot([]));
	assertEquals(result.failures, ["0 islands there, 1 here"]);
});

test("hydration-walk: a page with no boot module fails, and mismatches are listed apart", () => {
	const page = { ...snapshot([island("Nav", `<i id="ui-9"></i>`)]), boot: null };
	const result = judge("/", "guest", page, snapshot([island("Nav", `<i id="ui-2"></i>`)]), null);
	assert(result.failures[0].includes("no boot module ran"));
	assertEquals(result.mismatches.map((m) => [m.island, m.kind]), [["Nav #0", "id"]]);
});

// #endregion
