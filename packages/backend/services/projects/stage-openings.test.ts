/**
 * The stage-openings read (PM-D7b, Decision #608): how `projects.get_stage_openings` rows become the
 * DTO's `waitingFor` / `opensAt`, and that a failed read leaves every stage open rather than throwing.
 */
import { assertEquals } from "@std/assert";
import type { SupabaseClient } from "supabaseClient";
import { fetchStageOpenings, type StageOpening, stageOpeningFor } from "./stage-openings.ts";
import { test } from "@projective/testing";

/** A client whose one rpc answers `result`, recording what it was asked. */
function rpcClient(
	result: { data: unknown; error: unknown },
	calls: unknown[][] = [],
): SupabaseClient {
	return {
		rpc: (fn: string, args: unknown) => {
			calls.push([fn, args]);
			return Promise.resolve(result);
		},
	} as unknown as SupabaseClient;
}

// #region fetchStageOpenings
test("fetchStageOpenings keys each stage's opening by id, and a stage that is open waits for nothing", async () => {
	const calls: unknown[][] = [];
	const openings = await fetchStageOpenings(
		rpcClient({
			data: [
				{
					stage_id: "a",
					waiting: false,
					waiting_for: null,
					opens_at: null,
					opened_at: "2026-11-01T00:00:00Z",
				},
				{
					stage_id: "b",
					waiting: true,
					waiting_for: "a",
					opens_at: "2026-12-03T09:00:00Z",
					opened_at: null,
				},
				{ stage_id: "c", waiting: true, waiting_for: "b", opens_at: null, opened_at: null },
				// An opened stage whose row still names its predecessor reads as open.
				{
					stage_id: "d",
					waiting: false,
					waiting_for: "a",
					opens_at: "2026-11-02T00:00:00Z",
					opened_at: "2026-11-02T00:00:00Z",
				},
			],
			error: null,
		}, calls),
		"project-1",
	);
	assertEquals(calls, [["get_stage_openings", { p_project_id: "project-1" }]]);
	assertEquals(openings.get("a"), {
		waitingForStageId: null,
		opensAt: null,
		openedAt: "2026-11-01T00:00:00Z",
	});
	assertEquals(openings.get("b"), {
		waitingForStageId: "a",
		opensAt: "2026-12-03T09:00:00Z",
		openedAt: null,
	});
	assertEquals(openings.get("c"), { waitingForStageId: "b", opensAt: null, openedAt: null });
	assertEquals(openings.get("d"), {
		waitingForStageId: null,
		opensAt: null,
		openedAt: "2026-11-02T00:00:00Z",
	});
});

test("fetchStageOpenings: a failed read, or no project, opens every stage instead of throwing", async () => {
	const failed = await fetchStageOpenings(
		rpcClient({ data: null, error: { message: "denied" } }),
		"project-1",
	);
	assertEquals(failed.size, 0);
	const calls: unknown[][] = [];
	const none = await fetchStageOpenings(rpcClient({ data: [], error: null }, calls), "");
	assertEquals(none.size, 0);
	assertEquals(calls, []);
});
// #endregion

// #region stageOpeningFor
test("stageOpeningFor names the predecessor, or 'the stage before it' when the read cannot", () => {
	const openings = new Map<string, StageOpening>([
		["b", { waitingForStageId: "a", opensAt: "2026-12-03T09:00:00Z", openedAt: null }],
		["c", { waitingForStageId: "gone", opensAt: null, openedAt: null }],
		["a", { waitingForStageId: null, opensAt: null, openedAt: "2026-11-01T00:00:00Z" }],
	]);
	const names = new Map([["a", "  Design  "], ["b", "Build"]]);
	assertEquals(stageOpeningFor(openings, "b", names), {
		waitingFor: "Design",
		opensAt: "2026-12-03T09:00:00Z",
	});
	assertEquals(stageOpeningFor(openings, "c", names), {
		waitingFor: "the stage before it",
		opensAt: null,
	});
	assertEquals(stageOpeningFor(openings, "a", names), { waitingFor: null, opensAt: null });
	assertEquals(stageOpeningFor(openings, "unknown", names), { waitingFor: null, opensAt: null });
});
// #endregion
