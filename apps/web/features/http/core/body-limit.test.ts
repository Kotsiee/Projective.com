import { assert, assertEquals, assertStrictEquals, assertThrows } from "@std/assert";
import { serve } from "@hono/node-server";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import type { AddressInfo } from "node:net";
import type { State } from "@web/utils/state.ts";
import type { Layer } from "@projective/render/render";
import type { ApiContext } from "@features/http/core/api-context.ts";
import { API_BODY_LIMIT, bodyLimitOf, readWithinLimit } from "@features/http/core/body-limit.ts";
import { apiMount } from "@features/http/core/api-mount.ts";
import { loadApiApp } from "@features/http/core/hono-app.ts";
import { loadPageApp } from "@features/http/core/page-app.ts";
import { test } from "@projective/testing";

/**
 * The size limit on an `/api` request body: through the app as `server.ts` mounts it, then over a real
 * socket with the server `deploy/listen.ts` uses, because only there is the header the client's own.
 */

// #region Fixture

const URL_BASE = "http://localhost";
const NAMED_LIMIT = API_BODY_LIMIT * 2;

interface App {
	serve: (req: Request) => Promise<Response>;
	/** What each handler was handed, in order. */
	received: Request[];
}

/** The page app with the API mounted: one route on the default limit and one that names its own. */
async function app(): Promise<App> {
	const received: Request[] = [];
	const echo = async (ctx: ApiContext) => {
		received.push(ctx.req);
		const bytes = new Uint8Array(await ctx.req.arrayBuffer());
		const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
		return Response.json({
			size: bytes.byteLength,
			digest: Buffer.from(digest).toString("hex"),
			cookie: ctx.req.headers.get("cookie"),
			type: ctx.req.headers.get("content-type"),
		});
	};
	/** A handler that reads an unreadable body as an empty one, as several do. */
	const lenient = async (ctx: ApiContext) => {
		received.push(ctx.req);
		return Response.json({ body: await ctx.req.json().catch(() => ({})) });
	};
	const handler = await loadPageApp({
		files: {
			routes: {},
			middlewares: {},
			layouts: {},
			apps: {},
			errors: {
				"/routes/_error.ts": () =>
					Promise.resolve({ handler: () => new Response("error route", { status: 500 }) }),
			},
		},
		env: { assets: { boot: "", entryAssets: [], islands: {} }, basePath: "" },
		use: [
			apiMount({
				load: () =>
					loadApiApp({
						routes: {
							"/routes/api/plain.ts": () =>
								Promise.resolve({ handler: { GET: echo, POST: echo, DELETE: lenient } }),
							"/routes/api/large.ts": () =>
								Promise.resolve({ handler: { POST: echo }, bodyLimit: NAMED_LIMIT }),
							"/routes/api/wrong.ts": () =>
								Promise.resolve({ handler: { POST: echo }, bodyLimit: "4mb" }),
						},
						middlewares: {},
					}),
			}),
		] as Layer<State>[],
	});
	const info = {
		remoteAddr: { transport: "tcp" as const, hostname: "127.0.0.1", port: 40000 },
		completed: Promise.resolve(),
	};
	return { serve: (req) => handler(req, info), received };
}

/** `size` bytes that are not all the same, so a lost or repeated chunk changes the digest. */
function bytesOf(size: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(size);
	for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 8)) & 0xff;
	return bytes;
}

async function digestOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
	return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
}

/** `bytes` as a stream in chunks of `size`, counting the chunks taken. */
function streamOf(bytes: Uint8Array<ArrayBuffer>, size: number, taken = { chunks: 0 }) {
	let at = 0;
	return new ReadableStream<Uint8Array<ArrayBuffer>>({
		pull(controller) {
			if (at >= bytes.byteLength) return controller.close();
			taken.chunks++;
			controller.enqueue(bytes.slice(at, at + size));
			at += size;
		},
	}, { highWaterMark: 0 });
}

/** A POST whose `Content-Length` says what the test makes it say; a `Request` sends none itself. */
function post(path: string, body: BodyInit, declared?: string): Request {
	return new Request(URL_BASE + path, {
		method: "POST",
		body,
		headers: {
			"content-type": "application/json",
			...(declared === undefined ? {} : { "content-length": declared }),
		},
		...(body instanceof ReadableStream ? { duplex: "half" } : {}),
	} as RequestInit);
}

async function assertRefused(res: Response): Promise<void> {
	assertEquals(res.status, 413);
	assertEquals(res.headers.get("cache-control"), "no-store");
	assertEquals(await res.json(), {
		ok: false,
		message: "That is too large to send. Shorten it and try again.",
	});
}

// #endregion

// #region Refusing

test("body-limit: a true Content-Length over the limit is a 413 before a byte is read", async () => {
	const { serve, received } = await app();
	const over = bytesOf(API_BODY_LIMIT + 1);
	const taken = { chunks: 0 };
	await assertRefused(
		await serve(post("/api/plain", streamOf(over, 65_536, taken), String(over.byteLength))),
	);
	assertEquals(taken.chunks, 0);
	assertEquals(received.length, 0);
});

test("body-limit: a false Content-Length is a 413 from the bytes counted, and no more are read", async () => {
	const { serve, received } = await app();
	for (const declared of ["10", "0", "-1", "nonsense"]) {
		const taken = { chunks: 0 };
		const body = streamOf(bytesOf(API_BODY_LIMIT * 3), 65_536, taken);
		await assertRefused(await serve(post("/api/plain", body, declared)));
		assertEquals(taken.chunks, API_BODY_LIMIT / 65_536 + 1, declared);
	}
	assertEquals(received.length, 0);
});

test("body-limit: a missing Content-Length is a 413 from the bytes counted", async () => {
	const { serve, received } = await app();
	const req = post("/api/plain", streamOf(bytesOf(API_BODY_LIMIT + 1), 65_536));
	assertEquals(req.headers.get("content-length"), null);
	await assertRefused(await serve(req));
	assertEquals(received.length, 0);
});

test("body-limit: an oversized body never reaches a handler that would read it as empty", async () => {
	const { serve, received } = await app();
	const res = await serve(
		new Request(`${URL_BASE}/api/plain`, { method: "DELETE", body: bytesOf(API_BODY_LIMIT + 1) }),
	);
	await assertRefused(res);
	assertEquals(received.length, 0);
});

test("body-limit: a body that stops part-way is a 400 and never reaches the handler", async () => {
	const { serve, received } = await app();
	let sent = false;
	const broken = new ReadableStream<Uint8Array>({
		pull(controller) {
			if (sent) return controller.error(new Error("the connection closed"));
			sent = true;
			controller.enqueue(bytesOf(100));
		},
	});
	const res = await serve(post("/api/plain", broken));
	assertEquals(res.status, 400);
	assertEquals((await res.json()).ok, false);
	assertEquals(received.length, 0);
});

// #endregion

// #region Passing

test("body-limit: a body at the limit arrives byte for byte, with its headers", async () => {
	const { serve } = await app();
	const bytes = bytesOf(API_BODY_LIMIT);
	for (const chunk of [API_BODY_LIMIT, 65_536, 4_097]) {
		const req = post("/api/plain", streamOf(bytes, chunk), String(bytes.byteLength));
		req.headers.set("cookie", "pj.sid=abc");
		const res = await serve(req);
		assertEquals(res.status, 200);
		assertEquals(await res.json(), {
			size: API_BODY_LIMIT,
			digest: await digestOf(bytes),
			cookie: "pj.sid=abc",
			type: "application/json",
		});
	}
});

test("body-limit: a route's own limit replaces the default, and only for that route", async () => {
	const { serve } = await app();
	const large = bytesOf(NAMED_LIMIT);
	const res = await serve(post("/api/large", large));
	assertEquals([res.status, (await res.json()).size], [200, NAMED_LIMIT]);
	await assertRefused(await serve(post("/api/large", bytesOf(NAMED_LIMIT + 1))));
	await assertRefused(await serve(post("/api/plain", large)));
});

test("body-limit: a request with no body reaches the handler as it came", async () => {
	const { serve, received } = await app();
	const get = new Request(`${URL_BASE}/api/plain`);
	const empty = new Request(`${URL_BASE}/api/plain`, { method: "POST" });
	assertEquals((await serve(get)).status, 200);
	assertEquals((await serve(empty)).status, 200);
	assertStrictEquals(received[0], get);
	assertStrictEquals(received[1], empty);
});

test("body-limit: a form still reads as a form, and the client's abort still arrives", async () => {
	const form = new FormData();
	form.set("note", "héllo");
	const abort = new AbortController();
	const req = new Request(`${URL_BASE}/x`, { method: "POST", body: form, signal: abort.signal });
	const read = await readWithinLimit(req, API_BODY_LIMIT);
	assert(read instanceof Request);
	assertEquals((await read.formData()).get("note"), "héllo");
	assertEquals(read.signal.aborted, false);
	abort.abort();
	assertEquals(read.signal.aborted, true);
});

// #endregion

// #region Naming a limit

test("body-limit: a module's limit is a whole number of bytes, or the default", () => {
	assertEquals(bodyLimitOf({}, "x.ts"), API_BODY_LIMIT);
	assertEquals(bodyLimitOf({ bodyLimit: 10 }, "x.ts"), 10);
	for (const bodyLimit of [0, -1, 1.5, NaN, Infinity, "10", null]) {
		assertThrows(() => bodyLimitOf({ bodyLimit }, "x.ts"), TypeError, "x.ts");
	}
});

test("body-limit: a route naming a limit that is not one answers the error route, not the handler", async () => {
	const { serve, received } = await app();
	assertEquals((await serve(post("/api/wrong", "{}"))).status, 500);
	assertEquals(received.length, 0);
});

// #endregion

// #region Over a socket

/** Runs `body` against the app listening as `deploy/listen.ts` serves it, then closes it. */
async function listening(body: (port: number, received: Request[]) => Promise<void>) {
	const { serve: fetch, received } = await app();
	const server = serve({
		fetch: (req: Request) => fetch(req),
		hostname: "127.0.0.1",
		port: 0,
		overrideGlobalObjects: false,
	});
	await new Promise<void>((resolve) => server.once("listening", () => resolve()));
	try {
		await body((server.address() as AddressInfo).port, received);
	} finally {
		if ("closeAllConnections" in server) server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	}
}

/** POSTs over Node's client; with no `declared` length the body goes out chunked. */
function send(
	port: number,
	path: string,
	bytes: Uint8Array,
	declared: boolean,
): Promise<{ status: number; body: Record<string, unknown> }> {
	return new Promise((resolve, reject) => {
		const req = httpRequest({
			host: "127.0.0.1",
			port,
			path,
			method: "POST",
			headers: {
				"content-type": "application/json",
				cookie: "pj.sid=abc",
				...(declared ? { "content-length": bytes.byteLength } : {}),
			},
		}, (res) => {
			const parts: Buffer[] = [];
			res.on("data", (part) => parts.push(part));
			res.on("end", () =>
				resolve({
					status: res.statusCode ?? 0,
					body: JSON.parse(Buffer.concat(parts).toString()),
				}));
		});
		req.on("error", reject);
		for (let at = 0; at < bytes.byteLength; at += 65_536) {
			req.write(bytes.subarray(at, at + 65_536));
		}
		req.end();
	});
}

test("body-limit: over a socket, an oversized body is a 413 with and without a Content-Length", () =>
	listening(async (port, received) => {
		const over = bytesOf(API_BODY_LIMIT * 3);
		for (const declared of [true, false]) {
			const res = await send(port, "/api/plain", over, declared);
			assertEquals([res.status, res.body.ok], [413, false], `declared: ${declared}`);
		}
		assertEquals(received.length, 0);
	}));

test("body-limit: over a socket, a length that overstates the body is refused without waiting for it", () =>
	listening(async (port, received) => {
		const head = await new Promise<string>((resolve, reject) => {
			const socket = connect(port, "127.0.0.1", () =>
				socket.write(
					`POST /api/plain HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\n` +
						`Content-Length: ${API_BODY_LIMIT * 100}\r\n\r\n{}`,
				));
			socket.once("data", (data) => {
				resolve(data.toString());
				socket.destroy();
			});
			socket.on("error", reject);
		});
		assert(head.startsWith("HTTP/1.1 413 "), head);
		assertEquals(received.length, 0);
	}));

test("body-limit: over a socket, a body inside the limit arrives byte for byte with its cookie", () =>
	listening(async (port) => {
		const bytes = bytesOf(API_BODY_LIMIT);
		for (const declared of [true, false]) {
			const res = await send(port, "/api/plain", bytes, declared);
			assertEquals(res, {
				status: 200,
				body: {
					size: API_BODY_LIMIT,
					digest: await digestOf(bytes),
					cookie: "pj.sid=abc",
					type: "application/json",
				},
			});
		}
		const large = await send(port, "/api/large", bytesOf(NAMED_LIMIT), false);
		assertEquals([large.status, large.body.size], [200, NAMED_LIMIT]);
	}));

// #endregion
