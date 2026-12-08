import type { LiveStreamRef } from "@projective/types/scheduling";

/**
 * live-stream-check — whether a YouTube or Twitch link a host pasted as an entry's room is a stream
 * that is live now or scheduled (Decision #700).
 *
 * `checkMeetingLink` (`@projective/types/scheduling`) decides the SHAPE — a watch, live or youtu.be
 * link, a bare Twitch channel — and names the stream. Whether that stream is ON is a fact only the
 * platform holds, so the save door asks it here, lightly:
 *
 *  - **YouTube**: the public watch page for the named video. Its player response carries `isLive` /
 *    `isLiveNow` for a stream on air and `isUpcoming` for a scheduled one; `isLiveContent` alone is a
 *    stream that has ended, and none of them is an ordinary video. No API key.
 *  - **Twitch**: with `TWITCH_CLIENT_ID` + `TWITCH_CLIENT_SECRET` set, the Helix API (an app token,
 *    then `streams` for live and `schedule` for an upcoming segment). Without them, the public channel
 *    page's `isLiveBroadcast`, which can say "live" but cannot see a schedule, so an offline channel is
 *    refused with that said.
 *
 * Every request goes to a URL built HERE from the parsed id — never to the address the host pasted —
 * so this cannot be pointed at an internal host. A check that cannot be completed REFUSES: an
 * unverified stream is exactly what the rule keeps out of a guest list.
 */

/** The answer: accepted with the state it was found in, or refused with the words to show. */
export type LiveStreamVerdict =
	| { ok: true; state: "live" | "upcoming" }
	| { ok: false; message: string };

/** `fetch`, injectable so the tests never reach the network. */
export type StreamFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The optional Twitch app credentials (`ServerEnv.twitchClientId` / `twitchClientSecret`). */
export interface TwitchCredentials {
	clientId: string;
	clientSecret: string;
}

export interface LiveStreamCheckOptions {
	fetch?: StreamFetch;
	twitch?: TwitchCredentials | null;
	/** Per request. */
	timeoutMs?: number;
	/** The clock a scheduled segment is judged against. */
	now?: number;
}

// #region Words
export const LIVE_STREAM_REFUSAL = {
	unreachable: "We couldn't check that stream just now. Try again in a moment.",
	youtubeMissing: "We couldn't find that YouTube video. Check the link and try again.",
	youtubeEnded:
		"That YouTube stream has ended. Paste a stream that is live now or scheduled to start.",
	youtubeVideo:
		"That is a regular YouTube video, not a live stream. Paste a live or scheduled stream.",
	twitchOffline:
		"That Twitch channel isn't live and has nothing scheduled. Paste it while the stream is on, or once one is scheduled.",
	twitchOfflineNoSchedule:
		"That Twitch channel isn't live right now. Paste it while the stream is on, or use a scheduled YouTube stream.",
	twitchMissing: "We couldn't find that Twitch channel. Check the link and try again.",
} as const;
// #endregion

// #region YouTube
/** What a watch page says a video is. Exported for the tests. */
export type YouTubeState = "live" | "upcoming" | "ended" | "video" | "missing";

/** Read a watch page's player response. Pure. */
export function youtubeStateFromHtml(html: string): YouTubeState {
	if (!html.includes('"videoDetails"') || /"playabilityStatus":\{"status":"ERROR"/.test(html)) {
		return "missing";
	}
	if (/"isLiveNow":true/.test(html) || /"isLive":true/.test(html)) return "live";
	if (/"isUpcoming":true/.test(html)) return "upcoming";
	if (/"isLiveContent":true/.test(html)) return "ended";
	return "video";
}

async function checkYouTube(
	videoId: string,
	get: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<LiveStreamVerdict> {
	const res = await get(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en`, {
		headers: {
			"Accept-Language": "en",
			// The EU consent interstitial has no player response; these accept-only cookies skip it.
			"Cookie": "CONSENT=YES+cb; SOCS=CAI",
		},
	});
	if (res.status === 404) return { ok: false, message: LIVE_STREAM_REFUSAL.youtubeMissing };
	if (!res.ok) return { ok: false, message: LIVE_STREAM_REFUSAL.unreachable };
	const state = youtubeStateFromHtml(await res.text());
	switch (state) {
		case "live":
		case "upcoming":
			return { ok: true, state };
		case "ended":
			return { ok: false, message: LIVE_STREAM_REFUSAL.youtubeEnded };
		case "video":
			return { ok: false, message: LIVE_STREAM_REFUSAL.youtubeVideo };
		default:
			return { ok: false, message: LIVE_STREAM_REFUSAL.youtubeMissing };
	}
}
// #endregion

// #region Twitch
/** Whether a public channel page says the channel is broadcasting. Pure; exported for the tests. */
export function twitchLiveFromHtml(html: string): boolean {
	return /"isLiveBroadcast"\s*:\s*true/.test(html);
}

/** One app token per credentials, reused until shortly before it expires. */
let twitchToken: { clientId: string; token: string; expiresAt: number } | null = null;

async function twitchAppToken(
	creds: TwitchCredentials,
	get: (url: string, init?: RequestInit) => Promise<Response>,
	now: number,
): Promise<string | null> {
	if (twitchToken && twitchToken.clientId === creds.clientId && twitchToken.expiresAt > now) {
		return twitchToken.token;
	}
	const res = await get("https://id.twitch.tv/oauth2/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			client_id: creds.clientId,
			client_secret: creds.clientSecret,
			grant_type: "client_credentials",
		}).toString(),
	});
	if (!res.ok) return null;
	const body = await res.json() as { access_token?: string; expires_in?: number };
	if (!body.access_token) return null;
	twitchToken = {
		clientId: creds.clientId,
		token: body.access_token,
		expiresAt: now + Math.max(60, (body.expires_in ?? 3600) - 300) * 1000,
	};
	return body.access_token;
}

async function checkTwitchHelix(
	channel: string,
	creds: TwitchCredentials,
	get: (url: string, init?: RequestInit) => Promise<Response>,
	now: number,
): Promise<LiveStreamVerdict> {
	const token = await twitchAppToken(creds, get, now);
	if (!token) return { ok: false, message: LIVE_STREAM_REFUSAL.unreachable };
	const headers = { "Client-Id": creds.clientId, "Authorization": `Bearer ${token}` };
	const helix = (path: string) => get(`https://api.twitch.tv/helix/${path}`, { headers });

	const users = await helix(`users?login=${encodeURIComponent(channel)}`);
	if (!users.ok) return { ok: false, message: LIVE_STREAM_REFUSAL.unreachable };
	const user = ((await users.json()) as { data?: { id: string }[] }).data?.[0];
	if (!user) return { ok: false, message: LIVE_STREAM_REFUSAL.twitchMissing };

	const streams = await helix(`streams?user_id=${encodeURIComponent(user.id)}`);
	if (!streams.ok) return { ok: false, message: LIVE_STREAM_REFUSAL.unreachable };
	if (((await streams.json()) as { data?: unknown[] }).data?.length) {
		return { ok: true, state: "live" };
	}

	// 404 is Helix's answer for a channel with no schedule at all.
	const schedule = await helix(`schedule?broadcaster_id=${encodeURIComponent(user.id)}&first=5`);
	if (schedule.status === 404) return { ok: false, message: LIVE_STREAM_REFUSAL.twitchOffline };
	if (!schedule.ok) return { ok: false, message: LIVE_STREAM_REFUSAL.unreachable };
	const segments = ((await schedule.json()) as {
		data?: { segments?: { start_time: string; canceled_until?: string | null }[] | null };
	}).data?.segments ?? [];
	const upcoming = segments.some((s) => !s.canceled_until && Date.parse(s.start_time) > now);
	return upcoming ? { ok: true, state: "upcoming" } : {
		ok: false,
		message: LIVE_STREAM_REFUSAL.twitchOffline,
	};
}

async function checkTwitchPage(
	channel: string,
	get: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<LiveStreamVerdict> {
	const res = await get(`https://www.twitch.tv/${encodeURIComponent(channel)}`, {
		headers: { "Accept-Language": "en" },
	});
	if (!res.ok) return { ok: false, message: LIVE_STREAM_REFUSAL.unreachable };
	return twitchLiveFromHtml(await res.text())
		? { ok: true, state: "live" }
		: { ok: false, message: LIVE_STREAM_REFUSAL.twitchOfflineNoSchedule };
}
// #endregion

/**
 * Ask the platform whether a stream is live now or scheduled. Never throws: a timeout or a network
 * failure is a refusal that says the check could not be made.
 */
export async function verifyLiveStream(
	stream: LiveStreamRef,
	options: LiveStreamCheckOptions = {},
): Promise<LiveStreamVerdict> {
	const base = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
	const timeoutMs = options.timeoutMs ?? 6_000;
	const get = (url: string, init: RequestInit = {}) =>
		base(url, { ...init, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
	const now = options.now ?? Date.now();
	try {
		if (stream.platform === "youtube") return await checkYouTube(stream.videoId, get);
		return options.twitch
			? await checkTwitchHelix(stream.channel, options.twitch, get, now)
			: await checkTwitchPage(stream.channel, get);
	} catch (error) {
		console.error("[scheduling:live-stream]", error instanceof Error ? error.message : error);
		return { ok: false, message: LIVE_STREAM_REFUSAL.unreachable };
	}
}

/** Forget the cached Twitch token. Tests only. */
export function resetTwitchTokenForTests(): void {
	twitchToken = null;
}
