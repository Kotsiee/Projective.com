import type { HelpCentreArticle } from "@projective/types/editorial";
import { helpArticle } from "./define.ts";

/** The `integrations` category's articles, in reading order. */

/**
 * How calendar sync works. Grounded in PRODUCT_SPEC §Sessions & Scheduling → The Proactive Calendar
 * ("Connected calendars are two one-way flows", Decision #383 ruling R3; details to the owner alone,
 * Decision #387) and Decision #440 (every connection starts in Settings → Integrations). The behaviour
 * is read from `calendar-adapters.ts` (the primary calendar only; no attendees; Free / Working
 * elsewhere and cancelled events leave), `integrations.fn_claim_calendar_syncs` (a push, or at least
 * hourly), `user_connections.sync_direction` (`inbound` by default) and the event modal's "Keep this
 * on Projective only" switch (`events.external_sync`, `scheduling.fn_event_goes_out`).
 */
const howCalendarSyncWorks = helpArticle({
	slug: "how-calendar-sync-works",
	category: "integrations",
	position: 0,
	title: "How calendar sync works",
	summary:
		"Connect a Google or Outlook calendar in Settings → Integrations and its events block bookings on Projective, with their details shown to you alone. You can also copy your Projective events to a separate calendar there, and keep any one entry on Projective only.",
	updatedAt: "2026-12-08",
	publishedOn: "2026-12-08",
	roles: ["client", "freelancer", "team", "business"],
	related: [
		"what-other-people-see",
		"publish-to-a-projective-calendar",
		"video-meetings-and-live-streams",
	],
	sections: [
		{
			id: "connect-a-calendar",
			heading: "Connecting a calendar",
			body: [
				{
					type: "p",
					content: [
						"Open ",
						{
							type: "link",
							href: "/settings/integrations#calendars",
							text: "Settings → Integrations",
						},
						" and choose Connect beside Google or Microsoft under Calendars. You grant access on Google's or Microsoft's own page, then come back to where you were.",
					],
				},
				{
					type: "p",
					content:
						"Connecting a calendar is separate from signing in with Google. Signing in gives Projective no access to your calendar.",
				},
			],
		},
		{
			id: "what-comes-in",
			heading: "What comes in from your calendar",
			body: [
				{
					type: "list",
					items: [
						"Projective reads the events on your main calendar. Each one holds its time, so nobody can book a discovery call or a session over it.",
						"You see each event's title, time and location, and its notes, meeting link and repeat pattern where your calendar provides them. They are read-only here: to change an event, change it in Google Calendar or Outlook.",
						"Guests are never read.",
						"An event marked Free (or Working elsewhere in Outlook) holds no time and isn't brought in. A cancelled event goes away.",
					],
				},
				{
					type: "p",
					content:
						"Projective picks up a change when your calendar reports it, and checks again at least once an hour.",
				},
			],
		},
		{
			id: "what-goes-out",
			heading: "What goes out",
			body: [
				{
					type: "p",
					content: [
						"Nothing, until you choose. Switch on ",
						{ type: "strong", text: "Publish my Projective events to a separate calendar" },
						" under your connected calendar and your Projective events are copied to a calendar called Projective on that account. Your own calendars are never changed. ",
						{
							type: "link",
							href: "/help/integrations/publish-to-a-projective-calendar",
							text: "Publishing to a separate Projective calendar",
						},
						" explains what a copy holds.",
					],
				},
			],
		},
		{
			id: "keep-an-entry-on-projective",
			heading: "Keeping one entry on Projective",
			body: [
				{
					type: "p",
					content: [
						"To keep a single entry off your other calendars, turn on ",
						{ type: "strong", text: "Keep this on Projective only" },
						" when you create or edit it. A copy that was already sent is taken back off. Reminders are moments rather than spans of time, so they never go out and have no switch.",
					],
				},
			],
		},
	],
});

/**
 * What other people see. Grounded in PRODUCT_SPEC §Sessions & Scheduling → The Proactive Calendar
 * (a connected calendar's details to its owner alone, "everyone else sees Busy", Decision #387;
 * Passive time holds nothing, Decision #389) and `@projective/types/scheduling` `privacy.ts` (the
 * non-party allow-list; a masked block keeps no `sources`). The public schedule is
 * `live-schedule-page.ts` (busy time from `scheduling.get_free_busy` as bare "Busy" spans); the copies
 * are `scheduling.claim_event_mirrors` (a call titled "A call on Projective"); the room address is
 * `/meet/[roomSlug]` (`not_party`: "Only the people on this meeting can join it").
 */
const whatOtherPeopleSee = helpArticle({
	slug: "what-other-people-see",
	category: "integrations",
	position: 1,
	title: "What other people see of your calendar",
	summary:
		"Only you see the details of events from your connected calendar. Anyone else who can see your time on Projective sees Busy, never a title, location, guest or link, and a published copy carries only a title, a time and a Projective link.",
	updatedAt: "2026-12-08",
	publishedOn: "2026-12-08",
	roles: ["client", "freelancer", "team", "business"],
	related: [
		"how-calendar-sync-works",
		"publish-to-a-projective-calendar",
		"contact-details-in-messages",
	],
	sections: [
		{
			id: "what-you-see",
			heading: "What you see",
			body: [
				{
					type: "p",
					content:
						"On your own calendar, an event from Google Calendar or Outlook shows its title, time, location, notes, meeting link and repeat pattern, as your calendar provides them. Only you can read these details, and they can't be edited on Projective.",
				},
			],
		},
		{
			id: "what-everyone-else-sees",
			heading: "What everyone else sees",
			body: [
				{
					type: "p",
					content:
						"Anyone else who can see your time on Projective, such as a client looking at your availability, sees that time as Busy. They don't see the event's title, location, notes, guests or link, or which calendar it came from.",
				},
				{
					type: "p",
					content:
						"Your public schedule works the same way for everything you have on: your own Projective commitments show there as Busy too, with no title, guests or link. A Projective entry set to Passive leaves its time free, so it doesn't show as Busy at all.",
				},
			],
		},
		{
			id: "on-your-other-calendars",
			heading: "On your other calendars",
			body: [
				{
					type: "p",
					content:
						"If you publish to a separate Projective calendar, anyone who can see that calendar at Google or Microsoft sees a title, a time and a Projective link for each event. There is no agenda, location or guest list. A discovery call goes out as A call on Projective, so neither of you is named.",
				},
				{
					type: "p",
					content:
						"The link only lets in people who are on the meeting, once they sign in to Projective. Anyone else is told the room isn't theirs.",
				},
				{
					type: "callout",
					tone: "tip",
					body: [
						{
							type: "p",
							content:
								"Turn on Keep this on Projective only for an entry whose title shouldn't appear on your other calendars.",
						},
					],
				},
			],
		},
	],
});

/**
 * The separate Projective calendar. Grounded in PRODUCT_SPEC §Sessions & Scheduling → The Proactive
 * Calendar (publishing to a separate calendar; an edit at the provider never moves a Projective
 * event; an agreed call as "A call on Projective"; Projective-only entries never published), Decision
 * #383 ruling R3, Decision #389 (a passive copy goes out free) and Decision #440 (the publishing switch
 * in Settings → Integrations). What a copy says is `scheduling.claim_event_mirrors` and `copyWords`
 * ("Projective event" for an untitled entry); who holds a copy is `scheduling.fn_event_holders`; the
 * calendar's name and its re-making are `openCalendar` and `fn_reset_outbound_calendar`; turning
 * publishing off is `integrations.fn_set_sync_direction` (copies removed, the calendar kept); and
 * disconnecting is `IntegrationsBackendService.revokeConnection` + `integrations.fn_revoke_connection`
 * (tokens deleted, channels stopped, busy rows and their details gone, publishing off, the calendar
 * deleted and the grant revoked at the provider, best effort; a Google grant Drive still shares is
 * kept, `sharesGoogleGrant`).
 */
const publishToAProjectiveCalendar = helpArticle({
	slug: "publish-to-a-projective-calendar",
	category: "integrations",
	position: 2,
	title: "Publishing to a separate Projective calendar",
	summary:
		"Turn on publishing and your Projective events are copied to their own calendar, called Projective, on your Google or Microsoft account. Edits made there are replaced, turning publishing off empties it, and disconnecting deletes it.",
	updatedAt: "2026-12-08",
	publishedOn: "2026-12-08",
	roles: ["client", "freelancer", "team", "business"],
	related: [
		"how-calendar-sync-works",
		"what-other-people-see",
		"video-meetings-and-live-streams",
	],
	sections: [
		{
			id: "turn-publishing-on",
			heading: "Turning publishing on",
			body: [
				{
					type: "p",
					content: [
						"In ",
						{
							type: "link",
							href: "/settings/integrations#calendars",
							text: "Settings → Integrations",
						},
						", switch on ",
						{ type: "strong", text: "Publish my Projective events to a separate calendar" },
						" under your connected calendar. The first time there is an event to copy, Projective makes a calendar called Projective on that account (on Microsoft, Projective events if you already have one called Projective). It never writes to your other calendars.",
					],
				},
			],
		},
		{
			id: "what-a-copy-holds",
			heading: "What each copy holds",
			body: [
				{
					type: "list",
					items: [
						"The title and the time. An entry with no title goes out as Projective event.",
						"A link to join on Projective, when the event has a meeting room. The Zoom, Meet or Teams link itself never leaves Projective.",
						"Whether it holds the time: a Passive entry goes out as free time, and a tentative one as tentative.",
						"Nothing else: no agenda, location, guest list or routine name.",
					],
				},
				{
					type: "p",
					content:
						"The events copied are the ones you host or have said you're coming to, and each discovery call once its time is agreed, as A call on Projective. Reminders and deadlines stay on Projective, and so does any entry set to Keep this on Projective only.",
				},
			],
		},
		{
			id: "changes-made-there",
			heading: "Changes made at Google or Microsoft",
			body: [
				{
					type: "p",
					content:
						"Copies are written, never read back. If you edit or move a copy in Google Calendar or Outlook, the next change to that entry on Projective replaces it, and the entry itself never moves. To change an entry, change it on Projective.",
				},
				{
					type: "p",
					content:
						"If you delete the whole Projective calendar while publishing is on, Projective makes a new one and copies your events into it again. To stop the copies, turn publishing off.",
				},
			],
		},
		{
			id: "turn-off-or-disconnect",
			heading: "Turning publishing off, and disconnecting",
			body: [
				{
					type: "p",
					content: [
						{ type: "strong", text: "Turning publishing off" },
						" takes the copies back off. The empty Projective calendar stays on your account, and is used again if you turn publishing back on.",
					],
				},
				{
					type: "p",
					content: [
						{ type: "strong", text: "Disconnecting" },
						" the calendar in Settings → Integrations asks you to confirm, then:",
					],
				},
				{
					type: "list",
					items: [
						"deletes the Projective calendar at Google or Microsoft, with every copy in it;",
						"removes the busy times your calendar brought in, and the details kept with them, so they stop holding your time;",
						"stops reading your calendar, deletes Projective's access to it and turns publishing off;",
						"revokes the permission you granted at Google or Microsoft.",
					],
				},
				{
					type: "p",
					content:
						"Your own calendars and their events are left as they are. Connecting again means granting access again, and switching publishing back on if you want it.",
				},
				{
					type: "callout",
					tone: "note",
					body: [
						{
							type: "p",
							content:
								"Google and Microsoft are told straight after you disconnect. If they can't be reached at that moment, the Projective calendar can be left behind, and you can delete it there yourself. If Google Drive is still connected with the same Google account, Google keeps that permission until you disconnect Drive too.",
						},
					],
				},
			],
		},
	],
});

/**
 * Video meetings and live-stream links. Grounded in PRODUCT_SPEC §Sessions & Scheduling (the
 * Proposal Flow's "Location": an integrated Zoom, Google Meet or Teams room), Decision #383 (rulings
 * R1–R4: direct providers, rooms minted through a connected account, no Teams rooms on personal
 * Microsoft accounts), Decision #392 (a provider's link stays on the server; people join through
 * `/meet`) and Decision #700 (Regenerate: `ROOM_REGENERATE_COOLDOWN_MINUTES` and
 * `ROOM_REGENERATE_HOURLY_MAX` in `@projective/types/scheduling` `meeting.ts`). The composer's "None"
 * default, the custom-link allow-list and the Twitch / YouTube live-stream rule are the event modal's
 * 2026-12-08 brief (the validator beside `features/calendar/core/meeting-link.ts`); keep this list in
 * step with it.
 */
const videoMeetingsAndLiveStreams = helpArticle({
	slug: "video-meetings-and-live-streams",
	category: "integrations",
	position: 3,
	title: "Video meetings and live-stream links",
	summary:
		"An event has no meeting until you add one: a room made on Google Meet, Zoom or Microsoft Teams through a connected account, a link you paste from a supported video service, or a Twitch or YouTube stream that is live or scheduled.",
	updatedAt: "2026-12-08",
	publishedOn: "2026-12-08",
	roles: ["client", "freelancer", "team", "business"],
	related: [
		"how-calendar-sync-works",
		"publish-to-a-projective-calendar",
		"session-cancellations",
		"report-a-session-no-show",
	],
	sections: [
		{
			id: "meetings-are-opt-in",
			heading: "Meetings are opt-in",
			body: [
				{
					type: "p",
					content:
						"A new event starts with its meeting provider set to None. Choose a provider under Video meeting in the event's details only when the event needs a call.",
				},
			],
		},
		{
			id: "generated-rooms",
			heading: "Rooms Projective makes for you",
			body: [
				{
					type: "p",
					content: [
						"Choose Google Meet, Zoom or Microsoft Teams and Projective makes the room through your connected account. Connect one under Video calls in ",
						{
							type: "link",
							href: "/settings/integrations#conferencing",
							text: "Settings → Integrations",
						},
						". Teams rooms need a work or school Microsoft account.",
					],
				},
				{
					type: "p",
					content: [
						"Everyone invited gets Projective's own address for the room, ending in ",
						{ type: "code", text: "/meet/…" },
						", never the provider's link. It takes people who are on the meeting into the room once they're signed in, and tells anyone else the room isn't theirs. The room opens shortly before the start.",
					],
				},
				{
					type: "p",
					content:
						"The host sees the room's link read-only, with Copy and Regenerate beside it. Regenerate makes a new room, and the old link stops working for everyone who has it. A host can regenerate at most once every 15 minutes and 3 times in any hour; until then the button says when it opens again.",
				},
			],
		},
		{
			id: "your-own-link",
			heading: "Pasting your own link",
			body: [
				{
					type: "p",
					content: [
						"You can paste a link of your own instead. It must start with ",
						{ type: "code", text: "https://" },
						" and come from one of these services:",
					],
				},
				{
					type: "table",
					head: ["Service", "Links accepted"],
					rowHeaders: true,
					rows: [
						["Google Meet", [{ type: "code", text: "meet.google.com" }]],
						["Zoom", [{ type: "code", text: "*.zoom.us" }]],
						[
							"Microsoft Teams",
							[
								{ type: "code", text: "teams.microsoft.com" },
								", ",
								{ type: "code", text: "teams.live.com" },
							],
						],
						["Whereby", [{ type: "code", text: "whereby.com" }]],
						["Around", [{ type: "code", text: "around.co" }]],
						[
							"Discord",
							[
								{ type: "code", text: "discord.gg" },
								" invites, ",
								{ type: "code", text: "discord.com/channels" },
								", ",
								{ type: "code", text: "discord.com/events" },
							],
						],
						[
							"Slack",
							[
								{ type: "code", text: "app.slack.com/huddle" },
								", ",
								{ type: "code", text: "*.slack.com" },
							],
						],
						["Zoho Meeting", [{ type: "code", text: "meet.zoho.*" }]],
						["Jitsi", [{ type: "code", text: "meet.jit.si" }]],
						["Webex", [{ type: "code", text: "*.webex.com" }]],
						["GoTo", [{ type: "code", text: "meet.goto.com" }]],
						["Riverside", [{ type: "code", text: "riverside.fm" }]],
						["Cal.com Video", [{ type: "code", text: "app.cal.com/video" }]],
					],
				},
				{
					type: "p",
					content:
						"A link from any other address, or one that starts with http://, isn't accepted.",
				},
			],
		},
		{
			id: "live-streams",
			heading: "Live streams",
			body: [
				{
					type: "p",
					content: "An event's link can also be a Twitch or YouTube live stream:",
				},
				{
					type: "list",
					items: [
						{
							content: [
								{ type: "strong", text: "Twitch" },
								": ",
								{ type: "code", text: "twitch.tv/<channel>" },
							],
						},
						{
							content: [
								{ type: "strong", text: "YouTube" },
								": ",
								{ type: "code", text: "youtube.com/live/<id>" },
								", ",
								{ type: "code", text: "youtube.com/watch?v=<id>" },
								" or ",
								{ type: "code", text: "youtu.be/<id>" },
							],
						},
					],
				},
				{
					type: "p",
					content:
						"A stream is accepted only when it is live now or scheduled. A past video, a channel's home page or an ordinary video isn't.",
				},
			],
		},
	],
});

/** Every `integrations` article. */
export const INTEGRATIONS_ARTICLES: readonly HelpCentreArticle[] = [
	howCalendarSyncWorks,
	whatOtherPeopleSee,
	publishToAProjectiveCalendar,
	videoMeetingsAndLiveStreams,
];
