import { assert, assertEquals, assertFalse, assertInstanceOf, assertRejects } from "@std/assert";
import type { AutomatedFindingInput } from "@projective/types/ops";
import { type MediaVerdict, PUBLICATION_SCREEN_UNAVAILABLE } from "@projective/types/files";
import type { StillsJob, StillsResult } from "./image-jobs.ts";
import { MediaRejectedError, MediaUnavailableError } from "./pipeline.ts";
import {
	ANIMATION_UNCHECKABLE,
	MediaFlaggedError,
	type PublicationGateDeps,
	type PublicationRequest,
	screenForPublication,
	type ScreeningRecord,
} from "./publication-gate.ts";

// #region Fixtures
const CONFIG = { url: "http://node.test", token: "t".repeat(40) };
const VERSION = { nudenet: "3.4.2/320n", tesseract: "5.5.0", ffmpeg: "7.1" };

function verdict(
	over: Partial<MediaVerdict["scores"]> = {},
	ocr: string[] = [""],
	frames = 1,
): MediaVerdict {
	const scores = { frames, categories: [], text_entities: [], ...over };
	const flagged = scores.categories.length > 0 || scores.text_entities.length > 0;
	return {
		verdict: flagged ? "flagged" : "clean",
		scores,
		ocr_text: ocr,
		model: "nudenet+ocr",
		version: VERSION,
		ms: 40,
	};
}

interface Harness {
	deps: PublicationGateDeps;
	calls: Array<{ path: string; form: FormData }>;
	records: ScreeningRecord[];
	findings: AutomatedFindingInput[];
	jobs: StillsJob[];
}

/** A gate with every edge stubbed: the node answers per route from `answers`. */
function harness(
	answers: Record<string, () => Response | null>,
	over: Partial<PublicationGateDeps> & { animated?: boolean } = {},
): Harness {
	const h: Harness = { deps: {}, calls: [], records: [], findings: [], jobs: [] };
	h.deps = {
		development: false,
		gate: true,
		config: CONFIG,
		fetch: (input, init) => {
			const path = new URL(input).pathname;
			h.calls.push({ path, form: init.body as FormData });
			const answer = answers[path]?.() ?? null;
			if (!answer) return Promise.reject(new TypeError("connection refused"));
			return Promise.resolve(answer);
		},
		stills: (job): Promise<StillsResult> => {
			h.jobs.push(job);
			return Promise.resolve({
				source: { width: 2000, height: 1000, animated: over.animated ?? false, hasAlpha: false },
				stills: job.edges.map((edge) => ({
					bytes: new Uint8Array([edge % 256]),
					width: edge,
					height: edge / 2,
				})),
			});
		},
		thresholds: () => Promise.resolve({ FEMALE_BREAST_EXPOSED: 0.6, EMAIL_ADDRESS: 0.6 }),
		record: (row) => {
			h.records.push(row);
			return Promise.resolve(true);
		},
		file: (finding) => {
			h.findings.push(finding);
			return Promise.resolve(true);
		},
		...over,
	};
	return h;
}

const json = (body: unknown, status = 200) => () => Response.json(body, { status });

const REQUEST: PublicationRequest = {
	bytes: new Uint8Array([1, 2, 3]),
	mime: "image/png",
	purpose: "group_photo",
	itemId: "11111111-1111-4111-8111-111111111111",
	actorUserId: "22222222-2222-4222-8222-222222222222",
};
// #endregion

Deno.test("a clean picture is screened once on the 1280 px still, its verdict kept, its stills handed back", async () => {
	const h = harness({ "/screen/image": json(verdict()) });
	const out = await screenForPublication({ ...REQUEST, publishEdges: [2560] }, h.deps);
	assertEquals(h.jobs[0].edges, [1280, 2560]);
	assertEquals(out.stills.map((s) => s.width), [2560]);
	assert(out.screened);
	assertEquals(h.calls.map((c) => c.path), ["/screen/image"]);
	// A group photo is screened as an avatar (the node's closed purpose list), with the app's thresholds.
	assertEquals(h.calls[0].form.get("purpose"), "avatar");
	assertEquals(
		JSON.parse(String(h.calls[0].form.get("moderation_image_thresholds"))).EMAIL_ADDRESS,
		0.6,
	);
	assertEquals(h.records.length, 1);
	assertEquals([h.records[0].verdict, h.records[0].purpose, h.records[0].notify.length], [
		"clean",
		"group_photo",
		0,
	]);
	assertEquals(h.findings.length, 0);
});

Deno.test("nudity is refused with a 422 naming it, one notice, one nudenet finding, ids and scores only", async () => {
	const h = harness({
		"/screen/image": json(
			verdict({ categories: [{ label: "FEMALE_BREAST_EXPOSED", score: 0.81, frame: 0 }] }),
		),
	});
	const error = await assertRejects(() => screenForPublication(REQUEST, h.deps), MediaFlaggedError);
	assertInstanceOf(
		error,
		MediaRejectedError,
		"a flagged picture is a refusal of the input, mapped to 422",
	);
	assert(
		error.message.includes("nudity") && error.message.includes("still in your library, private"),
	);
	assertEquals(h.records.map((r) => [r.verdict, r.notify]), [["flagged", ["nudity"]]]);
	assertEquals(h.findings.length, 1);
	const f = h.findings[0];
	assertEquals([f.detector, f.reason, f.subjectType, f.subjectId, f.reportedUserId], [
		"nudenet",
		"sexual_content",
		"file",
		REQUEST.itemId,
		REQUEST.actorUserId,
	]);
	assertEquals(f.evidence.scores, { FEMALE_BREAST_EXPOSED: 0.81 });
});

Deno.test("contact details the node missed are caught by Tier 1 over the OCR text, which is never kept", async () => {
	const text = "Message me on ana.ruiz@example.com";
	const h = harness({ "/screen/image": json(verdict({}, [text])) });
	const error = await assertRejects(() => screenForPublication(REQUEST, h.deps), MediaFlaggedError);
	assertEquals(error.categories, ["contact_details"]);
	assertEquals(h.records[0].verdict, "flagged");
	assertEquals(h.records[0].scores.tier1, ["email"]);
	assertEquals(h.findings.map((f) => [f.detector, f.reason]), [["ocr", "contact_leakage"]]);
	assertFalse(
		JSON.stringify({ records: h.records, findings: h.findings }).includes("ana.ruiz"),
		"no text is kept",
	);
});

Deno.test("an animated GIF is screened frame by frame too, and an animation the node cannot sample is refused", async () => {
	const gif = { ...REQUEST, mime: "image/gif" };
	const clean = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(verdict({}, [""], 30)),
	}, { animated: true });
	await screenForPublication(gif, clean.deps);
	assertEquals(clean.calls.map((c) => c.path), ["/screen/image", "/screen/video"]);
	assertEquals(clean.records.map((r) => r.scores.frames), [1, 30]);

	const flaggedLate = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(
			verdict({ categories: [{ label: "ANUS_EXPOSED", score: 0.7, frame: 29 }] }, [""], 30),
		),
	}, { animated: true });
	await assertRejects(() => screenForPublication(gif, flaggedLate.deps), MediaFlaggedError);
	assertEquals(flaggedLate.records.map((r) => [r.verdict, r.notify.length]), [["clean", 0], [
		"flagged",
		1,
	]]);

	const unsampled = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json({
			error: "unsupported_media_type",
			message: "no duration",
			retryable: false,
		}, 415),
	}, { animated: true });
	const refused = await assertRejects(
		() => screenForPublication(gif, unsampled.deps),
		MediaRejectedError,
	);
	assertEquals(refused.message, ANIMATION_UNCHECKABLE);
});

Deno.test("the gate fails closed: a node that does not answer, a typed 503 or a body off the contract is a 503", async () => {
	for (
		const answer of [
			() => null,
			json({ error: "engine_unavailable", message: "x", retryable: true }, 503),
			json({ verdict: "maybe" }),
		]
	) {
		const h = harness({ "/screen/image": answer });
		const error = await assertRejects(
			() => screenForPublication(REQUEST, h.deps),
			MediaUnavailableError,
		);
		assertEquals(error.message, PUBLICATION_SCREEN_UNAVAILABLE);
		assertEquals(h.records.length, 0, "no verdict, nothing kept");
	}
});

Deno.test("with the gate off, production refuses every publication and development publishes unscreened", async () => {
	const prod = harness({}, { gate: false });
	await assertRejects(() => screenForPublication(REQUEST, prod.deps), MediaUnavailableError);
	const noNode = harness({}, { config: null });
	await assertRejects(() => screenForPublication(REQUEST, noNode.deps), MediaUnavailableError);

	const dev = harness({}, { gate: false, development: true });
	const out = await screenForPublication(REQUEST, dev.deps);
	assertFalse(out.screened);
	assertEquals([dev.calls.length, dev.records.length], [0, 0]);
});

Deno.test("pj.dev.moderation simulates each verdict in development only", async () => {
	const flagged = harness({}, { development: true });
	await assertRejects(
		() => screenForPublication({ ...REQUEST, override: "flagged" }, flagged.deps),
		MediaFlaggedError,
	);
	assertEquals(flagged.records[0].modelVersions, { simulated: "pj.dev.moderation" });
	assertEquals(flagged.findings.length, 1);

	const down = harness({}, { development: true });
	await assertRejects(
		() => screenForPublication({ ...REQUEST, override: "unavailable" }, down.deps),
		MediaUnavailableError,
	);

	// Production ignores a forged override and asks the node.
	const forged = harness({ "/screen/image": json(verdict()) });
	await screenForPublication({ ...REQUEST, override: "flagged" }, forged.deps);
	assertEquals(forged.calls.length, 1);
	assertEquals(forged.records[0].modelVersions, VERSION);
});

Deno.test("a clean verdict the database would not keep is not published", async () => {
	const h = harness({ "/screen/image": json(verdict()) }, { record: () => Promise.resolve(false) });
	await assertRejects(() => screenForPublication(REQUEST, h.deps), MediaUnavailableError);
});

Deno.test("every object write to a public bucket passes the gate first; re-hosted favicons are the one exception", async () => {
	const root = new URL("../", import.meta.url);
	const writers = new Map<string, string>();
	const walk = async (dir: URL) => {
		for await (const entry of Deno.readDir(dir)) {
			const url = new URL(entry.name + (entry.isDirectory ? "/" : ""), dir);
			if (entry.isDirectory) await walk(url);
			else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
				const text = await Deno.readTextFile(url);
				if (
					/\buploadObject\(|\.storage\.from\([^)]*\)\s*\.upload\(/.test(text) &&
					!/export async function uploadObject/.test(text)
				) {
					writers.set(url.href.slice(root.href.length), text);
				}
			}
		}
	};
	await walk(root);
	// Where each writer puts its bytes. A new one must be classified here, so no write slips past.
	const WHERE: Record<string, "gated" | "private" | "favicon"> = {
		"media/showcase-rendition.ts": "gated", // avatars, showcase (and catalogue, group photos) via writeRendition
		"files/public-copy.ts": "gated", // a Public library picture's copy, beside its private original
		"files/link-favicon.ts": "favicon", // public_assets: image-sniffed, 64 KiB (EPI §6.3)
		"files/live-uploads.ts": "private", // the /files hub's library
		"media/library.ts": "private", // the media picker's library
		"media/oauth-avatar.ts": "private", // quarantine, then the library
		"contact/live-attachments.ts": "private", // the operators' contact bucket
		"user/DataExportBackendService.ts": "private", // data_exports
		"legal/AuditPackBackendService.ts": "private", // audit_packs (LEGAL LG5)
	};
	const unclassified = [...writers.keys()].filter((file) => !(file in WHERE));
	assertEquals(unclassified, [], "classify every new object writer: gated, private or favicon");
	assert(
		writers.has("media/showcase-rendition.ts") && writers.has("files/public-copy.ts"),
		"the gated writers are found",
	);
	for (const [file, text] of writers) {
		if (WHERE[file] !== "gated") continue;
		const gate = text.indexOf("screenForPublication(");
		assert(gate >= 0 && gate < text.indexOf("uploadObject("), `${file} screens before it writes`);
	}
});
