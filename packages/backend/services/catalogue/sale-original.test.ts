import { assert, assertEquals } from "@std/assert";
import type { SupabaseClient } from "supabaseClient";
import { SALE_ORIGINAL_POLICY } from "@projective/types/catalogue";
import type { MalwareScanOutcome } from "../files/malware-scan.ts";
import {
	checkSaleOriginals,
	judgeSaleOriginal,
	refusedSentence,
	SALE_ORIGINAL_CHECKING,
	SALE_ORIGINAL_INFECTED,
} from "./sale-original.ts";

/*
 * sale-original (MARKETPLACE SC9 phase 2, Decision #658): one verdict per file and bytes, the scan
 * only after the format and archive pass, nothing recorded when the scan could not run.
 */

// #region Fixtures
const PNG = Uint8Array.from([
	0x89,
	0x50,
	0x4e,
	0x47,
	0x0d,
	0x0a,
	0x1a,
	0x0a,
	...new Array(40).fill(0),
]);
const GIF = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...new Array(40).fill(0)]);
const RECORD = {
	engine: "ClamAV 1.4",
	db_version: "27000",
	verdict: "clean" as const,
	at: "2026-12-01T10:00:00Z",
};

const clean = (): Promise<MalwareScanOutcome> => Promise.resolve({ kind: "clean", record: RECORD });

/** A stand-in for a PostgREST query chain: every call returns it, awaiting it answers `result`. */
function chain(result: unknown, calls: { method: string; args: unknown[] }[] = []): unknown {
	const proxy: unknown = new Proxy(function () {}, {
		get(_t, prop) {
			if (prop === "then") return (resolve: (v: unknown) => void) => resolve(result);
			return (...args: unknown[]) => {
				calls.push({ method: String(prop), args });
				return prop === "upsert" ? chain({ error: null }, calls) : proxy;
			};
		},
	});
	return proxy;
}

const FILE = {
	id: "00000000-0000-4000-8000-0000000000a1",
	display_name: "logo.png",
	bucket_id: "personal",
	storage_path: "users/u/library/a/logo.png",
	size_bytes: PNG.length,
	content_hash: "abc",
};
// #endregion

// #region One file
Deno.test("an admitted format is scanned, and a clean scan admits it", async () => {
	const v = await judgeSaleOriginal(PNG, "logo.png", clean);
	assertEquals(v, {
		admitted: true,
		format: "png",
		reason: null,
		scan: { outcome: "clean", ...RECORD },
	});
});

Deno.test("a format refusal never reaches the scanner", async () => {
	let scanned = false;
	const v = await judgeSaleOriginal(GIF, "a.gif", () => {
		scanned = true;
		return clean();
	});
	assert(v !== "unavailable" && !v.admitted && v.reason!.startsWith("A GIF"));
	assertEquals(scanned, false);
});

Deno.test("infected, macros and too large are refusals; a scan that can't run is no verdict", async () => {
	const infected = await judgeSaleOriginal(
		PNG,
		"a.png",
		() =>
			Promise.resolve({
				kind: "infected",
				record: { ...RECORD, verdict: "infected", signature: "Eicar-Test-Signature" },
			}),
	);
	assert(
		infected !== "unavailable" && !infected.admitted && infected.reason === SALE_ORIGINAL_INFECTED,
	);
	const macros = await judgeSaleOriginal(
		PNG,
		"a.png",
		() => Promise.resolve({ kind: "clean", record: { ...RECORD, flags: ["macros"] } }),
	);
	assert(macros !== "unavailable" && !macros.admitted && macros.reason!.includes("macros"));
	const tooLarge = await judgeSaleOriginal(
		PNG,
		"a.png",
		() => Promise.resolve({ kind: "too_large" }),
	);
	assert(tooLarge !== "unavailable" && !tooLarge.admitted);
	assertEquals(
		await judgeSaleOriginal(
			PNG,
			"a.png",
			() => Promise.resolve({ kind: "unavailable", cause: "node" }),
		),
		"unavailable",
	);
	const skipped = await judgeSaleOriginal(PNG, "a.png", () => Promise.resolve({ kind: "skipped" }));
	assertEquals(skipped, {
		admitted: true,
		format: "png",
		reason: null,
		scan: { outcome: "skipped" },
	});
});
// #endregion

// #region Many files
function clients(files: unknown[], known: unknown[]) {
	const calls: { method: string; args: unknown[] }[] = [];
	const db = chain({ data: files, error: null }) as SupabaseClient;
	const service = chain({ data: known, error: null }, calls) as SupabaseClient;
	return { db, service, calls };
}

Deno.test("a verdict on the same bytes and whitelist is reused: no read, no scan", async () => {
	const { db, service, calls } = clients([FILE], [
		{
			file_id: FILE.id,
			content_hash: "abc",
			admitted: false,
			reason: "A GIF can't be sold.",
			policy: SALE_ORIGINAL_POLICY,
		},
	]);
	let read = 0;
	const result = await checkSaleOriginals(db, [FILE.id], {}, {
		service,
		read: () => {
			read++;
			return Promise.resolve(PNG);
		},
		scan: clean,
	});
	assertEquals(result, {
		kind: "checked",
		refused: [{ fileId: FILE.id, name: "logo.png", reason: "A GIF can't be sold." }],
	});
	assertEquals(read, 0);
	assertEquals(calls.some((c) => c.method === "upsert"), false);
});

Deno.test("new bytes are judged and recorded under the current whitelist", async () => {
	const { db, service, calls } = clients([FILE], [
		{
			file_id: FILE.id,
			content_hash: "older",
			admitted: true,
			reason: null,
			policy: SALE_ORIGINAL_POLICY,
		},
	]);
	const result = await checkSaleOriginals(db, [FILE.id], {}, {
		service,
		read: () => Promise.resolve(PNG),
		scan: clean,
	});
	assertEquals(result, { kind: "checked", refused: [] });
	const upsert = calls.find((c) => c.method === "upsert");
	const row = upsert?.args[0] as Record<string, unknown>;
	assertEquals([row.file_id, row.content_hash, row.admitted, row.format, row.policy], [
		FILE.id,
		"abc",
		true,
		"png",
		SALE_ORIGINAL_POLICY,
	]);
});

Deno.test("a scan that can't run records nothing and answers unavailable", async () => {
	const { db, service, calls } = clients([FILE], []);
	const result = await checkSaleOriginals(db, [FILE.id], {}, {
		service,
		read: () => Promise.resolve(PNG),
		scan: () => Promise.resolve({ kind: "unavailable", cause: "node" }),
	});
	assertEquals(result.kind, "unavailable");
	assertEquals(calls.some((c) => c.method === "upsert"), false);
});

Deno.test("a file past 64 MB with no verdict is checked again in the background, never read", async () => {
	const big = { ...FILE, size_bytes: 65 * 1024 * 1024 };
	const { db, service } = clients([big], []);
	let read = 0;
	const rechecked: string[] = [];
	const result = await checkSaleOriginals(db, [FILE.id], { malwareOverride: "clean" }, {
		service,
		read: () => {
			read++;
			return Promise.resolve(PNG);
		},
		scan: clean,
		recheck: (file, override) => rechecked.push(`${file.id}:${override}`),
	});
	assertEquals(result, {
		kind: "checked",
		refused: [{ fileId: FILE.id, name: "logo.png", reason: SALE_ORIGINAL_CHECKING }],
	});
	assertEquals([read, rechecked], [0, [`${FILE.id}:clean`]]);
});

Deno.test("a file past 64 MB with a verdict for its bytes is answered from it", async () => {
	const big = { ...FILE, size_bytes: 900 * 1024 * 1024 };
	const { db, service } = clients([big], [
		{
			file_id: FILE.id,
			content_hash: "abc",
			admitted: true,
			reason: null,
			policy: SALE_ORIGINAL_POLICY,
		},
	]);
	let rechecks = 0;
	const result = await checkSaleOriginals(db, [FILE.id], {}, {
		service,
		scan: clean,
		recheck: () => rechecks++,
	});
	assertEquals([result, rechecks], [{ kind: "checked", refused: [] }, 0]);
});

Deno.test("a refusal names the first file and counts the rest", () => {
	assertEquals(
		refusedSentence([{ fileId: "a", name: "a.gif", reason: "A GIF can't be sold." }]),
		"a.gif: A GIF can't be sold.",
	);
	assertEquals(
		refusedSentence([
			{ fileId: "a", name: "a.gif", reason: "No." },
			{ fileId: "b", name: "b.rar", reason: "No." },
			{ fileId: "c", name: "c.exe", reason: "No." },
		]),
		"a.gif: No. 2 more files were refused too.",
	);
});
// #endregion
