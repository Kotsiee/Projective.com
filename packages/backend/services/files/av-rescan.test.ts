import { assertEquals } from "@std/assert";
import type { MalwareScanRecord } from "@projective/types/files";
import {
	type AvRescanDeps,
	backfillUnscanned,
	clamdDbVersion,
	rescanRecentOriginals,
	type RescanRow,
} from "./av-rescan.ts";
import type { MalwareScanOutcome } from "./malware-scan.ts";
import { test } from "@projective/testing";

const NOW = new Date("2026-11-30T12:00:00Z");

function record(verdict: "clean" | "infected"): MalwareScanRecord {
	return {
		engine: "clamav 1.5.4",
		db_version: "27900",
		verdict,
		...(verdict === "infected" ? { signature: "Eicar-Test-Signature" } : {}),
		at: NOW.toISOString(),
	};
}

function row(id: string, bucket = "personal"): RescanRow {
	return {
		id,
		bucket_id: bucket,
		storage_path: `${id}/file.bin`,
		metadata: { version: 1, media: { kind: "generic" } },
	};
}

/** A harness: answers per row id, and a ledger of what the run wrote and removed. */
function harness(
	answers: Record<string, MalwareScanOutcome | "missing">,
	over: Partial<AvRescanDeps> = {},
) {
	const updates: Array<{ id: string; patch: { metadata: Record<string, unknown> } }> = [];
	const quarantined: Array<{ id: string; record: MalwareScanRecord }> = [];
	const removed: Array<{ bucket: string; paths: readonly string[] }> = [];
	const hits: string[] = [];
	const listed: Array<{ since?: string; dbVersion?: string; afterId?: string }> = [];
	const rows = Object.keys(answers).map((id) => row(id));
	const deps: AvRescanDeps = {
		currentDbVersion: () => Promise.resolve("27900"),
		rescanDays: () => Promise.resolve(7),
		listStale: (since, dbVersion) => {
			listed.push({ since, dbVersion });
			return Promise.resolve(rows);
		},
		listUnscanned: (_limit, afterId) => {
			listed.push({ afterId });
			return Promise.resolve(rows);
		},
		download: (_bucket, path) =>
			Promise.resolve(answers[path.split("/")[0]] === "missing" ? null : new Uint8Array([1, 2, 3])),
		scan: (_bytes, id) => Promise.resolve(answers[id] as MalwareScanOutcome),
		update: (id, patch) => {
			updates.push({ id, patch });
			return Promise.resolve();
		},
		quarantine: (id, rec) => {
			quarantined.push({ id, record: rec });
			return Promise.resolve(true);
		},
		tierPaths: (id) => Promise.resolve([`${id}/file.bin.lg.webp`]),
		remove: (bucket, paths) => {
			removed.push({ bucket, paths });
			return Promise.resolve(true);
		},
		logHit: (r) => {
			hits.push(r.id);
			return Promise.resolve();
		},
		now: () => NOW,
		...over,
	};
	return { deps, updates, quarantined, removed, hits, listed };
}

test("rescan — clean refreshes metadata.av; a hit leaves storage, is quarantined and logged", async () => {
	const h = harness({
		a: { kind: "clean", record: record("clean") },
		b: { kind: "infected", record: record("infected") },
		c: "missing",
	});
	const result = await rescanRecentOriginals(50, h.deps);
	assertEquals(result.ok, true);
	if (!result.ok) return;
	assertEquals(result.data!, { scanned: 2, clean: 1, infected: 1, skipped: 1, dbVersion: "27900" });
	assertEquals(h.listed[0], { since: "2026-11-23T12:00:00.000Z", dbVersion: "27900" });
	assertEquals(
		h.updates.map((u) => [u.id, (u.patch.metadata.av as MalwareScanRecord).verdict]),
		[["a", "clean"]],
	);
	assertEquals(h.quarantined, [{ id: "b", record: record("infected") }]);
	assertEquals(
		h.updates[0].patch.metadata.media,
		{ kind: "generic" },
		"the rest of the envelope is kept",
	);
	assertEquals(h.removed, [{ bucket: "personal", paths: ["b/file.bin", "b/file.bin.lg.webp"] }]);
	assertEquals(h.hits, ["b"]);
});

test("rescan — a file another run already quarantined is not logged or told twice (PRD-D16)", async () => {
	const h = harness(
		{ b: { kind: "infected", record: record("infected") } },
		{ quarantine: () => Promise.resolve(false) },
	);
	const result = await rescanRecentOriginals(50, h.deps);
	assertEquals(result.data?.infected, 1);
	assertEquals(h.hits, [], "no second log row when the door did not flip the row");
	assertEquals(h.updates, [], "a hit never writes the row outside the door");
});

test("rescan — gate off scans nothing; a node that does not answer is a 503", async () => {
	const off = await rescanRecentOriginals(
		50,
		harness({}, { currentDbVersion: () => Promise.resolve(undefined) }).deps,
	);
	assertEquals(off.data?.idle, "gate_off");
	const down = await rescanRecentOriginals(
		50,
		harness({}, { currentDbVersion: () => Promise.resolve(null) }).deps,
	);
	assertEquals(down.ok ? 200 : down.status, 503);
	const midway = harness({
		a: { kind: "clean", record: record("clean") },
		b: { kind: "unavailable", cause: "node" },
		c: { kind: "clean", record: record("clean") },
	});
	const stopped = await rescanRecentOriginals(50, midway.deps);
	assertEquals(stopped.ok ? 200 : stopped.status, 503);
	assertEquals(
		midway.updates.map((u) => u.id),
		["a"],
		"the run stops where the node stopped answering",
	);
});

// #region The node's signature database (PRD-D22, contract 0.5.0)
/** `details.clamd` as the contract's `Health` gives it. */
const CLAMD = {
	clamav: "1.5.4",
	db_version: "27900",
	db_time: "2026-11-30T03:12:00Z",
	db_age_s: 31_680,
};
const ENGINES_UP = { clamd: true, presidio_analyzer: true, presidio_anonymizer: true };

test("clamdDbVersion — a 200, or a 503 with only Presidio down, names clamd's database", () => {
	assertEquals(
		clamdDbVersion(200, { ok: true, details: { engines: ENGINES_UP, clamd: CLAMD } }),
		"27900",
	);
	for (const down of ["presidio_analyzer", "presidio_anonymizer"]) {
		const body = {
			ok: false,
			details: { engines: { ...ENGINES_UP, [down]: false }, clamd: CLAMD },
		};
		assertEquals(clamdDbVersion(503, body), "27900", `${down} down leaves clamd scanning`);
	}
});

test("clamdDbVersion — clamd down or absent, no details, a typed error or a broken body is null", () => {
	const clamdDown = { ok: false, details: { engines: { ...ENGINES_UP, clamd: false } } };
	assertEquals(clamdDbVersion(503, clamdDown), null);
	assertEquals(
		clamdDbVersion(503, {
			ok: false,
			details: { engines: { ...ENGINES_UP, clamd: false }, clamd: CLAMD },
		}),
		null,
		"the engines' own answer wins over a stale block",
	);
	assertEquals(clamdDbVersion(503, { ok: false, details: { engines: ENGINES_UP } }), null);
	assertEquals(clamdDbVersion(503, { ok: false }), null, "no bearer, no details");
	assertEquals(clamdDbVersion(200, { ok: true }), null);
	assertEquals(clamdDbVersion(503, { error: "busy", message: "Busy.", retryable: true }), null);
	assertEquals(
		clamdDbVersion(401, { error: "unauthorized", message: "No.", retryable: false }),
		null,
	);
	assertEquals(clamdDbVersion(200, null), null);
});

test("rescan — a Presidio outage still rescans against clamd's database (PRD-D22)", async () => {
	const presidioDown = {
		ok: false,
		details: {
			engines: { clamd: true, presidio_analyzer: false, presidio_anonymizer: false },
			clamd: CLAMD,
		},
	};
	const h = harness(
		{ a: { kind: "clean", record: record("clean") } },
		{ currentDbVersion: () => Promise.resolve(clamdDbVersion(503, presidioDown)) },
	);
	const result = await rescanRecentOriginals(50, h.deps);
	assertEquals(result.ok, true, "not 'The safety node did not answer'");
	assertEquals(result.data?.dbVersion, "27900");
	assertEquals(h.listed[0].dbVersion, "27900");
	assertEquals(h.updates.map((u) => u.id), ["a"]);

	const clamdDown = {
		ok: false,
		details: { engines: { ...presidioDown.details.engines, clamd: false } },
	};
	const stopped = await rescanRecentOriginals(
		50,
		harness({}, { currentDbVersion: () => Promise.resolve(clamdDbVersion(503, clamdDown)) }).deps,
	);
	assertEquals(stopped.ok ? 200 : stopped.status, 503, "clamd itself down still stops the run");
});
// #endregion

test("backfill — walks on by cursor and says when another batch may follow", async () => {
	const h = harness({ a: { kind: "clean", record: record("clean") }, b: "missing" });
	const result = await backfillUnscanned(2, "0000", h.deps);
	assertEquals(h.listed[0], { afterId: "0000" });
	assertEquals({
		lastId: result.data?.lastId,
		more: result.data?.more,
		skipped: result.data?.skipped,
	}, {
		lastId: "b",
		more: true,
		skipped: 1,
	});
});
