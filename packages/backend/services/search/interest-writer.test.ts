import { assertEquals, assertRejects } from "@std/assert";
import { actingUserId } from "../../core/acting-user.ts";
import { ANONYMOUS_READER, type ReadActor } from "../read-actor.ts";
import { EVENT_WEIGHT, type InterestRow } from "./interest-rows.ts";
import {
	INTEREST_EVENTS_DOOR,
	type InterestDoorCall,
	writeInterestRows,
} from "./interest-writer.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

/**
 * PRD-C36: discovery telemetry reaches `search.interest_events` only through
 * `search.fn_record_interest_events`, called as the service role with the viewer proven from their
 * own token. The first tests pin who the door is told the viewer is; the last read the migrations, so
 * a weight, a grant or a policy that drifts from this contract fails here, without a database.
 */

// #region Harness
const row: InterestRow = {
	session_id: "session-0001",
	event_type: "click",
	entity_id: "11111111-1111-1111-1111-111111111111",
	entity_type: "service",
	query: null,
	weight: EVENT_WEIGHT.click,
	context: { surface: "explore.results" },
};

const signedIn: ReadActor = { ...ANONYMOUS_READER, userId: "user-1", accessToken: "token-1" };

/** A door that records what it was told and keeps `kept` rows. */
function recordingDoor(kept = 1) {
	const calls: { actorId: string | null; rows: readonly InterestRow[] }[] = [];
	const door: InterestDoorCall = (actorId, rows) => {
		calls.push({ actorId, rows });
		return Promise.resolve({ data: kept, error: null });
	};
	return { calls, door };
}
// #endregion

// #region Who the door is told the viewer is
test("a viewer whose token verifies is the door's p_actor", async () => {
	const { calls, door } = recordingDoor(1);
	const kept = await writeInterestRows(signedIn, [row], {
		acting: () => Promise.resolve({ ok: true, userId: "user-1" }),
		door,
	});
	assertEquals(kept, 1);
	assertEquals(calls, [{ actorId: "user-1", rows: [row] }]);
});

test("a token that names someone else writes the batch unattributed, never as either id", async () => {
	const { calls, door } = recordingDoor();
	await writeInterestRows(signedIn, [row], {
		acting: (actor) =>
			actingUserId(actor, {
				verifying: true,
				verifier: {
					verify: () => Promise.resolve({ status: "valid", payload: { sub: "user-2" } }),
				},
			}),
		door,
	});
	assertEquals(calls[0].actorId, null);
});

test("a lapsed token, or keys that cannot be read, write the batch unattributed", async () => {
	for (const status of [401, 503] as const) {
		const { calls, door } = recordingDoor();
		await writeInterestRows(signedIn, [row], {
			acting: () => Promise.resolve({ ok: false, status }),
			door,
		});
		assertEquals(calls[0].actorId, null, `status ${status}`);
	}
});

test("a guest's batch goes to the door unattributed", async () => {
	const { calls, door } = recordingDoor();
	await writeInterestRows(ANONYMOUS_READER, [row], { door });
	assertEquals(calls[0].actorId, null);
});

test("the rows carry no user_id or created_at: the door stamps both", async () => {
	const { calls, door } = recordingDoor();
	await writeInterestRows(signedIn, [row], {
		acting: () => Promise.resolve({ ok: true, userId: "user-1" }),
		door,
	});
	const keys = Object.keys(calls[0].rows[0]);
	assertEquals(keys.includes("user_id") || keys.includes("created_at"), false);
});

test("a refused batch throws, so the service answers 503", async () => {
	await assertRejects(
		() =>
			writeInterestRows(ANONYMOUS_READER, [row], {
				door: () => Promise.resolve({ data: null, error: { message: "event 1 is malformed" } }),
			}),
		Error,
		"event 1 is malformed",
	);
});
// #endregion

// #region The migrations hold the same contract
function migration(file: string): string {
	const url = new URL(`../../../../supabase/migrations/${file}`, import.meta.url);
	return readFileSync(url, "utf8").replace(/\r\n/g, "\n");
}

/** The door's definition in 00001400, from its CREATE to its closing `$$;`. */
function door(): string {
	const sql = migration("00001400_functions_search.sql");
	const start = sql.indexOf(`CREATE OR REPLACE FUNCTION search.${INTEREST_EVENTS_DOOR}(`);
	const end = sql.indexOf("\n$$;", start);
	if (start < 0 || end < 0) throw new Error(`search.${INTEREST_EVENTS_DOOR} not found in 00001400`);
	return sql.slice(start, end);
}

test("the door accepts exactly EVENT_WEIGHT's event types, at EVENT_WEIGHT's weights", () => {
	const literal = door().match(/v_weight CONSTANT jsonb := '(\{[^']*\})'/)?.[1];
	assertEquals(literal === undefined, false, "v_weight not found in the door");
	assertEquals(JSON.parse(literal!), EVENT_WEIGHT);
});

test("the door takes (p_actor uuid, p_events jsonb), as the writer calls it, and runs as its caller", () => {
	const source = door();
	assertEquals(
		source.includes(`search.${INTEREST_EVENTS_DOOR}(p_actor uuid, p_events jsonb)`),
		true,
	);
	assertEquals(/SECURITY INVOKER/.test(source), true);
	assertEquals(/SECURITY DEFINER/.test(source), false);
	assertEquals(source.includes("SET search_path = ''"), true);
});

test("only service_role is granted the door; no client role may INSERT or has an INSERT policy", () => {
	const grants = migration("00002510_permissions_function_grants.sql")
		.split("\n")
		.filter((line) => line.startsWith("GRANT") && line.includes(INTEREST_EVENTS_DOOR));
	assertEquals(grants, [
		`GRANT EXECUTE ON FUNCTION search.${INTEREST_EVENTS_DOOR} (uuid, jsonb) TO service_role;`,
	]);

	const tables = migration("00002520_permissions_table_grants.sql");
	assertEquals(/GRANT[^;]*INSERT[^;]*ON search\.interest_events/.test(tables), false);
	assertEquals(
		tables.includes("REVOKE INSERT ON search.interest_events FROM PUBLIC, anon, authenticated;"),
		true,
	);

	const policies = migration("00002014_policies_search.sql");
	assertEquals(/ON search\.interest_events\s+FOR (INSERT|ALL)/.test(policies), false);
});
// #endregion
