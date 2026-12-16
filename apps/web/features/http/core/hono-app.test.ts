import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { HttpError, type Middleware } from "@projective/render";
import type { Layer } from "@projective/render/render";
import type { State } from "@web/utils/state.ts";
import type { ApiContext } from "@features/http/core/api-context.ts";
import { apiMount, isApiPath } from "@features/http/core/api-mount.ts";
import { honoPaths, loadApiApp } from "@features/http/core/hono-app.ts";
import { loadPageApp } from "@features/http/core/page-app.ts";
import { test } from "@projective/testing";

/**
 * The mount inside the page app, in `server.ts`'s position: what reaches the error route, what
 * falls through, and what a handler is handed.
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
	received: { ctx: ApiContext | null; req: Request | null };
	errors: unknown[];
}

const thrown = new Error("handler threw");

const INFO = {
	remoteAddr: { transport: "tcp" as const, hostname: "127.0.0.1", port: 40000 },
	completed: Promise.resolve(),
};

/** The page app around the mount, as `server.ts` builds it: `use` layers, then pages and `_error`. */
function host(
	use: Middleware<State>[],
	errorRoute: Middleware<State>,
): Promise<(req: Request) => Promise<Response>> {
	return loadPageApp({
		files: {
			routes: {
				"/routes/elsewhere.ts": () => Promise.resolve({ handler: () => new Response("page") }),
			},
			middlewares: {},
			layouts: {},
			apps: {},
			errors: { "/routes/_error.ts": () => Promise.resolve({ handler: errorRoute }) },
		},
		env: { assets: { boot: "", entryAssets: [], islands: {} }, basePath: "" },
		use: use as Layer<State>[],
	}).then((handler) => (req) => handler(req, INFO));
}

async function harness(): Promise<Harness> {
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
						GET: (ctx: ApiContext) => {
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
					default: (ctx: ApiContext) => {
						marks(ctx.state).marker = "root";
						(marks(ctx.state).seen ??= []).push("root");
						return ctx.next();
					},
				}),
			"/routes/api/items/_middleware.ts": () =>
				Promise.resolve({
					default: async (ctx: ApiContext) => {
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

	const serve = await host([
		(ctx) => {
			received.req = ctx.req;
			return ctx.next();
		},
		apiMount({
			load: () => {
				loads++;
				return loadApiApp(files);
			},
		}),
	], errorRoute);
	return { serve, loads: () => loads, received, errors };
}

const get = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);

// #endregion

// #region Routing

test("hono-app: an /api route runs its middleware chain, then its handler", async () => {
	const h = await harness();
	const res = await h.serve(get("/api/items/a%20b"));
	assertEquals(await res.json(), { id: "a b", route: "/api/items/:id", marker: "root" });
	assertEquals(res.headers.get("x-items"), "after");
	assertEquals(await (await h.serve(get("/api/items"))).text(), "list");
	assertEquals(await (await h.serve(get("/api/items", { method: "POST" }))).text(), "made");
});

test("hono-app: the handler gets the Request, URL, state and connection the server received", async () => {
	const h = await harness();
	await h.serve(get("/api//items///x"));
	const ctx = h.received.ctx!;
	assertStrictEquals(ctx.req, h.received.req);
	assertEquals(ctx.url.pathname, "/api/items/x");
	assertEquals(ctx.params.id, "x");
	assertEquals(ctx.info.remoteAddr.hostname, "127.0.0.1");
	assertEquals(Object.getPrototypeOf(ctx.params), null);
});

test("hono-app: a path no route matches falls through to the page app before any middleware runs", async () => {
	const h = await harness();
	const res = await h.serve(get("/api/items/a/deeper"));
	assertEquals(res.status, 404);
	assertEquals(await res.json(), { status: 404, marker: null, seen: [] });
	assertEquals(await (await h.serve(get("/elsewhere"))).text(), "page");
});

test("hono-app: /api is served as a whole segment, and nothing beside it", async () => {
	const h = await harness();
	assertEquals(await (await h.serve(get("/api/other/ping"))).text(), "pong");
	assertEquals(isApiPath("/api"), true);
	assertEquals(isApiPath("/api/items/x"), true);
	assertEquals(isApiPath("/apix"), false);
	assertEquals(isApiPath("/"), false);
});

test("hono-app: the app is built on the first request it serves, once", async () => {
	const h = await harness();
	await h.serve(get("/elsewhere"));
	await h.serve(get("/apix"));
	assertEquals(h.loads(), 0);
	await Promise.all([h.serve(get("/api/items")), h.serve(get("/api/items/1"))]);
	await h.serve(get("/api/items/2"));
	assertEquals(h.loads(), 1);
});

test("hono-app: a build that fails is that request's error answer and is tried again", async () => {
	let attempts = 0;
	const errors: unknown[] = [];
	const handler = await host([
		apiMount({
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
		}),
	], (ctx) => {
		errors.push(ctx.error);
		return new Response("error route", { status: 500 });
	});
	const first = await handler(get("/api/ok"));
	assertEquals([first.status, await first.text()], [500, "error route"]);
	const second = await handler(get("/api/ok"));
	assertEquals([second.status, await second.text()], [200, "ok"]);
	assertEquals(attempts, 2);
	assertEquals(errors.length, 1);
});

// #endregion

// #region Methods

test("hono-app: HEAD answers with GET's status and headers and no body", async () => {
	const h = await harness();
	const res = await h.serve(get("/api/items", { method: "HEAD" }));
	assertEquals(res.status, 200);
	assertEquals(res.headers.get("x-from"), "hono");
	assertEquals(res.headers.get("x-items"), "after");
	assertEquals(await res.text(), "");
});

test("hono-app: a method the file has no handler for is a 404, after the chain ran", async () => {
	const h = await harness();
	for (const method of ["DELETE", "OPTIONS", "PATCH"]) {
		const res = await h.serve(get("/api/items", { method }));
		assertEquals(res.status, 404, method);
		assertEquals(await res.json(), { status: 404, marker: "root", seen: ["root", "items"] });
	}
	assert(h.errors.every((e) => e instanceof HttpError));
});

// #endregion

// #region Errors

test("hono-app: a thrown error reaches the error route with the state the chain built", async () => {
	const h = await harness();
	const res = await h.serve(get("/api/items/boom"));
	assertEquals(res.status, 500);
	assertEquals(await res.json(), { status: 500, marker: "root", seen: ["root", "items"] });
	assertStrictEquals(h.errors[0], thrown);
});

test("hono-app: a handler that answers no Response is a 500 through the error route", async () => {
	const h = await harness();
	const res = await h.serve(get("/api/items/odd"));
	assertEquals(res.status, 500);
	assert(h.errors[0] instanceof TypeError);
});

// #endregion

// #region Paths

test("hono-app: a catch-all registers its own path and one-or-more segments", () => {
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
