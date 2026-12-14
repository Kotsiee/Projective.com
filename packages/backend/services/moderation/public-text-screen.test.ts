import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	DEFAULT_MODERATION_HOSTED_THRESHOLDS,
	PUBLIC_TEXT_SCREEN_UNAVAILABLE,
} from "@projective/types/ops";
import { type PublicTextScreenDeps, screenPublicText } from "./public-text-screen.ts";
import { test } from "@projective/testing";

const CONFIG = { apiUser: "1234567", apiSecret: "s3cret-".repeat(4) };

/** Sightengine's ML answer: every class low unless `over` raises it. */
function answer(over: Record<string, number> = {}) {
	const v = (k: string) => over[k] ?? 0.01;
	return {
		status: "success",
		request: { id: "req_1", timestamp: 1, operations: 1 },
		moderation_classes: {
			available: ["sexual", "discriminatory", "insulting", "violent", "toxic"],
			sexual: v("sexual"),
			discriminatory: v("discriminatory"),
			insulting: v("insulting"),
			violent: v("violent"),
			toxic: v("toxic"),
		},
	};
}

function deps(
	reply: (text: string) => Response | null,
	over: Partial<PublicTextScreenDeps> = {},
): { deps: PublicTextScreenDeps; sent: string[] } {
	const sent: string[] = [];
	return {
		sent,
		deps: {
			development: false,
			gate: true,
			config: CONFIG,
			thresholds: () => Promise.resolve(DEFAULT_MODERATION_HOSTED_THRESHOLDS),
			fetch: (_input, init) => {
				const text = String((init.body as FormData).get("text"));
				sent.push(text);
				const r = reply(text);
				return r ? Promise.resolve(r) : Promise.reject(new DOMException("t", "TimeoutError"));
			},
			...over,
		},
	};
}

test("clean public text saves, every non-empty field screened once", async () => {
	const h = deps(() => Response.json(answer()));
	const out = await screenPublicText(
		"profile",
		{ headline: "Brand designer", story: "I design brands for small studios.", empty: "  " },
		null,
		h.deps,
	);
	assert(out.ok);
	assertEquals(out.data, { screened: true });
	assertEquals(h.sent.sort(), ["Brand designer", "I design brands for small studios."]);
});

test("flagged text is a 422 naming each field, the text itself never echoed", async () => {
	const h = deps((text) =>
		Response.json(text.includes("SLUR") ? answer({ discriminatory: 0.92 }) : answer())
	);
	const out = await screenPublicText(
		"listing",
		{ title: "Logo design", description: "Not for SLUR people" },
		null,
		h.deps,
	);
	assertFalse(out.ok);
	assertEquals(out.status, 422);
	assertEquals(Object.keys(out.errors ?? {}), ["description"]);
	assert(out.message?.includes("hate speech or slurs"));
	assertFalse(JSON.stringify(out).includes("SLUR"), "no payload is kept");

	const threats = deps(() => Response.json(answer({ violent: 0.9, toxic: 0.95 })));
	const both = await screenPublicText("service", { summary: "x" }, null, threats.deps);
	assertEquals(both.status, 422);
	assertEquals(
		both.errors?.summary,
		"Public text can't include abuse or threats. Reword it and save again.",
	);
});

test("an insult below the threshold and a sexual word (not a ruled class) still save", async () => {
	const h = deps(() => Response.json(answer({ toxic: 0.6, sexual: 0.99 })));
	const out = await screenPublicText("article", { body: "x" }, null, h.deps);
	assert(out.ok);
});

test("the screen fails closed: a timeout, a server error, a changed body or a refused text is a 503", async () => {
	for (
		const reply of [
			() => null,
			() =>
				Response.json({ status: "failure", error: { type: "server_error", code: 950 } }, {
					status: 500,
				}),
			() => Response.json({ status: "success", request: { id: "r" } }),
			() => Response.json({ ...answer(), moderation_classes: { available: [] } }),
			() =>
				Response.json({ status: "failure", error: { type: "media_error", code: 604 } }, {
					status: 400,
				}),
		]
	) {
		const h = deps(reply);
		const out = await screenPublicText("project_brief", { description: "A brief" }, null, h.deps);
		assertEquals([out.ok, out.status, out.message], [false, 503, PUBLIC_TEXT_SCREEN_UNAVAILABLE]);
	}
	const typo = deps(() => Response.json(answer()), { thresholds: () => Promise.resolve(null) });
	assertEquals((await screenPublicText("profile", { headline: "x" }, null, typo.deps)).status, 503);
});

test("long copy is screened whole, in parts", async () => {
	const h = deps((text) =>
		Response.json(text.includes("THREAT") ? answer({ violent: 0.97 }) : answer())
	);
	const body = "word ".repeat(3000) + "THREAT";
	const out = await screenPublicText("article", { body }, null, h.deps);
	assertEquals(out.status, 422);
	assertEquals(h.sent.length, 2);
});

test("gate off: production refuses with a 503, development saves with one log line; overrides are development-only", async () => {
	const h = deps(() => Response.json(answer()));
	const prod = await screenPublicText("profile", { headline: "x" }, null, {
		...h.deps,
		gate: false,
	});
	assertEquals(prod.status, 503);
	const noKeys = await screenPublicText("profile", { headline: "x" }, null, {
		...h.deps,
		config: null,
	});
	assertEquals(noKeys.status, 503);
	const dev = await screenPublicText("profile", { headline: "x" }, null, {
		...h.deps,
		gate: false,
		development: true,
	});
	assertEquals([dev.ok, dev.data?.screened], [true, false]);
	assertEquals(h.sent.length, 0);

	const flagged = await screenPublicText("listing", { title: "x", summary: "y" }, "flagged", {
		...h.deps,
		development: true,
	});
	assertEquals([flagged.status, Object.keys(flagged.errors ?? {})], [422, ["title"]]);
	const down = await screenPublicText("listing", { title: "x" }, "unavailable", {
		...h.deps,
		development: true,
	});
	assertEquals(down.status, 503);
	// Production ignores a forged override and asks Sightengine.
	const forged = await screenPublicText("listing", { title: "x" }, "flagged", h.deps);
	assert(forged.ok);
	assertEquals(h.sent, ["x"]);
});

test("nothing to screen asks nobody", async () => {
	const h = deps(() => Response.json(answer()));
	const out = await screenPublicText("profile", { headline: null, story: "" }, null, h.deps);
	assert(out.ok);
	assertEquals(h.sent.length, 0);
});
