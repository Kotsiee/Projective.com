import { normalizePii } from "@projective/types/comms";
import {
	type AnalyzeRequest,
	AnalyzerResponseSchema,
	PRESIDIO_ANALYZER_VERSION,
	type RecognizerResult,
	tier3AnalyzeRequest,
	uncompilablePatterns,
} from "@projective/types/comms/pii-recognizers";
import {
	type AutomatedFindingInput,
	DEFAULT_FRAGMENT_WINDOW,
	DEFAULT_TIER3_CATEGORY_WEIGHTS,
	DEFAULT_TIER3_REVIEW_THRESHOLD,
	FragmentWindowSchema,
	type LeasedQueueRow,
	LeasedQueueRowSchema,
	MODERATION_FRAGMENT_WINDOW_PARAM,
	MODERATION_QUEUE_ERROR_MAX,
	MODERATION_TIER3_THRESHOLD_PARAM,
	MODERATION_TIER3_WEIGHTS_PARAM,
	type ModerationQueueKind,
	Tier3CategoryWeightsSchema,
	type Tier3Dials,
	type Tier3DrainSummary,
	Tier3ReviewThresholdSchema,
	type Tier3WindowRow,
	Tier3WindowRowSchema,
} from "@projective/types/ops";
import { z } from "zod";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { serverEnv } from "../../core/env.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import {
	callSafetyNode,
	SAFETY_NODE_TIMEOUT_MS,
	type SafetyNodeConfig,
	safetyNodeConfig,
	type SafetyNodeFetch,
} from "../../core/safety-node.ts";
import { getServiceClient, isMessagingBackendLive } from "../../core/supabase.ts";
import { ReportsBackendService } from "./ReportsBackendService.ts";
import { crossingResults, fragmentJoin, leakageOf, messagesUnder } from "./tier3-score.ts";

// #region Dependencies
/** A door's answer, PostgREST-shaped. */
interface DoorAnswer<T> {
	data: T | null;
	error: { code?: string; message?: string } | null;
}

/** One analyzer call: its findings, or why there are none (an error code, never a payload). */
export type AnalyzeOutcome =
	| { ok: true; results: RecognizerResult[] }
	| { ok: false; error: string };

/** The drain's live edges, swapped out by the unit tests. */
export interface Tier3Deps {
	/** Whether the database is live (`MESSAGING_BACKEND_LIVE`, no mocks). */
	databaseLive: boolean;
	/** `MODERATION_BACKEND_LIVE`: Tier 3 runs only with the node switched on. */
	gate: boolean;
	/** The node's settings, or `null` when it is not configured. */
	node: SafetyNodeConfig | null;
	/** The three dials; `null` when they cannot be read at all. */
	readDials(): Promise<Tier3Dials | null>;
	lease(limit: number): Promise<DoorAnswer<unknown[]>>;
	window(
		kind: ModerationQueueKind,
		messageId: string,
		window: Tier3Dials["window"],
	): Promise<DoorAnswer<unknown[]>>;
	complete(ids: string[]): Promise<DoorAnswer<unknown>>;
	retry(id: string, error: string): Promise<DoorAnswer<unknown>>;
	analyze(
		node: SafetyNodeConfig,
		request: AnalyzeRequest,
		requestId: string,
	): Promise<AnalyzeOutcome>;
	file(finding: AutomatedFindingInput): Promise<boolean>;
}

/** Read one param's value: `undefined` when the row is absent, `null` when the read failed. */
async function readParam(key: string): Promise<unknown | null | undefined> {
	const { data, error } = await getServiceClient().schema("security").from("platform_params")
		.select("value").eq("key", key).maybeSingle();
	if (error) return null;
	return data ? (data as { value: unknown }).value : undefined;
}

/** A dial, or its default when it is absent or malformed (Tier 3 fails open, EPI §3.2). */
function dial<T>(value: unknown, schema: z.ZodType<T>, fallback: T, key: string): T {
	if (value === undefined) return fallback;
	const parsed = schema.safeParse(value);
	if (parsed.success) return parsed.data;
	console.error(`[tier3] ${key} is malformed; using its default`);
	return fallback;
}

/** POST one analyzer request to the node and read its answer. */
export async function analyzeOnNode(
	node: SafetyNodeConfig,
	request: AnalyzeRequest,
	requestId: string,
	fetcher: SafetyNodeFetch = fetch,
): Promise<AnalyzeOutcome> {
	const response = await callSafetyNode(node, {
		method: "POST",
		path: "/presidio/analyzer/analyze",
		headers: { "content-type": "application/json" },
		body: new TextEncoder().encode(JSON.stringify(request)),
		timeoutMs: SAFETY_NODE_TIMEOUT_MS.presidioAnalyze,
		requestId,
	}, fetcher);
	if (!response) return { ok: false, error: "no_answer" };
	if (response.status !== 200) {
		await response.body?.cancel();
		// A 500 is a pattern Presidio would not compile: permanent, so it is named apart.
		return {
			ok: false,
			error: response.status === 500 ? "analyzer_500" : `http_${response.status}`,
		};
	}
	const parsed = AnalyzerResponseSchema.safeParse(await response.json().catch(() => undefined));
	return parsed.success
		? { ok: true, results: parsed.data }
		: { ok: false, error: "changed_response" };
}

const LIVE: () => Tier3Deps = () => ({
	databaseLive: isMessagingBackendLive(),
	gate: serverEnv().moderationBackendLive,
	node: safetyNodeConfig(),
	async readDials() {
		try {
			const [threshold, weights, window] = await Promise.all([
				readParam(MODERATION_TIER3_THRESHOLD_PARAM),
				readParam(MODERATION_TIER3_WEIGHTS_PARAM),
				readParam(MODERATION_FRAGMENT_WINDOW_PARAM),
			]);
			if (threshold === null || weights === null || window === null) return null;
			return {
				threshold: dial(
					threshold,
					Tier3ReviewThresholdSchema,
					DEFAULT_TIER3_REVIEW_THRESHOLD,
					MODERATION_TIER3_THRESHOLD_PARAM,
				),
				weights: dial(
					weights,
					Tier3CategoryWeightsSchema,
					DEFAULT_TIER3_CATEGORY_WEIGHTS,
					MODERATION_TIER3_WEIGHTS_PARAM,
				),
				window: dial(
					window,
					FragmentWindowSchema,
					DEFAULT_FRAGMENT_WINDOW,
					MODERATION_FRAGMENT_WINDOW_PARAM,
				),
			};
		} catch {
			return null;
		}
	},
	async lease(limit) {
		const { data, error } = await getServiceClient().schema("ops").rpc("lease_moderation_queue", {
			p_limit: limit,
		});
		return { data: data as unknown[] | null, error };
	},
	async window(kind, messageId, window) {
		const { data, error } = await getServiceClient().schema("ops").rpc("tier3_window", {
			p_kind: kind,
			p_message: messageId,
			p_minutes: window.minutes,
			p_max: window.max_messages,
		});
		return { data: data as unknown[] | null, error };
	},
	async complete(ids) {
		const { data, error } = await getServiceClient().schema("ops").rpc(
			"complete_moderation_queue",
			{
				p_ids: ids,
			},
		);
		return { data, error };
	},
	async retry(id, error) {
		const answer = await getServiceClient().schema("ops").rpc("retry_moderation_queue", {
			p_id: id,
			p_error: error,
		});
		return { data: answer.data, error: answer.error };
	},
	analyze: (node, request, requestId) => analyzeOnNode(node, request, requestId),
	async file(finding) {
		const filed = await ReportsBackendService.fileAutomatedFinding(finding);
		return filed.ok;
	},
});
// #endregion

// #region The drain
/** How many queue rows a drain scores at once. */
const BATCH = 4;

/** What one row came to. */
type RowOutcome =
	| { kind: "scored"; leakage: boolean; fragmentation: boolean }
	| { kind: "dropped" }
	| { kind: "retry"; error: string };

/** The finding a scored set files: ids, categories and scores only (no text, no span). */
function finding(
	detector: "presidio" | "fragmentation",
	reason: "contact_leakage" | "evasion_fragmentation",
	kind: ModerationQueueKind,
	subject: Tier3WindowRow,
	ids: string[],
	categories: string[],
	scores: Record<string, number>,
): AutomatedFindingInput {
	return {
		detector,
		subjectType: kind,
		subjectId: subject.message_id,
		reportedUserId: subject.sender_user_id,
		reason,
		evidence: {
			ids,
			categories,
			scores,
			model: "presidio-analyzer",
			version: PRESIDIO_ANALYZER_VERSION,
		},
	};
}

/**
 * Score one leased row: the stored message alone, then its sender's fragmentation window. Files at
 * most one finding of each kind, and none a pending finding already holds.
 */
async function scoreRow(
	row: LeasedQueueRow,
	dials: Tier3Dials,
	node: SafetyNodeConfig,
	deps: Tier3Deps,
): Promise<RowOutcome> {
	const read = await deps.window(row.message_kind, row.message_id, dials.window);
	if (read.error || !read.data) {
		return { kind: "retry", error: `window_${read.error?.code ?? "read"}` };
	}
	const parsed = z.array(Tier3WindowRowSchema).safeParse(read.data);
	if (!parsed.success) return { kind: "retry", error: "window_shape" };
	const window = parsed.data;
	const at = window.findIndex((m) => m.is_subject);
	if (at < 0) return { kind: "dropped" };
	const subject = window[at];

	// The message alone.
	const alone = await deps.analyze(node, tier3AnalyzeRequest(normalizePii(subject.body)), row.id);
	if (!alone.ok) return { kind: "retry", error: alone.error };
	const single = leakageOf(alone.results, dials.weights);
	let leakage = false;
	if (single.leakage >= dials.threshold && !subject.leak_pending) {
		const filed = await deps.file(
			finding(
				"presidio",
				"contact_leakage",
				row.message_kind,
				subject,
				[subject.message_id],
				single.categories,
				single.scores,
			),
		);
		if (!filed) return { kind: "retry", error: "file_failed" };
		leakage = true;
	}

	// The window: what only the join reveals, and only what this message completed.
	let fragmentation = false;
	if (window.length >= 2) {
		const join = fragmentJoin(window.map((m) => m.body));
		const joined = await deps.analyze(node, tier3AnalyzeRequest(join.text), row.id);
		if (!joined.ok) return { kind: "retry", error: joined.error };
		const crossing = crossingResults(joined.results, join, at);
		const weighed = leakageOf(crossing, dials.weights);
		const under = [...new Set(crossing.flatMap((r) => messagesUnder(r, join)))].sort((a, b) =>
			a - b
		);
		const held = under.some((i) => window[i].fragment_pending);
		if (weighed.leakage >= dials.threshold && !held) {
			const filed = await deps.file(
				finding(
					"fragmentation",
					"evasion_fragmentation",
					row.message_kind,
					subject,
					under.map((i) => window[i].message_id),
					weighed.categories,
					weighed.scores,
				),
			);
			if (!filed) return { kind: "retry", error: "file_failed" };
			fragmentation = true;
		}
	}
	return { kind: "scored", leakage, fragmentation };
}
// #endregion

/**
 * ModerationBackendService — Tier 3 of the leakage pipeline (T&S SN6; PRODUCT_SPEC §Messaging 1.A;
 * EPI §6.2; Decision #340, ruling T2 with T2.2 and T2.3; SEC T3-1 to T3-4).
 *
 * {@link ModerationBackendService.drainQueue} empties `ops.moderation_queue`: protected-phase messages
 * the database queued after they were stored. Each is scored on the safety node's Presidio with
 * Projective's recognisers (`@projective/types/comms/pii-recognizers`): the message alone, and the
 * sender's fragmentation window joined, so "my number is" / "07700" / "900" / "123" reads as one number.
 * Leakage (the highest score times its entity's weight) at or over `moderation_tier3_review_threshold`
 * files one automated finding for a reviewer (`ReportsBackendService.fileAutomatedFinding`, detector
 * `presidio` or `fragmentation`): ids, categories and scores, never text. Nothing restricts or tells the
 * sender: a penalty follows only a reviewer's action (R3). Fails open (EPI §3.2): with the node down,
 * switched off or unconfigured, rows wait and back off while Tier 2's mask holds. Nothing here logs a
 * message's text.
 */
export class ModerationBackendService {
	/** Whether a request carries the scheduler's bearer for the drain (`MODERATION_CRON_SECRET`). */
	static isCronAuthorised(authorization: string | null): boolean {
		return isBearerAuthorised(authorization, serverEnv().moderationCronSecret);
	}

	/**
	 * Drain up to `limit` queued messages (the `moderation-drain` job, every minute). Skips everything,
	 * leasing nothing, while `MODERATION_BACKEND_LIVE` is off, the node is not configured or a recogniser
	 * pattern would not compile; a 503 when the queue cannot be read.
	 */
	static async drainQueue(
		limit = 100,
		deps: Tier3Deps = LIVE(),
	): Promise<ServiceResult<Tier3DrainSummary>> {
		const summary: Tier3DrainSummary = {
			leased: 0,
			scored: 0,
			leakage: 0,
			fragmentation: 0,
			retried: 0,
			dropped: 0,
		};
		if (!deps.databaseLive) return fail(503, { message: "Tier 3 needs the live database." });
		if (!deps.gate) return ok({ ...summary, skipped: "gate_off" });
		if (!deps.node) return ok({ ...summary, skipped: "node_unconfigured" });
		const bad = uncompilablePatterns();
		if (bad.length) {
			console.error(`[tier3] recogniser patterns that would not compile: ${bad.join(", ")}`);
			return ok({ ...summary, skipped: "recognizers_invalid" });
		}

		const dials = await deps.readDials();
		if (!dials) return fail(503, { message: "Tier 3's settings can't be read right now." });
		const leased = await deps.lease(Math.min(Math.max(Math.trunc(limit) || 1, 1), 500));
		if (leased.error || !leased.data) {
			console.error("[tier3] lease failed", leased.error?.code);
			return fail(503, { message: "The Tier 3 queue can't be read right now." });
		}
		const rows = z.array(LeasedQueueRowSchema).safeParse(leased.data);
		if (!rows.success) return fail(503, { message: "The Tier 3 queue answered an unknown shape." });
		summary.leased = rows.data.length;

		const done: string[] = [];
		for (let i = 0; i < rows.data.length; i += BATCH) {
			const batch = rows.data.slice(i, i + BATCH);
			const outcomes = await Promise.all(
				batch.map((row) =>
					scoreRow(row, dials, deps.node as SafetyNodeConfig, deps).catch(() => ({
						kind: "retry" as const,
						error: "exception",
					}))
				),
			);
			for (const [j, outcome] of outcomes.entries()) {
				const row = batch[j];
				if (outcome.kind === "retry") {
					summary.retried++;
					console.error(`[tier3] ${row.id} backs off: ${outcome.error}`);
					await deps.retry(row.id, outcome.error.slice(0, MODERATION_QUEUE_ERROR_MAX));
					continue;
				}
				done.push(row.id);
				if (outcome.kind === "dropped") summary.dropped++;
				else {
					summary.scored++;
					if (outcome.leakage) summary.leakage++;
					if (outcome.fragmentation) summary.fragmentation++;
				}
			}
		}
		if (done.length) {
			const completed = await deps.complete(done);
			// A finish that failed leaves the leases to run out; the pending checks keep a re-score from
			// filing twice.
			if (completed.error) console.error("[tier3] complete failed", completed.error.code);
		}
		return ok(summary);
	}
}
