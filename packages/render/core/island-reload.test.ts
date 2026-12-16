/**
 * The dev server loads `island.ts` anew when it restarts or the file changes, while Preact stays
 * loaded. The newer module must take over the one `options.vnode` hook: two hooks would each wrap the
 * element the other just made, and every page would fail with a stack overflow until a restart by
 * hand (Decision #766).
 */

import { assertEquals, assertStringIncludes } from "@std/assert";
import { h, options } from "preact";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import * as first from "./island.ts";

const ASSETS: first.ClientAssets = {
	boot: "/assets/client-entry.js",
	entryAssets: [],
	islands: {},
};

/** Renders a document with a keyed element through one copy of the module. */
function renderWith(layer: typeof first): { html: string; frame: boolean[] } {
	layer.installServerHooks();
	const state = new layer.RenderState(new URL("https://projective.test/"), ASSETS, "");
	const html = layer.withRenderState(
		state,
		() =>
			renderToString(
				h("html", null, h("head", null), h("body", null, h("p", { key: "row" }, "x"))),
			),
	);
	return { html, frame: [state.renderedHtmlTag, state.renderedHtmlHead, state.renderedHtmlBody] };
}

test("island: a second copy of the module takes over the vnode hook", async () => {
	const before = renderWith(first);
	const hook = options.vnode;

	const again = new URL("./island.ts?again", import.meta.url).href;
	const second = await import(/* @vite-ignore */ again) as typeof first;
	assertEquals(second.installServerHooks === first.installServerHooks, false);

	const after = renderWith(second);
	assertStringIncludes(after.html, "<p>x</p>");
	assertEquals(after.html, before.html);
	assertEquals(after.frame, [true, true, true]);
	assertEquals(options.vnode, hook);
});
