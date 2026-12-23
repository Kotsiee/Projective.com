import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { ProjectSetup } from "../types/projects-types.ts";
import { firstBlocker } from "./setup-validation.ts";
import { test } from "@projective/testing";

/**
 * The setup store's save gate.
 *
 * `firstBlocker` is the half of the store that runs without a browser. The signal half
 * (`setup-signals.ts` — seed, patch, discard, reset, dirtiness) is kept out of the unit tests:
 * its outcome channel imports `@projective/ui/feedback`, whose components import their stylesheets.
 *
 * What these pin is the CONTRACT the save path relies on: `null` means the payload will pass the wire
 * schema's `min(1)` fields, and anything else is a sentence the owner can act on — naming the row by
 * the format's own noun, never a field path.
 */

// #region Fixtures
/** A draft the wire schema would accept: every `min(1)` field the gate inspects is filled. */
function setupOf(over: Partial<ProjectSetup> = {}): ProjectSetup {
	return {
		title: "Brand refresh",
		format: "pipeline",
		stages: [
			{
				name: "Discovery",
				tasks: [{ id: "t1", text: "Audit the current site" }],
				roles: [{ id: "r1", name: "Designer" }],
			},
		],
		roles: [{ id: "pr1", name: "Lead" }],
		...over,
	} as unknown as ProjectSetup;
}

/** The first stage of {@link setupOf}, with `over` folded in. */
function stageWith(over: Record<string, unknown>): ProjectSetup["stages"] {
	return [{ ...setupOf().stages[0], ...over }] as ProjectSetup["stages"];
}
// #endregion

// #region firstBlocker
test("a complete draft has no blocker", () => {
	assertEquals(firstBlocker(setupOf()), null);
});

test("a draft with no stages and no roles has no blocker", () => {
	// Emptiness of a LIST is the completeness ladder's business, not the save gate's: the server
	// accepts it, so refusing here would block a save the owner is entitled to make.
	assertEquals(firstBlocker(setupOf({ stages: [], roles: [] })), null);
});

test("a blank or whitespace-only title blocks the save", () => {
	assertStringIncludes(firstBlocker(setupOf({ title: "" })) ?? "", "name before saving");
	assertStringIncludes(firstBlocker(setupOf({ title: "   " })) ?? "", "name before saving");
});

test("a nameless stage is named by the format's own noun", () => {
	const stages = stageWith({ name: " " });
	assertEquals(firstBlocker(setupOf({ stages })), "Every stage needs a name.");
	assertEquals(
		firstBlocker(setupOf({ format: "one_off", stages })),
		"Every milestone needs a name.",
	);
	assertEquals(firstBlocker(setupOf({ format: "session", stages })), "Every session needs a name.");
});

test("an empty task step blocks the save", () => {
	// Reachable by design: Enter in the middle of the list opens an empty line, and saving from the
	// keyboard while the caret is still in it lands here.
	const stages = stageWith({ tasks: [{ id: "t1", text: "" }] });
	assertStringIncludes(firstBlocker(setupOf({ stages })) ?? "", "task list needs some text");
});

test("an unnamed stage role blocks the save", () => {
	const stages = stageWith({ roles: [{ id: "r1", name: "" }] });
	assertStringIncludes(firstBlocker(setupOf({ stages })) ?? "", "named role on a stage");
});

test("roles that take more seats than the stage has block the save, naming the stage", () => {
	const crowded = {
		capacity: "limited",
		seatCount: 2,
		roles: [{ id: "r1", name: "Dev", quantity: 3 }],
	};
	const blocker = firstBlocker(setupOf({ stages: stageWith(crowded) })) ?? "";
	assertStringIncludes(blocker, "Discovery: ");
	assertStringIncludes(blocker, "more seats than this stage has");
	assertEquals(firstBlocker(setupOf({ stages: stageWith({ ...crowded, seatCount: 3 }) })), null);
	assertEquals(
		firstBlocker(setupOf({ stages: stageWith({ ...crowded, personal: true }) })),
		null,
		"a personal stage hires nobody",
	);
});

test("an unnamed team role blocks the save", () => {
	const roles = [{ id: "pr1", name: "  " }] as ProjectSetup["roles"];
	assertEquals(firstBlocker(setupOf({ roles })), "Every team role needs a name.");
});

test("the title outranks every row-level blocker", () => {
	// The more specific answer wins: with everything blank at once, the owner is told the one thing
	// at the top of the form rather than a row somewhere below it.
	const blocker = firstBlocker(
		setupOf({
			title: "",
			stages: stageWith({ name: "", tasks: [{ id: "t1", text: "" }] }),
			roles: [{ id: "pr1", name: "" }] as ProjectSetup["roles"],
		}),
	);
	assert(blocker !== null);
	assertStringIncludes(blocker, "name before saving");
});
// #endregion
