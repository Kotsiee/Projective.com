import { assertEquals } from "@std/assert";
import type { CalendarEvent, EventMeeting } from "@projective/types/scheduling";
import type { ConnectionsView } from "@projective/types/integrations";
import { canMintOn, checkJoinLink, draftMeeting, hasMeeting, roomOf } from "./meeting-link.ts";
import { test } from "@projective/testing";

const view = (rows: unknown[]) => ({ connections: rows }) as unknown as ConnectionsView;
const event = (over: Partial<CalendarEvent>) =>
	({ id: "e", title: "", kind: "sync", start: 0, end: 1, ...over }) as CalendarEvent;
const custom = (joinUrl: string): EventMeeting => ({ ...draftMeeting("custom"), joinUrl });

test("a room needs an active connection that was granted conferencing", () => {
	const zoom = { providerSlug: "zoom", status: "active", grantedKinds: ["conferencing"] } as const;
	assertEquals(canMintOn("zoom", view([zoom])), true);
	assertEquals(canMintOn("google", view([zoom])), false);
	assertEquals(canMintOn("zoom", view([{ ...zoom, status: "expired" }])), false);
	assertEquals(canMintOn("zoom", view([{ ...zoom, grantedKinds: ["calendar"] }])), false);
	assertEquals(
		canMintOn("microsoft_teams", view([{ ...zoom, providerSlug: "outlook" }])),
		true,
	);
});

test("a new entry has no room until its host adds one", () => {
	assertEquals(roomOf(event({})), null);
	assertEquals(hasMeeting(event({})), false);
	assertEquals(draftMeeting("zoom").pending, true);
	assertEquals(draftMeeting("custom").pending, false);
});

test("saving says what the modal showed, and never sends a room's own address back", () => {
	const zoom = draftMeeting("zoom");
	assertEquals(roomOf(event({ kind: "deadline", meeting: zoom })), null);
	assertEquals(roomOf(event({ kind: "busy", meeting: zoom })), null);
	assertEquals(roomOf(event({ meeting: zoom })), { provider: "zoom", link: null, passcode: null });
	assertEquals(
		roomOf(event({ meeting: { ...zoom, joinUrl: "https://app.example/meet/rom-23456789ab" } }))?.link,
		null,
	);
	assertEquals(
		roomOf(event({ meeting: custom("https://whereby.com/team-standup") }))?.link,
		"https://whereby.com/team-standup",
	);
	// "Custom" picked but nothing pasted is no room at all.
	assertEquals(roomOf(event({ meeting: draftMeeting("custom") })), null);
});

test("only a provider or a vetted link makes an entry a meeting", () => {
	assertEquals(hasMeeting(event({ meeting: draftMeeting("google") })), true);
	assertEquals(hasMeeting(event({ meeting: custom("https://meet.jit.si/standup") })), true);
	assertEquals(hasMeeting(event({ meeting: custom("https://www.instagram.com/someone") })), false);
	assertEquals(hasMeeting(event({ meeting: draftMeeting("custom") })), false);
});

test("a trusted host names its provider, subdomains included", () => {
	const meet = checkJoinLink("https://meet.google.com/abc-defg-hij");
	assertEquals(meet.ok && meet.provider, "google");
	const zoom = checkJoinLink(" https://acme.zoom.us/j/123 ");
	assertEquals(zoom.ok && zoom.provider, "zoom");
	const teams = checkJoinLink("https://teams.microsoft.com/l/meetup-join/x");
	assertEquals(teams.ok && teams.provider, "microsoft_teams");
});

test("a lookalike, an arbitrary site or a non-https address is refused", () => {
	assertEquals(checkJoinLink("https://zoom.us.example.com/j/1").ok, false);
	assertEquals(checkJoinLink("https://notzoom.us/j/1").ok, false);
	assertEquals(checkJoinLink("https://en.wikipedia.org/wiki/Meeting").ok, false);
	assertEquals(checkJoinLink("http://zoom.us/j/1").ok, false);
	assertEquals(checkJoinLink("javascript:alert(1)").ok, false);
	assertEquals(checkJoinLink("meet.google.com/abc").ok, false);
});

test("a stream link passes on its shape and is marked for the live check", () => {
	const yt = checkJoinLink("https://youtu.be/dQw4w9WgXcQ");
	assertEquals(yt.ok && yt.stream, { platform: "youtube", videoId: "dQw4w9WgXcQ" });
	const meet = checkJoinLink("https://meet.google.com/abc-defg-hij");
	assertEquals(meet.ok && meet.stream, null);
});
