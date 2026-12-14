import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { canDeleteForMe, deleteConfirmCopy, withMute } from "./conversation-overlays.ts";
import type { ConversationSummary } from "../types/messaging-types.ts";
import { test } from "@projective/testing";

/**
 * The pure half of the mute and delete overlays (COMMS MS5): a mute override is drawn over the server
 * row, an entity channel is never offered delete-for-me, and the confirmation says what brings the
 * conversation back, by kind (PRODUCT_SPEC §Messaging).
 */

const ROW = {
	id: "cht-23456789ab",
	muted: false,
	kind: "dm",
	title: "Ada Byron",
} as ConversationSummary;

test("withMute: an override is drawn over the row; none, or the same value, leaves it be", () => {
	assertEquals(withMute(ROW, { [ROW.id]: true }).muted, true);
	assert(withMute(ROW, {}) === ROW);
	assert(withMute(ROW, { [ROW.id]: false }) === ROW);
	assert(withMute(ROW, { "cht-other00000": true }) === ROW);
});

test("canDeleteForMe: every kind but an entity channel (#306)", () => {
	assertEquals(canDeleteForMe({ kind: "dm" }), true);
	assertEquals(canDeleteForMe({ kind: "group" }), true);
	assertEquals(canDeleteForMe({ kind: "service_inquiry" }), true);
	assertEquals(canDeleteForMe({ kind: "entity_channel" }), false);
});

test("deleteConfirmCopy: a one-to-one comes back with their next message; a group by being added back", () => {
	const dm = deleteConfirmCopy(ROW);
	assertStringIncludes(dm.message, "If Ada Byron messages you again");
	assertStringIncludes(dm.message, "comes back with its history");
	const group = deleteConfirmCopy({ kind: "group", title: "Launch crew" });
	assertEquals(group.header, "Delete this group for you?");
	assertStringIncludes(group.message, "Only a member adding you back brings it back");
	assertEquals(
		deleteConfirmCopy({ kind: "service_inquiry", title: "Ada Byron" }).header,
		dm.header,
	);
});
