import { assert, assertEquals, assertFalse, assertInstanceOf, assertRejects } from "@std/assert";
import {
	type AutomatedFindingInput,
	DEFAULT_MODERATION_HOSTED_THRESHOLDS,
} from "@projective/types/ops";
import {
	DEFAULT_MODERATION_IMAGE_THRESHOLDS,
	type MediaVerdict,
	parseModerationOverride,
	PUBLICATION_SCREEN_UNAVAILABLE,
	SUGGESTIVE_IMAGE_THRESHOLDS,
} from "@projective/types/files";
import type { StillsJob, StillsResult } from "./image-jobs.ts";
import { MediaRejectedError, MediaUnavailableError } from "./pipeline.ts";
import {
	ANIMATION_UNCHECKABLE,
	MediaFlaggedError,
	PICTURE_UNCHECKABLE,
	type PublicationGateDeps,
	type PublicationRequest,
	publicationThresholds,
	screenForPublication,
	screenHosted,
	type ScreeningRecord,
	VIDEO_UNCHECKABLE,
} from "./publication-gate.ts";
import { PrivateZoneError } from "../moderation/sightengine.ts";

// #region Fixtures
const CONFIG = { url: "http://node.test", token: "t".repeat(40) };
const VERSION = { nudenet: "3.4.2/320n", tesseract: "5.5.0", ffmpeg: "7.1" };

function verdict(
	over: Partial<MediaVerdict["scores"]> = {},
	ocr: string[] = [""],
	frames = 1,
	returned?: string[],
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
		...(returned ? { frames: returned } : {}),
	};
}

/** `n` frames as the node returns them: base64 WebP (here, any non-empty bytes). */
const FRAMES = (n: number) => Array.from({ length: n }, (_, i) => btoa(`RIFF-frame-${i}`));

const HOSTED_CONFIG = { apiUser: "1234567", apiSecret: "s3cret-".repeat(4) };

/** Sightengine's 200 for one picture: every class low unless `over` raises it. */
function sightengine(over: Record<string, number> = {}) {
	const v = (k: string) => over[k] ?? 0.01;
	return {
		status: "success",
		request: { id: "req_1", timestamp: 1, operations: 2 },
		violence: {
			prob: Math.max(v("physical_violence"), v("firearm_threat"), v("combat_sport")),
			classes: {
				physical_violence: v("physical_violence"),
				firearm_threat: v("firearm_threat"),
				combat_sport: v("combat_sport"),
			},
		},
		offensive: {
			nazi: v("nazi"),
			asian_swastika: v("asian_swastika"),
			confederate: v("confederate"),
			supremacist: v("supremacist"),
			terrorist: v("terrorist"),
			middle_finger: v("middle_finger"),
		},
		media: { id: "med_1", uri: "still.webp" },
	};
}

interface Harness {
	deps: PublicationGateDeps;
	calls: Array<{ path: string; form: FormData }>;
	/** Every Sightengine call: its route and form (the picture's bytes, the models, never text). */
	hosted: Array<{ url: string; form: FormData }>;
	records: ScreeningRecord[];
	findings: AutomatedFindingInput[];
	jobs: StillsJob[];
	/** Every publisher whose age the gate asked (`org.fn_is_minor`). */
	ages: string[];
}

/** A gate with every edge stubbed: the node answers per route from `answers`. */
function harness(
	answers: Record<string, () => Response | null>,
	over: Partial<PublicationGateDeps> & {
		animated?: boolean;
		/** Sightengine's answer per call, by call index; default clean. */
		hostedAnswer?: (call: number) => Response | null;
	} = {},
): Harness {
	const h: Harness = {
		deps: {},
		calls: [],
		hosted: [],
		records: [],
		findings: [],
		jobs: [],
		ages: [],
	};
	h.deps = {
		development: false,
		gate: true,
		config: CONFIG,
		hostedGate: true,
		hostedConfig: HOSTED_CONFIG,
		hostedThresholds: () => Promise.resolve(DEFAULT_MODERATION_HOSTED_THRESHOLDS),
		hostedFetch: (input, init) => {
			const call = h.hosted.length;
			h.hosted.push({ url: String(input), form: init.body as FormData });
			const answer = over.hostedAnswer ? over.hostedAnswer(call) : json(sightengine())();
			if (!answer) return Promise.reject(new DOMException("timed out", "TimeoutError"));
			return Promise.resolve(answer);
		},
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
		isMinor: (userId) => {
			h.ages.push(userId);
			return Promise.resolve(false);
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
	// The node's verdict and Sightengine's are both kept; Sightengine saw the same 1280 px still once.
	assertEquals(h.records.map((r) => [r.verdict, r.purpose, r.notify.length]), [
		["clean", "group_photo", 0],
		["clean", "group_photo", 0],
	]);
	assertEquals(h.records[1].modelVersions, { sightengine: "violence+offensive-2.0" });
	assertEquals(h.hosted.length, 1);
	assertEquals(h.hosted[0].url, "https://api.sightengine.com/1.0/check.json");
	assertEquals(h.hosted[0].form.get("models"), "violence,offensive-2.0");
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
	assertEquals(h.hosted.length, 0, "a picture the node refused is never sent to Sightengine");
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
		"/screen/video": json(verdict({}, [""], 30, FRAMES(30))),
	}, { animated: true });
	await screenForPublication(gif, clean.deps);
	assertEquals(clean.calls.map((c) => c.path), ["/screen/image", "/screen/video"]);
	// The node was asked for its frames, and Sightengine screened the still and those 30 frames.
	assertEquals(clean.calls[1].form.get("return_frames"), "webp");
	assertEquals(clean.records.map((r) => r.scores.frames), [1, 30, 31]);
	assertEquals(clean.hosted.length, 31);

	// Frames the node did not return cannot be screened, so the animation is not published.
	const frameless = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(verdict({}, [""], 30)),
	}, { animated: true });
	await assertRejects(() => screenForPublication(gif, frameless.deps), MediaUnavailableError);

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

// #region The suggestive mark (Decision #686)
/** Lingerie as the local node scored it (2026-12-03): two covered labels, nothing exposed. */
const LINGERIE = [
	{ label: "FEMALE_BREAST_COVERED", score: 0.71, frame: 0 },
	{ label: "FEMALE_GENITALIA_COVERED", score: 0.69, frame: 0 },
];

Deno.test("every publication also sends the suggestive tier, which never enters the param's refusing set", () => {
	const param = { FEMALE_BREAST_EXPOSED: 0.6, EMAIL_ADDRESS: 0.6 };
	assertEquals(publicationThresholds(param), { ...param, ...SUGGESTIVE_IMAGE_THRESHOLDS });
	// An absent or ill-formed param falls back to the platform defaults it is seeded with: a request's
	// map replaces the node's env wholesale, so sending only the covered labels would screen nothing else.
	assertEquals(publicationThresholds(null), {
		...DEFAULT_MODERATION_IMAGE_THRESHOLDS,
		...SUGGESTIVE_IMAGE_THRESHOLDS,
	});
	// A covered label an operator put in the param is the suggestive tier's, at the tier's value.
	assertEquals(publicationThresholds({ FEMALE_BREAST_COVERED: 0.2 }).FEMALE_BREAST_COVERED, 0.6);
	for (const label of Object.keys(SUGGESTIVE_IMAGE_THRESHOLDS)) {
		assertFalse(label in DEFAULT_MODERATION_IMAGE_THRESHOLDS, `${label} would refuse swimwear`);
	}
});

Deno.test("an adult's suggestive picture publishes, marked: a clean verdict with its covered labels apart, no finding", async () => {
	const h = harness({ "/screen/image": json(verdict({ categories: LINGERIE })) });
	const out = await screenForPublication(REQUEST, h.deps);
	assert(out.screened);
	assert(out.suggestive, "the caller is told the picture is marked");
	const sent = JSON.parse(String(h.calls[0].form.get("moderation_image_thresholds")));
	assertEquals(sent.FEMALE_BREAST_COVERED, 0.6);
	assertEquals(sent.FEMALE_GENITALIA_COVERED, 0.45);
	const [node, hosted] = h.records;
	assertEquals([node.verdict, node.suggestive, node.notify], ["clean", true, []]);
	assertEquals(node.scores.categories, [], "a covered label never reads as a refusal");
	assertEquals(node.scores.covered, LINGERIE);
	assertEquals([hosted.verdict, hosted.suggestive], ["clean", false]);
	assertEquals(h.hosted.length, 1, "Sightengine still screens it for violence and hate symbols");
	assertEquals(h.ages, [REQUEST.actorUserId]);
	assertEquals(h.findings.length, 0, "suggestive media breaks no rule for an adult");
});

Deno.test("a clean picture is not marked, and nobody's age is asked", async () => {
	const h = harness({ "/screen/image": json(verdict()) });
	const out = await screenForPublication(REQUEST, h.deps);
	assertFalse(out.suggestive);
	assertEquals(h.records.map((r) => r.suggestive), [false, false]);
	assertEquals(h.ages, []);
});

Deno.test("a publisher under 18 cannot publish a suggestive picture: a 422, the notice, a child_safety finding", async () => {
	const h = harness({ "/screen/image": json(verdict({ categories: LINGERIE })) }, {
		isMinor: () => Promise.resolve(true),
	});
	const error = await assertRejects(() => screenForPublication(REQUEST, h.deps), MediaFlaggedError);
	assertEquals(error.categories, ["suggestive"]);
	assert(error.message.includes("suggestive content"), "the sentence names no age");
	assertFalse(/18|minor|age/i.test(error.message));
	assertEquals(h.records.map((r) => [r.verdict, r.suggestive, r.notify]), [
		["flagged", true, ["suggestive"]],
	]);
	assertEquals(h.findings.map((f) => [f.detector, f.reason, f.subjectId, f.reportedUserId]), [
		["nudenet", "child_safety", REQUEST.itemId, REQUEST.actorUserId],
	]);
	assertEquals(h.findings[0].evidence.scores, {
		FEMALE_BREAST_COVERED: 0.71,
		FEMALE_GENITALIA_COVERED: 0.69,
	});
	assertEquals(h.hosted.length, 0, "nothing refused is sent to Sightengine");
});

Deno.test("a publisher's age that cannot be read keeps the verdict and refuses with a 503 (fail closed)", async () => {
	const h = harness({ "/screen/image": json(verdict({ categories: LINGERIE })) }, {
		isMinor: () => Promise.resolve(null),
	});
	await assertRejects(() => screenForPublication(REQUEST, h.deps), MediaUnavailableError);
	assertEquals(h.records.map((r) => [r.verdict, r.suggestive]), [["clean", true]]);
	assertEquals([h.hosted.length, h.findings.length], [0, 0]);
});

Deno.test("a marked verdict the database would not keep is not published: the mark is what withholds it", async () => {
	const h = harness({ "/screen/image": json(verdict({ categories: LINGERIE })) }, {
		record: () => Promise.resolve(false),
	});
	await assertRejects(() => screenForPublication(REQUEST, h.deps), MediaUnavailableError);
});

Deno.test("exposed and covered labels together refuse as nudity; the finding cites the exposed label, the row is marked", async () => {
	const h = harness({
		"/screen/image": json(verdict({
			categories: [{ label: "FEMALE_BREAST_EXPOSED", score: 0.85, frame: 0 }, LINGERIE[1]],
		})),
	});
	const error = await assertRejects(() => screenForPublication(REQUEST, h.deps), MediaFlaggedError);
	assertEquals(error.categories, ["nudity"]);
	assertEquals(h.records.map((r) => [r.verdict, r.suggestive, r.notify]), [
		["flagged", true, ["nudity"]],
	]);
	assertEquals(h.findings.map((f) => [f.reason, f.evidence.scores]), [
		["sexual_content", { FEMALE_BREAST_EXPOSED: 0.85 }],
	]);
	assertEquals(h.ages, [], "a refused picture needs no age");
});

Deno.test("one covered frame of an animation marks the whole publication", async () => {
	const gif = { ...REQUEST, mime: "image/gif" };
	const h = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(
			verdict(
				{ categories: [{ label: "BUTTOCKS_COVERED", score: 0.66, frame: 12 }] },
				[""],
				30,
				FRAMES(30),
			),
		),
	}, { animated: true });
	const out = await screenForPublication(gif, h.deps);
	assert(out.suggestive);
	assertEquals(h.records.map((r) => [r.verdict, r.suggestive]), [
		["clean", false],
		["clean", true],
		["clean", false],
	]);
});

Deno.test("pj.dev.moderation=suggestive marks a publication in development, and still refuses a minor's", async () => {
	const dev = harness({}, { development: true });
	const out = await screenForPublication({ ...REQUEST, override: "suggestive" }, dev.deps);
	assert(out.suggestive);
	assertEquals(dev.calls.length, 0, "no node");
	assertEquals(dev.records.map((r) => [r.verdict, r.suggestive, r.modelVersions]), [
		["clean", true, { simulated: "pj.dev.moderation" }],
	]);

	const minor = harness({}, { development: true, isMinor: () => Promise.resolve(true) });
	await assertRejects(
		() => screenForPublication({ ...REQUEST, override: "suggestive" }, minor.deps),
		MediaFlaggedError,
	);
	assertEquals(minor.findings.map((f) => [f.reason, f.evidence.model]), [[
		"child_safety",
		"simulated",
	]]);

	// Production ignores it and asks the node.
	const forged = harness({ "/screen/image": json(verdict()) });
	const real = await screenForPublication({ ...REQUEST, override: "suggestive" }, forged.deps);
	assertFalse(real.suggestive);
	assertEquals(forged.calls.length, 1);
});

Deno.test("the override cookie reads the suggestive position", () => {
	assertEquals(parseModerationOverride("suggestive"), "suggestive");
	assertEquals(parseModerationOverride(" suggestive "), "suggestive");
	assertEquals(parseModerationOverride("SUGGESTIVE"), null);
});
// #endregion

Deno.test("a video: its poster is screened as a picture, its REMUXED bytes on /screen/video, every frame on Sightengine", async () => {
	const remuxed = new Uint8Array([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70]);
	const video = {
		...REQUEST,
		mime: "image/webp",
		purpose: "showcase" as const,
		video: { bytes: remuxed, mime: "video/mp4" },
	};
	const clean = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(verdict({}, [""], 12, FRAMES(12))),
	});
	const out = await screenForPublication({ ...video, publishEdges: [480, 1280, 2400] }, clean.deps);
	assertEquals(clean.calls.map((c) => c.path), ["/screen/image", "/screen/video"]);
	const sent = clean.calls[1].form.get("video") as File;
	assertEquals([sent.name, sent.type], ["video.mp4", "video/mp4"]);
	assertEquals(new Uint8Array(await sent.arrayBuffer()), remuxed);
	assertEquals(clean.calls[1].form.get("return_frames"), "webp");
	// The poster and the 12 frames the node sampled, on Sightengine; the poster's tiers come from the
	// same screened decode.
	assertEquals(clean.hosted.length, 13);
	assertEquals(out.stills.map((s) => s.width), [480, 1280, 2400]);

	const late = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(verdict({}, [""], 12, FRAMES(12))),
	}, { hostedAnswer: (call) => json(sightengine(call === 12 ? { nazi: 0.9 } : {}))() });
	const flagged = await assertRejects(
		() => screenForPublication(video, late.deps),
		MediaFlaggedError,
	);
	assertEquals(flagged.categories, ["hate_symbols"]);

	const node = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(
			verdict(
				{ categories: [{ label: "FEMALE_GENITALIA_EXPOSED", score: 0.8, frame: 5 }] },
				[""],
				12,
			),
		),
	});
	await assertRejects(() => screenForPublication(video, node.deps), MediaFlaggedError);
	assertEquals(node.hosted.length, 0);

	const long = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(
			{ error: "payload_too_large", message: "too long", retryable: false },
			413,
		),
	});
	const refused = await assertRejects(
		() => screenForPublication(video, long.deps),
		MediaRejectedError,
	);
	assertEquals(refused.message, VIDEO_UNCHECKABLE);

	const down = harness({ "/screen/image": json(verdict()) });
	await assertRejects(() => screenForPublication(video, down.deps), MediaUnavailableError);
});

Deno.test("Sightengine: violence on one sampled frame refuses the whole animation, with a notice and a sightengine finding", async () => {
	const gif = { ...REQUEST, mime: "image/gif" };
	const h = harness({
		"/screen/image": json(verdict()),
		"/screen/video": json(verdict({}, [""], 30, FRAMES(30))),
	}, {
		animated: true,
		hostedAnswer: (call) => json(sightengine(call === 17 ? { physical_violence: 0.93 } : {}))(),
	});
	const error = await assertRejects(() => screenForPublication(gif, h.deps), MediaFlaggedError);
	assertEquals(error.categories, ["violence"]);
	assert(error.message.includes("violence") && error.message.includes("private"));
	const hosted = h.records[2];
	assertEquals([hosted.verdict, hosted.notify], ["flagged", ["violence"]]);
	assertEquals(hosted.scores.categories, [{ label: "physical_violence", score: 0.93, frame: 17 }]);
	assertEquals(h.findings.map((f) => [f.detector, f.reason, f.subjectId]), [[
		"sightengine",
		"violence",
		REQUEST.itemId,
	]]);
	assertEquals(h.findings[0].evidence.scores, { physical_violence: 0.93 });
});

Deno.test("Sightengine: a hate symbol is refused; a combat sport, a temple's swastika and a raised finger publish", async () => {
	const hate = harness({ "/screen/image": json(verdict()) }, {
		hostedAnswer: () => json(sightengine({ nazi: 0.9, supremacist: 0.8 }))(),
	});
	const error = await assertRejects(
		() => screenForPublication(REQUEST, hate.deps),
		MediaFlaggedError,
	);
	assertEquals(error.categories, ["hate_symbols"]);
	assert(error.message.includes("a hate symbol"));
	assertEquals(hate.findings.map((f) => [f.detector, f.reason]), [["sightengine", "hate"]]);
	assertEquals(Object.keys(hate.findings[0].evidence.scores).sort(), ["nazi", "supremacist"]);

	const benign = harness({ "/screen/image": json(verdict()) }, {
		hostedAnswer: () =>
			json(sightengine({ combat_sport: 0.99, asian_swastika: 0.97, middle_finger: 0.95 }))(),
	});
	const out = await screenForPublication(REQUEST, benign.deps);
	assert(out.screened);
	assertEquals(benign.findings.length, 0);
});

Deno.test("Sightengine fails closed: a timeout, a server error or a changed body is a 503; a picture it will not read is a 422", async () => {
	for (
		const answer of [
			() => null,
			json({ status: "failure", error: { type: "server_error", code: 950, message: "x" } }, 500),
			json({ status: "failure", error: { type: "usage_limit", code: 33, message: "x" } }, 429),
			json({ status: "success", request: { id: "r" }, violence: { prob: 0.1 } }),
			json({ ...sightengine(), offensive: { asian_swastika: 0.01 } }),
		]
	) {
		const h = harness({ "/screen/image": json(verdict()) }, { hostedAnswer: () => answer() });
		const error = await assertRejects(
			() => screenForPublication(REQUEST, h.deps),
			MediaUnavailableError,
		);
		assertEquals(error.message, PUBLICATION_SCREEN_UNAVAILABLE);
		assertEquals(h.records.length, 1, "only the node's verdict is kept");
	}
	const tiny = harness({ "/screen/image": json(verdict()) }, {
		hostedAnswer: () =>
			json({ status: "failure", error: { type: "media_error", code: 16, message: "x" } }, 400)(),
	});
	const refused = await assertRejects(
		() => screenForPublication(REQUEST, tiny.deps),
		MediaRejectedError,
	);
	assertEquals(refused.message, PICTURE_UNCHECKABLE);
});

Deno.test("Sightengine off: production refuses every publication, development publishes after the node alone", async () => {
	const prod = harness({ "/screen/image": json(verdict()) }, { hostedGate: false });
	await assertRejects(() => screenForPublication(REQUEST, prod.deps), MediaUnavailableError);
	const noKeys = harness({ "/screen/image": json(verdict()) }, { hostedConfig: null });
	await assertRejects(() => screenForPublication(REQUEST, noKeys.deps), MediaUnavailableError);
	assertEquals([prod.hosted.length, noKeys.hosted.length], [0, 0]);

	const dev = harness({ "/screen/image": json(verdict()) }, {
		hostedGate: false,
		development: true,
	});
	const out = await screenForPublication(REQUEST, dev.deps);
	assertFalse(out.screened);
	assertEquals([dev.calls.length, dev.hosted.length, dev.records.length], [1, 0, 1]);

	// An ill-formed thresholds param fails closed too.
	const typo = harness({ "/screen/image": json(verdict()) }, {
		hostedThresholds: () => Promise.resolve(null),
	});
	await assertRejects(() => screenForPublication(REQUEST, typo.deps), MediaUnavailableError);
});

Deno.test("a private-zone picture cannot reach Sightengine: no target can be built for it", async () => {
	let fetched = 0;
	const ctx = {
		development: false,
		gate: true,
		config: HOSTED_CONFIG,
		fetch: () => {
			fetched++;
			return Promise.resolve(Response.json(sightengine()));
		},
		thresholds: () => Promise.resolve(DEFAULT_MODERATION_HOSTED_THRESHOLDS),
		record: () => Promise.resolve(true),
		file: () => Promise.resolve(true),
	};
	for (const purpose of ["message_attachment", "stage_submission", "library", "dispute_evidence"]) {
		await assertRejects(
			() =>
				screenHosted([new Blob([new Uint8Array([1])])], {
					...REQUEST,
					purpose: purpose as PublicationRequest["purpose"],
				}, ctx),
			PrivateZoneError,
		);
	}
	assertEquals(fetched, 0, "nothing was sent");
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
		"media/model-rendition.ts": "gated", // a portfolio piece's glTF model, each texture screened (#688)
		"files/public-copy.ts": "gated", // a Public library picture's copy, beside its private original
		"files/link-favicon.ts": "favicon", // public_assets: image-sniffed, 64 KiB (EPI §6.3)
		"profile/directory-logo.ts": "favicon", // a directory institution's icon, the same sniff and cap (#694)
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
