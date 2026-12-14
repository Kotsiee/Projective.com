import { assert, assertEquals } from "@std/assert";
import { remuxOnNode, VIDEO_UNREADABLE } from "./video-remux.ts";
import { test } from "@projective/testing";

// #region Fixtures
const NODE = { url: "http://127.0.0.1:8443", token: "t".repeat(64) };

/** The smallest bytes the sniffer reads as an MP4: an `ftyp` box with the `isom` brand. */
function mp4Bytes(): Uint8Array {
	const box = new Uint8Array(32);
	new DataView(box.buffer).setUint32(0, 32);
	box.set(new TextEncoder().encode("ftypisom"), 4);
	box.set(new TextEncoder().encode("isomiso2mp41"), 16);
	return box;
}

async function hex(bytes: Uint8Array): Promise<string> {
	const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
	return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const VIDEO = { bytes: mp4Bytes(), mime: "video/mp4", ext: "mp4" };
// #endregion

test("remux — the video and its purpose go to /remux/video with the bearer; the answer is the stripped file", async () => {
	const body = mp4Bytes();
	let seen: { url: string; init: RequestInit } | null = null;
	const out = await remuxOnNode(NODE, VIDEO, "showcase", "item-1", async (url, init) => {
		seen = { url, init };
		return new Response(body as BodyInit, {
			status: 200,
			headers: {
				"content-type": "video/mp4",
				"x-content-sha256": await hex(body),
				"x-remux-version": "ffmpeg 7.1",
			},
		});
	});
	assertEquals(out.kind, "remuxed");
	if (out.kind !== "remuxed") return;
	assertEquals([out.mime, out.ext, out.ffmpeg], ["video/mp4", "mp4", "ffmpeg 7.1"]);
	assertEquals(out.bytes, body);
	const s = seen as unknown as { url: string; init: RequestInit };
	assertEquals(s.url, "http://127.0.0.1:8443/remux/video");
	assertEquals(
		(s.init.headers as Record<string, string>).authorization,
		`Bearer ${"t".repeat(64)}`,
	);
	const form = s.init.body as FormData;
	assertEquals(form.get("purpose"), "showcase");
	assert(form.get("video") instanceof Blob);
});

test("remux — a body that does not hash to the node's header is not trusted (unavailable)", async () => {
	const out = await remuxOnNode(NODE, VIDEO, "showcase", "item-1", () =>
		Promise.resolve(
			new Response(mp4Bytes() as BodyInit, {
				status: 200,
				headers: { "content-type": "video/mp4", "x-content-sha256": "0".repeat(64) },
			}),
		));
	assertEquals(out, { kind: "unavailable" });
});

test("remux — an answer that is not a showcase video is refused, whatever the node called it", async () => {
	const text = new TextEncoder().encode("this is a text file renamed video.mp4\n");
	const out = await remuxOnNode(
		NODE,
		VIDEO,
		"showcase",
		"item-1",
		async () =>
			new Response(text as BodyInit, {
				status: 200,
				headers: { "content-type": "video/mp4", "x-content-sha256": await hex(text) },
			}),
	);
	assertEquals(out, { kind: "refused", message: VIDEO_UNREADABLE });
});

test("remux — the node's 415, 413 and 400 refuse; its 503, a 401 and no answer are unavailable", async () => {
	for (const status of [415, 413, 400]) {
		const out = await remuxOnNode(
			NODE,
			VIDEO,
			"showcase",
			"i",
			() => Promise.resolve(Response.json({ error: "unsupported_media" }, { status })),
		);
		assertEquals(out, { kind: "refused", message: VIDEO_UNREADABLE }, String(status));
	}
	for (const status of [503, 401, 500]) {
		const out = await remuxOnNode(
			NODE,
			VIDEO,
			"showcase",
			"i",
			() => Promise.resolve(Response.json({ error: "x" }, { status })),
		);
		assertEquals(out, { kind: "unavailable" }, String(status));
	}
	const none = await remuxOnNode(
		NODE,
		VIDEO,
		"showcase",
		"i",
		() => Promise.reject(new TypeError("refused")),
	);
	assertEquals(none, { kind: "unavailable" });
});
