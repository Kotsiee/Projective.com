import { assertEquals, assertRejects } from "@std/assert";
import { MediaRejectedError } from "./pipeline.ts";
import { readPoster, VIDEO_REFUSED, writeRendition } from "./showcase-rendition.ts";
import { test } from "@projective/testing";

// A showcase slot takes a video since T&S SN5 (remuxed and screened, writeVideoRendition); a target
// that is a still (an avatar, a group photo) still refuses one before anything is read or written.
test("writeRendition: a video offered for a still-only target is refused before anything is read", async () => {
	await assertRejects(
		() =>
			writeRendition(
				{ type: "user", id: "u1" },
				{ userId: "u1", accessToken: "t" } as Parameters<typeof writeRendition>[1],
				{
					id: "a1",
					name: "clip.mp4",
					kind: "video",
					mimeType: "video/mp4",
					bucket: "personal",
					path: "u1/a1/clip.mp4",
					width: 1920,
					height: 1080,
					durationMs: 4000,
					metadata: null,
					tiers: {},
				},
				{ target: "avatar" },
			),
		MediaRejectedError,
		VIDEO_REFUSED,
	);
});

test("readPoster: the library's largest tier, else the capture the /files hub kept in metadata, else none", async () => {
	const reads: string[] = [];
	const read = (bucket: string, path: string) => {
		reads.push(`${bucket}/${path}`);
		return Promise.resolve(new Uint8Array([1]));
	};
	const tiers = {
		md: { bucket: "personal", path: "u1/a1/md.webp", width: 1280, height: 720 },
		lg: { bucket: "personal", path: "u1/a1/lg.webp", width: 2560, height: 1440 },
	};
	assertEquals(await readPoster({ tiers, metadata: null }, read), new Uint8Array([1]));
	assertEquals(reads, ["personal/u1/a1/lg.webp"]);

	const capture = `data:image/jpeg;base64,${btoa("\xff\xd8\xff\xe0jpeg")}`;
	const fromHub = await readPoster({
		tiers: {},
		metadata: { media: { kind: "video", posterDataUrl: capture } },
	}, read);
	assertEquals(fromHub?.subarray(0, 3), new Uint8Array([0xff, 0xd8, 0xff]));
	assertEquals(reads.length, 1);

	assertEquals(
		await readPoster(
			{ tiers: {}, metadata: { media: { kind: "video", posterDataUrl: null } } },
			read,
		),
		null,
	);
	assertEquals(await readPoster({ tiers: {}, metadata: null }, read), null);
});
