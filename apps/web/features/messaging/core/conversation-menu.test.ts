import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import type { MenuItem } from "@ui/types/mod.ts";
import type { ConversationSummary, InboxFolder } from "../types/messaging-types.ts";
import {
	conversationMenu,
	type ConversationMenuActions,
	inboxAreaMenu,
} from "./conversation-menu.ts";

const noop = () => {};
const labels = (rows: readonly MenuItem[]) => rows.map((r) => r.separator ? "—" : r.label);

const ROW = {
	id: "dm-mara",
	title: "Mara",
	folder: "primary",
	unread: true,
	starred: false,
	muted: false,
} as ConversationSummary;

const ACT: ConversationMenuActions = {
	href: "/messages/dm-mara",
	markRead: noop,
	toggleStar: noop,
	toggleMute: noop,
	move: noop,
	remove: noop,
};

test("a conversation's rows, in one order", () => {
	assertEquals(labels(conversationMenu(ROW, ACT)), [
		"Open",
		"—",
		"Mark as read",
		"Favourite",
		"Mute notifications",
		"—",
		"Archive",
		"Copy link",
		"—",
		"Delete conversation",
	]);
});

test("a read conversation is not offered Mark as read, and nothing offers unread", () => {
	const rows = labels(conversationMenu({ ...ROW, unread: false }, ACT));
	assertEquals(rows.some((l) => /read/i.test(l ?? "")), false);
});

test("the words follow the conversation's own state", () => {
	const rows = labels(
		conversationMenu({ ...ROW, starred: true, muted: true, folder: "archived" }, {
			...ACT,
			block: { who: { handle: "mara", name: "Mara" }, blocked: true, onSelect: noop },
		}),
	);
	for (const word of ["Remove favourite", "Unmute", "Unarchive", "Unblock Mara"]) {
		assertEquals(rows.includes(word), true, word);
	}
});

test("without an address there are no link rows", () => {
	const rows = labels(conversationMenu(ROW, { ...ACT, href: undefined }));
	assertEquals(rows.includes("Open") || rows.includes("Copy link"), false);
});

test("the empty space ticks what the list shows, and Requests is a place of its own", () => {
	const went: string[] = [];
	const area = (folder: InboxFolder, unreadOnly: boolean) =>
		inboxAreaMenu({
			compose: noop,
			folder,
			unreadOnly,
			onFolder: (f, u) => went.push(`${f}:${u}`),
			lane: [],
		});
	const ticked = (rows: MenuItem[]) =>
		rows.find((r) => r.label === "Filter")?.items?.filter((r) => r.checked).map((r) => r.label);
	assertEquals(ticked(area("primary", false)), ["All"]);
	assertEquals(ticked(area("primary", true)), ["Unread"]);
	assertEquals(ticked(area("archived", true)), ["Archived"]);
	assertEquals(ticked(area("requests", false)), []);
	assertEquals(labels(area("requests", false)).includes("Message requests"), false);

	const rows = area("primary", false);
	const requests = rows.find((r) => r.key === "requests");
	requests?.command?.({ originalEvent: new Event("click"), item: requests });
	for (const row of rows.find((r) => r.label === "Filter")?.items ?? []) {
		row.command?.({ originalEvent: new Event("click"), item: row });
	}
	assertEquals(went, ["requests:false", "primary:false", "primary:true", "archived:false"]);
});
