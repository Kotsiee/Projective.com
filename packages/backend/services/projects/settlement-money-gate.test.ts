import { assert, assertEquals } from "@std/assert";
import type { ProjectFeedParams } from "@projective/types/projects";
import { ProjectBackendService } from "./ProjectBackendService.ts";
import { MONEY_WRITES_OFF, MONEY_WRITES_OFF_CODE } from "../finance/money-gate.ts";
import type { ReadActor } from "../read-actor.ts";
import type { ServiceResult } from "../ServiceResult.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * PRD-B7 (Decision #734, the owner's ruling on #497 (a)): with `FINANCE_BACKEND_LIVE` off, every
 * project step that moves money answers the money gate's own 503 BEFORE it sends a single request,
 * and a caller with no session is still told to sign in first. The steps that move no money (a
 * revision request, a paid round's raise, completing and reopening, the previews) still reach their
 * doors, and with the switch on so does every gated step.
 *
 * The database is never reached: Supabase is configured and `PROJECTS_BACKEND_LIVE` is on (so the
 * switch, not a missing URL or the fixture road, is what refuses), and `fetch` is replaced by a
 * recorder that answers every request with a 500.
 */

// #region Harness
const LIVE: Record<string, string | undefined> = {
	USE_MOCKS: "false",
	VITE_USE_MOCKS: undefined,
	SUPABASE_URL: "http://127.0.0.1:59998",
	SUPABASE_ANON_KEY: "anon-key",
	DENO_ENV: "development",
	PROJECTS_BACKEND_LIVE: "true",
};

/** Run `fn` with `vars` applied and every outbound request recorded, restoring both afterwards. */
async function offline(
	vars: Record<string, string | undefined>,
	fn: (requests: string[]) => Promise<void>,
): Promise<void> {
	const env = { ...LIVE, ...vars };
	const prior = new Map<string, string | undefined>();
	for (const key of Object.keys(env)) prior.set(key, process.env[key]);
	const realFetch = globalThis.fetch;
	const warn = console.warn;
	const error = console.error;
	const requests: string[] = [];
	globalThis.fetch = (input: string | URL | Request) => {
		requests.push(input instanceof Request ? input.url : String(input));
		return Promise.resolve(
			new Response(JSON.stringify({ message: "offline" }), {
				status: 500,
				headers: { "content-type": "application/json" },
			}),
		);
	};
	console.warn = () => {};
	console.error = () => {};
	try {
		for (const [key, value] of Object.entries(env)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await fn(requests);
	} finally {
		globalThis.fetch = realFetch;
		console.warn = warn;
		console.error = error;
		for (const [key, value] of prior) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

/** Signed in with a token; a fresh id per call keeps each case out of another's cache partition. */
function signedIn(): ReadActor {
	const id = crypto.randomUUID();
	return { userId: id, contextId: id, contextType: "personal", accessToken: "header.payload.sig" };
}

/** Signed in, but with no token Postgres could check: an expired, not-yet-refreshed session. */
const TOKENLESS: ReadActor = {
	userId: "00000000-0000-4000-8000-0000000000b7",
	contextId: "00000000-0000-4000-8000-0000000000b7",
	contextType: "personal",
};

const PROJECT = "prj-2345678abc";
const TICKET = "tkt-2345678abc";
const STAGE = "3b1d6e0c-1f2a-4c3b-9d4e-5f6a7b8c9d0e";
const SUBMISSION = "4c2e7f1d-2a3b-4d4c-8e5f-6a7b8c9d0e1f";

type Step = (actor: ReadActor) => Promise<ServiceResult<unknown>>;

/** Every step whose door moves money, with input that would reach its door. */
const MONEY_STEPS: [label: string, run: Step][] = [
	["accept a submission", (a) =>
		ProjectBackendService.reviewSubmission(
			{
				projectId: PROJECT,
				stageId: STAGE,
				submissionId: SUBMISSION,
				decision: "accept",
				notes: "",
			},
			a,
		)],
	[
		"approve a stage",
		(a) => ProjectBackendService.approveStage({ projectId: PROJECT, stageId: STAGE }, a),
	],
	[
		"open a stage",
		(a) => ProjectBackendService.openStage({ projectId: PROJECT, stageId: STAGE }, a),
	],
	[
		"end a stage under Fair Exit",
		(a) =>
			ProjectBackendService.cancelStageFairExit(
				{ projectId: PROJECT, stageId: STAGE, tier: 50 },
				a,
			),
	],
	[
		"end a ticket under Fair Exit",
		(a) =>
			ProjectBackendService.cancelTicketFairExit(
				{ projectId: PROJECT, ticketId: TICKET, tier: 50 },
				a,
			),
	],
	["contest a Fair Exit", (a) =>
		ProjectBackendService.contestFairExit(
			{
				projectId: PROJECT,
				ticketId: TICKET,
				windowId: crypto.randomUUID(),
				statement: "The work was further along.",
				fileIds: [],
			},
			a,
		)],
	["cancel a project", (a) =>
		ProjectBackendService.cancelProject(
			{ projectId: PROJECT } as Parameters<typeof ProjectBackendService.cancelProject>[0],
			a,
		)],
];

/** Settlement steps that move no money: the switch never refuses them. */
const MONEYLESS_STEPS: [label: string, run: Step][] = [
	["request a revision", (a) =>
		ProjectBackendService.reviewSubmission(
			{
				projectId: PROJECT,
				stageId: STAGE,
				submissionId: SUBMISSION,
				decision: "request_revision",
				notes: "Tighten the copy.",
			},
			a,
		)],
	["raise a paid revision round", (a) =>
		ProjectBackendService.requestPaidRevision(
			{ projectId: PROJECT, stageId: STAGE, submissionId: SUBMISSION } as Parameters<
				typeof ProjectBackendService.requestPaidRevision
			>[0],
			a,
		)],
	["copy deliverables to a ticket", (a) =>
		ProjectBackendService.copyDeliverablesToTicket(
			{ projectId: PROJECT, stageId: STAGE, submissionId: SUBMISSION },
			a,
		)],
	["complete a project", (a) => ProjectBackendService.completeProject({ projectId: PROJECT }, a)],
	["reopen a project", (a) => ProjectBackendService.reopenProject({ projectId: PROJECT }, a)],
	[
		"preview a stage's Fair Exit",
		(a) => ProjectBackendService.previewStageFairExit({ projectId: PROJECT, stageId: STAGE }, a),
	],
	[
		"preview a ticket's Fair Exit",
		(a) => ProjectBackendService.previewTicketFairExit({ projectId: PROJECT, ticketId: TICKET }, a),
	],
	[
		"preview a cancellation",
		(a) => ProjectBackendService.previewProjectCancel({ projectId: PROJECT }, a),
	],
	[
		"preview a completion",
		(a) => ProjectBackendService.previewProjectComplete({ projectId: PROJECT }, a),
	],
];
// #endregion

// #region Off: every money step refuses 503 before any request
test("money switch off: every project step that moves money answers 503 before a single request", () =>
	offline({ FINANCE_BACKEND_LIVE: "false" }, async (requests) => {
		for (const [what, run] of MONEY_STEPS) {
			requests.length = 0;
			const out = await run(signedIn());
			assertEquals([out.ok, out.status, out.message], [false, 503, MONEY_WRITES_OFF], what);
			assertEquals(out.details, { code: MONEY_WRITES_OFF_CODE }, what);
			assertEquals(out.data, undefined, what);
			assertEquals(requests, [], `${what} sent a request`);
		}
	}));

test("money switch off: a caller with no session is told to sign in, not that payments are off", () =>
	offline({ FINANCE_BACKEND_LIVE: "false" }, async (requests) => {
		for (const [what, run] of MONEY_STEPS) {
			assertEquals((await run(TOKENLESS)).status, 401, what);
			const guest = await run({ userId: "", contextId: "", contextType: "personal" });
			assertEquals(guest.status, 401, `${what} (no account)`);
		}
		assertEquals(requests, []);
	}));

test("money switch off: the steps that move no money still reach their doors", () =>
	offline({ FINANCE_BACKEND_LIVE: "false" }, async (requests) => {
		for (const [what, run] of MONEYLESS_STEPS) {
			requests.length = 0;
			const out = await run(signedIn());
			assert(out.message !== MONEY_WRITES_OFF, `${what} was refused by the money switch`);
			assert(requests.length > 0, `${what} never reached the database`);
		}
	}));
// #endregion

// #region On: unchanged
test("money switch on: every project step that moves money goes on to the database", () =>
	offline({ FINANCE_BACKEND_LIVE: "true" }, async (requests) => {
		for (const [what, run] of MONEY_STEPS) {
			requests.length = 0;
			const out = await run(signedIn());
			assert(out.message !== MONEY_WRITES_OFF, `${what} was refused by the switch while it is on`);
			assert(requests.length > 0, `${what} never reached the database`);
		}
	}));
// #endregion

// #region The fixture road moves no money, so it is not refused
const FEED: ProjectFeedParams = {
	q: "",
	view: "projects",
	involvement: "all",
	sort: "recent",
	dir: "desc",
	scope: "global",
	scopeType: null,
	scopeId: "",
	workspaces: [],
	roles: [],
	formats: [],
	kinds: [],
	statuses: [],
	quick: [],
	requests: [],
	serviceId: "",
};

test("money switch off, fixture road: the stub still answers, simulated and holding nothing", () =>
	offline({ FINANCE_BACKEND_LIVE: "false", PROJECTS_BACKEND_LIVE: "false" }, async (requests) => {
		const feed = await ProjectBackendService.list(FEED, TOKENLESS);
		assert(feed.ok && feed.data && feed.data.items.length > 0, "the fixture road serves a feed");
		const slug = feed.data.items[0].slug;
		const approved = await ProjectBackendService.approveStage(
			{ projectId: slug, stageId: STAGE },
			TOKENLESS,
		);
		assertEquals([approved.ok, approved.data?.releasedCount], [true, 0]);
		const cancelled = await ProjectBackendService.cancelProject(
			{ projectId: slug } as Parameters<typeof ProjectBackendService.cancelProject>[0],
			TOKENLESS,
		);
		assertEquals([cancelled.ok, cancelled.data?.clientRefundedCents], [true, 0]);
		assertEquals(requests, [], "the fixture road sends nothing");
	}));
// #endregion
