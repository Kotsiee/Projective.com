import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { App, HttpError, type Middleware } from "fresh";
import type { State } from "@web/utils/state.ts";
import { DEV_API_ROUTER_HEADER, servedByHono } from "@features/http/core/api-prefixes.ts";
import type { FreshApiContext } from "@features/http/core/fresh-context.ts";
import { honoApiMount } from "@features/http/core/fresh-mount.ts";
import { honoPaths, loadApiApp } from "@features/http/core/hono-app.ts";

/**
 * The mount inside a real Fresh `App`, in `main.ts`'s position: what reaches Fresh's error route,
 * what falls through, what a handler is handed, and which router a request goes to.
 */

// #region Fixture

interface Marks {
	marker?: string;
	seen?: string[];
}

function marks(state: State): Marks {
	return state as unknown as Marks;
}

interface Harness {
	serve: (req: Request) => Promise<Response>;
	loads: () => number;
	received: { ctx: FreshApiContext | null; req: Request | null };
	errors: unknown[];
}

const thrown = new Error("handler threw");

function harness(prefixes: readonly string[], development = false): Harness {
	let loads = 0;
	const received: Harness["received"] = { ctx: null, req: null };
	const errors: unknown[] = [];
	const ok = (body: string) => () => new Response(body, { headers: { "x-from": "hono" } });

	const files = {
		routes: {
			"/routes/api/items/index.ts": () =>
				Promise.resolve({ handlers: { GET: ok("list"), POST: ok("made") } }),
			"/routes/api/items/[id].ts": () =>
				Promise.resolve({
					handlers: {
						GET: (ctx: FreshApiContext) => {
							received.ctx = ctx;
							return Response.json({
								id: ctx.params.id,
								route: ctx.route,
								marker: marks(ctx.state).marker,
							});
						},
					},
				}),
			"/routes/api/items/boom.ts": () =>
				Promise.resolve({
					handlers: {
						GET: () => {
							throw thrown;
						},
					},
				}),
			"/routes/api/items/odd.ts": () =>
				Promise.resolve({ handlers: { GET: () => "not a response" } }),
			"/routes/api/other/ping.ts": () => Promise.resolve({ handler: ok("pong") }),
		},
		middlewares: {
			"/routes/_middleware.ts": () =>
				Promise.resolve({
					default: (ctx: FreshApiContext) => {
						marks(ctx.state).marker = "root";
						(marks(ctx.state).seen ??= []).push("root");
						return ctx.next();
					},
				}),
			"/routes/api/items/_middleware.ts": () =>
				Promise.resolve({
					default: async (ctx: FreshApiContext) => {
						(marks(ctx.state).seen ??= []).push("items");
						const res = await ctx.next();
						res.headers.set("x-items", "after");
						return res;
					},
				}),
		},
	};

	const errorRoute: Middleware<State> = (ctx) => {
		errors.push(ctx.error);
		const status = ctx.error instanceof HttpError ? ctx.error.status : 500;
		return Response.json({
			status,
			marker: marks(ctx.state).marker ?? null,
			seen: marks(ctx.state).seen ?? [],
		}, {
			status,
		});
	};

	const app = new App<State>()
		.use((ctx) => {
			received.req = ctx.req;
			return ctx.next();
		})
		.use(
			honoApiMount({
				load: () => {
					loads++;
					return loadApiApp(files);
				},
				prefixes,
				development,
			}),
		)
		.onError("*", errorRoute)
		.get("/api/items/fresh-only", () => new Response("fresh route"))
		.get("/api/other/ping", () => new Response("fresh pong"))
		.get("/elsewhere", () => new Response("page"));
	const handler = app.handler();
	const info = {
		remoteAddr: { transport: "tcp" as const, hostname: "127.0.0.1", port: 40000 },
		completed: Promise.resolve(),
	};
	return { serve: (req) => handler(req, info), loads: () => loads, received, errors };
}

const get = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);

// #endregion

// #region Routing

Deno.test("hono-app: a switched-over route runs its middleware chain, then its handler", async () => {
	const h = harness(["/api/items"]);
	const res = await h.serve(get("/api/items/a%20b"));
	assertEquals(await res.json(), { id: "a b", route: "/api/items/:id", marker: "root" });
	assertEquals(res.headers.get("x-items"), "after");
	assertEquals(await (await h.serve(get("/api/items"))).text(), "list");
	assertEquals(await (await h.serve(get("/api/items", { method: "POST" }))).text(), "made");
});

Deno.test("hono-app: the handler gets the Request, URL, state and connection Fresh received", async () => {
	const h = harness(["/api/items"]);
	await h.serve(get("/api//items///x"));
	const ctx = h.received.ctx!;
	assertStrictEquals(ctx.req, h.received.req);
	assertEquals(ctx.url.pathname, "/api/items/x");
	assertEquals(ctx.params.id, "x");
	assertEquals(ctx.info.remoteAddr.hostname, "127.0.0.1");
	assertEquals(Object.getPrototypeOf(ctx.params), null);
});

Deno.test("hono-app: a path no route matches falls through to Fresh before any middleware runs", async () => {
	const h = harness(["/api/items"]);
	const res = await h.serve(get("/api/items/fresh-only/deeper"));
	assertEquals(res.status, 404);
	assertEquals(await res.json(), { status: 404, marker: null, seen: [] });
	assertEquals(await (await h.serve(get("/elsewhere"))).text(), "page");
});

Deno.test("hono-app: only listed prefixes are served, a whole segment at a time", async () => {
	const h = harness(["/api/items"]);
	assertEquals(await (await h.serve(get("/api/other/ping"))).text(), "fresh pong");
	assertEquals(servedByHono("/api/items", ["/api/items"]), true);
	assertEquals(servedByHono("/api/items/x", ["/api/items/"]), true);
	assertEquals(servedByHono("/api/itemsx", ["/api/items"]), false);
	assertEquals(servedByHono("/api/anything", ["/api/"]), true);
	assertEquals(servedByHono("/apix", ["/api/"]), false);
	const all = harness(["/api/"]);
	assertEquals(await (await all.serve(get("/api/other/ping"))).text(), "pong");
});

Deno.test("hono-app: the app is built on the first request it serves, once", async () => {
	const h = harness(["/api/items"]);
	await h.serve(get("/elsewhere"));
	await h.serve(get("/api/other/ping"));
	assertEquals(h.loads(), 0);
	await Promise.all([h.serve(get("/api/items")), h.serve(get("/api/items/1"))]);
	await h.serve(get("/api/items/2"));
	assertEquals(h.loads(), 1);
});

Deno.test("hono-app: a build that fails is that request's error answer and is tried again", async () => {
	let attempts = 0;
	const errors: unknown[] = [];
	const app = new App<State>()
		.use(
			honoApiMount({
				load: () => {
					attempts++;
					return attempts === 1
						? Promise.reject(new Error("a middleware failed to load"))
						: loadApiApp({
							routes: {
								"/routes/api/ok.ts": () => Promise.resolve({ handler: () => new Response("ok") }),
							},
							middlewares: {},
						});
				},
				prefixes: ["/api/"],
				development: false,
			}),
		)
		.onError("*", (ctx) => {
			errors.push(ctx.error);
			return new Response("error route", { status: 500 });
		});
	const handler = app.handler();
	const first = await handler(get("/api/ok"));
	assertEquals([first.status, await first.text()], [500, "error route"]);
	const second = await handler(get("/api/ok"));
	assertEquals([second.status, await second.text()], [200, "ok"]);
	assertEquals(attempts, 2);
	assertEquals(errors.length, 1);
});

// #endregion

// #region Methods

Deno.test("hono-app: HEAD answers with GET's status and headers and no body", async () => {
	const h = harness(["/api/items"]);
	const res = await h.serve(get("/api/items", { method: "HEAD" }));
	assertEquals(res.status, 200);
	assertEquals(res.headers.get("x-from"), "hono");
	assertEquals(res.headers.get("x-items"), "after");
	assertEquals(await res.text(), "");
});

Deno.test("hono-app: a method the file has no handler for is Fresh's 404, after the chain ran", async () => {
	const h = harness(["/api/items"]);
	for (const method of ["DELETE", "OPTIONS", "PATCH"]) {
		const res = await h.serve(get("/api/items", { method }));
		assertEquals(res.status, 404, method);
		assertEquals(await res.json(), { status: 404, marker: "root", seen: ["root", "items"] });
	}
	assert(h.errors.every((e) => e instanceof HttpError));
});

// #endregion

// #region Errors

Deno.test("hono-app: a thrown error reaches Fresh's error route with the state the chain built", async () => {
	const h = harness(["/api/items"]);
	const res = await h.serve(get("/api/items/boom"));
	assertEquals(res.status, 500);
	assertEquals(await res.json(), { status: 500, marker: "root", seen: ["root", "items"] });
	assertStrictEquals(h.errors[0], thrown);
});

Deno.test("hono-app: a handler that answers no Response is a 500 through the error route", async () => {
	const h = harness(["/api/items"]);
	const res = await h.serve(get("/api/items/odd"));
	assertEquals(res.status, 500);
	assert(h.errors[0] instanceof TypeError);
});

// #endregion

// #region Dev header

Deno.test("hono-app: in development the dev header picks the router for an /api path", async () => {
	const dev = harness(["/api/items"], true);
	const asFresh = await dev.serve(
		get("/api/items", { headers: { [DEV_API_ROUTER_HEADER]: "fresh" } }),
	);
	assertEquals(asFresh.status, 404);
	const asHono = await dev.serve(
		get("/api/other/ping", { headers: { [DEV_API_ROUTER_HEADER]: "hono" } }),
	);
	assertEquals(await asHono.text(), "pong");
	assertEquals(asHono.headers.get(DEV_API_ROUTER_HEADER), "hono");
	const viaFresh = await dev.serve(
		get("/api/other/ping", { headers: { [DEV_API_ROUTER_HEADER]: "fresh" } }),
	);
	assertEquals(await viaFresh.text(), "fresh pong");
	assertEquals(viaFresh.headers.get(DEV_API_ROUTER_HEADER), "fresh");
	const unasked = await dev.serve(get("/api/items"));
	assertEquals(unasked.headers.get(DEV_API_ROUTER_HEADER), null);
	const page = await dev.serve(get("/elsewhere", { headers: { [DEV_API_ROUTER_HEADER]: "hono" } }));
	assertEquals(await page.text(), "page");
	assertEquals(page.headers.get(DEV_API_ROUTER_HEADER), null);
});

Deno.test("hono-app: outside development the dev header is ignored", async () => {
	const prod = harness(["/api/items"], false);
	const res = await prod.serve(
		get("/api/other/ping", { headers: { [DEV_API_ROUTER_HEADER]: "hono" } }),
	);
	assertEquals(await res.text(), "fresh pong");
	assertEquals(res.headers.get(DEV_API_ROUTER_HEADER), null);
	const listed = await prod.serve(
		get("/api/items", { headers: { [DEV_API_ROUTER_HEADER]: "fresh" } }),
	);
	assertEquals(await listed.text(), "list");
});

// #endregion

// #region Paths

Deno.test("hono-app: a catch-all registers its own path and one-or-more segments", () => {
	assertEquals(honoPaths([{ kind: "static", text: "api" }, { kind: "catchAll", text: "path" }]), [
		"/api",
		"/api/:path{.+}",
	]);
	assertEquals(honoPaths([{ kind: "catchAll", text: "rest" }]), ["/", "/:rest{.+}"]);
	assertEquals(honoPaths([{ kind: "static", text: "api" }, { kind: "param", text: "id" }]), [
		"/api/:id",
	]);
});

// #endregion
