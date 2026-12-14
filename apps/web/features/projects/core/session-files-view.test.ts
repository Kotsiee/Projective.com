import { assertEquals } from "@std/assert";
import type { SessionFile, SessionFiles } from "@projective/types/projects";
import {
	fileMetaLine,
	fileOpensLine,
	listedFiles,
	previewSessionFiles,
	revealMetaLine,
} from "./session-files-view.ts";
import { test } from "@projective/testing";

/** The sidebar's UTC label, as `sittingLabel` writes it. */
const WHEN = (iso: string) => {
	const d = new Date(iso);
	const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
	const months = [
		"Jan",
		"Feb",
		"Mar",
		"Apr",
		"May",
		"Jun",
		"Jul",
		"Aug",
		"Sep",
		"Oct",
		"Nov",
		"Dec",
	];
	const hm = `${String(d.getUTCHours()).padStart(2, "0")}:${
		String(d.getUTCMinutes()).padStart(2, "0")
	}`;
	return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${months[d.getUTCMonth()]} · ${hm} UTC`;
};

const FILE: SessionFile = {
	fileId: "11111111-1111-4111-8111-111111111111",
	name: "Workbook.pdf",
	extension: "pdf",
	bytes: 2048,
	mime: "application/pdf",
	position: 1,
	sessionTitle: "Drafting",
	revealPolicy: "at_session_start",
	open: false,
	opensAt: "2026-12-03T18:00:00.000Z",
	refunded: false,
};

test("a refunded sitting's file is not listed", () => {
	assertEquals(listedFiles([FILE, { ...FILE, fileId: "x", refunded: true }]).length, 1);
});

test("each file says where it belongs and what it is", () => {
	assertEquals(fileMetaLine(FILE), "Session 2 · PDF · 2 KB");
});

test("a shut file says when it opens, by its policy", () => {
	assertEquals(fileOpensLine(FILE, WHEN), "Opens as the session starts · Thu 3 Dec · 18:00 UTC");
	assertEquals(
		fileOpensLine({ ...FILE, revealPolicy: "on_session_complete" }, WHEN),
		"Opens after the session · Thu 3 Dec · 18:00 UTC",
	);
	assertEquals(
		fileOpensLine({ ...FILE, revealPolicy: "manual", opensAt: null }, WHEN),
		"Opens when your host reveals it",
	);
	assertEquals(fileOpensLine({ ...FILE, open: true }, WHEN), null);
});

test("the host's row names the sitting, its time and its files", () => {
	assertEquals(
		revealMetaLine({
			eventId: FILE.fileId,
			title: "Answers",
			startsAt: "2026-12-03T18:00:00.000Z",
			position: 3,
			manualFiles: 2,
			revealedAt: null,
		}, WHEN),
		"Session 4 · Thu 3 Dec · 18:00 UTC · 2 files",
	);
});

test("the dev preview opens, shuts or empties the server's list, and auto leaves it", () => {
	const attendee: SessionFiles = {
		role: "attendee",
		files: [FILE, { ...FILE, open: true, refunded: true }],
	};
	assertEquals(previewSessionFiles(attendee, "auto", 0), attendee);
	assertEquals(previewSessionFiles(attendee, undefined, 0), attendee);
	assertEquals(previewSessionFiles(attendee, "none", 0), null);
	const open = previewSessionFiles(attendee, "open", 0);
	assertEquals(
		open?.role === "attendee" &&
			open.files.every((f) => f.open && !f.refunded && f.opensAt === null),
		true,
	);
	const shut = previewSessionFiles(attendee, "shut", 0);
	assertEquals(shut?.role === "attendee" && shut.files.every((f) => !f.open), true);
	const host: SessionFiles = {
		role: "host",
		sittings: [{
			eventId: FILE.fileId,
			title: "Answers",
			startsAt: FILE.opensAt!,
			position: 3,
			manualFiles: 1,
			revealedAt: null,
		}],
	};
	const revealed = previewSessionFiles(host, "open", 0);
	assertEquals(
		revealed?.role === "host" && revealed.sittings[0].revealedAt,
		new Date(0).toISOString(),
	);
	assertEquals(previewSessionFiles(null, "open", 0), null);
});
