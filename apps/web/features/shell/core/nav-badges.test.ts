/**
 * nav-badges — the one answer every update dot and presence pip on the chrome reads (DESIGN_SYSTEM.md
 * §D.1): a dot is off until something is known to be new, and its spoken phrase says what a sighted
 * reader sees.
 */
import { assertEquals } from "@std/assert";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import type { NotificationSummary } from "@projective/types/comms";
import type { PresenceDocument } from "@projective/types/org";
import type { Basket } from "@projective/types/finance";
import { basket } from "@web/features/checkout/core/basket-state.ts";
import { inboxSummary } from "@web/features/notifications/core/notification-state.ts";
import {
	badgedName,
	basketBadge,
	foldedBadge,
	liveBadge,
	messagesBadge,
	type NavBadgeKey,
	navBadges,
	notificationsBadge,
	presenceBadge,
} from "./nav-badges.ts";
import { menuNav } from "./nav-model.ts";
import { myPresence } from "./presence-state.ts";
import { test } from "@projective/testing";

const summary = (over: Partial<NotificationSummary>): NotificationSummary => ({
	unread: 0,
	unseen: 0,
	total: 0,
	byCategory: {},
	...over,
});

// #region Update dots
test("notifications: lit by what is unseen, not by what is unread", () => {
	assertEquals(notificationsBadge(null), null, "nothing read yet");
	assertEquals(notificationsBadge(summary({ unread: 4, total: 4 })), null);
	assertEquals(notificationsBadge(summary({ unread: 4, unseen: 1, total: 4 })), "new updates");
});

test("messages: lit only by the messages category, whose absence is zero", () => {
	assertEquals(messagesBadge(null), null, "nothing read yet");
	assertEquals(messagesBadge(summary({ unread: 3, unseen: 3, byCategory: { money: 3 } })), null);
	assertEquals(messagesBadge(summary({ unread: 1, byCategory: { messages: 1 } })), "new updates");
});

test("basket: speaks its tally", () => {
	assertEquals([0, 1, 3].map(basketBadge), [null, "1 item", "3 items"]);
});

test("a name carries its badge only while the dot is on", () => {
	assertEquals(badgedName("Messages", null), "Messages");
	assertEquals(badgedName("Messages", "new updates"), "Messages — new updates");
});

test("the live badges follow the inbox store the header's poller writes", () => {
	const read = () => [navBadges.notifications.value, navBadges.messages.value];
	assertEquals(read(), [null, null]);
	inboxSummary.value = summary({ unread: 1, unseen: 1, total: 1, byCategory: { messages: 1 } });
	assertEquals(read(), ["new updates", "new updates"]);
	inboxSummary.value = summary({ unread: 1, total: 1, byCategory: { messages: 1 } });
	assertEquals(read(), [null, "new updates"], "opening the drawer clears seen, not read");
	inboxSummary.value = null;
	assertEquals(read(), [null, null]);
});

test("an entry with no badge key never wears a dot", () => {
	assertEquals(liveBadge(undefined), null);
});

test("a control in front of several places is lit by any of them, and says which", () => {
	const items = [
		{ label: "Calendar" },
		{ label: "Messages", badge: "messages" as const },
		{ label: "Basket", badge: "basket" as const },
	];
	const says = (lit: Partial<Record<NavBadgeKey, string>>) =>
		foldedBadge(items, (key) => (key && lit[key]) ?? null);
	assertEquals(says({}), null);
	assertEquals(says({ basket: "2 items" }), "Basket: 2 items");
	assertEquals(
		says({ messages: "new updates", basket: "1 item" }),
		"Messages: new updates, Basket: 1 item",
	);
	assertEquals(says({ notifications: "new updates" }), null, "nothing behind it is new");
});

test("the Menu's dot follows the basket, and only for a reader who is shown one", () => {
	const folded = (restricted: boolean) =>
		foldedBadge(
			menuNav("/home", { ...PERSONAL_MEMBER_CONTEXT, restricted }).flatMap((g) => g.items),
		);
	assertEquals(folded(false), null);
	basket.value = { itemCount: 2 } as Basket;
	try {
		assertEquals(folded(false), "Basket: 2 items");
		assertEquals(folded(true), null, "a withheld basket lights nothing");
	} finally {
		basket.value = null;
	}
});
// #endregion

// #region Presence pip
const NOW = Date.UTC(2026, 11, 23, 12);
const status = (over: Partial<PresenceDocument>): PresenceDocument => ({
	availabilityStatus: "busy",
	availabilityNote: null,
	availabilityUntil: null,
	autoFromCalendar: false,
	showAvailabilityStatus: true,
	calendarNow: null,
	...over,
});

test("presence: no setup draws no pip", () => {
	assertEquals(presenceBadge(null, NOW), {
		reading: null,
		shown: true,
		tone: null,
		label: undefined,
	});
});

test("presence: a hidden status draws no pip, and its owner can still read it", () => {
	const setup = { hours: null, presence: status({ showAvailabilityStatus: false }) };
	const badge = presenceBadge(setup, NOW);
	assertEquals([badge.tone, badge.label, badge.shown], [null, undefined, false]);
	assertEquals(badge.reading?.tone, "busy");
});

test("presence: the page's store wins over the setup's older copy", () => {
	const setup = { hours: null, presence: status({ availabilityStatus: "available" }) };
	assertEquals(presenceBadge(setup, NOW).tone, "available");
	myPresence.value = status({});
	try {
		assertEquals(presenceBadge(setup, NOW).tone, "busy");
	} finally {
		myPresence.value = undefined;
	}
});
// #endregion
