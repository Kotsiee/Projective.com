import { assert, assertEquals } from "@std/assert";
import { scoreCardModel, simulatedScore } from "./score-model.ts";
import { scoreStrip, stripNext } from "./score-strip.ts";

// #region The strip (Decision #677)
Deno.test("scoreStrip — the ring is the score's share of 1000, the facts are tier then the week", () => {
	const s = simulatedScore("established", "freelancer", "ren")!;
	const strip = scoreStrip(scoreCardModel(s));
	assertEquals(strip.percent, Math.round(s.score / 10));
	assertEquals(strip.figure, `${s.score} / 1000`);
	assertEquals(strip.meta, ["Established", "+12 pts this week"]);
});

Deno.test("stripNext — in setup, the step that unlocks Explore comes first, linked to its control", () => {
	const model = scoreCardModel(simulatedScore("gated", "freelancer", "ren")!);
	assertEquals(stripNext(model), {
		label: model.rows.find((r) => r.id === "setup_payouts")!.title,
		href: "/settings/verification#identity-check",
		meta: "+120 pts",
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

Deno.test("stripNext — nothing left to do offers no step", () => {
	const model = scoreCardModel(simulatedScore("established", "freelancer", "ren")!);
	assertEquals(stripNext({ ...model, rows: [], gate: null, complete: true }), null);
	const done = model.rows.map((r) => ({ ...r, done: true }));
	assertEquals(stripNext({ ...model, rows: done, gate: null }), null);
});
// #endregion
