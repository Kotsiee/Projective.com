/**
 * What the build may mark as an island. It marks every capitalised export of an `islands/` module by
 * name alone, so `markIsland` has to tell a component from the other things such a module exports.
 */

import { assertEquals, assertStrictEquals } from "@std/assert";
import { createContext, h } from "preact";
import { useContext } from "preact/hooks";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { isMarkedIsland, markIsland } from "./island.ts";

test("island: a function component is marked, once", () => {
	const Card = () => h("p", null, "card");
	const marked = markIsland(Card, "Card");
	assertEquals(isMarkedIsland(marked), true);
	assertStrictEquals(markIsland(marked, "Card"), marked);
});

test("island: a context exported by an island module is left alone, so its readers still find it", () => {
	const Scope = markIsland(createContext<string | null>(null), "Scope");
	assertEquals(isMarkedIsland(Scope), false);
	const Reader = () => h("p", null, useContext(Scope));
	assertEquals(
		renderToString(h(Scope.Provider, { value: "inside" }, h(Reader, null))),
		"<p>inside</p>",
	);
});
