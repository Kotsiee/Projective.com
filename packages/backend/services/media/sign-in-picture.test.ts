import { assert, assertEquals, assertFalse } from "@std/assert";
import { afterEach, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import process from "node:process";
import { test } from "@projective/testing";
import { SignInPictureParamsSchema } from "@projective/types/user";
import { setSharedStoreForTesting } from "../../core/kv.ts";
import { memoryStore } from "../../core/shared-store-memory.ts";
import {
	codeLinesMatching,
	isTestPath,
	REPO,
	sourceFiles,
} from "../../core/source-scan.testing.ts";
import type { LinkTransport, RawResponse } from "../files/link-fetch.ts";
import {
	isSignedPicture,
	personAvatarUrl,
	SIGN_IN_PICTURE_PATH,
	signInPictureHref,
} from "./sign-in-picture-href.ts";
import {
	PICTURE_FRESH_MS,
	PICTURE_HELD_MS,
	PICTURE_MAX_BYTES,
	readSignInPicture,
	resetSignInPicturesForTesting,
	UPSTREAM_RULE,
} from "./sign-in-picture.ts";

// #region Fixtures
const GOOGLE = "https://lh3.googleusercontent.com/a/ACg8oc-Face_1=s96-c";
const UPLOADED = "https://db.example.co/storage/v1/object/public/avatars/u1/sm.webp";
const ROOT = "test-root-secret";

/** Bytes that sniff as WebP, ending in `mark` so one picture can be told from another. */
function webp(mark: number): Uint8Array {
	return new Uint8Array([
		...new TextEncoder().encode("RIFF"),
		0,
		0,
		0,
		0,
		...new TextEncoder().encode("WEBPVP8 "),
		mark,
	]);
}

function answer(
	status: number,
	body: Uint8Array = new Uint8Array(0),
	headers: Record<string, string> = {},
): RawResponse {
	return { status, headers: new Headers(headers), body, truncated: false };
}

/** Google, answering each read from `replies` in turn (the last one repeats). */
function google(...replies: RawResponse[]): { transport: LinkTransport; asked: string[] } {
	const asked: string[] = [];
	return {
		asked,
		transport: {
			resolve: () => Promise.resolve(["142.250.1.1"]),
			request(url) {
				asked.push(url.href);
				return Promise.resolve(replies[Math.min(asked.length, replies.length) - 1]);
			},
		},
	};
}

/** The params of the address the server mints for `url`. */
function paramsOf(url: string) {
	const query = new URL(signInPictureHref(url), "http://app.test").searchParams;
	return SignInPictureParamsSchema.parse({ p: query.get("p"), s: query.get("s") });
}

/** Let a background renewal finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

let heldRoot: string | undefined;
beforeEach(() => {
	heldRoot = process.env.SUPABASE_SERVICE_ROLE_KEY;
	process.env.SUPABASE_SERVICE_ROLE_KEY = ROOT;
	resetSignInPicturesForTesting();
});
afterEach(() => {
	if (heldRoot === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
	else process.env.SUPABASE_SERVICE_ROLE_KEY = heldRoot;
	setSharedStoreForTesting(undefined);
});
// #endregion

// #region The address
test("href: a Google picture gets one signed address on this site, whatever size Google wrote", () => {
	const href = signInPictureHref(GOOGLE);
	assert(href.startsWith(`${SIGN_IN_PICTURE_PATH}?p=lh3/a/ACg8oc-Face_1&s=`), href);
	assertEquals(signInPictureHref(GOOGLE.replace("=s96-c", "=s512-c")), href);
	assertEquals(signInPictureHref(GOOGLE.replace("=s96-c", "")), href);
	assert(isSignedPicture(paramsOf(GOOGLE)));
});

test("href: an altered name or signature is refused", () => {
	const params = paramsOf(GOOGLE);
	assertFalse(isSignedPicture({ ...params, p: "lh3/a/someone-else" }));
	assertFalse(isSignedPicture({ ...params, s: "A".repeat(22) }));
	process.env.SUPABASE_SERVICE_ROLE_KEY = "another root";
	assertFalse(isSignedPicture(params));
});

test("href: anything but a Google account picture, and a server with no secret, keeps the URL", () => {
	for (
		const url of [
			"https://images.unsplash.com/photo-1?w=96",
			"https://lh3.googleusercontent.com/drive-storage/T=s220",
			"https://docs.googleusercontent.com/a/x",
		]
	) assertEquals(signInPictureHref(url), url);
	delete process.env.SUPABASE_SERVICE_ROLE_KEY;
	assertEquals(signInPictureHref(GOOGLE), GOOGLE);
});

test("params: a name can carry no other host, scheme, query or size", () => {
	const s = "A".repeat(22);
	for (
		const p of [
			"evil.example/a/x",
			"lh3/../x",
			"lh3/a/x=s99",
			"lh3/a/x?y",
			"lh3//a",
			"lh3/a",
			"https://lh3/a/x",
		]
	) {
		assertFalse(SignInPictureParamsSchema.safeParse({ p, s }).success, p);
	}
});

test("the avatar rule: an upload wins, a Google picture is ours, a stranger's URL is dropped", () => {
	assertEquals(personAvatarUrl({ uploaded: UPLOADED, oauth: GOOGLE }), UPLOADED);
	assertEquals(personAvatarUrl({ oauth: GOOGLE }), signInPictureHref(GOOGLE));
	assertEquals(personAvatarUrl({ oauth: "https://evil.example/x.png" }), null);
	assertEquals(personAvatarUrl({}), null);
});

test("no service sends the provider's own URL: only personAvatarUrl applies the avatar rule", () => {
	const offenders: string[] = [];
	for (const path of sourceFiles(["packages/backend", "apps/web"])) {
		if (isTestPath(path) || path.endsWith("media/sign-in-picture-href.ts")) continue;
		const lines = codeLinesMatching(
			readFileSync(new URL(path, REPO), "utf8"),
			/\bresolveAvatarUrl\s*\(/,
		);
		for (const line of lines) offenders.push(`${path}:${line}`);
	}
	assertEquals(offenders, [], "call personAvatarUrl (media/sign-in-picture-href.ts) instead");
});
// #endregion

// #region The copy
test("copy: read once at 192px WebP, then served without asking Google", async () => {
	setSharedStoreForTesting(memoryStore());
	const { transport, asked } = google(answer(200, webp(1)));
	const params = paramsOf(GOOGLE);
	const both = await Promise.all([
		readSignInPicture(params, { transport }),
		readSignInPicture(params, { transport }),
	]);
	const later = await readSignInPicture(params, { transport });
	assertEquals(asked, ["https://lh3.googleusercontent.com/a/ACg8oc-Face_1=s192-c-rw"]);
	for (const res of [...both, later]) {
		assertEquals([res.ok, res.data?.contentType], [true, "image/webp"]);
		assertEquals(res.data?.bytes, webp(1));
	}
});

test("copy: past a day the copy still shows, and a 429 on renewal leaves it in place", async () => {
	let at = 1_000_000;
	const now = () => at;
	setSharedStoreForTesting(memoryStore({ now }));
	const { transport, asked } = google(answer(200, webp(1)), answer(429), answer(200, webp(2)));
	const params = paramsOf(GOOGLE);
	const read = async () => (await readSignInPicture(params, { transport, now })).data?.bytes;

	assertEquals(await read(), webp(1));
	at += PICTURE_FRESH_MS;
	assertEquals(await read(), webp(1), "stale, and the renewal it starts is refused");
	await settle();
	assertEquals(await read(), webp(1), "still there after the 429");
	await settle();
	assertEquals(asked.length, 2, "and Google is left alone while it asked for quiet");

	at += 61_000;
	assertEquals(await read(), webp(1));
	await settle();
	assertEquals(await read(), webp(2), "renewed once the wait has passed");

	at += PICTURE_HELD_MS + 1;
	assertEquals(await read(), webp(2), "past the hold it is read afresh");
	assertEquals(asked.length, 4);
});

test("copy: with none yet, a 429 is a 503 and quiets every picture for as long as Google says", async () => {
	let at = 1_000_000;
	const now = () => at;
	setSharedStoreForTesting(memoryStore({ now }));
	const { transport, asked } = google(
		answer(429, undefined, { "retry-after": "120" }),
		answer(200, webp(1)),
	);
	const other = paramsOf("https://lh3.googleusercontent.com/a/another=s96-c");
	assertEquals((await readSignInPicture(paramsOf(GOOGLE), { transport, now })).status, 503);
	at += 119_000;
	assertEquals((await readSignInPicture(other, { transport, now })).status, 503);
	assertEquals(asked.length, 1);
	at += 1_000;
	assertEquals((await readSignInPicture(other, { transport, now })).ok, true);
});

test("copy: a picture Google does not have is a 404, asked for once", async () => {
	setSharedStoreForTesting(memoryStore());
	const { transport, asked } = google(answer(400, new TextEncoder().encode("<html>")));
	const params = paramsOf(GOOGLE);
	assertEquals((await readSignInPicture(params, { transport })).status, 404);
	assertEquals((await readSignInPicture(params, { transport })).status, 404);
	assertEquals(asked.length, 1);
});

test("copy: bytes that are not a picture, or too many of them, are never served", async () => {
	for (
		const reply of [
			answer(200, new TextEncoder().encode("<html><script>")),
			{ ...answer(200, webp(1)), truncated: true },
		]
	) {
		setSharedStoreForTesting(memoryStore());
		resetSignInPicturesForTesting();
		const { transport } = google(reply);
		assertEquals((await readSignInPicture(paramsOf(GOOGLE), { transport })).status, 404);
	}
});

test("copy: the largest picture fits the shared tier", async () => {
	setSharedStoreForTesting(memoryStore());
	const big = new Uint8Array(PICTURE_MAX_BYTES);
	big.set(webp(1));
	const { transport, asked } = google(answer(200, big));
	await readSignInPicture(paramsOf(GOOGLE), { transport });
	assertEquals(
		(await readSignInPicture(paramsOf(GOOGLE), { transport })).data?.bytes.length,
		big.length,
	);
	assertEquals(asked.length, 1);
});

test("copy: an unsigned address never reaches Google, and signed ones stop at the ceiling", async () => {
	setSharedStoreForTesting(memoryStore());
	const { transport, asked } = google(answer(200, webp(1)));
	const forged = { ...paramsOf(GOOGLE), p: "lh3/a/picked-by-a-stranger" };
	assertEquals((await readSignInPicture(forged, { transport })).status, 404);
	assertEquals(asked.length, 0);

	for (let i = 0; i <= UPSTREAM_RULE.max; i++) {
		const res = await readSignInPicture(
			paramsOf(`https://lh3.googleusercontent.com/a/n${i}=s96-c`),
			{ transport, now: () => 5_000_000 },
		);
		assertEquals(res.status, i < UPSTREAM_RULE.max ? 200 : 503);
	}
});
// #endregion
