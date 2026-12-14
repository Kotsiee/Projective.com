import { assert, assertEquals } from "@std/assert";
import { FeedbackBoardQuerySchema } from "@projective/types/community";
import { FIXTURES_REFUSED_REASON } from "../../core/fixture-road.ts";
import { ANONYMOUS_READER, type ReadActor } from "../read-actor.ts";
import { FeedbackBackendService } from "./FeedbackBackendService.ts";
import { HelpFeedbackBackendService } from "./HelpFeedbackBackendService.ts";
import { FEEDBACK_DEMO_IDEAS, FEEDBACK_DEMO_PEOPLE } from "./feedback-fixtures.ts";
import { resetFeedbackStore } from "./feedback-store.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * LD4 (PRD-B5): with `COMMUNITY_BACKEND_LIVE` off, production refuses rather than serve the fixture
 * road. A read of the board and every community write answer 503, and nothing is "stored" in the
 * per-process store a vote would otherwise vanish into. Development keeps the fixture road.
 */

// #region Environment
/** Run `fn` with these variables set (`undefined` deletes one), restoring every one afterwards. */
async function withEnv(
	vars: Record<string, string | undefined>,
	fn: () => Promise<void>,
): Promise<void> {
	const prior = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
	const apply = (values: Record<string, string | undefined>) => {
		for (const [key, value] of Object.entries(values)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	};
	apply(vars);
	try {
		await fn();
	} finally {
		apply(prior);
	}
}

const GATE_OFF = {
	COMMUNITY_BACKEND_LIVE: "false",
	USE_MOCKS: undefined,
	VITE_USE_MOCKS: undefined,
};
const PRODUCTION = { ...GATE_OFF, DENO_ENV: "production" };
const UNSET = { ...GATE_OFF, DENO_ENV: undefined };
const DEVELOPMENT = { ...GATE_OFF, DENO_ENV: "development" };
// #endregion

const board = () => FeedbackBoardQuerySchema.parse({});
const person = FEEDBACK_DEMO_PEOPLE.chloe.userId;
const member: ReadActor = { userId: person, contextId: person, contextType: "personal" };
/** A public idea still open to votes that Chloe neither wrote nor voted on. */
const publicIdea = FEEDBACK_DEMO_IDEAS.find((i) =>
	i.moves.at(-1)?.to === "ready" && i.author !== "chloe" && !i.voters.includes("chloe")
)!;

/** A refusal of the fixture road: a 503 naming the community domain. */
function assertRefused(result: { ok: boolean; status: number; details?: unknown }, what: string) {
	assertEquals(result.ok, false, what);
	assertEquals(result.status, 503, what);
	assertEquals(
		result.details as { reason?: string; domain?: string } | undefined,
		{ reason: FIXTURES_REFUSED_REASON, domain: "community" },
		what,
	);
}

for (
	const [label, env] of [["DENO_ENV=production", PRODUCTION], ["DENO_ENV unset", UNSET]] as const
) {
	test(`${label}, gate off: the feedback board read answers 503, not demo ideas`, async () => {
		await withEnv(env, async () => {
			assertRefused(await FeedbackBackendService.board(board(), ANONYMOUS_READER), "board");
			assertRefused(await FeedbackBackendService.idea(publicIdea.slug, ANONYMOUS_READER), "idea");
		});
	});

	test(`${label}, gate off: a vote, a suggestion and a help vote answer 503 and store nothing`, async () => {
		await withEnv(env, async () => {
			resetFeedbackStore();
			assertRefused(await FeedbackBackendService.vote(publicIdea.slug, true, member), "vote");
			assertRefused(
				await FeedbackBackendService.submit(
					{
						title: "Export invoices as CSV",
						category: "escrow_payments",
						impact: "Bookkeeping takes an afternoon a month without it.",
					},
					member,
				),
				"submit",
			);
			assertRefused(
				await HelpFeedbackBackendService.submit({ slug: "fees", helpful: true }, {
					clientKey: "203.0.113.9",
				}),
				"help vote",
			);
		});
		// Nothing reached the per-process store: development reads the idea's untouched vote.
		await withEnv(DEVELOPMENT, async () => {
			const read = await FeedbackBackendService.idea(publicIdea.slug, member);
			assert(read.ok && read.data);
			assertEquals(read.data.idea.viewerVoted, false);
		});
	});
}

test("DENO_ENV=development, gate off: the fixture road still serves the board and takes a vote", async () => {
	await withEnv(DEVELOPMENT, async () => {
		resetFeedbackStore();
		const read = await FeedbackBackendService.board(board(), ANONYMOUS_READER);
		assert(read.ok && read.data);
		assert(read.data.ideas.length > 0);
		const vote = await FeedbackBackendService.vote(publicIdea.slug, true, member);
		assert(vote.ok, vote.message);
		resetFeedbackStore();
	});
});
