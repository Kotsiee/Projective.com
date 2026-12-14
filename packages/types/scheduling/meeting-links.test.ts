import { assertEquals } from "@std/assert";
import { checkMeetingLink, MEETING_LINK_REFUSAL, meetingLinkLabel } from "./meeting-links.ts";
import { test } from "@projective/testing";

const accepted = (raw: string): { provider?: string; platform?: string; stream?: unknown } => {
	const check = checkMeetingLink(raw);
	return check.ok
		? { provider: check.provider, platform: check.platform, stream: check.stream }
		: {};
};
const refusal = (raw: string) => {
	const check = checkMeetingLink(raw);
	return check.ok ? null : check.message;
};

test("the three integrated providers name themselves, subdomains included", () => {
	assertEquals(accepted("https://meet.google.com/abc-defg-hij"), {
		provider: "google",
		platform: "google_meet",
		stream: null,
	});
	assertEquals(accepted(" https://acme.zoom.us/j/123 ").provider, "zoom");
	assertEquals(accepted("https://zoom.us/j/123").provider, "zoom");
	assertEquals(accepted("https://teams.microsoft.com/l/meetup-join/x").provider, "microsoft_teams");
	assertEquals(accepted("https://teams.live.com/meet/9876").provider, "microsoft_teams");
});

test("every other supported app is a custom room with its own label", () => {
	const links: [string, string][] = [
		["https://whereby.com/acme-standup", "Whereby"],
		["https://acme.whereby.com/standup", "Whereby"],
		["https://around.co/r/acme", "Around"],
		["https://discord.gg/abc123", "Discord"],
		["https://discord.com/channels/1/2", "Discord"],
		["https://discord.com/events/1/2", "Discord"],
		["https://app.slack.com/huddle/T1/C2", "Slack huddle"],
		["https://acme.slack.com/archives/C2", "Slack huddle"],
		["https://meet.zoho.eu/abc", "Zoho Meeting"],
		["https://meet.zoho.com.au/abc", "Zoho Meeting"],
		["https://meet.jit.si/ProjectiveStandup", "Jitsi Meet"],
		["https://acme.webex.com/meet/pat", "Webex"],
		["https://meet.goto.com/123456789", "GoTo Meeting"],
		["https://riverside.fm/studio/acme", "Riverside"],
		["https://app.cal.com/video/abc123", "Cal Video"],
	];
	for (const [link, label] of links) assertEquals(meetingLinkLabel(link), label, link);
	assertEquals(accepted("https://discord.gg/abc123").provider, "discord");
	assertEquals(accepted("https://meet.jit.si/x").provider, "custom");
});

test("an arbitrary website is refused, lookalikes included", () => {
	for (
		const link of [
			"https://instagram.com/someone",
			"https://en.wikipedia.org/wiki/Meeting",
			"https://www.tiktok.com/@someone/live",
			"https://myblog.example.com/post",
			"https://zoom.us.example.com/j/1",
			"https://notzoom.us/j/1",
			"https://meet.zoho.xyz/abc",
			"https://www.slack.com/huddle",
		]
	) {
		assertEquals(refusal(link), MEETING_LINK_REFUSAL.notSupported, link);
	}
});

test("an app's home page or a non-room path is not a meeting", () => {
	for (
		const link of [
			"https://meet.google.com/",
			"https://zoom.us",
			"https://discord.com/invite-only-page",
			"https://app.slack.com/client/T1",
			"https://app.cal.com/video",
			"https://app.cal.com/bookings",
		]
	) {
		assertEquals(refusal(link), MEETING_LINK_REFUSAL.noRoom, link);
	}
});

test("anything but a plain https address is refused", () => {
	assertEquals(refusal("http://zoom.us/j/1"), MEETING_LINK_REFUSAL.notHttps);
	assertEquals(refusal("javascript:alert(1)"), MEETING_LINK_REFUSAL.notHttps);
	assertEquals(refusal("meet.google.com/abc"), MEETING_LINK_REFUSAL.notUrl);
	assertEquals(refusal("https://user:pw@meet.jit.si/x"), MEETING_LINK_REFUSAL.credentials);
});

test("a YouTube link names the stream for the server to check, and only those shapes", () => {
	const id = "dQw4w9WgXcQ";
	for (
		const link of [
			`https://www.youtube.com/watch?v=${id}`,
			`https://youtube.com/live/${id}`,
			`https://youtu.be/${id}`,
			`https://m.youtube.com/watch?v=${id}&t=10`,
		]
	) {
		assertEquals(accepted(link), {
			provider: "custom",
			platform: "youtube",
			stream: { platform: "youtube", videoId: id },
		}, link);
	}
	for (
		const link of [
			"https://www.youtube.com/@somechannel",
			"https://www.youtube.com/channel/UC123",
			`https://www.youtube.com/shorts/${id}`,
			"https://www.youtube.com/watch?v=short",
		]
	) {
		assertEquals(refusal(link), MEETING_LINK_REFUSAL.youtubeShape, link);
	}
});

test("a Twitch channel names the stream; a past broadcast or clip is refused", () => {
	assertEquals(accepted("https://www.twitch.tv/SomeStreamer"), {
		provider: "custom",
		platform: "twitch",
		stream: { platform: "twitch", channel: "somestreamer" },
	});
	assertEquals(refusal("https://www.twitch.tv/videos/123456"), MEETING_LINK_REFUSAL.twitchVod);
	assertEquals(
		refusal("https://www.twitch.tv/somestreamer/videos"),
		MEETING_LINK_REFUSAL.twitchVod,
	);
	assertEquals(
		refusal("https://www.twitch.tv/somestreamer/clip/Abc"),
		MEETING_LINK_REFUSAL.twitchVod,
	);
	assertEquals(refusal("https://clips.twitch.tv/Abc"), MEETING_LINK_REFUSAL.twitchVod);
	assertEquals(refusal("https://www.twitch.tv/directory"), MEETING_LINK_REFUSAL.twitchShape);
	assertEquals(refusal("https://www.twitch.tv/"), MEETING_LINK_REFUSAL.twitchShape);
});
