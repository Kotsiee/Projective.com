import { assert, assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { ANONYMOUS_READER, type ReadActor } from "../read-actor.ts";
import { PromotionsBackendService } from "./PromotionsBackendService.ts";
import { type PromotionDoor, setPromotionDepsForTesting } from "./placement-board.ts";
import { mintPlacementToken, newNonce, placementTokenKey } from "./placement-token.ts";

// #region Harness
const ROOT = "a-root-secret";
const ANA = "00000000-0000-4000-8000-0000000000a1";
const BEN = "00000000-0000-4000-8000-0000000000b1";
const SESSION = "session-12345678";

const signedIn = (userId: string): ReadActor => ({
	userId,
	contextId: "",
	contextType: "personal",
	accessToken: "t",
});

async function card(viewerId: string): Promise<string> {
	return mintPlacementToken(
		{
			placementId: "00000000-0000-4000-8000-000000000770",
			tier: "match",
			surface: "explore_results",
			niche: "service:branding",
			position: 0,
			similarity: null,
			nonce: newNonce(),
		},
		viewerId,
		await placementTokenKey(ROOT),
	);
}

type Write = { viewer: unknown; kinds: string[] };

/** Run with discovery live and the event door kept; `fails` makes the door refuse. */
async function live(
	run: (writes: Write[]) => Promise<void>,
	fails = false,
): Promise<void> {
	const env = {
		EXPLORE_BACKEND_LIVE: "true",
		USE_MOCKS: "false",
		SUPABASE_URL: "http://127.0.0.1:54321",
		SUPABASE_ANON_KEY: "anon",
		SUPABASE_SERVICE_ROLE_KEY: ROOT,
		AUTH_BACKEND_LIVE: "false",
		DENO_ENV: "development",
	};
	const kept = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
	Object.assign(process.env, env);
	const writes: Write[] = [];
	const door: PromotionDoor = (_name, args) => {
		const events = args?.p_events as Array<{ kind: string }>;
		writes.push({ viewer: args?.p_viewer, kinds: events.map((e) => e.kind) });
		return Promise.resolve(
			fails
				? { data: null, error: { message: "down" } }
				: { data: { stored: events.length, counted: 0, muted: 0 }, error: null },
		);
	};
	setPromotionDepsForTesting({ door });
	try {
		await run(writes);
	} finally {
		setPromotionDepsForTesting(null);
		for (const [k, v] of Object.entries(kept)) {
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
		}
	}
}

const record = (actor: ReadActor, ...events: Array<{ token: string; kind: string }>) =>
	PromotionsBackendService.record({ sessionId: SESSION, events }, actor);
// #endregion

test("record — a viewer's own cards are stored as theirs, a guest's as nobody's", async () => {
	await live(async (writes) => {
		const res = await record(
			signedIn(ANA),
			{ token: await card(ANA), kind: "view" },
			{ token: await card(ANA), kind: "click" },
			{ token: await card(""), kind: "view" },
		);
		assertEquals([res.status, res.data?.accepted], [202, 3]);
		assertEquals(writes, [
			{ viewer: ANA, kinds: ["view", "click"] },
			{ viewer: null, kinds: ["view"] },
		]);
	});
});

test("record — a card drawn for somebody else, or made up, is never stored", async () => {
	await live(async (writes) => {
		const token = await card(ANA);
		for (const actor of [signedIn(BEN), ANONYMOUS_READER]) {
			const res = await record(actor, { token, kind: "click" }, {
				token: "v1.e30.e30",
				kind: "click",
			});
			assertEquals([res.ok, res.data?.accepted], [true, 0]);
		}
		assertEquals(writes, []);
	});
});

test("record — a malformed batch is refused and an unreachable database is a 503", async () => {
	await live(async (writes) => {
		const bad = await PromotionsBackendService.record(
			{ sessionId: SESSION, events: [] },
			ANONYMOUS_READER,
		);
		assertEquals(bad.status, 422);
		const kind = await record(ANONYMOUS_READER, { token: await card(""), kind: "buy" });
		assertEquals([kind.status, writes.length], [422, 0]);
	});
	await live(async () => {
		const error = console.error;
		console.error = () => {};
		try {
			const res = await record(ANONYMOUS_READER, { token: await card(""), kind: "view" });
			assertEquals(res.status, 503);
		} finally {
			console.error = error;
		}
	}, true);
});

test("report — nobody signed in is told it does not exist", async () => {
	const res = await PromotionsBackendService.report({}, ANONYMOUS_READER);
	assert(!res.ok);
	assertEquals(res.status, 404);
});
