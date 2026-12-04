import { assert, assertEquals } from "@std/assert";
import type { AutomatedFindingInput } from "@projective/types/ops";
import {
	EXPLICIT_CONTENT_BLOCKED,
	MEDIA_NOT_ALLOWED_HERE,
	type MediaVerdict,
	MESSAGE_SUGGESTIVE_THRESHOLDS,
	SUGGESTIVE_CONTENT_BLOCKED,
} from "@projective/types/files";
import type { StillsJob, StillsResult } from "../media/image-jobs.ts";
import type { ReadActor } from "../read-actor.ts";
import {
	type AttachmentScreenDeps,
	type AttachmentScreenPorts,
	FIRST_CONTACT_SCOPE,
	MESSAGE_SCREEN_VIDEO_MAX_BYTES,
	type MessageFileRow,
	type MessageScreenScope,
	messageThresholds,
	MINOR_SCOPE,
	NOT_SCREENED,
	screenAttachments,
	screenScopeOf,
	UNSCREENED,
} from "./attachment-screen.ts";

/**
 * Decision #684: before a hire, a direct conversation's pictures and videos are screened on the safety
 * node before `comms.send_message` writes anything: exposed nudity for the whole pre-hire phase, and
 * suggestive (covered) media on a first contact only. A conversation somebody under 18 is part of is
 * screened for both tiers in every phase and kind, a project room included. Anything else (a project
 * room, an entity room, a connected pair) is never screened (the private zone is report-driven,
 * Decision #148). The screen fails closed: no verdict, no send — except in development with the gate
 * off, which sends unscreened after one log line.
 *
 * Every edge is stubbed: the node answers per route from a table, the rows and bytes are fixtures, and
 * no database or network is touched.
 */

// #region Fixtures
const CONFIG = { url: "http://node.test", token: "t".repeat(40) };
const VERSION = { nudenet: "3.4.2/320n", tesseract: "5.5.0", ffmpeg: "7.1" };
const ACTOR: ReadActor = {
	userId: "22222222-2222-4222-8222-222222222222",
	contextId: "22222222-2222-4222-8222-222222222222",
	contextType: "personal",
	accessToken: "jwt",
};
const scoped = (scope: MessageScreenScope): AttachmentScreenPorts => ({
	scope: () => Promise.resolve(scope),
});
/** A pre-hire thread nobody else has written in. */
const FIRST_CONTACT = scoped(FIRST_CONTACT_SCOPE);
/** A pre-hire thread the other side has answered. */
const PRE_HIRE = scoped({ explicit: true, suggestive: false, minor: false });
/** Any conversation somebody under 18 is part of. */
const MINOR = scoped(MINOR_SCOPE);

const PNG: MessageFileRow = {
	id: "11111111-1111-4111-8111-111111111111",
	mime: "image/png",
	bucket: "personal",
	path: "u/nude.png",
	size: 2048,
};
const PNG_2: MessageFileRow = { ...PNG, id: "55555555-5555-4555-8555-555555555555", path: "u/b.png" };
const PDF: MessageFileRow = {
	id: "33333333-3333-4333-8333-333333333333",
	mime: "application/pdf",
	bucket: "personal",
	path: "u/brief.pdf",
	size: 4096,
};
const MP4: MessageFileRow = {
	id: "44444444-4444-4444-8444-444444444444",
	mime: "video/mp4",
	bucket: "personal",
	path: "u/clip.mp4",
	size: 1_000_000,
};

function verdict(categories: MediaVerdict["scores"]["categories"] = []): MediaVerdict {
	return {
		verdict: categories.length > 0 ? "flagged" : "clean",
		scores: { frames: 1, categories, text_entities: [] },
		ocr_text: [""],
		model: "nudenet+ocr",
		version: VERSION,
		ms: 40,
	};
}

const EXPOSED = [{ label: "FEMALE_BREAST_EXPOSED", score: 0.91, frame: 0 }];
/** What the node reports for the lingerie test image (2026-12-03). */
const COVERED = [
	{ label: "FEMALE_BREAST_COVERED", score: 0.71, frame: 0 },
	{ label: "FEMALE_GENITALIA_COVERED", score: 0.69, frame: 0 },
];
const json = (body: unknown, status = 200) => () => Response.json(body, { status });
/** One answer per call, in order (the last one repeats). */
function inTurn(...bodies: unknown[]): () => Response {
	let i = 0;
	return () => Response.json(bodies[Math.min(i++, bodies.length - 1)]);
}

interface Harness {
	deps: AttachmentScreenDeps;
	calls: Array<{ path: string; form: FormData }>;
	findings: AutomatedFindingInput[];
	reads: number;
}

/** A screen with every edge stubbed: the node answers per path from `answers` (null = refused). */
function harness(
	rows: MessageFileRow[],
	answers: Record<string, () => Response | null>,
	over: Partial<AttachmentScreenDeps> = {},
): Harness {
	const h: Harness = { deps: {}, calls: [], findings: [], reads: 0 };
	h.deps = {
		development: false,
		gate: true,
		config: CONFIG,
		rows: (ids) => {
			h.reads += 1;
			return Promise.resolve(rows.filter((r) => ids.includes(r.id)));
		},
		bytes: () => Promise.resolve(new Uint8Array([1, 2, 3])),
		stills: (job: StillsJob): Promise<StillsResult> =>
			Promise.resolve({
				source: { width: 2000, height: 1000, animated: false, hasAlpha: false },
				stills: job.edges.map((edge) => ({ bytes: new Uint8Array([1]), width: edge, height: edge })),
			}),
		thresholds: () => Promise.resolve({ FEMALE_BREAST_EXPOSED: 0.6, EMAIL_ADDRESS: 0.6 }),
		fetch: (input, init) => {
			const path = new URL(input).pathname;
			h.calls.push({ path, form: init.body as FormData });
			const answer = answers[path]?.() ?? null;
			if (!answer) return Promise.reject(new TypeError("connection refused"));
			return Promise.resolve(answer);
		},
		file: (finding) => {
			h.findings.push(finding);
			return Promise.resolve(true);
		},
		...over,
	};
	return h;
}
// #endregion

// #region Scope
Deno.test("screenAttachments — a send with no files is never screened", async () => {
	const h = harness([PNG], {});
	assertEquals(await screenAttachments(ACTOR, [], FIRST_CONTACT, h.deps), null);
	assertEquals(h.reads, 0);
});

Deno.test("screenAttachments — a project room (or a connected pair) is never screened", async () => {
	const h = harness([PNG], { "/screen/image": json(verdict(EXPOSED)) });
	assertEquals(await screenAttachments(ACTOR, [PNG.id], NOT_SCREENED, h.deps), null);
	assertEquals(h.reads, 0);
	assertEquals(h.calls.length, 0);
});

Deno.test("screenAttachments — a first contact carrying only documents sends without the node", async () => {
	const h = harness([PDF], {});
	assertEquals(await screenAttachments(ACTOR, [PDF.id], FIRST_CONTACT, h.deps), null);
	assertEquals(h.calls.length, 0);
});

Deno.test("screenAttachments — a scope lookup that throws screens both tiers (fails closed)", async () => {
	const h = harness([PNG], { "/screen/image": json(verdict(COVERED)) });
	const throws: AttachmentScreenPorts = { scope: () => Promise.reject(new Error("db down")) };
	const refused = await screenAttachments(ACTOR, [PNG.id], throws, h.deps);
	assertEquals(refused?.status, 422);
	assertEquals(refused?.details, { blocked: true, reason: "suggestive_content" });
	assertEquals(refused?.message, MEDIA_NOT_ALLOWED_HERE);
});

Deno.test("screenScopeOf — a connected pair is unscreened, and its first contact is never read", async () => {
	let reads = 0;
	const scope = await screenScopeOf({
		reachesMinor: () => Promise.resolve(false),
		preHire: () => Promise.resolve(false),
		firstContact: () => Promise.resolve(++reads > 0),
	});
	assertEquals(scope, UNSCREENED);
	assertEquals(reads, 0);
});

Deno.test("screenScopeOf — before a hire: explicit always, suggestive on a first contact", async () => {
	const lookups = (first: boolean) => ({
		reachesMinor: () => Promise.resolve(false),
		preHire: () => Promise.resolve(true),
		firstContact: () => Promise.resolve(first),
	});
	assertEquals(await screenScopeOf(lookups(true)), FIRST_CONTACT_SCOPE);
	assertEquals(await screenScopeOf(lookups(false)), {
		explicit: true,
		suggestive: false,
		minor: false,
	});
});

Deno.test("screenScopeOf — a minor present outranks every phase", async () => {
	const scope = await screenScopeOf({
		reachesMinor: () => Promise.resolve(true),
		preHire: () => Promise.resolve(false),
		firstContact: () => Promise.resolve(false),
	});
	assertEquals(scope, MINOR_SCOPE);
});

Deno.test("screenScopeOf — each lookup that throws is taken as its screening answer", async () => {
	const down = () => Promise.reject(new Error("db down"));
	const no = () => Promise.resolve(false);
	assertEquals(await screenScopeOf({ reachesMinor: down, preHire: no, firstContact: no }), MINOR_SCOPE);
	assertEquals(
		await screenScopeOf({ reachesMinor: no, preHire: down, firstContact: no }),
		{ explicit: true, suggestive: false, minor: false },
	);
	assertEquals(
		await screenScopeOf({ reachesMinor: no, preHire: () => Promise.resolve(true), firstContact: down }),
		FIRST_CONTACT_SCOPE,
	);
});
// #endregion

// #region Verdicts
Deno.test("screenAttachments — an exposed picture in a first contact is blocked, and a finding filed", async () => {
	const h = harness([PNG, PDF], { "/screen/image": json(verdict(EXPOSED)) });
	const refused = await screenAttachments(ACTOR, [PDF.id, PNG.id], FIRST_CONTACT, h.deps);
	assertEquals(refused?.status, 422);
	assertEquals(refused?.errors, { attachmentIds: "explicit_content" });
	assertEquals(refused?.details, { blocked: true, reason: "explicit_content" });
	assertEquals(h.calls.map((c) => c.path), ["/screen/image"]);
	assertEquals(h.calls[0].form.get("purpose"), "message");
	assertEquals(h.findings.length, 1);
	assertEquals(h.findings[0].detector, "nudenet");
	assertEquals(h.findings[0].subjectId, PNG.id);
	assertEquals(h.findings[0].reason, "sexual_content");
	assertEquals(refused?.message, EXPLICIT_CONTENT_BLOCKED);
	// Ids and scores only: no bytes, no file name, no message text.
	assertEquals(Object.keys(h.findings[0].evidence ?? {}).sort(), [
		"categories",
		"ids",
		"model",
		"scores",
		"version",
	]);
});

Deno.test("screenAttachments — an exposed picture stays blocked once the other side has answered", async () => {
	const h = harness([PNG], { "/screen/image": json(verdict(EXPOSED)) });
	const refused = await screenAttachments(ACTOR, [PNG.id], PRE_HIRE, h.deps);
	assertEquals(refused?.details, { blocked: true, reason: "explicit_content" });
	assertEquals(h.findings.length, 1);
});

Deno.test("screenAttachments — a suggestive picture is held back on a first contact, nothing filed", async () => {
	const h = harness([PNG], { "/screen/image": json(verdict(COVERED)) });
	const refused = await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, h.deps);
	assertEquals(refused?.status, 422);
	assertEquals(refused?.errors, { attachmentIds: "suggestive_content" });
	assertEquals(refused?.details, { blocked: true, reason: "suggestive_content" });
	assertEquals(refused?.message, SUGGESTIVE_CONTENT_BLOCKED);
	assertEquals(h.findings, []);
});

Deno.test("screenAttachments — a suggestive picture sends once the other side has answered", async () => {
	// The covered labels are not asked for; a node that reports one anyway is not this tier's concern.
	const h = harness([PNG], { "/screen/image": json(verdict(COVERED)) });
	assertEquals(await screenAttachments(ACTOR, [PNG.id], PRE_HIRE, h.deps), null);
	const sent = JSON.parse(String(h.calls[0].form.get("moderation_image_thresholds")));
	assertEquals(Object.keys(sent).some((label) => label.endsWith("_COVERED")), false);
});

Deno.test("screenAttachments — an explicit file later in a message outranks a suggestive one", async () => {
	const h = harness([PNG, PNG_2], { "/screen/image": inTurn(verdict(COVERED), verdict(EXPOSED)) });
	const refused = await screenAttachments(ACTOR, [PNG.id, PNG_2.id], FIRST_CONTACT, h.deps);
	assertEquals(refused?.details, { blocked: true, reason: "explicit_content" });
	assertEquals(h.findings.map((f) => f.subjectId), [PNG_2.id]);
});

Deno.test("screenAttachments — with a minor present both tiers are refused, named no one, filed first", async () => {
	for (const [categories, reason] of [[EXPOSED, "explicit_content"], [COVERED, "suggestive_content"]] as const) {
		const h = harness([PNG], { "/screen/image": json(verdict([...categories])) });
		const refused = await screenAttachments(ACTOR, [PNG.id], MINOR, h.deps);
		assertEquals(refused?.details, { blocked: true, reason });
		assertEquals(refused?.message, MEDIA_NOT_ALLOWED_HERE);
		assertEquals(/\b(18|minor|age|child)/i.test(refused?.message ?? ""), false);
		assertEquals(h.findings.length, 1);
		assertEquals(h.findings[0].reason, "child_safety");
	}
});

Deno.test("screenAttachments — a clean picture sends", async () => {
	const h = harness([PNG], { "/screen/image": json(verdict()) });
	assertEquals(await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, h.deps), null);
	assertEquals(h.findings.length, 0);
});

Deno.test("screenAttachments — the node is asked for NudeNet's labels only, never OCR's", async () => {
	const answered = harness([PNG], { "/screen/image": json(verdict()) });
	await screenAttachments(ACTOR, [PNG.id], PRE_HIRE, answered.deps);
	const sent = JSON.parse(String(answered.calls[0].form.get("moderation_image_thresholds")));
	assertEquals(sent, { FEMALE_BREAST_EXPOSED: 0.6 });

	// A first contact adds the suggestive tier's covered labels to the same call.
	const first = harness([PNG], { "/screen/image": json(verdict()) });
	await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, first.deps);
	const both = JSON.parse(String(first.calls[0].form.get("moderation_image_thresholds")));
	assertEquals(both, { FEMALE_BREAST_EXPOSED: 0.6, ...MESSAGE_SUGGESTIVE_THRESHOLDS });
	assertEquals(first.calls.length, 1);
});

Deno.test("screenAttachments — a video goes to /screen/video as stored", async () => {
	const h = harness([MP4], { "/screen/video": json(verdict(EXPOSED)) });
	const refused = await screenAttachments(ACTOR, [MP4.id], FIRST_CONTACT, h.deps);
	assertEquals(refused?.status, 422);
	assertEquals(h.calls.map((c) => c.path), ["/screen/video"]);
});

Deno.test("screenAttachments — a video too large to sample is refused as unsafe, not sent unchecked", async () => {
	const big = { ...MP4, size: MESSAGE_SCREEN_VIDEO_MAX_BYTES + 1 };
	const h = harness([big], {});
	const refused = await screenAttachments(ACTOR, [big.id], FIRST_CONTACT, h.deps);
	assertEquals(refused?.status, 422);
	assertEquals(refused?.details, { blocked: true, reason: "unsafe_file" });
	assertEquals(h.calls.length, 0);
});

Deno.test("screenAttachments — a node that does not answer refuses the send, retryably", async () => {
	const h = harness([PNG], {});
	const refused = await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, h.deps);
	assertEquals(refused?.status, 503);
	assertEquals(refused?.details, undefined);
	assertEquals(h.findings.length, 0);
});

Deno.test("screenAttachments — a picture storage cannot read is not sent unchecked", async () => {
	const h = harness([PNG], {}, { bytes: () => Promise.resolve(null) });
	assertEquals((await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, h.deps))?.status, 503);
});
// #endregion

// #region The gate
Deno.test("screenAttachments — production with the gate off refuses every screened send", async () => {
	const h = harness([PNG], {}, { gate: false });
	assertEquals((await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, h.deps))?.status, 503);
});

Deno.test("screenAttachments — production with no usable node refuses every screened send", async () => {
	const h = harness([PNG], {}, { config: null });
	assertEquals((await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, h.deps))?.status, 503);
});

Deno.test("screenAttachments — development with the gate off sends unscreened", async () => {
	const h = harness([PNG], {}, { development: true, gate: false });
	assertEquals(await screenAttachments(ACTOR, [PNG.id], FIRST_CONTACT, h.deps), null);
	assertEquals(h.calls.length, 0);
});

Deno.test("screenAttachments — pj.dev.moderation simulates each verdict in development only", async () => {
	const flagged = { ...ACTOR, moderationOverride: "flagged" as const };
	const dev = harness([PNG], {}, { development: true, gate: false });
	const refused = await screenAttachments(flagged, [PNG.id], FIRST_CONTACT, dev.deps);
	assertEquals(refused?.status, 422);
	assertEquals(dev.findings.length, 1);
	assertEquals(dev.calls.length, 0);

	const unavailable = { ...ACTOR, moderationOverride: "unavailable" as const };
	assertEquals((await screenAttachments(unavailable, [PNG.id], FIRST_CONTACT, dev.deps))?.status, 503);

	// Production ignores the override and asks the node.
	const prod = harness([PNG], { "/screen/image": json(verdict()) });
	assertEquals(await screenAttachments(flagged, [PNG.id], FIRST_CONTACT, prod.deps), null);
	assertEquals(prod.calls.length, 1);
});
// #endregion

// #region Thresholds
Deno.test("messageThresholds — keeps NudeNet labels and drops OCR entities", () => {
	assertEquals(
		messageThresholds({ FEMALE_GENITALIA_EXPOSED: 0.5, PHONE_NUMBER: 0.4 }),
		{ FEMALE_GENITALIA_EXPOSED: 0.5 },
	);
});

Deno.test("messageThresholds — a param naming no NudeNet label falls back to the defaults' labels", () => {
	const out = messageThresholds({ EMAIL_ADDRESS: 0.5 });
	assert(Object.keys(out).length > 0);
	assert(Object.keys(out).every((label) => label.endsWith("_EXPOSED")));
	assertEquals(messageThresholds(null), out);
});
// #endregion
