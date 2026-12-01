import { assert, assertEquals } from "@std/assert";
import type { AnalyzeRequest, RecognizerResult } from "@projective/types/comms/pii-recognizers";
import {
	type AutomatedFindingInput,
	AutomatedFindingInputSchema,
	DEFAULT_FRAGMENT_WINDOW,
	DEFAULT_TIER3_CATEGORY_WEIGHTS,
	type Tier3WindowRow,
} from "@projective/types/ops";
import {
	analyzeOnNode,
	ModerationBackendService,
	type Tier3Deps,
} from "./ModerationBackendService.ts";

// #region Fixtures
const NODE = { url: "http://127.0.0.1:8443", token: "t".repeat(64) };
const SENDER = "5b0a0f8e-6a52-4c5e-9d8e-2f1f3b0c4a01";
const ROW = "0f4b6a52-9c8e-4d1f-8a2b-3c4d5e6f7a01";
const msg = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function windowRow(n: number, body: string, extra: Partial<Tier3WindowRow> = {}): Tier3WindowRow {
	return {
		message_id: msg(n),
		sender_user_id: SENDER,
		body,
		pii_masked: false,
		created_at: `2026-12-01T10:0${n}:00Z`,
		is_subject: false,
		leak_pending: false,
		fragment_pending: false,
		...extra,
	};
}

interface Harness {
	deps: Tier3Deps;
	filed: AutomatedFindingInput[];
	completed: string[][];
	retried: Array<[string, string]>;
	sent: string[];
	leased: number;
}

function harness(
	window: Tier3WindowRow[],
	answer: (text: string) => RecognizerResult[] | { error: string },
	over: Partial<Tier3Deps> = {},
): Harness {
	const h: Harness = {
		deps: {} as Tier3Deps,
		filed: [],
		completed: [],
		retried: [],
		sent: [],
		leased: 0,
	};
	h.deps = {
		databaseLive: true,
		gate: true,
		node: NODE,
		readDials: () =>
			Promise.resolve({
				threshold: 0.65,
				weights: DEFAULT_TIER3_CATEGORY_WEIGHTS,
				window: DEFAULT_FRAGMENT_WINDOW,
			}),
		lease: () => {
			h.leased++;
			return Promise.resolve({
				data: [{
					id: ROW,
					message_kind: "project_message",
					message_id: msg(window.length || 1),
					reason: "unmasked",
					attempts: 0,
				}],
				error: null,
			});
		},
		window: () => Promise.resolve({ data: window, error: null }),
		complete: (ids) => {
			h.completed.push(ids);
			return Promise.resolve({ data: ids.length, error: null });
		},
		retry: (id, error) => {
			h.retried.push([id, error]);
			return Promise.resolve({ data: null, error: null });
		},
		analyze: (_node, request: AnalyzeRequest) => {
			h.sent.push(request.text);
			const a = answer(request.text);
			return Promise.resolve(
				Array.isArray(a)
					? { ok: true as const, results: a }
					: { ok: false as const, error: a.error },
			);
		},
		file: (finding) => {
			h.filed.push(finding);
			return Promise.resolve(true);
		},
		...over,
	};
	return h;
}
// #endregion

// #region Gates
Deno.test("drain — skipped with the gate off or the node unconfigured: nothing is leased", async () => {
	const off = harness([], () => [], { gate: false });
	assertEquals(
		(await ModerationBackendService.drainQueue(100, off.deps)).data?.skipped,
		"gate_off",
	);
	const none = harness([], () => [], { node: null });
	assertEquals(
		(await ModerationBackendService.drainQueue(100, none.deps)).data?.skipped,
		"node_unconfigured",
	);
	assertEquals(off.leased + none.leased, 0);
});

Deno.test("drain — no live database is a 503", async () => {
	const h = harness([], () => [], { databaseLive: false });
	assertEquals((await ModerationBackendService.drainQueue(100, h.deps)).status, 503);
});

Deno.test("drain — unreadable dials or queue is a 503, and nothing is scored", async () => {
	const dials = harness([], () => [], { readDials: () => Promise.resolve(null) });
	assertEquals((await ModerationBackendService.drainQueue(100, dials.deps)).status, 503);
	const queue = harness([], () => [], {
		lease: () => Promise.resolve({ data: null, error: { code: "XX000" } }),
	});
	assertEquals((await ModerationBackendService.drainQueue(100, queue.deps)).status, 503);
	assertEquals(dials.sent.length + queue.sent.length, 0);
});
// #endregion

// #region One message
Deno.test("one message — leakage over the threshold files one Presidio finding: ids, categories, scores, no text", async () => {
	const body = "ring me, my mobile is 07700 900123";
	const h = harness([windowRow(1, body, { is_subject: true })], () => [
		{ entity_type: "PHONE_NUMBER", start: 22, end: 34, score: 0.75 },
	]);
	const result = await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(result.data, {
		leased: 1,
		scored: 1,
		leakage: 1,
		fragmentation: 0,
		retried: 0,
		dropped: 0,
	});
	assertEquals(h.filed.length, 1);
	const f = h.filed[0];
	assert(AutomatedFindingInputSchema.safeParse(f).success);
	assertEquals([f.detector, f.reason, f.subjectType, f.subjectId, f.reportedUserId], [
		"presidio",
		"contact_leakage",
		"project_message",
		msg(1),
		SENDER,
	]);
	assertEquals(f.evidence.ids, [msg(1)]);
	assertEquals(f.evidence.scores, { PHONE_NUMBER: 0.75 });
	assert(!JSON.stringify(f).includes("07700"), "no span text in the finding");
	assertEquals(h.completed, [[ROW]]);
});

Deno.test("one message — a pending Presidio finding on it files nothing more", async () => {
	const h = harness([
		windowRow(1, "my mobile is 07700 900123", { is_subject: true, leak_pending: true }),
	], () => [
		{ entity_type: "PHONE_NUMBER", start: 13, end: 25, score: 0.75 },
	]);
	await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(h.filed, []);
	assertEquals(h.completed, [[ROW]]);
});

Deno.test("one message — a price and an order number score under the threshold: no finding", async () => {
	const h = harness([windowRow(1, "Stage 2 is £1,250, order 88231", { is_subject: true })], () => [
		{ entity_type: "PHONE_NUMBER", start: 25, end: 30, score: 0.4 },
	]);
	const result = await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(h.filed, []);
	assertEquals(result.data?.scored, 1);
});
// #endregion

// #region The window
const SPLIT = [
	windowRow(1, "my number is"),
	windowRow(2, "07700"),
	windowRow(3, "900"),
	windowRow(4, "123", { is_subject: true }),
];

/** The analyzer as it answers the split number: nothing alone, the phone once joined. */
function splitAnswer(text: string): RecognizerResult[] {
	return text === "my number is 07700900123"
		? [{ entity_type: "PHONE_NUMBER", start: 13, end: 24, score: 0.75 }]
		: [];
}

Deno.test("window — a number split over four messages files one evasion_fragmentation finding, ids only", async () => {
	const h = harness(SPLIT, splitAnswer);
	const result = await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(result.data, {
		leased: 1,
		scored: 1,
		leakage: 0,
		fragmentation: 1,
		retried: 0,
		dropped: 0,
	});
	assertEquals(h.sent, ["123", "my number is 07700900123"]);
	assertEquals(h.filed.length, 1);
	const f = h.filed[0];
	assert(AutomatedFindingInputSchema.safeParse(f).success);
	assertEquals([f.detector, f.reason, f.subjectId], [
		"fragmentation",
		"evasion_fragmentation",
		msg(4),
	]);
	assertEquals(f.evidence.ids, [msg(2), msg(3), msg(4)]);
	assertEquals(f.evidence.categories, ["PHONE_NUMBER"]);
	const evidence = JSON.stringify(f.evidence);
	for (const piece of ["07700", "900123", "my number"]) {
		assert(!evidence.includes(piece), `no ${piece}`);
	}
});

Deno.test("window — a message already cited by a pending fragmentation finding files nothing more", async () => {
	const held = SPLIT.map((m, i) => (i === 2 ? { ...m, fragment_pending: true } : m));
	const h = harness(held, splitAnswer);
	await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(h.filed, []);
	assertEquals(h.completed, [[ROW]]);
});

Deno.test("window — a window of one message is scored alone", async () => {
	const h = harness([windowRow(1, "thanks!", { is_subject: true })], () => []);
	await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(h.sent, ["thanks!"]);
});
// #endregion

// #region Failing open
Deno.test("fail open — the node down backs the row off with its code and finishes nothing", async () => {
	const h = harness(SPLIT, () => ({ error: "http_503" }));
	const result = await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(result.ok, true);
	assertEquals(result.data?.retried, 1);
	assertEquals(h.retried, [[ROW, "http_503"]]);
	assertEquals(h.completed, []);
	assertEquals(h.filed, []);
});

Deno.test("fail open — a finding the sink refused backs the row off", async () => {
	const h = harness(SPLIT, splitAnswer, { file: () => Promise.resolve(false) });
	await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(h.retried, [[ROW, "file_failed"]]);
	assertEquals(h.completed, []);
});

Deno.test("a message gone before the drain (deleted, erased) is finished unscored", async () => {
	const h = harness([], () => []);
	const result = await ModerationBackendService.drainQueue(100, h.deps);
	assertEquals(result.data?.dropped, 1);
	assertEquals(h.sent, []);
	assertEquals(h.completed, [[ROW]]);
});
// #endregion

// #region The analyzer call
Deno.test("analyzeOnNode — Presidio's shape to the contract route with the bearer; its answer read strictly", async () => {
	let seen: { url: string; init: RequestInit } | null = null;
	const answer = [{ entity_type: "PHONE_NUMBER", start: 0, end: 11, score: 0.4 }];
	const out = await analyzeOnNode(
		NODE,
		{
			text: "07700900123",
			language: "en",
			score_threshold: 0.35,
			entities: ["PHONE_NUMBER"],
			ad_hoc_recognizers: [],
		},
		"req-1",
		(url, init) => {
			seen = { url, init };
			return Promise.resolve(Response.json(answer));
		},
	);
	assertEquals(out, { ok: true, results: answer });
	const s = seen as unknown as { url: string; init: RequestInit };
	assertEquals(s.url, "http://127.0.0.1:8443/presidio/analyzer/analyze");
	const headers = s.init.headers as Record<string, string>;
	assertEquals(headers.authorization, `Bearer ${"t".repeat(64)}`);
	assertEquals(headers["content-type"], "application/json");
	assertEquals(JSON.parse(new TextDecoder().decode(s.init.body as Uint8Array)).text, "07700900123");
});

Deno.test("analyzeOnNode — a pattern Presidio refuses, a typed 503, no answer and a changed shape are named codes", async () => {
	const request = {
		text: "x",
		language: "en",
		score_threshold: 0.35,
		entities: ["URL"],
		ad_hoc_recognizers: [],
	};
	const at = (response: Response | null) => () =>
		response ? Promise.resolve(response) : Promise.reject(new TypeError("refused"));
	assertEquals(
		await analyzeOnNode(NODE, request, "r", at(Response.json({ error: "x" }, { status: 500 }))),
		{
			ok: false,
			error: "analyzer_500",
		},
	);
	assertEquals(await analyzeOnNode(NODE, request, "r", at(new Response(null, { status: 503 }))), {
		ok: false,
		error: "http_503",
	});
	assertEquals(await analyzeOnNode(NODE, request, "r", at(null)), {
		ok: false,
		error: "no_answer",
	});
	assertEquals(await analyzeOnNode(NODE, request, "r", at(Response.json({ findings: [] }))), {
		ok: false,
		error: "changed_response",
	});
});
// #endregion
