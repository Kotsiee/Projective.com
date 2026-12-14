import { assertEquals } from "@std/assert";
import { takeBrief } from "./live-writes.ts";
import { WriteBatch } from "./write-batch.ts";
import { test } from "@projective/testing";

/**
 * The project brief's two steps (T&S SN4; Decisions #621 (C), #650 (B)): a setup save's brief leaves
 * the write batch for `projects.save_project_brief`, and the batch's version check moves to the version
 * the brief door answered. The door itself is `supabase/probes/public_copy_doors.sql`'s.
 */

test("takeBrief moves the four brief columns out of a project patch, and only those", () => {
	const patch: Record<string, unknown> = {
		title: "Northwind rebrand",
		description: { html: "<p>Logo and type</p>" },
		description_text: "Logo and type",
		format: "pipeline",
		budget_amount_cents: 120_000,
	};
	assertEquals(takeBrief(patch), {
		title: "Northwind rebrand",
		description: { html: "<p>Logo and type</p>" },
		description_text: "Logo and type",
	});
	assertEquals(patch, { format: "pipeline", budget_amount_cents: 120_000 });
	assertEquals(takeBrief({ format: "one_off" }), null, "no brief, no door call");
});

test("rebase moves the batch's version check to the brief door's version, and only that project's", () => {
	const batch = new WriteBatch();
	batch.version("p1", "2026-12-01T10:00:00.000Z", "form");
	batch.update("projects", "p1", { format: "pipeline" });
	batch.rebase("p1", "2026-12-01T10:00:01.500Z");
	batch.rebase("p2", "ignored");
	const version = batch.ops.find((op) => op.kind === "version") as { expected: string };
	assertEquals(version.expected, "2026-12-01T10:00:01.500Z");
	assertEquals(batch.ops.length, 2);
});
