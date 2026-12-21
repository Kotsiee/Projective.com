import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { blankStage, reconcileSetup } from "../types/projects-types.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import { openPublishItems, pendingSections, publishChecklist } from "./publish-checklist.ts";

/** What the Publish dialog lists and the section nav marks (Decision #781). */

const setupOf = (patch: Parameters<typeof reconcileSetup>[0]): ProjectSetup =>
	reconcileSetup(patch);

const scoped = (id: string, unitPriceCents: number | null) => ({
	...blankStage(id, `Stage ${id}`, 0),
	description: "<p>What this stage delivers.</p>",
	unitPriceCents,
});

test("an empty pipeline waits on its name, price and stages, and marks those sections", () => {
	const setup = setupOf({ title: "", description: "", stages: [] });
	assertEquals(
		publishChecklist(setup).some((item) => item.key === "publish"),
		false,
	);
	assertEquals(
		openPublishItems(setup).map((item) => item.key).sort(),
		["pricing", "stages", "title"],
	);
	assertEquals([...pendingSections(setup)].sort(), ["basics", "stages"]);
	// An optional row is listed so the owner can see it, and never waited on.
	assertEquals(
		publishChecklist(setup).filter((item) => !item.required && !item.done).map((i) => i.key),
		["description"],
	);
});

test("a finished pipeline waits on nothing and marks nothing", () => {
	const setup = setupOf({
		title: "Brand refresh",
		description: "<p>Everything the work covers.</p>",
		stages: [scoped("1", 10_000)],
	});
	assertEquals(openPublishItems(setup), []);
	assertEquals(pendingSections(setup).size, 0);
	assertEquals(setup.previewReady, true);
});

test("a Task's missing price is answered in Budget", () => {
	const setup = setupOf({
		title: "Logo",
		description: "<p>One logo.</p>",
		format: "one_off",
		structure: "single_task",
		stages: [scoped("1", 10_000)],
	});
	assertEquals(openPublishItems(setup).map((item) => [item.key, item.section]), [
		["pricing", "budget"],
	]);
});

test("a custom contract is listed until it is attached and confirmed", () => {
	const ready = {
		title: "Brand refresh",
		description: "<p>Everything the work covers.</p>",
		stages: [scoped("1", 10_000)],
	};
	const base = setupOf(ready);
	const of = (contractDocumentId: string | null, contractAcknowledged: boolean) =>
		setupOf({
			...ready,
			rules: { ...base.rules, contractSource: "custom", contractDocumentId, contractAcknowledged },
		});
	assertEquals(openPublishItems(of(null, false)).map((item) => item.key), ["contract"]);
	assertEquals(openPublishItems(of("doc", false)).map((item) => item.section), ["contract"]);
	assertEquals(openPublishItems(of("doc", true)), []);
	// The standard agreement has no row: there is nothing for the owner to do about it.
	assertEquals(publishChecklist(base).some((item) => item.key === "contract"), false);
});
