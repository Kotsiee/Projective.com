import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { loadPageApp } from "@features/http/core/page-app.ts";
import type { Layer } from "@projective/render/render";
import { parseSinceEtag } from "@projective/types/messaging";
import {
	acceptsGzip,
	addVary,
	applyCompression,
	compression,
	type CompressionOptions,
	isCompressibleType,
	MIN_COMPRESS_BYTES,
	planCompression,
} from "./compression.ts";
import type { State } from "./state.ts";
import { test } from "@projective/testing";

// #region [Helpers]
const BIG = "<!DOCTYPE html><p>" + "Hire a ready-made team. ".repeat(200) + "</p>";
const BROWSER = "gzip, deflate, br, zstd";

function get(path = "/", headers: Record<string, string> = {}, method = "GET"): Request {
	return new Request(`http://localhost${path}`, {
		method,
		headers: { "accept-encoding": BROWSER, ...headers },
	});
}

function html(body = BIG, init: ResponseInit = {}): Response {
	return new Response(body, {
		...init,
		headers: {
			"content-type": "text/html; charset=utf-8",
			...(init.headers as Record<string, string>),
		},
	});
}

async function gunzip(res: Response): Promise<string> {
	assert(res.body, "a compressed answer has a body");
	return await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
}
// #endregion

// #region [Types]
test("compression: text, JSON, JavaScript, XML, manifests and SVG are compressible", () => {
	for (
		const type of [
			"text/html; charset=utf-8",
			"text/css",
			"text/javascript",
			"text/plain",
			"text/csv",
			"application/json",
			"application/json; charset=utf-8",
			"application/javascript",
			"application/xml",
			"application/manifest+json",
			"application/ld+json",
			"application/problem+json",
			"image/svg+xml",
			"application/rss+xml",
			"application/atom+xml",
			"TEXT/HTML",
		]
	) assert(isCompressibleType(type), type);
});

test("compression: event streams, binaries and a missing type are never compressed", () => {
	for (
		const type of [
			"text/event-stream",
			"text/event-stream; charset=utf-8",
			"image/png",
			"image/webp",
			"font/woff2",
			"application/pdf",
			"application/zip",
			"application/octet-stream",
			"application/x-ndjson",
			"video/mp4",
			"",
			null,
		]
	) assert(!isCompressibleType(type), String(type));
});
// #endregion

// #region [Accept-Encoding]
test("compression: Accept-Encoding is honoured, q=0 included", () => {
	const cases: [string | null, boolean][] = [
		[BROWSER, true],
		["gzip", true],
		["GZIP;Q=0.5", true],
		["x-gzip", true],
		["br", false],
		["identity", false],
		["gzip;q=0", false],
		["gzip;q=0.0, br", false],
		["gzip;q=0, *", false],
		["*", true],
		["*;q=0", false],
		["deflate, *;q=0.1", true],
		["gzip;q=abc", false],
		["gzip;q=", false],
		["", false],
		[null, false],
	];
	for (const [header, expected] of cases) {
		assertEquals(acceptsGzip(header), expected, String(header));
	}
});
// #endregion

// #region [Plan]
test("compression: an eligible answer is gzip for a gzip client and identity for the rest", () => {
	assertEquals(planCompression(get(), html()), "gzip");
	assertEquals(
		planCompression(get("/", { "accept-encoding": "gzip;q=0, br" }), html()),
		"identity",
	);
	assertEquals(planCompression(new Request("http://localhost/"), html()), "identity");
});

test("compression: HEAD, Range requests and bodiless or partial statuses pass untouched", () => {
	assertEquals(planCompression(get("/", {}, "HEAD"), html()), "pass");
	assertEquals(planCompression(get("/", { range: "bytes=0-99" }), html()), "pass");
	for (const status of [204, 205, 304]) {
		assertEquals(planCompression(get(), new Response(null, { status })), "pass", String(status));
	}
	assertEquals(
		planCompression(
			get(),
			html(BIG, { status: 206, headers: { "content-range": "bytes 0-9/100" } }),
		),
		"pass",
	);
	assertEquals(
		planCompression(get(), new Response(null, { status: 302, headers: { location: "/" } })),
		"pass",
	);
});

test("compression: an existing encoding, no-transform, an event stream and a file transfer pass untouched", () => {
	assertEquals(
		planCompression(get(), html(BIG, { headers: { "content-encoding": "br" } })),
		"pass",
	);
	assertEquals(
		planCompression(get(), html(BIG, { headers: { "cache-control": "public, no-transform" } })),
		"pass",
	);
	assertEquals(
		planCompression(get(), html(BIG, { headers: { "cache-control": "no-store" } })),
		"gzip",
	);
	assertEquals(
		planCompression(get(), new Response(BIG, { headers: { "content-type": "text/event-stream" } })),
		"pass",
	);
	assertEquals(
		planCompression(
			get(),
			new Response(BIG, { headers: { "content-type": "image/svg+xml", "accept-ranges": "bytes" } }),
		),
		"pass",
	);
	assertEquals(
		planCompression(
			get(),
			new Response(BIG, {
				headers: {
					"content-type": "text/csv",
					"content-disposition": 'attachment; filename="ledger.csv"',
				},
			}),
		),
		"pass",
	);
	assertEquals(
		planCompression(
			get(),
			new Response(BIG, {
				headers: { "content-type": "text/plain", "content-disposition": "inline" },
			}),
		),
		"gzip",
	);
});

test("compression: a body known to be tiny passes; an unknown length is compressed", () => {
	const tiny = html("<p>ok</p>", { headers: { "content-length": "9" } });
	assertEquals(planCompression(get(), tiny), "pass");
	const edge = html(BIG, { headers: { "content-length": String(MIN_COMPRESS_BYTES) } });
	assertEquals(planCompression(get(), edge), "gzip");
	assertEquals(planCompression(get(), html("<p>ok</p>")), "gzip");
});
// #endregion

// #region [Apply]
test("compression: a gzip answer keeps status and headers, adds Vary, drops Content-Length, weakens the ETag", async () => {
	const res = applyCompression(
		get(),
		html(BIG, {
			status: 404,
			headers: {
				"content-length": String(new TextEncoder().encode(BIG).byteLength),
				vary: "If-None-Match",
				etag: '"abc"',
				"cache-control": "no-cache",
				"x-content-type-options": "nosniff",
			},
		}),
	);
	assertEquals(res.status, 404);
	assertEquals(res.headers.get("content-encoding"), "gzip");
	assertEquals(res.headers.get("vary"), "If-None-Match, Accept-Encoding");
	assertEquals(res.headers.get("content-length"), null);
	assertEquals(res.headers.get("etag"), 'W/"abc"');
	assertEquals(res.headers.get("cache-control"), "no-cache");
	assertEquals(res.headers.get("x-content-type-options"), "nosniff");
	assertEquals(res.headers.get("content-type"), "text/html; charset=utf-8");
	assertEquals(await gunzip(res), BIG);
});

test("compression: a weak ETag stays as it is", () => {
	const res = applyCompression(get(), html(BIG, { headers: { etag: 'W/"v1"' } }));
	assertEquals(res.headers.get("etag"), 'W/"v1"');
});

test("compression: an identity answer gains only Vary and keeps its body", async () => {
	const original = html(BIG, { headers: { "content-length": "5000" } });
	const res = applyCompression(get("/", { "accept-encoding": "identity" }), original);
	assertStrictEquals(res, original);
	assertEquals(res.headers.get("vary"), "Accept-Encoding");
	assertEquals(res.headers.get("content-encoding"), null);
	assertEquals(res.headers.get("content-length"), "5000");
	assertEquals(await res.text(), BIG);
});

test("compression: a passed answer is returned as the same object", () => {
	const original = new Response(BIG, { headers: { "content-type": "image/png" } });
	assertStrictEquals(applyCompression(get(), original), original);
	assertEquals(original.headers.get("vary"), null);
});

test("compression: Vary is merged once and never added beside *", () => {
	const cases: [string | null, string][] = [
		[null, "Accept-Encoding"],
		["", "Accept-Encoding"],
		["Cookie", "Cookie, Accept-Encoding"],
		["accept-encoding", "accept-encoding"],
		["Origin, Accept-Encoding", "Origin, Accept-Encoding"],
		["*", "*"],
	];
	for (const [current, expected] of cases) {
		const headers = new Headers(current === null ? {} : { vary: current });
		addVary(headers, "Accept-Encoding");
		assertEquals(headers.get("vary"), expected, String(current));
	}
});

test("compression: a streamed body is forwarded chunk by chunk, not held until it closes", async () => {
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	const encoder = new TextEncoder();
	const source = new ReadableStream<Uint8Array>({
		async start(controller) {
			controller.enqueue(encoder.encode('{"messages":[' + '"x",'.repeat(400)));
			await held;
			controller.enqueue(encoder.encode('"last"]}'));
			controller.close();
		},
	});
	const res = applyCompression(
		get(),
		new Response(source, { headers: { "content-type": "application/json" } }),
	);
	assertEquals(res.headers.get("content-encoding"), "gzip");
	const reader = res.body!.getReader();
	const first = await Promise.race([
		reader.read(),
		new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), 2000)),
	]);
	assert(first !== "timeout", "the first compressed bytes leave before the source closes");
	assert(!first.done && first.value.byteLength > 0);
	release();
	const chunks: Uint8Array<ArrayBuffer>[] = [first.value];
	for (let next = await reader.read(); !next.done; next = await reader.read()) {
		chunks.push(next.value);
	}
	const text = await new Response(
		new Blob(chunks).stream().pipeThrough(new DecompressionStream("gzip")),
	).text();
	assertEquals(JSON.parse(text).messages.at(-1), "last");
});
// #endregion

// #region [Middleware]
/** The routes the middleware tests ask, by file name under `routes/`. */
const ROUTES: Record<string, () => Response | Promise<Response>> = {
	page: () => html(),
	since: async () => {
		await new Promise((resolve) => setTimeout(resolve, 50));
		return Response.json(
			{
				messages: Array.from({ length: 60 }, (_, i) => ({ id: `msg-${i}`, body: "hello there" })),
			},
			{ headers: { etag: '"msg-59~2026-12-11T09:30:00.123456Z"', "cache-control": "no-store" } },
		);
	},
	"since-quiet": () => new Response(null, { status: 304, headers: { etag: '"msg-59"' } }),
	"logo.png": () =>
		new Response(new Uint8Array(4096), { headers: { "content-type": "image/png" } }),
};

/** The page app over {@link ROUTES}, with `compression` as its one layer, as `server.ts` puts it first. */
function appWith(
	mode: "production" | "development",
	options: CompressionOptions = {},
): (req: Request) => Promise<Response> {
	const app = loadPageApp({
		files: {
			routes: Object.fromEntries(
				Object.entries(ROUTES).map(([name, GET]) => [
					`/routes/${name}.ts`,
					() => Promise.resolve({ handler: { GET } }),
				]),
			),
			middlewares: {},
			layouts: {},
			apps: {},
			errors: {},
		},
		env: { assets: { boot: "", entryAssets: [], islands: {} }, basePath: "" },
		use: [compression(options) as unknown as Layer<State>],
		config: { root: ".", basePath: "", mode, trustProxy: false },
	});
	return async (req) => await (await app)(req);
}

test("compression middleware: production pages are gzipped; HEAD and binaries are not", async () => {
	const serve = appWith("production");
	const page = await serve(get("/page"));
	assertEquals(page.headers.get("content-encoding"), "gzip");
	assertEquals(await gunzip(page), BIG);

	const head = await serve(get("/page", {}, "HEAD"));
	assertEquals(head.headers.get("content-encoding"), null);

	const png = await serve(get("/logo.png"));
	assertEquals(png.headers.get("content-encoding"), null);
	assertEquals((await png.arrayBuffer()).byteLength, 4096);
});

test("compression middleware: the long-poll's answer is compressed and its tag still parses; its 304 is untouched", async () => {
	const serve = appWith("production");
	const answer = await serve(get("/since"));
	assertEquals(answer.status, 200);
	assertEquals(answer.headers.get("content-encoding"), "gzip");
	assertEquals(answer.headers.get("cache-control"), "no-store");
	assertEquals(parseSinceEtag(answer.headers.get("etag")), {
		newest: "msg-59",
		mark: "2026-12-11T09:30:00.123456Z",
	});
	assertEquals(JSON.parse(await gunzip(answer)).messages.length, 60);

	const quiet = await serve(get("/since-quiet"));
	assertEquals(quiet.status, 304);
	assertEquals(quiet.headers.get("content-encoding"), null);
	assertEquals(quiet.headers.get("etag"), '"msg-59"');
});

test("compression middleware: development answers pass through", async () => {
	const page = await appWith("development")(get("/page"));
	assertEquals(page.headers.get("content-encoding"), null);
	assertEquals(page.headers.get("vary"), null);
	assertEquals(await page.text(), BIG);
});

test("compression middleware: `development: true` passes through even where the mode reads production (the Vite dev server)", async () => {
	// `ctx.config.mode` reads "production" under `deno task dev` too, so server.ts passes IS_DEV.
	const page = await appWith("production", { development: true })(get("/page"));
	assertEquals(page.headers.get("content-encoding"), null);
	assertEquals(page.headers.get("vary"), null);
	assertEquals(await page.text(), BIG);
	const built = await appWith("production", { development: false })(get("/page"));
	assertEquals(built.headers.get("content-encoding"), "gzip");
});
// #endregion
