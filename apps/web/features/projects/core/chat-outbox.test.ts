import { assert, assertEquals } from "@std/assert";
import type { ChatMessage } from "@projective/types/projects";
import type { ComposerPayload, DraftAttachment } from "../types/composer-types.ts";
import {
	claimEchoes,
	deliveryOf,
	dismissSend,
	localCopyOf,
	outbox,
	type OutboxEntry,
	ownSenderOf,
	pendingFor,
	timeLabelOf,
} from "./chat-outbox.ts";

/**
 * Decision #684: a send is drawn the moment it is pressed, as a local copy the page's outbox holds,
 * and the stored row takes its place exactly once — whether the send's own answer or a feed's poll
 * brings it back first. The local copy must look like the stored row will (same clock, same grouping),
 * so nothing moves when it lands.
 */

// #region Fixtures
const DRAFT: ComposerPayload = {
	projectId: "prj-1",
	channelId: "c1",
	text: "hello there",
	delta: null,
	replyToId: null,
	files: [],
	linkedFiles: [],
	libraryAssetIds: [],
	linkedAssetIds: [],
	voice: null,
};

function draftCard(over: Partial<DraftAttachment> = {}): DraftAttachment {
	return {
		id: "a1",
		file: new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" }),
		assetId: null,
		name: "photo.png",
		size: 3,
		ext: "png",
		kind: "image",
		mode: "copy",
		canLink: true,
		...over,
	};
}

/** An entry as `enqueueSend` would hold it, without starting a delivery. */
function entry(id: string, channelId: string, text: string, status: OutboxEntry["status"]): OutboxEntry {
	const { message } = localCopyOf(id, { draft: { ...DRAFT, text }, attachments: [], replyTo: null }, 0);
	return {
		id,
		channelId,
		status,
		message,
		draft: { ...DRAFT, text },
		target: {
			scope: "project",
			projectId: "prj-1",
			channelId,
			actingOwnerId: () => Promise.resolve(null),
		},
		uploads: { total: 0, settled: 0 },
		failure: null,
		serverId: null,
		restore: null,
		onStored: null,
		urls: [],
	};
}

/** The stored row a poll brings back for the viewer's own message. */
function stored(id: string, text: string, own = true): ChatMessage {
	const { message } = localCopyOf(id, { draft: { ...DRAFT, text }, attachments: [], replyTo: null }, 0);
	return {
		...message,
		isOwn: own,
		sender: { id: "u1", name: "Ada", handle: "ada", avatar: null },
	} as ChatMessage;
}
// #endregion

// #region The local copy
Deno.test("timeLabelOf — the server's own UTC h:mm AM clock", () => {
	assertEquals(timeLabelOf(new Date("2026-12-03T00:05:00Z")), "12:05 AM");
	assertEquals(timeLabelOf(new Date("2026-12-03T13:07:00Z")), "1:07 PM");
	assertEquals(timeLabelOf(new Date("2026-12-03T12:00:00Z")), "12:00 PM");
});

Deno.test("localCopyOf — the sender's words, quote and files, as their own message", () => {
	const card = draftCard();
	const library = draftCard({ id: "a2", file: null, assetId: "asset-1", previewUrl: "/thumb.webp" });
	const { message, urls } = localCopyOf("out-1", {
		draft: DRAFT,
		attachments: [card, library],
		replyTo: { id: "m0", senderName: "Bo", excerpt: "earlier" } as never,
	}, Date.parse("2026-12-03T09:30:00Z"));
	try {
		assertEquals(message.id, "out-1");
		assert(message.isOwn);
		assertEquals(message.text, "hello there");
		assertEquals(message.timeLabel, "9:30 AM");
		assertEquals(message.dayLabel, "Today");
		assertEquals(message.replyTo?.available, true);
		assertEquals(message.attachments.length, 2);
		// A device picture gets a URL of its own (the composer revokes its preview's); a library pick
		// keeps its thumbnail, which is not ours to revoke.
		assertEquals(urls.length, 1);
		assert(message.attachments[0].url.startsWith("blob:"));
		assertEquals(message.attachments[1].url, "/thumb.webp");
	} finally {
		urls.forEach((u) => URL.revokeObjectURL(u));
	}
});
// #endregion

// #region One row, never two
Deno.test("claimEchoes — the viewer's own echo replaces the oldest matching send, once", () => {
	outbox.value = [entry("out-1", "c1", "hi", "sending"), entry("out-2", "c1", "hi", "sending")];
	try {
		assertEquals(claimEchoes("c1", [stored("srv-1", "hi")]), 1);
		assertEquals(outbox.value[0].status, "sent");
		assertEquals(outbox.value[0].serverId, "srv-1");
		assertEquals(outbox.value[1].status, "sending");
		// The same row again (a second poll, or the send's own answer) pairs nothing new.
		assertEquals(claimEchoes("c1", [stored("srv-1", "hi")]), 0);
		assertEquals(outbox.value[1].status, "sending");
	} finally {
		outbox.value = [];
	}
});

Deno.test("claimEchoes — someone else's message, another feed, or other words never pair", () => {
	outbox.value = [entry("out-1", "c1", "hi", "sending")];
	try {
		assertEquals(claimEchoes("c1", [stored("srv-1", "hi", false)]), 0);
		assertEquals(claimEchoes("c2", [stored("srv-2", "hi")]), 0);
		assertEquals(claimEchoes("c1", [stored("srv-3", "bye")]), 0);
		assertEquals(outbox.value[0].status, "sending");
	} finally {
		outbox.value = [];
	}
});

Deno.test("claimEchoes — a failed or blocked send is never paired (nothing of it was stored)", () => {
	outbox.value = [entry("out-1", "c1", "hi", "failed"), entry("out-2", "c1", "hi", "flagged")];
	try {
		assertEquals(claimEchoes("c1", [stored("srv-1", "hi")]), 0);
	} finally {
		outbox.value = [];
	}
});
// #endregion

// #region What the feeds read
Deno.test("pendingFor — this feed's sends not yet stored, oldest first, as the viewer", () => {
	const sent = { ...entry("out-1", "c1", "a", "sent"), serverId: "srv-1" };
	outbox.value = [
		sent,
		entry("out-2", "c1", "b", "sending"),
		entry("out-3", "c2", "c", "sending"),
		entry("out-4", "c1", "d", "flagged"),
	];
	try {
		const me = { id: "u1", name: "Ada", handle: "ada", avatar: null } as ChatMessage["sender"];
		const pending = pendingFor("c1", me);
		assertEquals(pending.map((m) => m.id), ["out-2", "out-4"]);
		assertEquals(pending[0].sender, me);
	} finally {
		outbox.value = [];
	}
});

Deno.test("deliveryOf — a local copy by its id, a just-stored row by the server's", () => {
	const sent = { ...entry("out-1", "c1", "a", "sent"), serverId: "srv-1" };
	outbox.value = [sent, entry("out-2", "c1", "b", "sending")];
	try {
		assertEquals(deliveryOf("out-2")?.status, "sending");
		assertEquals(deliveryOf("srv-1")?.status, "sent");
		assertEquals(deliveryOf("srv-9"), null);
	} finally {
		outbox.value = [];
	}
});

Deno.test("ownSenderOf — the newest own row's sender, or null", () => {
	assertEquals(ownSenderOf([]), null);
	assertEquals(ownSenderOf([stored("s1", "x", false)]), null);
	assertEquals(ownSenderOf([stored("s1", "x"), stored("s2", "y", false)])?.id, "u1");
});

Deno.test("dismissSend — removes a blocked send, never one still in flight", () => {
	outbox.value = [entry("out-1", "c1", "a", "flagged"), entry("out-2", "c1", "b", "sending")];
	try {
		dismissSend("out-1");
		dismissSend("out-2");
		assertEquals(outbox.value.map((e) => e.id), ["out-2"]);
	} finally {
		outbox.value = [];
	}
});
// #endregion
