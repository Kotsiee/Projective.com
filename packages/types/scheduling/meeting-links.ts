import { z } from "zod";
import type { MeetingProvider } from "./meeting.ts";

/**
 * meeting-links — which addresses a host may paste as an entry's room (Decision #700).
 *
 * A pasted link becomes the door every invitee walks through, so "any https address" was the wrong
 * bar: an Instagram profile, a Wikipedia page or a stranger's blog would be sent to a guest list as
 * "Join". The rule is an ALLOW-LIST of conferencing and collaboration apps, matched on the exact host
 * or a subdomain of it (so `zoom.us.example.com` is refused, not read as Zoom), plus two live-stream
 * platforms that are accepted only while a stream is live or scheduled.
 *
 * Pure and IO-free, so the composer and the save door run one implementation. The live-stream half
 * cannot be decided here: {@link checkMeetingLink} names the stream ({@link LiveStreamRef}) and the
 * server asks the platform whether it is on (`live-stream-check.ts` in the scheduling service).
 */

// #region Vocabulary
/** Every app a pasted link may belong to. */
export type MeetingPlatform =
	| "google_meet"
	| "zoom"
	| "teams"
	| "whereby"
	| "around"
	| "discord"
	| "slack"
	| "zoho"
	| "jitsi"
	| "webex"
	| "goto"
	| "riverside"
	| "cal_video"
	| "youtube"
	| "twitch";

/** A live stream a link points at, for the server to check is on air or scheduled. */
export type LiveStreamRef =
	| { platform: "youtube"; videoId: string }
	| { platform: "twitch"; channel: string };

/** The outcome of {@link checkMeetingLink}. */
export type MeetingLinkCheck =
	| {
		ok: true;
		/** The link as parsed, trimmed and normalised by `URL`. */
		url: string;
		/** The room vocabulary the entry stores: a known provider, else `custom`. */
		provider: MeetingProvider;
		platform: MeetingPlatform;
		/** The app's name, to label the room with. */
		label: string;
		/** Set for a live-stream link, which is accepted only once the server has checked it is on. */
		stream: LiveStreamRef | null;
	}
	| { ok: false; message: string };

/** One supported app, as Help and the composer list them. */
export interface MeetingPlatformInfo {
	platform: MeetingPlatform;
	label: string;
	/** The addresses it is accepted from, as a reader would write them. */
	hosts: string;
	/** Accepted only while live or scheduled. */
	stream: boolean;
}

/** The apps a link may come from, in the order Help lists them. */
export const MEETING_PLATFORMS: readonly MeetingPlatformInfo[] = [
	{ platform: "google_meet", label: "Google Meet", hosts: "meet.google.com", stream: false },
	{ platform: "zoom", label: "Zoom", hosts: "zoom.us", stream: false },
	{
		platform: "teams",
		label: "Microsoft Teams",
		hosts: "teams.microsoft.com, teams.live.com",
		stream: false,
	},
	{ platform: "whereby", label: "Whereby", hosts: "whereby.com", stream: false },
	{ platform: "around", label: "Around", hosts: "around.co", stream: false },
	{
		platform: "discord",
		label: "Discord",
		hosts: "discord.gg, discord.com/channels, discord.com/events",
		stream: false,
	},
	{
		platform: "slack",
		label: "Slack huddle",
		hosts: "app.slack.com/huddle, *.slack.com",
		stream: false,
	},
	{
		platform: "zoho",
		label: "Zoho Meeting",
		hosts: "meet.zoho.com (and regional domains)",
		stream: false,
	},
	{ platform: "jitsi", label: "Jitsi Meet", hosts: "meet.jit.si", stream: false },
	{ platform: "webex", label: "Webex", hosts: "webex.com", stream: false },
	{ platform: "goto", label: "GoTo Meeting", hosts: "meet.goto.com", stream: false },
	{ platform: "riverside", label: "Riverside", hosts: "riverside.fm", stream: false },
	{ platform: "cal_video", label: "Cal Video", hosts: "app.cal.com/video", stream: false },
	{
		platform: "youtube",
		label: "YouTube Live",
		hosts: "youtube.com/live, youtube.com/watch, youtu.be",
		stream: true,
	},
	{ platform: "twitch", label: "Twitch", hosts: "twitch.tv/<channel>", stream: true },
];

const LABEL: Record<MeetingPlatform, string> = Object.fromEntries(
	MEETING_PLATFORMS.map((p) => [p.platform, p.label]),
) as Record<MeetingPlatform, string>;
// #endregion

// #region Messages
/** The refusals, in one place so the composer and the save door say the same thing. */
export const MEETING_LINK_REFUSAL = {
	notUrl: "That is not a web address — paste the full https:// link.",
	notHttps: "Meeting links must start with https://.",
	credentials: "That link carries a username or password. Paste the plain meeting link.",
	notSupported:
		"That link isn't from a meeting app we support. Use Google Meet, Zoom, Teams, Whereby, Discord, Slack, Jitsi, Webex or another app listed in Help.",
	noRoom: "That is the app's home page, not a meeting. Paste the link to the meeting itself.",
	youtubeShape:
		"Paste a YouTube live stream — youtube.com/live/…, a youtube.com/watch?v=… link or youtu.be/… — not a channel or a Short.",
	twitchShape: "Paste the Twitch channel's own link, twitch.tv/<channel>.",
	twitchVod:
		"That is a past Twitch broadcast. Paste the channel's link, twitch.tv/<channel>, for a stream that is live or scheduled.",
} as const;
// #endregion

// #region Matching
/** Whether `host` is `domain` or a subdomain of it — never a lookalike such as `zoom.us.example.com`. */
function under(host: string, domain: string): boolean {
	return host === domain || host.endsWith(`.${domain}`);
}

/** The path's segments, without empty ones. */
function segments(url: URL): string[] {
	return url.pathname.split("/").filter(Boolean);
}

/** Zoho Meeting's own data-centre domains. A free `meet.zoho.*` would admit any `zoho.<tld>` owner. */
const ZOHO_HOSTS = new Set(
	["com", "eu", "in", "com.au", "jp", "ca", "sa", "uk", "com.cn"].map((tld) => `meet.zoho.${tld}`),
);

/** Slack's own subdomains that are not a workspace. */
const SLACK_NOT_WORKSPACE = new Set(["www", "api", "status", "slack", "files", "hooks", "edgeapi"]);

/** Twitch's first path segments that are pages of Twitch's own, never a channel. */
const TWITCH_RESERVED = new Set([
	"directory",
	"downloads",
	"drops",
	"embed",
	"friends",
	"inventory",
	"jobs",
	"messages",
	"moderator",
	"p",
	"payments",
	"popout",
	"prime",
	"search",
	"settings",
	"store",
	"subscriptions",
	"team",
	"turbo",
	"u",
	"videos",
	"wallet",
]);

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const TWITCH_LOGIN = /^[A-Za-z0-9_]{3,25}$/;

type Match =
	| { platform: MeetingPlatform; provider: MeetingProvider; stream?: LiveStreamRef }
	| { refuse: string }
	| null;

/** A conferencing link: its app, or `null` when the host is none of them. */
function conferencing(url: URL, host: string): Match {
	const path = segments(url);
	const room = (platform: MeetingPlatform, provider: MeetingProvider = "custom"): Match =>
		path.length > 0 ? { platform, provider } : { refuse: MEETING_LINK_REFUSAL.noRoom };

	if (host === "meet.google.com") return room("google_meet", "google");
	if (["zoom.us", "zoom.com", "zoomgov.com"].some((d) => under(host, d))) {
		return room("zoom", "zoom");
	}
	if (["teams.microsoft.com", "teams.live.com"].some((d) => under(host, d))) {
		return room("teams", "microsoft_teams");
	}
	if (under(host, "whereby.com")) return room("whereby");
	if (under(host, "around.co")) return room("around");
	if (host === "discord.gg") return room("discord", "discord");
	if (host === "discord.com" || host === "www.discord.com") {
		return path[0] === "channels" || path[0] === "events"
			? { platform: "discord", provider: "discord" }
			: { refuse: MEETING_LINK_REFUSAL.noRoom };
	}
	if (host === "app.slack.com") {
		return path[0] === "huddle" ? { platform: "slack", provider: "custom" } : {
			refuse: MEETING_LINK_REFUSAL.noRoom,
		};
	}
	if (under(host, "slack.com")) {
		const workspace = host.slice(0, -".slack.com".length);
		if (host === "slack.com" || SLACK_NOT_WORKSPACE.has(workspace) || workspace.includes(".")) {
			return { refuse: MEETING_LINK_REFUSAL.notSupported };
		}
		return room("slack");
	}
	if (ZOHO_HOSTS.has(host)) return room("zoho");
	if (host === "meet.jit.si") return room("jitsi");
	if (under(host, "webex.com")) return room("webex");
	if (host === "meet.goto.com") return room("goto");
	if (under(host, "riverside.fm")) return room("riverside");
	if (host === "app.cal.com") {
		return path[0] === "video" && path.length > 1
			? { platform: "cal_video", provider: "custom" }
			: { refuse: MEETING_LINK_REFUSAL.noRoom };
	}
	return null;
}

/** A live-stream link: the stream it names, or why it names none. `null` when it is neither platform. */
function streaming(url: URL, host: string): Match {
	const path = segments(url);
	if (host === "youtu.be") {
		return path.length === 1 && YOUTUBE_ID.test(path[0])
			? youtube(path[0])
			: { refuse: MEETING_LINK_REFUSAL.youtubeShape };
	}
	if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(host)) {
		const watched = url.searchParams.get("v");
		if (path.length === 1 && path[0] === "watch" && watched && YOUTUBE_ID.test(watched)) {
			return youtube(watched);
		}
		if (path.length === 2 && path[0] === "live" && YOUTUBE_ID.test(path[1])) {
			return youtube(path[1]);
		}
		return { refuse: MEETING_LINK_REFUSAL.youtubeShape };
	}
	if (["twitch.tv", "www.twitch.tv", "m.twitch.tv"].includes(host)) {
		if (path[0] === "videos" || path[1] === "videos" || path[1] === "clip" || path[1] === "v") {
			return { refuse: MEETING_LINK_REFUSAL.twitchVod };
		}
		if (
			path.length !== 1 || TWITCH_RESERVED.has(path[0].toLowerCase()) || !TWITCH_LOGIN.test(path[0])
		) {
			return { refuse: MEETING_LINK_REFUSAL.twitchShape };
		}
		const channel = path[0].toLowerCase();
		return { platform: "twitch", provider: "custom", stream: { platform: "twitch", channel } };
	}
	if (host === "clips.twitch.tv") return { refuse: MEETING_LINK_REFUSAL.twitchVod };
	return null;
}

function youtube(videoId: string): Match {
	return { platform: "youtube", provider: "custom", stream: { platform: "youtube", videoId } };
}
// #endregion

/**
 * Judge a pasted meeting link: an https address on a supported app, naming a room rather than the
 * app's home page. A live-stream link passes here with its {@link LiveStreamRef} set, and is accepted
 * only once the server confirms the stream is live or scheduled.
 */
export function checkMeetingLink(raw: string): MeetingLinkCheck {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		return { ok: false, message: MEETING_LINK_REFUSAL.notUrl };
	}
	if (url.protocol !== "https:") return { ok: false, message: MEETING_LINK_REFUSAL.notHttps };
	if (url.username || url.password) return { ok: false, message: MEETING_LINK_REFUSAL.credentials };
	// `URL` lower-cases the host; a trailing dot is the same host to DNS, and not to a comparison.
	const host = url.hostname.replace(/\.$/, "");
	const match = conferencing(url, host) ?? streaming(url, host);
	if (!match) return { ok: false, message: MEETING_LINK_REFUSAL.notSupported };
	if ("refuse" in match) return { ok: false, message: match.refuse };
	return {
		ok: true,
		url: url.href,
		provider: match.provider,
		platform: match.platform,
		label: LABEL[match.platform],
		stream: match.stream ?? null,
	};
}

/** The app a link belongs to, to label a pasted room with; `null` for a link the rule refuses. */
export function meetingLinkLabel(raw: string): string | null {
	const check = checkMeetingLink(raw);
	return check.ok ? check.label : null;
}

// #region Wire shapes
/** `POST /api/scheduling/meeting-link`: vet a pasted link before it is saved, the stream check included. */
export const MeetingLinkCheckInputSchema = z.object({ link: z.string().trim().min(1).max(600) });
export type MeetingLinkCheckInput = z.infer<typeof MeetingLinkCheckInputSchema>;

/** The server's answer to a link it accepts: as it will be saved, and a stream's state if it is one. */
export interface MeetingLinkVerdict {
	url: string;
	provider: MeetingProvider;
	platform: MeetingPlatform;
	label: string;
	/** A YouTube or Twitch stream's state when it was checked; `null` for a meeting room. */
	stream: "live" | "upcoming" | null;
}

/** `POST /api/scheduling/rooms`: give one of the caller's own entries a new generated room. */
export const RegenerateRoomInputSchema = z.object({ eventId: z.string().min(1).max(120) });
export type RegenerateRoomInput = z.infer<typeof RegenerateRoomInputSchema>;
// #endregion
