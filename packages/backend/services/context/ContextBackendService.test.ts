import { assert, assertEquals } from "@std/assert";
import type { SupabaseClient } from "supabaseClient";
import type { UserContext } from "@projective/types/auth";
import type { SwitchContextInput } from "@projective/types/workspace";
import { ContextBackendService, type ContextRequest } from "./ContextBackendService.ts";

/**
 * `ContextBackendService.switchContext` (IDENTITY LOW1 item 2, IW-L4): which switch RPC each target
 * reaches and with what, the refusals it answers before the database, and how a database refusal is
 * mapped onto a status. The database is a stub client that records the call and answers with the error
 * the real door raises (`00001001_functions_security_context.sql`).
 */

// #region Harness
const TEAM_ID = "3f0c7e7a-9d0b-4c55-8a5f-2a6f6d1e9b01";
const ALICE: ContextRequest = {
	context: { userId: "u-alice", contextType: "personal", contextId: "u-alice" } as UserContext,
	accessToken: "alice-token",
};

interface RpcCall {
	token: string;
	schema: string;
	fn: string;
	args: Record<string, unknown> | undefined;
}

/** A client whose every RPC answers `error` (or succeeds), recording each call. */
function stubClient(error: { code?: string; message?: string } | null = null) {
	const calls: RpcCall[] = [];
	const client = (token: string) =>
		({
			schema: (schema: string) => ({
				rpc: (fn: string, args?: Record<string, unknown>) => {
					calls.push({ token, schema, fn, args });
					return Promise.resolve({ data: null, error });
				},
			}),
		}) as unknown as SupabaseClient;
	return { client, calls };
}

/** A client that cannot be built: a configuration or transport failure. */
function brokenClient(): SupabaseClient {
	throw new Error("SUPABASE_URL is not set");
}

function switchTo(
	input: SwitchContextInput,
	error: { code?: string; message?: string } | null = null,
	request: ContextRequest = ALICE,
) {
	const db = stubClient(error);
	return ContextBackendService.switchContext(input, request, { client: db.client })
		.then((result) => ({ result, calls: db.calls }));
}
// #endregion

// #region The doors
Deno.test("each target reaches its own security door, as the caller", async () => {
	const cases: Array<[SwitchContextInput, string, Record<string, unknown> | undefined]> = [
		[{ contextType: "team", contextId: TEAM_ID }, "switch_team_context", { p_team_id: TEAM_ID }],
		[
			{ contextType: "business", contextId: TEAM_ID },
			"switch_session_context",
			{ p_type: "business", p_id: TEAM_ID },
		],
		[
			{ contextType: "enterprise", contextId: TEAM_ID },
			"switch_enterprise_context",
			{ p_enterprise_id: TEAM_ID },
		],
		[{ contextType: "personal", contextId: null }, "clear_session_context", undefined],
	];
	for (const [input, fn, args] of cases) {
		const { result, calls } = await switchTo(input);
		assert(result.ok, input.contextType);
		assertEquals(result.status, 200);
		assertEquals(result.data, {});
		assertEquals(calls, [{ token: "alice-token", schema: "security", fn, args }]);
	}
});

Deno.test("personal ignores a stray id rather than refusing it", async () => {
	const { result, calls } = await switchTo({ contextType: "personal", contextId: "anything" });
	assert(result.ok);
	assertEquals(calls.map((c) => c.fn), ["clear_session_context"]);
});

Deno.test("a padded id is trimmed before it reaches the door", async () => {
	const { result, calls } = await switchTo({ contextType: "team", contextId: `  ${TEAM_ID} ` });
	assert(result.ok);
	assertEquals(calls[0].args, { p_team_id: TEAM_ID });
});
// #endregion

// #region Refused before the database
Deno.test("an entity context with no target is a 422 on the contextId field", async () => {
	for (const contextId of [null, "", "   "]) {
		const { result, calls } = await switchTo({ contextType: "team", contextId });
		assertEquals(result.status, 422);
		assertEquals(result.errors?.contextId, "Choose which workspace to act as.");
		assertEquals(calls, []);
	}
});

Deno.test("a target that is not a row id is a 404, and never reaches the database", async () => {
	const { result, calls } = await switchTo({ contextType: "business", contextId: "acme-ltd" });
	assertEquals(result.status, 404);
	assertEquals(result.errors?.contextId, "That workspace doesn't exist.");
	assertEquals(calls, []);
});

Deno.test("no session token is a 401, whatever the target", async () => {
	for (
		const input of [
			{ contextType: "personal", contextId: null },
			{ contextType: "team", contextId: TEAM_ID },
		] as SwitchContextInput[]
	) {
		const { result, calls } = await switchTo(input, null, { context: ALICE.context });
		assertEquals(result.status, 401);
		assertEquals(result.message, "Sign in to switch workspace.");
		assertEquals(calls, []);
	}
});
// #endregion

// #region Database refusals
Deno.test("a membership refusal is a 403 in the database's own words, on the contextId field", async () => {
	const { result } = await switchTo({ contextType: "team", contextId: TEAM_ID }, {
		code: "42501",
		message: "context: you are not an active member of this team",
	});
	assertEquals(result.ok, false);
	assertEquals(result.status, 403);
	assertEquals(result.message, "You are not an active member of this team.");
	assertEquals(result.errors?.contextId, "You are not an active member of this team.");
});

Deno.test("the door's missing-session refusal is a 401, not a 403", async () => {
	const { result } = await switchTo({ contextType: "personal", contextId: null }, {
		code: "42501",
		message: "auth: sign in first",
	});
	assertEquals(result.status, 401);
	assertEquals(result.message, "Sign in to switch workspace.");
	assertEquals(result.errors, undefined);
});

Deno.test("a malformed target is a 422 on the contextId field", async () => {
	for (const code of ["22023", "22P02"]) {
		const { result } = await switchTo({ contextType: "business", contextId: TEAM_ID }, {
			code,
			message: "context: choose a freelancer profile or a business",
		});
		assertEquals(result.status, 422, code);
		assertEquals(result.errors?.contextId, "Choose a freelancer profile or a business.");
	}
});

Deno.test("a refusal with no sentence falls back to a generic one", async () => {
	const forbidden = await switchTo({ contextType: "team", contextId: TEAM_ID }, { code: "42501" });
	assertEquals(forbidden.result.status, 403);
	assertEquals(forbidden.result.message, "You can't act as that workspace.");
	const malformed = await switchTo({ contextType: "team", contextId: TEAM_ID }, { code: "22023" });
	assertEquals(malformed.result.status, 422);
	assertEquals(malformed.result.message, "That isn't a workspace you can act as.");
});

Deno.test("an unexpected SQL error is a generic 502, never its own text", async () => {
	const { result } = await switchTo({ contextType: "team", contextId: TEAM_ID }, {
		code: "XX000",
		message: "relation security.session_context does not exist",
	});
	assertEquals(result.status, 502);
	assertEquals(result.message, "Could not switch workspace — please try again.");
	assertEquals(result.errors, undefined);
});

Deno.test("a client that cannot be built is a 503", async () => {
	const result = await ContextBackendService.switchContext(
		{ contextType: "personal", contextId: null },
		ALICE,
		{ client: brokenClient },
	);
	assertEquals(result.status, 503);
	assertEquals(result.message, "Could not switch workspace — please try again.");
});
// #endregion
