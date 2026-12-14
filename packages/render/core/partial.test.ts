/**
 * The server half of client navigation under `PAGE_RENDERER=own` (RT10 step 1, Decision #761): a
 * `<Partial>` writes the range the boot module mounts and the runtime swaps, a partial request is
 * answered with a state script the runtime reads in place of the boot script, and the two mistakes
 * Fresh refuses (a partial inside an island, two partials of one name) fail the render here too.
 */

import {
	assert,
	assertEquals,
	assertMatch,
	assertRejects,
	assertStringIncludes,
} from "@std/assert";
import { h } from "preact";
import { test } from "@projective/testing";
import { Context } from "./context.ts";
import { renderDocument } from "./render.ts";
import { Partial } from "./runtime.ts";
import { type AnyVNode, type ClientAssets, installServerHooks, markIsland } from "./island.ts";
import { parse } from "./serialize.ts";
import { BUILD_ID } from "./build-id.ts";
import type { PartialState } from "./navigation.ts";

// #region Fixtures

// The renderer installs its vnode hook on its first render; the fixtures below are built before
// that, so the hook is installed first, as the server has it before any page vnode is made.
installServerHooks();

const ASSETS: ClientAssets = {
	boot: "/assets/client-entry.js",
	entryAssets: [],
	islands: { Tip: { file: "/assets/island__Tip.js", exportName: "default", css: [] } },
};

const Tip = markIsland((props: { label: string }) => h("button", null, props.label), "Tip");

function contextFor(path: string): Context {
	const url = new URL(path, "https://projective.test");
	return new Context({
		req: new Request(url),
		url,
		info: {
			remoteAddr: { transport: "tcp", hostname: "127.0.0.1", port: 1 },
			completed: Promise.resolve(),
		},
		route: null,
		params: {},
		config: { root: "", basePath: "", mode: "production", trustProxy: false },
		next: () => Promise.resolve(new Response(null, { status: 404 })),
	});
}

function page(body: AnyVNode): AnyVNode {
	return h("html", null, h("head", null), h("body", null, body));
}

async function renderPage(path: string, body: AnyVNode): Promise<Response> {
	return await renderDocument(contextFor(path), page(body), {}, { skipAppWrapper: true }, {
		assets: ASSETS,
		basePath: "",
	});
}

const SWAPPED: AnyVNode = h(
	"main",
	null,
	h(Partial, { name: "wallet-body" }, h("p", { key: "row" }, "x"), h(Tip, { label: "Go" })),
);

// #endregion

test("partial: a <Partial> writes its range, and a keyed element in it its key", async () => {
	const html = await (await renderPage("/wallet", SWAPPED)).text();
	assertStringIncludes(
		html,
		`<main><!--pj:partial:wallet-body--><p data-frsh-key="row">x</p>` +
			`<!--pj:island:Tip:0:--><button>Go</button><!--/pj:island--><!--/pj:partial--></main>`,
	);
});

test("partial: a page request boots, with no partial id and no state script", async () => {
	const res = await renderPage("/wallet", SWAPPED);
	const html = await res.text();
	assertEquals(res.headers.get("X-Partial-Id"), null);
	assertStringIncludes(html, `<script type="module"`);
	assert(!html.includes(`type="application/json"`), html);
});

test("partial: a page with a partial and no island still boots, so the partial can swap", async () => {
	const html = await (await renderPage(
		"/settings",
		h(Partial, { name: "settings-body" }, h("p", null, "x")),
	)).text();
	assertStringIncludes(html, `import { boot } from "/assets/client-entry.js";boot({},`);
});

test("partial: a partial request is answered with its state script, named by X-Partial-Id", async () => {
	const res = await renderPage("/wallet?fresh-partial=true", SWAPPED);
	const html = await res.text();
	const id = res.headers.get("X-Partial-Id");
	assert(id !== null);
	assertMatch(id, /^[0-9a-f-]{36}$/);
	assertEquals(res.headers.get("Content-Type"), "text/html; charset=utf-8");
	assert(!html.includes(`<script type="module"`), "a partial answer runs no boot script");
	const match = html.match(
		new RegExp(`<script type="application/json" id="pj-partial-${id}" nonce="\\w+">(.*?)</script>`),
	);
	assert(match !== null, html);
	const state = JSON.parse(match[1]) as PartialState;
	assertEquals(state.build, BUILD_ID);
	assertEquals(state.islands, [{
		name: "Tip",
		file: "/assets/island__Tip.js",
		exportName: "default",
	}]);
	assertEquals(parse<{ props: unknown }[]>(state.props), [{ props: { label: "Go" } }]);
});

test("partial: two partials of one name fail the render, as Fresh's does", async () => {
	await assertRejects(
		() =>
			renderPage(
				"/wallet",
				h("main", null, h(Partial, { name: "a" }, "x"), h(Partial, { name: "a" }, "y")),
			),
		Error,
		`duplicate partial name: "a"`,
	);
});

test("partial: a partial inside an island fails the render, as Fresh's does", async () => {
	const Holder = markIsland(
		(_props: Record<string, never>) => h(Partial, { name: "inner" }, "x"),
		"Tip",
	);
	await assertRejects(
		() => renderPage("/wallet", h(Holder, null)),
		Error,
		"cannot be used inside islands",
	);
});
