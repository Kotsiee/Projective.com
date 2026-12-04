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
	FACTOR_TITLES,
	FREELANCER_PROFILE_PART_COPY,
	FREELANCER_STEP_COPY,
	pointsLabel,
	scoreBar,
	scoreCardModel,
	scoreGate,
	signalCopy,
	simulatedScore,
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

Deno.test("scoreBar — setup fills first; growth only past 40", () => {
	assertEquals(scoreBar(0), { setup: 0, growth: 0 });
	assertEquals(scoreBar(17), { setup: 43, growth: 0 });
	assertEquals(scoreBar(40), { setup: 100, growth: 0 });
	assertEquals(scoreBar(70), { setup: 100, growth: 50 });
	assertEquals(scoreBar(100), { setup: 100, growth: 100 });
});
// #endregion

// #region The card's model
Deno.test("simulatedScore — every position parses and lands in the phase and tier it names", () => {
	const expected = {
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

Deno.test("setup: the four steps as rows; the gate step carries its control and unlocks Explore", () => {
	const s = simulatedScore("gated", "freelancer", "ren")!;
	const model = scoreCardModel(s);
	assertEquals(model.phase, "setup");
	assertEquals(model.figure, `${s.score} / 100`);
	assertEquals(model.tierName, "Foundation");
	assertEquals(model.rows.length, 4);
	const payouts = model.rows.find((r) => r.id === "setup_payouts")!;
	assertEquals(payouts.points, "+12 pts");
	assertEquals(payouts.unlocks, "Unlocks Explore");
	assertEquals(payouts.action, {
		label: "Verify identity",
		href: "/settings/verification#identity-check",
	});
	assertEquals(model.rows.filter((r) => r.action).length, 1, "one control on the list");
	assertEquals(model.gate, null, "identity and payout are the step, not a gate line");
});

Deno.test("checklistRow — a done step has no control and no unlock", () => {
	const s = simulatedScore("emerging", "freelancer", "ren")!;
	for (const item of s.checklist) {
		const row = checklistRow(item);
		assert(row.done);
		assertEquals([row.action, row.unlocks], [null, null]);
	}
});

Deno.test("growth: at most three actions, all actionable, with the factor breakdown", () => {
	const s = simulatedScore("established", "freelancer", "ren")!;
	const model = scoreCardModel(s);
	assertEquals(model.phase, "growth");
	assert(model.rows.length > 0 && model.rows.length <= 3);
	assert(model.rows.every((r) => r.href.startsWith("/") && !r.done));
	assertEquals(model.factors.map((f) => f.id), ["catalog", "ratings", "standing", "search"]);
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
	assertEquals(row.parts[3].href, "/@ren#skills");
	assertEquals(row.parts[4].href, "/@ren#availability");
	const account = checklistRow(s.checklist.find((i) => i.id === "setup_account")!);
	assertEquals([account.parts, account.partsDone], [[], null]);
	assert(DiscoveryScoreSchema.safeParse(s).success, "the simulation parses as the door answers");
});

Deno.test("unlockLine — setup names both thresholds, growth the points left, none on the rails", () => {
	const gated = simulatedScore("gated", "freelancer", "ren")!;
	assert(unlockLine(gated)!.startsWith("Finish setup at 40"));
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
