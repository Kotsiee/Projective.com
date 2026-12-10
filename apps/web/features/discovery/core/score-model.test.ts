/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import {
	DiscoveryScoreSchema,
	type DiscoverySubjectType,
	FREELANCER_SETUP_STEPS,
	TEAM_SETUP_STEPS,
} from "@projective/types/explore";
import {
	checklistRow,
	CHOICE_LABEL,
	COMPLETED_LABEL,
	EXTRA_LABEL,
	FACTOR_TITLES,
	FREELANCER_PROFILE_PART_COPY,
	FREELANCER_STEP_COPY,
	journeySteps,
	pointsLabel,
	scoreBar,
	scoreCardModel,
	scoreGate,
	setupSections,
	signalCopy,
	simulatedScore,
	TEAM_PROFILE_PART_COPY,
	TEAM_STEP_COPY,
	unlockLine,
	weekDeltaLabel,
} from "./score-model.ts";

/**
 * The Discovery Score card's model (Decision #675): the figures, the two-segment bar, the rows with
 * their points, the gate line only for what no step carries, the growth actions, and a dev
 * simulation that speaks the SQL's own titles and lands in the tier it names.
 */

// #region Copy pinned to the SQL
const SQL = Deno.readTextFileSync(
	new URL("../../../../../supabase/migrations/00001400_functions_search.sql", import.meta.url),
).replace(/\r\n/g, "\n");

function fnBody(fn: string): string {
	const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION search.${fn}(`);
	return SQL.slice(start, SQL.indexOf("\n$$;", start));
}

const unquote = (s: string) => s.replaceAll("''", "'");

function sqlStepTitles(fn: string): Record<string, string> {
	return Object.fromEntries(
		[...fnBody(fn).matchAll(/fn_discovery_step\('([a-z_]+)', '((?:[^']|'')+)'/g)]
			.map((m) => [m[1], unquote(m[2])]),
	);
}

function sqlSignalTitles(...fns: string[]): Record<string, string> {
	return Object.fromEntries(
		fns.flatMap((fn) =>
			[...fnBody(fn).matchAll(/fn_discovery_signal\('([a-z_]+)', '((?:[^']|'')+)'/g)]
				.map((m) => [m[1], unquote(m[2])])
		),
	);
}

const SHARED_FACTORS = [
	"fn_discovery_catalog_factor",
	"fn_discovery_ratings_factor",
	"fn_discovery_standing_factor",
];

Deno.test("the simulation's step titles are the SQL's, step for step", () => {
	const titles = (copy: typeof FREELANCER_STEP_COPY) =>
		Object.fromEntries(Object.entries(copy).map(([id, c]) => [id, c.title]));
	assertEquals(
		titles(FREELANCER_STEP_COPY),
		sqlStepTitles("fn_compute_freelancer_discovery_score"),
	);
	assertEquals(titles(TEAM_STEP_COPY), sqlStepTitles("fn_compute_team_discovery_score"));
});

Deno.test("the simulation's subtitles are strings the SQL emits", () => {
	for (const copy of [FREELANCER_STEP_COPY, TEAM_STEP_COPY]) {
		for (const [id, c] of Object.entries(copy)) {
			for (const branch of [c.open, c.done, c.partial]) {
				if (!branch) continue;
				const literal = branch.subtitle.startsWith("Still to add: ")
					? "Still to add: "
					: branch.subtitle.replaceAll("'", "''");
				assert(SQL.includes(`'${literal}`), `${id}: "${branch.subtitle}" is in 00001400`);
			}
		}
	}
});

Deno.test("the simulation's signal and factor titles are the SQL's", () => {
	const pick = (subject: DiscoverySubjectType) =>
		Object.fromEntries(
			Object.entries(signalCopy(subject, "/x")).map(([id, s]) => [id, s.title]),
		);
	assertEquals(
		pick("freelancer"),
		sqlSignalTitles(...SHARED_FACTORS, "fn_compute_freelancer_discovery_score"),
	);
	assertEquals(pick("team"), sqlSignalTitles(...SHARED_FACTORS, "fn_compute_team_discovery_score"));
	for (const [id, title] of Object.entries(FACTOR_TITLES)) {
		assert(SQL.includes(`fn_discovery_factor('${id}', '${title}'`), `factor ${id}`);
	}
});
// #endregion

// #region Figures
Deno.test("pointsLabel — what is still open on a step, the whole step once done", () => {
	assertEquals(pointsLabel(12, 0, false), "+12 pts");
	assertEquals(pointsLabel(10, 6, false), "+4 pts");
	assertEquals(pointsLabel(5, 5, true), "+5 pts");
	assertEquals(pointsLabel(3, 2, false), "+1 pt", "one point is singular");
});

Deno.test("weekDeltaLabel — signed, and absent without history", () => {
	assertEquals(weekDeltaLabel(null), null);
	assertEquals(weekDeltaLabel(0), "No change this week");
	assertEquals(weekDeltaLabel(3), "+3 pts this week");
	assertEquals(weekDeltaLabel(-2), "−2 pts this week");
	assertEquals(weekDeltaLabel(1), "+1 pt this week");
	assertEquals(weekDeltaLabel(-1), "−1 pt this week");
});

Deno.test("scoreBar — each phase from its own points; growth only once setup is finished", () => {
	const bar = (phase: "setup" | "growth", setupPoints: number, growthPoints: number) =>
		scoreBar({ phase, setupPoints, growthPoints });
	assertEquals(bar("setup", 0, 0), { setup: 0, growth: 0 });
	assertEquals(bar("setup", 17, 5), { setup: 43, growth: 0 }, "growth is not drawn during setup");
	assertEquals(bar("growth", 40, 0), { setup: 100, growth: 0 });
	assertEquals(bar("growth", 40, 30), { setup: 100, growth: 50 });
	assertEquals(bar("growth", 40, 60), { setup: 100, growth: 100 });
	// Setup finished on one first offer (Decision #689): the setup segment is not full.
	assertEquals(bar("growth", 32, 18), { setup: 80, growth: 30 });
});
// #endregion

// #region The card's model
Deno.test("simulatedScore — every position parses and lands in the phase and tier it names", () => {
	const expected = {
		account: ["setup", "foundation"],
		gated: ["setup", "foundation"],
		setup: ["setup", "foundation"],
		emerging: ["growth", "emerging"],
		established: ["growth", "established"],
		top_tier: ["growth", "top_tier"],
	} as const;
	for (const subject of ["freelancer", "team"] as const) {
		assertEquals(simulatedScore("auto", subject, "ren"), null);
		for (const [position, [phase, tier]] of Object.entries(expected)) {
			const s = simulatedScore(position as keyof typeof expected, subject, "@ren");
			assert(s, position);
			DiscoveryScoreSchema.parse(s);
			assertEquals([s.phase, s.tier], [phase, tier], `${subject} ${position}: ${s.score}`);
			assertEquals(s.handle, "ren");
			const steps = subject === "team" ? TEAM_SETUP_STEPS : FREELANCER_SETUP_STEPS;
			assertEquals(s.checklist.map((i) => i.id), steps.map((w) => w.id));
		}
	}
});

Deno.test("Phase 2: its steps as rows; identity and payout each unlock Explore, no second control", () => {
	const s = simulatedScore("gated", "freelancer", "ren")!;
	const model = scoreCardModel(s);
	assertEquals(model.phase, "setup");
	assertEquals(model.figure, `${s.score} / 100`);
	assertEquals(model.tierName, "Foundation");
	assertEquals(
		model.rows.map((r) => [r.id, r.stage]),
		[
			["setup_account", "account"],
			["setup_profile", "trust"],
			["setup_identity", "trust"],
			["setup_payout", "trust"],
		],
		"Go live stays out of sight until Profile & trust is complete (Decision #690)",
	);
	const identity = model.rows.find((r) => r.id === "setup_identity")!;
	assertEquals([identity.title, identity.points, identity.unlocks], [
		"Verify your identity",
		"+6 pts",
		"Unlocks Explore",
	]);
	assertEquals(
		identity.href,
		"/settings/verification#identity-check",
		"the row is the way forward",
	);
	const payout = model.rows.find((r) => r.id === "setup_payout")!;
	assertEquals([payout.title, payout.href], [
		"Add a payout account",
		"/settings/verification#payouts",
	]);
	assert(!("action" in identity), "no nested control (Decision #689)");
	assertEquals(model.gate, null, "identity and payout are steps, not a gate line");
	assertEquals(model.current, { id: "trust", phase: "Phase 2", label: "Profile & trust" });
	assertEquals(model.activeRows.map((r) => r.id), [
		"setup_profile",
		"setup_identity",
		"setup_payout",
	]);
	assertEquals(model.activeNote, "0 of 3 done");
});

Deno.test("setup sections — open steps first, completed last; the offers once Phase 3 opens", () => {
	const model = scoreCardModel(simulatedScore("gated", "freelancer", "ren")!);
	assertEquals(
		model.sections.map((sec) => [sec.id, sec.label, sec.rows.map((r) => r.id)]),
		[
			["open", null, ["setup_profile", "setup_identity", "setup_payout"]],
			["done", COMPLETED_LABEL, ["setup_account"]],
		],
	);
	const live = scoreCardModel(simulatedScore("setup", "freelancer", "ren")!);
	assertEquals(
		live.sections.map((sec) => [sec.id, sec.label, sec.rows.map((r) => r.id)]),
		[
			["choice", CHOICE_LABEL, [
				"setup_first_service",
				"setup_first_product",
				"setup_first_proposal",
			]],
			["done", COMPLETED_LABEL, [
				"setup_account",
				"setup_profile",
				"setup_identity",
				"setup_payout",
			]],
		],
	);
	assertEquals(
		live.rows.filter((r) => r.group === "first_offer").map((r) => r.points),
		["+5 pts", "+4 pts", "+4 pts"],
		"service · product · proposal each earn their own points",
	);
	assertEquals(live.activeRows.map((r) => r.id), [
		"setup_first_service",
		"setup_first_product",
		"setup_first_proposal",
	]);
	// A team's checklist has no alternatives: no choice run, and its offer waits for Phase 2.
	const team = scoreCardModel(simulatedScore("gated", "team", "studio")!);
	assert(team.sections.every((sec) => sec.id !== "choice"));
	assert(team.rows.every((r) => r.id !== "setup_first_offer"));
});

Deno.test("a Phase 3 step done early stays hidden, but still counts", () => {
	const s = simulatedScore("gated", "freelancer", "ren")!;
	const early = {
		...s,
		score: s.score + 5,
		setupPoints: s.setupPoints + 5,
		checklist: s.checklist.map((i) =>
			i.id === "setup_first_service" ? { ...i, earned: 5, completed: true } : i
		),
	};
	const model = scoreCardModel(early);
	assert(model.rows.every((r) => r.id !== "setup_first_service"), "hidden, done or not");
	assertEquals(model.score, s.score + 5);
});

Deno.test("setupSections — an alternative left over once its set is done is extra points", () => {
	const s = simulatedScore("setup", "freelancer", "ren")!;
	const checklist = s.checklist.map((item) =>
		item.id === "setup_first_service" ? { ...item, earned: 5, completed: true } : item
	);
	// Setup is not finished here only because the payout is reopened — the offer set itself is done.
	const reopened = checklist.map((item) =>
		item.id === "setup_payout" ? { ...item, earned: 0, completed: false } : item
	);
	const sections = setupSections(reopened.map((item) => checklistRow(item, reopened)));
	assertEquals(sections.map((sec) => [sec.id, sec.label, sec.rows.map((r) => r.id)]), [
		["open", null, ["setup_payout"]],
		["extra", EXTRA_LABEL, ["setup_first_product", "setup_first_proposal"]],
		["done", COMPLETED_LABEL, [
			"setup_account",
			"setup_profile",
			"setup_identity",
			"setup_first_service",
		]],
	]);
});

Deno.test("journeySteps — each phase's state and note, in order (Decision #690)", () => {
	const states = (position: Parameters<typeof simulatedScore>[0], subject: DiscoverySubjectType) =>
		journeySteps(simulatedScore(position, subject, "ren")!).map((p) => [p.phase, p.state, p.note]);
	assertEquals(states("account", "freelancer"), [
		["Phase 1", "current", "0 of 1 done"],
		["Phase 2", "open", "0 of 3 done"],
		["Phase 3", "locked", "Opens after Phase 2"],
		["Phase 4", "locked", "Opens after Phase 3"],
	]);
	assertEquals(states("gated", "freelancer"), [
		["Phase 1", "done", "Complete"],
		["Phase 2", "current", "0 of 3 done"],
		["Phase 3", "locked", "Opens after Phase 2"],
		["Phase 4", "locked", "Opens after Phase 3"],
	]);
	assertEquals(states("setup", "freelancer"), [
		["Phase 1", "done", "Complete"],
		["Phase 2", "done", "Complete"],
		["Phase 3", "current", "Any one takes you live"],
		["Phase 4", "locked", "Opens after Phase 3"],
	]);
	const emerging = simulatedScore("emerging", "freelancer", "ren")!;
	assertEquals(states("emerging", "freelancer").map((p) => p[1]), [
		"done",
		"done",
		"done",
		"current",
	]);
	assertEquals(journeySteps(emerging)[3].note, `${emerging.growthPoints} / 60 pts`);
	// A team has no Account step: its journey starts at Phase 2.
	assertEquals(states("gated", "team").map((p) => p[0]), ["Phase 2", "Phase 3", "Phase 4"]);
});

Deno.test("helpHref — the footer link opens the help page at the subject's own section (#716)", () => {
	assertEquals(
		scoreCardModel(simulatedScore("gated", "freelancer", "ren")!).helpHref,
		"/help/discovery-score",
	);
	assertEquals(
		scoreCardModel(simulatedScore("gated", "team", "studio")!).helpHref,
		"/help/discovery-score#teams",
	);
});

Deno.test("every row and part wears its step's glyph, never the plain ring (#716)", () => {
	for (const subject of ["freelancer", "team"] as const) {
		for (
			const position of [
				"account",
				"gated",
				"setup",
				"emerging",
				"established",
				"top_tier",
			] as const
		) {
			const s = simulatedScore(position, subject, "ren");
			if (!s) continue;
			const model = scoreCardModel(s);
			for (const row of [...model.rows, ...model.sections.flatMap((x) => x.rows)]) {
				assert(row.icon !== "circle", `${subject} ${position}: ${row.id} has no glyph`);
				for (const part of row.parts) {
					assert(part.icon !== "circle", `${subject} ${position}: ${part.id} has no glyph`);
				}
			}
		}
	}
	const s = simulatedScore("gated", "freelancer", "ren")!;
	const profile = scoreCardModel(s).rows.find((r) => r.id === "setup_profile")!;
	assertEquals(profile.parts.map((p) => p.icon), [
		"image",
		"font-type",
		"document",
		"tag",
		"clock",
	]);
});

Deno.test("checklistRow — a done step unlocks nothing and is no longer required", () => {
	const s = simulatedScore("established", "freelancer", "ren")!;
	for (const item of s.checklist) {
		const row = checklistRow(item, s.checklist);
		assert(row.done);
		assertEquals([row.unlocks, row.required], [null, false]);
	}
});

Deno.test("any one first offer finishes setup; the rest stay open as extra points", () => {
	const s = simulatedScore("emerging", "freelancer", "ren")!;
	assertEquals(s.phase, "growth");
	assertEquals(s.setupPoints, 36, "service and proposal in, product open");
	assertEquals(s.score, 52);
	const model = scoreCardModel(s);
	assertEquals(model.sections, [], "growth draws no setup runs");
	const product = model.rows[0];
	assertEquals([product.id, product.done, product.required, product.points], [
		"setup_first_product",
		false,
		false,
		"+4 pts",
	]);
	assertEquals(model.bar, { setup: 90, growth: 27 });
	assertEquals(model.complete, false);
});

Deno.test("growth: at most three actions, all actionable", () => {
	const s = simulatedScore("established", "freelancer", "ren")!;
	const model = scoreCardModel(s);
	assertEquals(model.phase, "growth");
	assert(model.rows.length > 0 && model.rows.length <= 3);
	assert(model.rows.every((r) => r.href.startsWith("/") && !r.done));
	assertEquals(model.delta, "+2 pts this week");
	assertEquals(model.rail, "Shown in Explore");
	assertEquals(model.complete, false);
});

Deno.test("scoreGate — only the conditions no step carries, a freelancer's only", () => {
	const s = simulatedScore("established", "freelancer", "ren")!;
	assertEquals(scoreGate({ ...s, blockers: ["identity"] }), null);
	const off = scoreGate({ ...s, blockers: ["availability", "visibility"] });
	assertEquals(off?.cta, { label: "Turn on availability", href: "/@ren#availability" });
	assert(off?.text.endsWith("turn your availability back on and make your profile public."));
	const team = simulatedScore("established", "team", "studio")!;
	assertEquals(scoreGate({ ...team, blockers: ["visibility", "members"] }), null);
});
// #endregion

// #region Atomic parts (Decision #687)
Deno.test("the simulation's part titles are the SQL's, part for part", () => {
	const sql = Object.fromEntries(
		[
			...fnBody("fn_compute_freelancer_discovery_score").matchAll(
				/fn_discovery_part\('([a-z_]+)', '((?:[^']|'')+)'/g,
			),
		].map((m) => [m[1], unquote(m[2])]),
	);
	const sim = Object.fromEntries(
		Object.entries(FREELANCER_PROFILE_PART_COPY).map(([id, c]) => [id, c.title]),
	);
	assertEquals(sim, sql);
});

Deno.test("a team's simulated profile parts are the SQL's, opening the console Profile (Decision #719)", () => {
	const sql = Object.fromEntries(
		[
			...fnBody("fn_compute_team_discovery_score").matchAll(
				/fn_discovery_part\('([a-z_]+)', '((?:[^']|'')+)'/g,
			),
		].map((m) => [m[1], unquote(m[2])]),
	);
	assertEquals(
		Object.fromEntries(Object.entries(TEAM_PROFILE_PART_COPY).map(([id, c]) => [id, c.title])),
		sql,
	);
	const team = simulatedScore("gated", "team", "studio")!;
	const profile = team.checklist.find((i) => i.id === "setup_team_profile")!;
	assertEquals(
		profile.parts.map((p) => [p.id, p.done, p.href]),
		[
			["photo", true, "/teams/studio/profile#photo"],
			["headline", true, "/teams/studio/profile#headline"],
			["bio", false, "/teams/studio/profile#story"],
			["showcase", false, "/teams/studio/profile#showcase"],
		],
	);
});

Deno.test("parts: the profile step is a group of five 2-point rows, earned in the SQL's order", () => {
	const s = simulatedScore("gated", "freelancer", "ren")!;
	const row = checklistRow(s.checklist.find((i) => i.id === "setup_profile")!);
	assertEquals(row.parts.map((p) => [p.id, p.done, p.points]), [
		["photo", true, "+2 pts"],
		["headline", true, "+2 pts"],
		["bio", true, "+2 pts"],
		["skills", false, "+2 pts"],
		["hours", false, "+2 pts"],
	]);
	assertEquals(row.partsDone, "3 of 5");
	assertEquals(row.parts[1].href, "/@ren#headline", "the headline opens its own block");
	assertEquals(row.parts[2].href, "/@ren#story", "and the story its own (Decision #689)");
	assertEquals(row.parts[3].href, "/@ren#skills");
	assertEquals(row.parts[4].href, "/@ren#availability");
	const account = checklistRow(s.checklist.find((i) => i.id === "setup_account")!);
	assertEquals([account.parts, account.partsDone], [[], null]);
	assert(DiscoveryScoreSchema.safeParse(s).success, "the simulation parses as the door answers");
});

Deno.test("unlockLine — setup names both thresholds, growth the points left, none on the rails", () => {
	const gated = simulatedScore("gated", "freelancer", "ren")!;
	assert(unlockLine(gated)!.startsWith("Finish setup to start Phase 4's growth points."));
	assert(unlockLine(gated)!.includes("open at 50 once your identity and payouts are verified"));
	const team = simulatedScore("gated", "team", "studio")!;
	assert(unlockLine(team)!.endsWith("once two verified members are seated."));
	const emerging = simulatedScore("emerging", "freelancer", "ren")!;
	assertEquals(
		unlockLine({ ...emerging, score: 46, railEligible: false }),
		"Explore's discovery rails open at 50: 4 pts to go.",
	);
	assertEquals(unlockLine(simulatedScore("established", "freelancer", "ren")!), null);
});
// #endregion
