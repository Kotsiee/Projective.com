import { assertEquals } from "@std/assert";
import type { SupabaseClient } from "supabaseClient";
import { fetchStageDisplays, stageDisplayFallback, stageDisplayFor } from "./stage-display.ts";
import { test } from "@projective/testing";

/**
 * stage-display — the one server read of a stage's display status (PM-S3): what
 * `projects.get_stage_display_statuses` answers, and the same rule over the caller's own rows where it
 * answers nothing.
 */

/** A client whose `rpc` answers once, recording what it was asked. */
function fakeDb(answer: { data: unknown; error: unknown }, asked: unknown[] = []): SupabaseClient {
	return {
		rpc: (name: string, args: unknown) => {
			asked.push([name, args]);
			return Promise.resolve(answer);
		},
	} as unknown as SupabaseClient;
}

test("the display read asks once for every project, and keys what it answers by stage", async () => {
	const asked: unknown[] = [];
	const facts = await fetchStageDisplays(
		fakeDb({
			data: [
				{
					project_id: "p1",
					stage_id: "s1",
					display_status: "in_progress",
					blocked: true,
					revisions_open: false,
				},
				{
					project_id: "p2",
					stage_id: "s2",
					display_status: "completed",
					blocked: null,
					revisions_open: true,
				},
				// A word the enum does not hold is dropped, never shown.
				{
					project_id: "p2",
					stage_id: "s3",
					display_status: "approved",
					blocked: false,
					revisions_open: false,
				},
			],
			error: null,
		}, asked),
		["p1", "p2", "p1", ""],
	);
	assertEquals(asked, [["get_stage_display_statuses", { p_project_ids: ["p1", "p2"] }]]);
	assertEquals([...facts.entries()], [
		["s1", { display: { status: "in_progress", blocked: true }, revisionsOpen: false }],
		["s2", { display: { status: "completed", blocked: false }, revisionsOpen: true }],
	]);
});

test("no projects, or a failed read, answers nothing and asks nothing more", async () => {
	const asked: unknown[] = [];
	assertEquals((await fetchStageDisplays(fakeDb({ data: [], error: null }, asked), [])).size, 0);
	assertEquals(asked, []);
	const failed = await fetchStageDisplays(fakeDb({ data: null, error: { message: "denied" } }), [
		"p1",
	]);
	assertEquals(failed.size, 0);
});

test("the fallback is the rule over the caller's own rows: settlement first, then the tickets", () => {
	assertEquals(stageDisplayFallback("paid", [{ status: "backlog" }]), {
		status: "completed",
		blocked: false,
	});
	assertEquals(stageDisplayFallback("cancelled", []), { status: "cancelled", blocked: false });
	assertEquals(stageDisplayFallback("in_progress", []), { status: "draft", blocked: false });
	assertEquals(
		stageDisplayFallback("assigned", [{ status: "claimed", payment_status: "needs_funding" }, {
			status: "todo",
		}]),
		{ status: "claimed", blocked: true },
	);
	// An unknown settlement reads as unsettled, and an unknown ticket status is skipped.
	assertEquals(stageDisplayFallback("surprise", [{ status: "in_review" }, { status: "mystery" }]), {
		status: "in_progress",
		blocked: false,
	});
});

test("the reader's answer wins over the fallback for the same stage", () => {
	const facts = new Map([["s1", {
		display: { status: "disputed" as const, blocked: false },
		revisionsOpen: false,
	}]]);
	assertEquals(
		stageDisplayFor(facts, { id: "s1", status: "in_progress" }, [{ status: "in_progress" }]),
		{
			status: "disputed",
			blocked: false,
		},
	);
	assertEquals(
		stageDisplayFor(facts, { id: "s2", status: "in_progress" }, [{ status: "in_progress" }]),
		{
			status: "in_progress",
			blocked: false,
		},
	);
});
