import { assertEquals } from "@std/assert";
import type { LinkScan } from "./link-scan.ts";
import {
	dueForRescan,
	LINK_RESCAN_MINUTES,
	MAX_RESCANS_PER_READ,
	rescanColumns,
	type RescanRow,
	rescanStaleLinks,
} from "./link-rescan.ts";
import { test } from "@projective/testing";

const NOW = Date.parse("2026-11-30T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const row = (over: Partial<RescanRow> = {}): RescanRow => ({
	id: "item-1",
	source: "link",
	link_url: "https://example.com/brief",
	link_scan_status: "unscannable",
	link_scanned_at: ago(LINK_RESCAN_MINUTES + 1),
	...over,
});

const scanned = (verdict: LinkScan["verdict"]): LinkScan => ({
	url: "https://example.com/brief",
	domain: "example.com",
	verdict,
	title: verdict === "safe" ? "The brief" : null,
	description: verdict === "safe" ? "What we agreed." : null,
	faviconUrl: verdict === "safe" ? "https://cdn/x.png" : null,
	imageUrl: null,
	reason: verdict === "safe" ? null : "We couldn't check this site's reputation.",
	scannedAt: new Date(NOW).toISOString(),
});

// #region Which rows are due
test("rescan: only a stored unscannable link older than the dial is due", () => {
	const rows = [
		row({ id: "old" }),
		row({ id: "fresh", link_scanned_at: ago(LINK_RESCAN_MINUTES - 1) }),
		row({ id: "never", link_scanned_at: null }),
		row({ id: "safe", link_scan_status: "safe" }),
		row({ id: "blocked", link_scan_status: "blocked" }),
		row({ id: "pending", link_scan_status: "pending" }),
		row({ id: "file", source: "supabase", link_url: null, link_scan_status: null }),
	];
	assertEquals(dueForRescan(rows, NOW).map((r) => r.id), ["old", "never"]);
});

test("rescan: one read starts a bounded number of rescans", () => {
	const rows = Array.from({ length: MAX_RESCANS_PER_READ + 3 }, (_, i) => row({ id: `r${i}` }));
	assertEquals(dueForRescan(rows, NOW).length, MAX_RESCANS_PER_READ);
});
// #endregion

// #region What a rescan writes
test("rescan: a safe verdict brings the page's facts; any other writes the verdict alone", () => {
	assertEquals(rescanColumns(scanned("safe")), {
		link_scan_status: "safe",
		link_scanned_at: "2026-11-30T12:00:00.000Z",
		link_title: "The brief",
		link_description: "What we agreed.",
		link_favicon_url: "https://cdn/x.png",
		link_image_url: null,
	});
	assertEquals(rescanColumns(scanned("unscannable")), {
		link_scan_status: "unscannable",
		link_scanned_at: "2026-11-30T12:00:00.000Z",
	});
});

test("rescan: a passing outage ends; the stored verdict is written over once", async () => {
	const writes: [string, Record<string, string | null>][] = [];
	const changed = await rescanStaleLinks([
		row({ id: "a" }),
		row({ id: "b", link_scanned_at: ago(1) }),
	], {
		live: true,
		now: () => NOW,
		scan: () => Promise.resolve(scanned("safe")),
		write: (r, columns) => {
			writes.push([r.id, columns]);
			return Promise.resolve(true);
		},
	});
	assertEquals(changed, 1);
	assertEquals(writes.map(([id, c]) => [id, c.link_scan_status]), [["a", "safe"]]);
});

test("rescan: with the gate down nothing is asked or written", async () => {
	let asked = false;
	const changed = await rescanStaleLinks([row()], {
		live: false,
		now: () => NOW,
		scan: () => {
			asked = true;
			return Promise.resolve(scanned("safe"));
		},
		write: () => Promise.resolve(true),
	});
	assertEquals([changed, asked], [0, false]);
});

test("rescan: a failing scan or write never reaches the read that started it", async () => {
	const warn = console.warn;
	const logged: string[] = [];
	console.warn = (...args: unknown[]) => logged.push(args.join(" "));
	try {
		const changed = await rescanStaleLinks([row({ id: "x" }), row({ id: "y" })], {
			live: true,
			now: () => NOW,
			scan: (url) =>
				url ? Promise.reject(new Error("socket closed")) : Promise.resolve(scanned("safe")),
			write: () => Promise.reject(new Error("never reached")),
		});
		assertEquals(changed, 0);
		assertEquals(logged.length, 2);
		assertEquals(logged.some((line) => line.includes("example.com")), false, "no URL is logged");
	} finally {
		console.warn = warn;
	}
});
// #endregion
