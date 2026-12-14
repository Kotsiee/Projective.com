import { assertEquals } from "@std/assert";
import type { AuditPackSummary } from "@projective/types/legal";
import {
	auditPackDownloadHref,
	packChoices,
	packChoiceValue,
	packDownloadable,
	packSize,
	packStatusLine,
	parsePackChoice,
} from "./audit-packs.ts";
import { test } from "@projective/testing";

/**
 * The audit packs page's words and addresses (LEGAL LG5, Decision #646): one choice per project and
 * side, held back while a pack is being prepared or the day's request is spent; a status line for each
 * pack; a download only while a pack is ready and unexpired.
 */

const NOW = new Date("2026-11-30T16:00:00.000Z");

const PACK: AuditPackSummary = {
	slug: "apk-2a3b4c5d6e",
	projectSlug: "prj-2a3b4c5d6e",
	projectTitle: "Brand refresh",
	side: "client",
	status: "ready",
	requestedAt: "2026-11-30T15:00:00.000Z",
	readyAt: "2026-11-30T15:05:00.000Z",
	expiresAt: "2026-12-07T15:05:00.000Z",
	byteSize: 421_888,
	fileCount: 9,
	manifestSha256: "ab".repeat(32),
	failureReason: null,
	forDispute: false,
};

test("one choice per project and side, its value round-tripping", () => {
	const choices = packChoices([
		{
			slug: "prj-2a3b4c5d6e",
			title: "Brand refresh",
			sides: ["client", "payee"],
			open: false,
			nextRequestAt: null,
		},
		{ slug: "prj-3b4c5d6e7f", title: "Site", sides: ["payee"], open: true, nextRequestAt: null },
		{
			slug: "prj-4c5d6e7f8g",
			title: "App",
			sides: ["client"],
			open: false,
			nextRequestAt: "2026-12-01T10:00:00.000Z",
		},
	], NOW);
	assertEquals(choices.map((c) => [c.label, c.disabled]), [
		["Brand refresh: client's pack", false],
		["Brand refresh: payee's pack", false],
		["Site: payee's pack (being prepared)", true],
		["App: client's pack (next from 1 Dec 2026)", true],
	]);
	assertEquals(parsePackChoice(choices[1].value), { project: "prj-2a3b4c5d6e", side: "payee" });
	assertEquals(parsePackChoice(packChoiceValue("prj-2a3b4c5d6e", "client")), {
		project: "prj-2a3b4c5d6e",
		side: "client",
	});
	assertEquals(parsePackChoice("prj-x|client|extra"), null);
	assertEquals(parsePackChoice(null), null);
});

test("a pack's status line, and a download only while it is ready", () => {
	assertEquals(packStatusLine(PACK, NOW), "Ready until 7 Dec 2026");
	assertEquals(packDownloadable(PACK, NOW), true);
	assertEquals(packStatusLine({ ...PACK, status: "building" }, NOW), "Being prepared");
	assertEquals(packStatusLine({ ...PACK, expiresAt: "2026-11-29T00:00:00.000Z" }, NOW), "Expired");
	assertEquals(packDownloadable({ ...PACK, expiresAt: "2026-11-29T00:00:00.000Z" }, NOW), false);
	assertEquals(
		packStatusLine({ ...PACK, status: "failed", failureReason: "too_large" }, NOW),
		"Too large to store. Contact us and we'll send it another way.",
	);
	assertEquals(packDownloadable({ ...PACK, status: "expired" }, NOW), false);
});

test("sizes and the download's address", () => {
	assertEquals(packSize(null), null);
	assertEquals(packSize(512), "512 B");
	assertEquals(packSize(421_888), "412 KB");
	assertEquals(packSize(3 * 1024 * 1024), "3.0 MB");
	assertEquals(
		auditPackDownloadHref("apk-2a3b4c5d6e"),
		"/legal/workspace/audit-packs/apk-2a3b4c5d6e/download",
	);
});
