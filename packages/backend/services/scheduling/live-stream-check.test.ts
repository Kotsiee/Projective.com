import { assertEquals } from "@std/assert";
import {
	LIVE_STREAM_REFUSAL,
	resetTwitchTokenForTests,
	twitchLiveFromHtml,
	verifyLiveStream,
	youtubeStateFromHtml,
} from "./live-stream-check.ts";
import { test } from "@projective/testing";

const page = (player: string) =>
	`<html><script>var ytInitialPlayerResponse = {"videoDetails":{${player}}};</script></html>`;
const html = (body: string, status = 200) => () => Promise.resolve(new Response(body, { status }));

test("a watch page says live, scheduled, ended, ordinary or missing", () => {
	assertEquals(youtubeStateFromHtml(page('"isLive":true,"isLiveContent":true')), "live");
	assertEquals(youtubeStateFromHtml(page('"isLiveContent":true,"isUpcoming":true')), "upcoming");
	assertEquals(youtubeStateFromHtml(page('"isLiveContent":true')), "ended");
	assertEquals(youtubeStateFromHtml(page('"isLiveContent":false')), "video");
	assertEquals(youtubeStateFromHtml("<html>consent</html>"), "missing");
	assertEquals(
		youtubeStateFromHtml(`{"playabilityStatus":{"status":"ERROR"},"videoDetails":{}}`),
		"missing",
	);
});

test("only a live or scheduled YouTube stream is accepted", async () => {
	const ref = { platform: "youtube", videoId: "dQw4w9WgXcQ" } as const;
	assertEquals(
		await verifyLiveStream(ref, { fetch: html(page('"isLive":true')) }),
		{ ok: true, state: "live" },
	);
	assertEquals(
		await verifyLiveStream(ref, { fetch: html(page('"isUpcoming":true')) }),
		{ ok: true, state: "upcoming" },
	);
	assertEquals(
		await verifyLiveStream(ref, { fetch: html(page('"isLiveContent":true')) }),
		{ ok: false, message: LIVE_STREAM_REFUSAL.youtubeEnded },
	);
	assertEquals(
		await verifyLiveStream(ref, { fetch: html(page('"title":"x"')) }),
		{ ok: false, message: LIVE_STREAM_REFUSAL.youtubeVideo },
	);
});

test("the request goes to an address built from the id, never the pasted one", async () => {
	const asked: string[] = [];
	await verifyLiveStream({ platform: "youtube", videoId: "dQw4w9WgXcQ" }, {
		fetch: (url) => {
			asked.push(url);
			return Promise.resolve(new Response(page('"isLive":true')));
		},
	});
	assertEquals(asked, ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&hl=en"]);
});

test("a check that cannot be made refuses rather than accepts", async () => {
	const ref = { platform: "youtube", videoId: "dQw4w9WgXcQ" } as const;
	assertEquals(
		await verifyLiveStream(ref, { fetch: () => Promise.reject(new Error("offline")) }),
		{ ok: false, message: LIVE_STREAM_REFUSAL.unreachable },
	);
	assertEquals(
		await verifyLiveStream(ref, { fetch: html("", 503) }),
		{ ok: false, message: LIVE_STREAM_REFUSAL.unreachable },
	);
});

test("without Twitch credentials a channel is accepted only while live", async () => {
	const ref = { platform: "twitch", channel: "somestreamer" } as const;
	assertEquals(twitchLiveFromHtml('{"isLiveBroadcast":true}'), true);
	assertEquals(
		await verifyLiveStream(ref, { fetch: html('<script>{"isLiveBroadcast":true}</script>') }),
		{ ok: true, state: "live" },
	);
	assertEquals(
		await verifyLiveStream(ref, { fetch: html("<html></html>") }),
		{ ok: false, message: LIVE_STREAM_REFUSAL.twitchOfflineNoSchedule },
	);
});

test("with Twitch credentials a scheduled segment is accepted and an empty schedule refused", async () => {
	const now = Date.parse("2026-12-08T12:00:00Z");
	const helix = (schedule: Response) => (url: string) => {
		if (url.startsWith("https://id.twitch.tv")) {
			return Promise.resolve(Response.json({ access_token: "t", expires_in: 3600 }));
		}
		if (url.includes("/users?")) return Promise.resolve(Response.json({ data: [{ id: "42" }] }));
		if (url.includes("/streams?")) return Promise.resolve(Response.json({ data: [] }));
		return Promise.resolve(schedule);
	};
	const twitch = { clientId: "id", clientSecret: "secret" };
	const ref = { platform: "twitch", channel: "somestreamer" } as const;

	resetTwitchTokenForTests();
	assertEquals(
		await verifyLiveStream(ref, {
			now,
			twitch,
			fetch: helix(
				Response.json({ data: { segments: [{ start_time: "2026-12-09T18:00:00Z" }] } }),
			),
		}),
		{ ok: true, state: "upcoming" },
	);
	resetTwitchTokenForTests();
	assertEquals(
		await verifyLiveStream(ref, { now, twitch, fetch: helix(new Response(null, { status: 404 })) }),
		{ ok: false, message: LIVE_STREAM_REFUSAL.twitchOffline },
	);
});
