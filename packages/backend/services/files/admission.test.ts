import { assert, assertEquals } from "@std/assert";
import { type AssetMetadata, type MalwareScanRecord, VARIANT_TIERS } from "@projective/types/files";
import type { ImageJobResult } from "../media/image-jobs.ts";
import { MediaRejectedError, MediaUnavailableError } from "../media/pipeline.ts";
import {
	type AdmissionDeps,
	type AdmissionInput,
	type AdmissionPolicy,
	admitUpload,
	CONTACT,
	HELD_MESSAGE,
	INTAKE,
	LIBRARY_ANY,
	LIBRARY_MEDIA,
	settleAdmission,
	type SettleDeps,
} from "./admission.ts";
import { HASH_MATCH_UNAVAILABLE, type KnownImageCandidate } from "./known-image-match.ts";
import {
	MALWARE_FOUND,
	MALWARE_SCAN_UNAVAILABLE,
	type MalwareScanOutcome,
} from "./malware-scan.ts";
import { UNDECODABLE } from "./upload-acceptance.ts";

// #region Fixtures
const enc = new TextEncoder();
const AT = "2026-11-30T12:00:00.000Z";
const record = (flags?: ["macros"]): MalwareScanRecord => ({
	engine: "clamav 1.5.4",
	db_version: "28197",
	verdict: "clean",
	...(flags ? { flags } : {}),
	at: AT,
});
const PNG = new Uint8Array([
	0x89,
	0x50,
	0x4e,
	0x47,
	0x0d,
	0x0a,
	0x1a,
	0x0a,
	...new Array(56).fill(0),
]);
const PDF = enc.encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n");
const EXE = new Uint8Array([0x4d, 0x5a, ...new Array(62).fill(0)]);

/** A stored ZIP holding `names` (one byte each), with its central directory. */
function zip(names: string[]): Uint8Array {
	const le16 = (n: number) => [n & 0xff, (n >> 8) & 0xff];
	const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
	const local: number[] = [];
	const central: number[] = [];
	for (const name of names) {
		const offset = local.length;
		const n = [...enc.encode(name)];
		local.push(
			...le32(0x04034b50),
			...le16(20),
			...le16(0),
			...le16(0),
			...le16(0),
			...le16(0),
			...le32(0),
		);
		local.push(...le32(1), ...le32(1), ...le16(n.length), ...le16(0), ...n, 0x41);
		central.push(
			...le32(0x02014b50),
			...le16(20),
			...le16(20),
			...le16(0),
			...le16(0),
			...le16(0),
			...le16(0),
		);
		central.push(
			...le32(0),
			...le32(1),
			...le32(1),
			...le16(n.length),
			...le16(0),
			...le16(0),
			...le16(0),
		);
		central.push(...le16(0), ...le32(0), ...le32(offset), ...n);
	}
	const eocd = [
		...le32(0x06054b50),
		...le16(0),
		...le16(0),
		...le16(names.length),
		...le16(names.length),
	];
	eocd.push(...le32(central.length), ...le32(local.length), ...le16(0));
	return new Uint8Array([...local, ...central, ...eocd]);
}
const XLSM = zip(["[Content_Types].xml", "xl/workbook.xml", "xl/vbaProject.bin"]);
const DOCX = zip(["[Content_Types].xml", "word/document.xml"]);

const decoded: ImageJobResult = {
	source: { width: 40, height: 20, animated: false, hasAlpha: false },
	full: null,
	tiers: Object.fromEntries(
		VARIANT_TIERS.map((t) => [t, { bytes: new Uint8Array([1]), width: 4, height: 2 }]),
	) as ImageJobResult["tiers"],
	blurhash: null,
	colors: null,
	crop: null,
};

function deps(
	scan: MalwareScanOutcome = { kind: "clean", record: record() },
	over: Partial<AdmissionDeps> = {},
): AdmissionDeps {
	return {
		scan: () => Promise.resolve(scan),
		ingest: () => Promise.resolve(decoded),
		match: () => Promise.resolve({ kind: "clear" }),
		...over,
	};
}

function input(
	policy: AdmissionPolicy,
	bytes: Uint8Array,
	name: string,
	over: Partial<AdmissionInput> = {},
): AdmissionInput {
	return {
		policy,
		bytes,
		rowId: "row-1",
		displayName: name,
		declaredMime: "application/octet-stream",
		...over,
	};
}
// #endregion

// #region library_any (the /files hub)
Deno.test("library_any: a program is refused as hostile before the scan", async () => {
	let scanned = false;
	const out = await admitUpload(
		input(LIBRARY_ANY, EXE, "setup.exe"),
		deps(undefined, {
			scan: () => {
				scanned = true;
				return Promise.resolve({ kind: "skipped" });
			},
		}),
	);
	assertEquals([out.kind, out.kind === "refused" && out.hostile], ["refused", true]);
	assertEquals(scanned, false);
});

Deno.test("library_any: a PDF is admitted as itself, scanned, not decoded, with its record", async () => {
	let ingested = false;
	const out = await admitUpload(
		input(LIBRARY_ANY, PDF, "brief.pdf"),
		deps(undefined, {
			ingest: () => {
				ingested = true;
				return Promise.resolve(decoded);
			},
		}),
	);
	assertEquals(out.kind, "admitted");
	if (out.kind !== "admitted") return;
	assertEquals([out.mime, out.ext, out.macros, out.decoded], [
		"application/pdf",
		"pdf",
		false,
		null,
	]);
	assertEquals(out.metadata.av?.verdict, "clean");
	assertEquals(out.metadata.media.kind, "generic");
	assertEquals(ingested, false);
});

Deno.test("library_any: a picture is decoded once; its envelope is the server's", async () => {
	const out = await admitUpload(input(LIBRARY_ANY, PNG, "shot.png"), deps());
	assertEquals(out.kind, "admitted");
	if (out.kind !== "admitted") return;
	assertEquals(out.decoded, decoded);
	assertEquals(out.metadata.media.kind, "image");
	assertEquals(out.metadata.av?.db_version, "28197");
});

Deno.test("library_any: a macro workbook is admitted with macros (its VBA part, or the node's flag)", async () => {
	const byPart = await admitUpload(input(LIBRARY_ANY, XLSM, "budget.xlsm"), deps());
	assertEquals(byPart.kind === "admitted" && [byPart.ext, byPart.macros, byPart.metadata.macros], [
		"xlsm",
		true,
		true,
	]);
	const byFlag = await admitUpload(
		input(LIBRARY_ANY, DOCX, "letter.docx"),
		deps({ kind: "clean", record: record(["macros"]) }),
	);
	assertEquals(byFlag.kind === "admitted" && [byFlag.ext, byFlag.macros], ["docx", true]);
	const plain = await admitUpload(input(LIBRARY_ANY, DOCX, "letter.docx"), deps());
	assertEquals(plain.kind === "admitted" && plain.metadata.macros, undefined);
});

Deno.test("library_any: infected is hostile with its record; no answer or a busy pipeline is unavailable", async () => {
	const infected = await admitUpload(
		input(LIBRARY_ANY, PDF, "brief.pdf"),
		deps({
			kind: "infected",
			record: { ...record(), verdict: "infected", signature: "Eicar-Test-Signature" },
		}),
	);
	assertEquals(
		infected.kind === "refused" &&
			[infected.hostile, infected.message, infected.metadata?.av?.signature],
		[
			true,
			MALWARE_FOUND,
			"Eicar-Test-Signature",
		],
	);
	const down = await admitUpload(
		input(LIBRARY_ANY, PDF, "brief.pdf"),
		deps({ kind: "unavailable", cause: "node" }),
	);
	assertEquals(down, { kind: "unavailable", message: MALWARE_SCAN_UNAVAILABLE });
	const busy = await admitUpload(
		input(LIBRARY_ANY, PNG, "shot.png"),
		deps(undefined, {
			ingest: () => Promise.reject(new MediaUnavailableError("The media pipeline is busy.")),
		}),
	);
	assertEquals(busy, { kind: "unavailable", message: "The media pipeline is busy." });
	const broken = await admitUpload(
		input(LIBRARY_ANY, PNG, "shot.png"),
		deps(undefined, {
			ingest: () => Promise.reject(new MediaRejectedError("This picture's size couldn't be read.")),
		}),
	);
	assertEquals(broken.kind === "refused" && [broken.hostile, broken.message], [false, UNDECODABLE]);
});

Deno.test("library_any: markup under a text name is inert; under a PDF's name it is refused", async () => {
	const html = enc.encode("<!doctype html><script>alert(1)</script>");
	const inert = await admitUpload(input(LIBRARY_ANY, html, "site.html"), deps());
	assertEquals(inert.kind === "admitted" && inert.inert, true);
	const lying = await admitUpload(input(LIBRARY_ANY, html, "invoice.pdf"), deps());
	assertEquals(lying.kind, "refused");
});

Deno.test("library_any: a client's forged av and macros never reach the envelope", async () => {
	const forged = {
		version: 1,
		source: "client",
		extractedAt: AT,
		media: {
			kind: "document",
			pageCount: 2,
			posterDataUrl: null,
			blurhash: null,
			width: null,
			height: null,
		},
		notes: [],
		av: { ...record(), engine: "forged" },
		macros: true,
	} as AssetMetadata;
	const out = await admitUpload(
		input(LIBRARY_ANY, PDF, "brief.pdf", { clientMetadata: forged }),
		deps({ kind: "skipped" }),
	);
	assertEquals(out.kind, "admitted");
	if (out.kind !== "admitted") return;
	assertEquals([out.metadata.av, out.metadata.macros, out.metadata.media.kind], [
		undefined,
		undefined,
		"document",
	]);
});

Deno.test("library_any: the known-image match can hold a decoded picture (T&S H1)", async () => {
	const seen: KnownImageCandidate[] = [];
	const out = await admitUpload(
		input(LIBRARY_ANY, PNG, "shot.png"),
		deps(undefined, {
			match: (candidate) => {
				seen.push(candidate);
				return Promise.resolve({ kind: "hold", reason: "known_hash_match", matcher: "fake_list" });
			},
		}),
	);
	assertEquals(out, { kind: "held", reason: "known_hash_match", matcher: "fake_list" });
	assertEquals(
		seen.map((c) => [c.rowId, c.purpose, c.mime, c.bytes === PNG, c.decoded === decoded]),
		[
			["row-1", "library_any", "image/png", true, true],
		],
	);
});
// #endregion

// #region The known-image match in every purpose (T&S H1, Decision #731)
const HOLD: AdmissionDeps["match"] = () =>
	Promise.resolve({ kind: "hold", reason: "known_hash_match", matcher: "fake_list" });

Deno.test("H1: a picture is matched in both zones, decoded or not: contact, intake, a video's poster", async () => {
	const contact = await admitUpload(
		input(CONTACT, PNG, "screen.png", { declaredMime: "image/png" }),
		deps(undefined, { match: HOLD }),
	);
	assertEquals(contact.kind, "held");
	const intake = await admitUpload(
		input(INTAKE, PNG, "sketch.png"),
		deps(undefined, { match: HOLD }),
	);
	assertEquals(intake.kind, "held");
	const mp4 = new Uint8Array([0, 0, 0, 24, ...enc.encode("ftypisom"), ...new Array(52).fill(0)]);
	const seen: KnownImageCandidate[] = [];
	const video = await admitUpload(
		input(LIBRARY_MEDIA, mp4, "clip.mp4", { poster: PNG, durationMs: 4200 }),
		deps(undefined, {
			match: (candidate) => {
				seen.push(candidate);
				return HOLD!(candidate);
			},
		}),
	);
	assertEquals(video.kind, "held");
	assertEquals(seen[0].bytes === PNG && seen[0].mime, "image/png");
});

Deno.test("H1: what is not a picture never meets the matcher", async () => {
	let calls = 0;
	const count: AdmissionDeps["match"] = () => {
		calls++;
		return Promise.resolve({ kind: "clear" });
	};
	for (
		const [policy, bytes, name, declaredMime] of [
			[LIBRARY_ANY, PDF, "brief.pdf", "application/pdf"],
			[CONTACT, PDF, "brief.pdf", "application/pdf"],
			[INTAKE, DOCX, "letter.docx", "application/octet-stream"],
		] as const
	) {
		const out = await admitUpload(
			input(policy, bytes, name, { declaredMime }),
			deps(undefined, { match: count }),
		);
		assertEquals(out.kind, "admitted", name);
	}
	assertEquals(calls, 0);
});

Deno.test("H1: a live matcher that cannot answer leaves the upload waiting behind a 503", async () => {
	const out = await admitUpload(
		input(LIBRARY_ANY, PNG, "shot.png"),
		deps(undefined, { match: () => Promise.resolve({ kind: "unavailable" }) }),
	);
	assertEquals(out, { kind: "unavailable", message: HASH_MATCH_UNAVAILABLE });
});

/** settleAdmission's writes, recorded. */
function recorder(hold: boolean | null = true) {
	const log: string[] = [];
	const settle: SettleDeps = {
		mark: (id, status, metadata) => {
			log.push(`mark ${id} ${status}${metadata ? " +metadata" : ""}`);
			return Promise.resolve();
		},
		remove: (bucket, paths) => {
			log.push(`remove ${bucket} ${paths.join(",")}`);
			return Promise.resolve(true);
		},
		hold: (id, matcher) => {
			log.push(`hold ${id} ${matcher}`);
			return Promise.resolve(hold);
		},
	};
	return { log, settle };
}

Deno.test("H1: a hold keeps the quarantine object, records the hold, and answers the generic refusal", async () => {
	const { log, settle } = recorder();
	const answer = await settleAdmission(
		{ id: "row-1", storage_path: "u/row-1/shot.png" },
		{ kind: "held", reason: "known_hash_match", matcher: "fake_list" },
		settle,
	);
	assertEquals(log, ["hold row-1 fake_list"]);
	assertEquals(answer, { status: 422, message: HELD_MESSAGE, errors: { file: "rejected" } });
	// The same field code as any hostile file, so the answer says nothing about why.
	const hostile = await settleAdmission(
		{ id: "row-2", storage_path: "u/row-2/setup.exe" },
		{ kind: "refused", hostile: true, message: "Programs can't be uploaded." },
		recorder().settle,
	);
	assertEquals(hostile.errors, answer.errors);
});

Deno.test("H1: a hold the door did not record still parks the row, and never deletes the object", async () => {
	const { log, settle } = recorder(null);
	await settleAdmission(
		{ id: "row-1", storage_path: "u/row-1/shot.png" },
		{ kind: "held", reason: "known_hash_match", matcher: "fake_list" },
		settle,
	);
	assertEquals(log, ["hold row-1 fake_list", "mark row-1 quarantined"]);
});
// #endregion

// #region library_media (the media picker)
Deno.test("library_media: documents are refused; a video needs a readable poster", async () => {
	const doc = await admitUpload(input(LIBRARY_MEDIA, PDF, "brief.pdf"), deps());
	assertEquals(doc.kind === "refused" && doc.message.includes("Documents and archives"), true);
	const mp4 = new Uint8Array([0, 0, 0, 24, ...enc.encode("ftypisom"), ...new Array(52).fill(0)]);
	const noPoster = await admitUpload(input(LIBRARY_MEDIA, mp4, "clip.mp4"), deps());
	assertEquals(noPoster.kind === "refused" && noPoster.message.includes("frame"), true);
	const withPoster = await admitUpload(
		input(LIBRARY_MEDIA, mp4, "clip.mp4", { poster: PNG, durationMs: 4200 }),
		deps(),
	);
	assertEquals(withPoster.kind === "admitted" && withPoster.metadata.media.kind, "video");
});

Deno.test("library_media: a still past the image cap is refused before the scan", async () => {
	const big = new Uint8Array(26 * 1024 * 1024);
	big.set(PNG.subarray(0, 8));
	const out = await admitUpload(input(LIBRARY_MEDIA, big, "huge.png"), deps());
	assertEquals(out.kind === "refused" && out.message, "This file is larger than 25 MB.");
});
// #endregion

// #region contact
Deno.test("contact: PDFs, pictures and plain text are admitted; archives and programs are not", async () => {
	const pdf = await admitUpload(
		input(CONTACT, PDF, "brief.pdf", { declaredMime: "application/pdf" }),
		deps(),
	);
	assertEquals(pdf.kind === "admitted" && [pdf.mime, pdf.ext, pdf.decoded], [
		"application/pdf",
		"pdf",
		null,
	]);
	const text = await admitUpload(
		input(CONTACT, enc.encode("hello"), "note.txt", { declaredMime: "text/plain" }),
		deps(),
	);
	assertEquals(text.kind === "admitted" && text.mime, "text/plain");
	const archive = await admitUpload(input(CONTACT, DOCX, "letter.docx"), deps());
	assertEquals(archive.kind === "refused" && archive.hostile, false);
	const program = await admitUpload(input(CONTACT, EXE, "setup.exe"), deps());
	assertEquals(program.kind === "refused" && program.hostile, true);
});
// #endregion

// #region One call site each
Deno.test("the admission path has one scan call and one decode call", async () => {
	const source = await Deno.readTextFile(new URL("./admission.ts", import.meta.url));
	assertEquals(source.match(/\?\? scanForMalware\b/g)?.length, 1);
	assertEquals(source.match(/MediaPipeline\.run\(/g)?.length, 1);
	for (
		const caller of ["./live-uploads.ts", "../media/library.ts", "../contact/live-attachments.ts"]
	) {
		const text = await Deno.readTextFile(new URL(caller, import.meta.url));
		assert(
			!/scanForMalware\(|MediaPipeline\.run\(/.test(text),
			`${caller} calls the scan or the decode itself`,
		);
		assert(/admitUpload\(/.test(text), `${caller} runs the admission sequence`);
	}
});

Deno.test("H1: the known-image matcher has one call site, the admission sequence", async () => {
	const source = await Deno.readTextFile(new URL("./admission.ts", import.meta.url));
	assertEquals(source.match(/\?\? knownImageMatch\b/g)?.length, 1);
	assertEquals(source.match(/\bawait match\(/g)?.length, 1);
	const services = new URL("../", import.meta.url);
	const elsewhere: string[] = [];
	const walk = async (dir: URL) => {
		for await (const entry of Deno.readDir(dir)) {
			if (entry.isDirectory) await walk(new URL(`${entry.name}/`, dir));
			else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
				const file = new URL(entry.name, dir);
				if (/\bknownImageMatch\b|\.match\(\s*candidate/.test(await Deno.readTextFile(file))) {
					elsewhere.push(file.pathname.slice(services.pathname.length));
				}
			}
		}
	};
	await walk(services);
	assertEquals(elsewhere.sort(), ["files/admission.ts", "files/known-image-match.ts"]);
});
// #endregion

// #region intake (MARKETPLACE SC13, Decision #639 (1b))
Deno.test("intake: pictures, PDFs, Office and ZIP are admitted as themselves, never decoded", async () => {
	for (
		const [bytes, name, mime] of [
			[PDF, "brief.pdf", "application/pdf"],
			[PNG, "shot.png", "image/png"],
			[
				DOCX,
				"letter.docx",
				"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
			],
			[zip(["a.txt", "b.txt"]), "assets.zip", "application/zip"],
		] as const
	) {
		const out = await admitUpload(input(INTAKE, bytes, name), deps());
		assertEquals(out.kind === "admitted" && [out.mime, out.decoded], [mime, null], name);
	}
});

Deno.test("intake: a macro workbook is admitted, and marked so it stays off Public", async () => {
	const out = await admitUpload(input(INTAKE, XLSM, "budget.xlsm"), deps());
	assertEquals(out.kind === "admitted" && out.macros, true);
});

Deno.test("intake: text is admitted as plain text; programs and markup are hostile; video is refused", async () => {
	const csv = await admitUpload(
		input(INTAKE, enc.encode("a,b,c"), "sizes.csv", { declaredMime: "text/csv" }),
		deps(),
	);
	assertEquals(csv.kind === "admitted" && [csv.mime, csv.ext], ["text/plain", "csv"]);
	const exe = await admitUpload(input(INTAKE, EXE, "setup.pdf"), deps());
	assertEquals(exe.kind === "refused" && exe.hostile, true);
	const svg = await admitUpload(
		input(INTAKE, enc.encode("<svg xmlns='http://www.w3.org/2000/svg'/>"), "logo.svg"),
		deps(),
	);
	assertEquals(svg.kind === "refused" && svg.hostile, true);
	const mp4 = new Uint8Array([0, 0, 0, 0x18, ...enc.encode("ftypmp42"), ...new Array(52).fill(0)]);
	const video = await admitUpload(input(INTAKE, mp4, "clip.mp4"), deps());
	assertEquals(video.kind === "refused" && !video.hostile, true);
});

Deno.test("intake: past 10 MB is refused before the scan", async () => {
	const big = new Uint8Array(10 * 1024 * 1024 + 1);
	big.set(PDF);
	const out = await admitUpload(
		input(INTAKE, big, "huge.pdf"),
		deps(undefined, {
			scan: () => {
				throw new Error("scanned");
			},
		}),
	);
	assertEquals(out.kind, "refused");
});
// #endregion

// #region Decision #662: locked files and types that run on a double-click
/** `bytes` (a ZIP) with its first central-directory entry marked encrypted (general-purpose bit 0). */
function locked(bytes: Uint8Array): Uint8Array {
	const out = bytes.slice();
	for (let i = 0; i + 4 <= out.length; i++) {
		if (out[i] === 0x50 && out[i + 1] === 0x4b && out[i + 2] === 1 && out[i + 3] === 2) {
			out[i + 8] |= 1;
			return out;
		}
	}
	throw new Error("no central directory");
}

Deno.test("#662: a shortcut, a Windows script or a disk image is refused for every purpose, before the scan", async () => {
	for (const policy of [LIBRARY_ANY, LIBRARY_MEDIA, CONTACT, INTAKE]) {
		for (
			const name of ["invoice.lnk", "Invoice.PDF.vbs", "setup.iso", "notes.hta. ", "disk.vhdx"]
		) {
			let scanned = false;
			const out = await admitUpload(
				input(policy, enc.encode("hello"), name),
				deps(undefined, {
					scan: () => {
						scanned = true;
						return Promise.resolve({ kind: "skipped" });
					},
				}),
			);
			assertEquals(out.kind, "refused", `${policy.purpose} ${name}`);
			if (out.kind !== "refused") continue;
			assertEquals(out.hostile, false);
			assert(out.message.startsWith("Shortcuts, Windows scripts and disk images"));
			assertEquals(scanned, false);
		}
	}
	// A developer script is still admitted: it asks before a download instead.
	const script = await admitUpload(input(LIBRARY_ANY, enc.encode("echo hi"), "deploy.ps1"), deps());
	assertEquals(script.kind, "admitted");
});

Deno.test("#662: the node's encrypted flag marks the file; a plain one is not marked", async () => {
	const flagged = await admitUpload(
		input(LIBRARY_ANY, zip(["brief.txt"]), "brief.zip"),
		deps({ kind: "clean", record: { ...record(), flags: ["encrypted"] } }),
	);
	assertEquals(flagged.kind, "admitted");
	if (flagged.kind !== "admitted") return;
	assertEquals([flagged.metadata.encrypted, flagged.metadata.av?.flags], [true, ["encrypted"]]);
	assertEquals(flagged.macros, false);

	const plain = await admitUpload(input(LIBRARY_ANY, zip(["brief.txt"]), "brief.zip"), deps());
	assertEquals(plain.kind === "admitted" && plain.metadata.encrypted, undefined);
});

Deno.test("#662: a ZIP whose entry is encrypted is marked even when the scan is skipped", async () => {
	const out = await admitUpload(
		input(LIBRARY_ANY, locked(zip(["brief.txt"])), "brief.zip"),
		deps({ kind: "skipped" }),
	);
	assertEquals(out.kind === "admitted" && out.metadata.encrypted, true);
});

Deno.test("#662: a client's forged encrypted mark never reaches the envelope", async () => {
	const forged = {
		version: 1,
		source: "client",
		extractedAt: AT,
		media: { kind: "generic" },
		notes: [],
		encrypted: true,
	} as AssetMetadata;
	const out = await admitUpload(
		input(LIBRARY_ANY, PDF, "brief.pdf", { clientMetadata: forged }),
		deps(),
	);
	assertEquals(out.kind === "admitted" && out.metadata.encrypted, undefined);
});
// #endregion
