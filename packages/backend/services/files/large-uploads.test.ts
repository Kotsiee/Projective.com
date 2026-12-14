import { assert, assertEquals } from "@std/assert";
import type { StorageLocation } from "@projective/types/files";
import type { LargeJudgement } from "../catalogue/sale-original-large.ts";
import { SALE_ORIGINAL_INFECTED } from "../catalogue/sale-original-verdict.ts";
import {
	admitLargeUpload,
	LARGE_UPLOAD_UNAVAILABLE,
	type LargeUploadDeps,
} from "./large-uploads.ts";
import { test } from "@projective/testing";

/*
 * large-uploads (MARKETPLACE SC9 phase 2, Decision #659): a claimed large upload to sell is admitted
 * by a server-side copy and a recorded verdict, refused with the seller's sentence on the row, or put
 * back to wait with its bytes when the check could not run.
 */

const ROW = {
	id: "row-1",
	storage_path: "u/row-1/take.wav",
	display_name: "take.wav",
	size: 900 * 1024 * 1024,
};
const DEST: StorageLocation = { bucket: "personal", path: "users/u/library/row-1/take.wav" };
const RECORD = {
	engine: "clamav 1.5.4",
	db_version: "28198",
	verdict: "clean" as const,
	at: "2026-12-01T12:00:00Z",
};
const SHA = "f".repeat(64);

function harness(judged: LargeJudgement | Error, opts: { copyOk?: boolean } = {}) {
	const log: string[] = [];
	const marks: { id: string; status: string; notes: string[]; av: unknown }[] = [];
	const promoted: Record<string, unknown>[] = [];
	const deps: LargeUploadDeps = {
		judge: () => judged instanceof Error ? Promise.reject(judged) : Promise.resolve(judged),
		copy: (from, to) => {
			log.push(`copy ${from} -> ${to.bucket}/${to.path}`);
			return Promise.resolve(opts.copyOk ?? true);
		},
		remove: (bucket, paths) => {
			log.push(`remove ${bucket}/${paths.join(",")}`);
			return Promise.resolve(true);
		},
		promote: (_id, update) => {
			promoted.push(update);
			return Promise.resolve();
		},
		mark: (id, status, metadata) => {
			marks.push({ id, status, notes: metadata?.notes ?? [], av: metadata?.av });
			return Promise.resolve();
		},
		record: (fileId, hash, judgement) => {
			log.push(`record ${fileId} ${hash.slice(0, 4)} ${judgement.admitted}`);
			return Promise.resolve(true);
		},
	};
	return { deps, log, marks, promoted };
}

test("an admitted large file is copied, promoted with the server's digest, recorded, and left quarantine", async () => {
	const h = harness({
		kind: "judged",
		judgement: {
			admitted: true,
			format: "wav",
			reason: null,
			scan: { outcome: "clean", ...RECORD },
		},
		sha256: SHA,
		format: { ok: true, format: "wav", category: "audio", archive: null },
	});
	await admitLargeUpload(ROW, DEST, {}, h.deps);
	assertEquals(h.log, [
		`copy ${ROW.storage_path} -> personal/${DEST.path}`,
		"record row-1 ffff true",
		`remove quarantine/${ROW.storage_path}`,
	]);
	assertEquals(h.marks, []);
	const update = h.promoted[0];
	assertEquals(
		[
			update.status,
			update.bucket_id,
			update.storage_path,
			update.mime_type,
			update.content_hash,
			update.size_bytes,
		],
		["uploaded", "personal", DEST.path, "audio/wav", SHA, ROW.size],
	);
	assertEquals((update.metadata as { av?: unknown }).av, RECORD);
});

test("a refused large file is deleted and its row says why; an infected one is quarantined with its record", async () => {
	const refused = harness({
		kind: "judged",
		judgement: {
			admitted: false,
			format: "",
			reason: "A GIF can't be sold as a product file.",
			scan: {},
		},
		sha256: null,
		format: null,
	});
	await admitLargeUpload(ROW, DEST, {}, refused.deps);
	assertEquals(refused.log, [`remove quarantine/${ROW.storage_path}`]);
	assertEquals(refused.marks, [{
		id: "row-1",
		status: "error",
		notes: ["A GIF can't be sold as a product file."],
		av: undefined,
	}]);

	const infectedRecord = {
		...RECORD,
		verdict: "infected" as const,
		signature: "Eicar-Test-Signature",
	};
	const infected = harness({
		kind: "judged",
		judgement: {
			admitted: false,
			format: "wav",
			reason: SALE_ORIGINAL_INFECTED,
			scan: { outcome: "infected", ...infectedRecord },
		},
		sha256: SHA,
		format: { ok: true, format: "wav", category: "audio", archive: null },
	});
	await admitLargeUpload(ROW, DEST, {}, infected.deps);
	assertEquals(infected.marks[0].status, "quarantined");
	assertEquals(infected.marks[0].av, infectedRecord);
	assertEquals(infected.promoted, []);
});

test("a check that cannot run, or a copy that fails, puts the row back to wait with its bytes", async () => {
	for (const judged of [{ kind: "unavailable" } as const, new Error("storage hiccup")]) {
		const h = harness(judged);
		await admitLargeUpload(ROW, DEST, {}, h.deps);
		assertEquals(h.marks, [{
			id: "row-1",
			status: "pending_upload",
			notes: [LARGE_UPLOAD_UNAVAILABLE],
			av: undefined,
		}]);
		assertEquals(h.log, []);
	}
	const copyFails = harness({
		kind: "judged",
		judgement: { admitted: true, format: "wav", reason: null, scan: { outcome: "skipped" } },
		sha256: SHA,
		format: { ok: true, format: "wav", category: "audio", archive: null },
	}, { copyOk: false });
	await admitLargeUpload(ROW, DEST, {}, copyFails.deps);
	assertEquals(copyFails.marks[0].status, "pending_upload");
	assert(
		!copyFails.log.some((l) => l.startsWith("remove quarantine")),
		"the quarantine object is kept",
	);
});
