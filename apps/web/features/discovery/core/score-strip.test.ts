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

Deno.test("scoreStrip — segment A names the phase the owner stands in (Decision #690)", () => {
	const phase = (position: Parameters<typeof simulatedScore>[0]) =>
		scoreStrip(scoreCardModel(simulatedScore(position, "freelancer", "ren")!)).phase;
	assertEquals(
		[phase("account"), phase("gated"), phase("setup"), phase("emerging")],
		["Phase 1", "Phase 2", "Phase 3", "Phase 4"],
	);
});

Deno.test("stripNext — in setup, the active phase's first open step in the journey's order", () => {
	const model = scoreCardModel(simulatedScore("gated", "freelancer", "ren")!);
	// Phase 2 leads with the profile, part by part: the simulation's first open part.
	assertEquals(stripNext(model), { label: "Add skills", href: "/@ren#skills", meta: "+2 pts" });
	const live = scoreCardModel(simulatedScore("setup", "freelancer", "ren")!);
	assertEquals(stripNext(live), {
		label: "Publish a service",
		href: "/catalogue?create=service",
		meta: "+5 pts",
	});
});

Deno.test("stripNext — each page offers the step done there (Decision #690)", () => {
	const model = scoreCardModel(simulatedScore("gated", "freelancer", "ren")!);
	assertEquals(stripNext(model, "settings"), {
		label: "Verify your identity",
		href: "/settings/verification#identity-check",
		meta: "+6 pts",
	});
	assertEquals(stripNext(model, "profile")?.href, "/@ren#skills");
	// With nothing of its own left, a page falls back to the active phase's step.
	const verified = scoreCardModel({
		...simulatedScore("gated", "freelancer", "ren")!,
		checklist: simulatedScore("setup", "freelancer", "ren")!.checklist.map((i) =>
			i.id === "setup_profile" ? simulatedScore("gated", "freelancer", "ren")!.checklist[1] : i
		),
	});
	assertEquals(stripNext(verified, "settings")?.href, "/@ren#skills");
	// In growth, the profile page offers its own growth action first.
	const grown = scoreCardModel(simulatedScore("emerging", "freelancer", "ren")!);
	assert(stripNext(grown, "profile")!.href.startsWith("/@ren#"));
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
