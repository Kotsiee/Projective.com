import { assertEquals, assertRejects, assertStrictEquals } from "@std/assert";
import type { State } from "@web/utils/state.ts";
import {
	type ChainLayer,
	type FreshApiContext,
	handlerLayer,
	runChain,
} from "@features/http/core/fresh-context.ts";
import { test } from "@projective/testing";

// #region Helpers

function contextFor(method: string, end: () => Promise<Response>): FreshApiContext {
	const url = new URL("http://localhost/api/x");
	return {
		req: new Request(url, { method }),
		url,
		params: Object.create(null),
		state: {} as State,
		info: { remoteAddr: { transport: "tcp", hostname: "127.0.0.1", port: 1 } },
		route: "/api/x",
		next: end,
	};
}

const notFound = () => Promise.resolve(new Response("end", { status: 404 }));
const text = (body: string) => () => Promise.resolve(new Response(body));

// #endregion

// #region runChain

test("fresh-context: each layer's ctx.next runs the rest, and the last one's runs end", async () => {
	const seen: string[] = [];
	const layer = (name: string): ChainLayer => async (ctx) => {
		seen.push(`${name}:in`);
		const res = await ctx.next();
		seen.push(`${name}:out`);
		return res;
	};
	const ctx = contextFor("GET", notFound);
	const res = await runChain(ctx, [layer("a"), layer("b")], notFound);
	assertEquals(res.status, 404);
	assertEquals(seen, ["a:in", "b:in", "b:out", "a:out"]);
});

test("fresh-context: a layer that answers stops the chain; one that returns a function hands over", async () => {
	const ctx = contextFor("GET", notFound);
	const never: ChainLayer = () => {
		throw new Error("ran past an answer");
	};
	assertEquals(
		await (await runChain(ctx, [() => new Response("early"), never], notFound)).text(),
		"early",
	);
	const handOver: ChainLayer = () => Promise.resolve(() => new Response("handed"));
	assertEquals(await (await runChain(ctx, [handOver, never], notFound)).text(), "handed");
});

// #endregion

// #region handlerLayer

test("fresh-context: a handler object answers its own methods, and HEAD with GET", async () => {
	const mod = { handlers: { GET: text("get"), POST: text("post") } };
	const routed = handlerLayer(() => Promise.resolve(mod), "/routes/api/x.ts");
	const answer = async (method: string) => {
		const res = await runChain(contextFor(method, notFound), [routed], notFound);
		return `${res.status} ${await res.text()}`;
	};
	assertEquals(await answer("GET"), "200 get");
	assertEquals(await answer("POST"), "200 post");
	assertEquals(await answer("HEAD"), "200 get");
	assertEquals(await answer("DELETE"), "404 end");
	assertEquals(await answer("OPTIONS"), "404 end");
});

test("fresh-context: a handler function answers every method; `handler` stands in for `handlers`", async () => {
	for (
		const mod of [{ handlers: text("fn") }, { handler: text("fn") }, {
			handler: { PUT: text("fn") },
		}]
	) {
		const routed = handlerLayer(() => Promise.resolve(mod), "/routes/api/x.ts");
		const res = await runChain(contextFor("PUT", notFound), [routed], notFound);
		assertEquals(await res.text(), "fn");
	}
	const none = handlerLayer(() => Promise.resolve({}), "/routes/api/x.ts");
	assertEquals((await runChain(contextFor("GET", notFound), [none], notFound)).status, 404);
});

test("fresh-context: a handler that answers something other than a Response throws", async () => {
	const routed = handlerLayer(
		() => Promise.resolve({ handlers: { GET: () => ({ ok: true }) } }),
		"/routes/api/x.ts",
	);
	await assertRejects(
		() => runChain(contextFor("GET", notFound), [routed], notFound),
		TypeError,
		"/routes/api/x.ts answered GET",
	);
});

test("fresh-context: the handler receives the chain's own context object", async () => {
	const ctx = contextFor("GET", notFound);
	let received: FreshApiContext | null = null;
	const routed = handlerLayer(
		() =>
			Promise.resolve({
				handlers: {
					GET: (c: FreshApiContext) => {
						received = c;
						return new Response("ok");
					},
				},
			}),
		"/routes/api/x.ts",
	);
	await runChain(ctx, [routed], notFound);
	assertStrictEquals(received, ctx);
});

// #endregion
