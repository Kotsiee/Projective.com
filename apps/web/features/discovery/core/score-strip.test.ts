import { assert, assertEquals } from "@std/assert";
import { scoreCardModel, simulatedScore } from "./score-model.ts";
import { scoreStrip, stripNext } from "./score-strip.ts";

// #region The strip (Decision #677)
Deno.test("scoreStrip — the ring is the score's share of 100, the facts are tier then the week", () => {
	const s = simulatedScore("established", "freelancer", "ren")!;
	const strip = scoreStrip(scoreCardModel(s));
	assertEquals(strip.percent, s.score);
	assertEquals(strip.figure, `${s.score} / 100`);
	assertEquals(strip.meta, ["Established", "+2 pts this week"]);
});

Deno.test("stripNext — in setup, the step that unlocks Explore comes first, linked to its row", () => {
	const model = scoreCardModel(simulatedScore("gated", "freelancer", "ren")!);
	assertEquals(stripNext(model), {
		label: model.rows.find((r) => r.id === "setup_payouts")!.title,
		href: "/settings/verification#identity-check",
		meta: "+12 pts",
	});
});

Deno.test("stripNext — the gate's way forward outranks a growth action", () => {
	const s = simulatedScore("established", "freelancer", "ren")!;
	const gated = scoreCardModel({ ...s, blockers: ["availability"] });
	assertEquals(stripNext(gated), {
		label: "Turn on availability",
		href: "/@ren#availability",
		meta: null,
	});
});

Deno.test("stripNext — in growth, the card's top-ranked action with its points", () => {
	const model = scoreCardModel(simulatedScore("established", "freelancer", "ren")!);
	assert(model.gate === null);
	const next = stripNext(model)!;
	assertEquals(next.label, model.rows[0].title);
	assertEquals(next.href, model.rows[0].href);
	assertEquals(next.meta, model.rows[0].points);
});

Deno.test("stripNext — a composite step offers its first open part, never the whole step", () => {
	const s = simulatedScore("setup", "freelancer", "ren")!;
	const model = scoreCardModel({
		...s,
		checklist: s.checklist.map((i) =>
			i.id !== "setup_profile" ? i : {
				...i,
				earned: 4,
				completed: false,
				parts: i.parts.map((p, n) => ({ ...p, done: n < 2 && p.id !== "photo" })),
			}
		),
	});
	assertEquals(stripNext(model), {
		label: "Add a profile photo",
		href: "/@ren#photo",
		meta: "+2 pts",
	});
});

Deno.test("stripNext — nothing left to do offers no step", () => {
	const model = scoreCardModel(simulatedScore("established", "freelancer", "ren")!);
	assertEquals(stripNext({ ...model, rows: [], gate: null, complete: true }), null);
	const done = model.rows.map((r) => ({ ...r, done: true }));
	assertEquals(stripNext({ ...model, rows: done, gate: null }), null);
});
// #endregion

Deno.test("stripNext — a growth action outranks a first offer left over as extra points", () => {
	const model = scoreCardModel(simulatedScore("emerging", "freelancer", "ren")!);
	assertEquals(model.rows[0].id, "setup_first_product", "the open offer leads the card's list");
	const next = stripNext(model)!;
	assert(next.href !== model.rows[0].href, "the strip offers what still builds the score first");
	assertEquals(next.label, model.rows.find((r) => r.required)!.title);
});
