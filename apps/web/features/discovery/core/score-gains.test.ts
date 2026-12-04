import { assert, assertEquals } from "@std/assert";
import type { DiscoveryScore } from "@projective/types/explore";
import { simulatedScore } from "./score-model.ts";
import { isSnapshot, scoreCelebration, snapshotOf } from "./score-gains.ts";

/**
 * The celebration diff (Decision #687): a composite step celebrates part by part, a single step by
 * its own points, a growth signal by its title; the two milestones take their own words; a fall, no
 * change, or a different subject celebrates nothing.
 */

/** `s` with one profile part marked done, the step and score moved as the SQL would move them. */
function withPart(s: DiscoveryScore, partId: string): DiscoveryScore {
	return {
		...s,
		score: s.score + 2,
		checklist: s.checklist.map((item) =>
			item.id !== "setup_profile" ? item : {
				...item,
				earned: item.earned + 2,
				completed: item.earned + 2 === item.points,
				parts: item.parts.map((p) => (p.id === partId ? { ...p, done: true } : p)),
			}
		),
	};
}

Deno.test("a finished part: +2 pts · its own words, and the new figure", () => {
	const before = simulatedScore("gated", "freelancer", "ren")!;
	const after = withPart(before, "skills");
	const rise = scoreCelebration(snapshotOf(before), after)!;
	assertEquals(rise.gains, [{ id: "setup_profile/skills", points: 2, label: "Skills added" }]);
	assertEquals(rise.summary, "+2 pts · Skills added");
	assertEquals(rise.detail, `Discovery Score ${after.score} / 100`);
	assertEquals(rise.milestone, null);
});

Deno.test("two finished parts at once read as a count", () => {
	const before = simulatedScore("gated", "freelancer", "ren")!;
	const after = withPart(withPart(before, "skills"), "hours");
	const rise = scoreCelebration(snapshotOf(before), after)!;
	assertEquals(rise.gains.length, 2);
	assertEquals(rise.summary, "+4 pts · 2 steps complete");
});

Deno.test("a single-action step celebrates by its own points; a completed one by its name", () => {
	const before = simulatedScore("gated", "freelancer", "ren")!;
	const after: DiscoveryScore = {
		...before,
		score: before.score + 12,
		checklist: before.checklist.map((i) =>
			i.id === "setup_payouts" ? { ...i, earned: 12, completed: true } : i
		),
	};
	const rise = scoreCelebration(snapshotOf(before), after)!;
	assertEquals(rise.gains, [
		{ id: "setup_payouts", points: 12, label: "Identity and payouts verified" },
	]);
	assertEquals(rise.summary, "+12 pts · Identity and payouts verified");
});

Deno.test("crossing setup's 40 is its own toast; reaching the rails outranks it", () => {
	const setup = simulatedScore("setup", "freelancer", "ren")!;
	const emerging = simulatedScore("emerging", "freelancer", "ren")!;
	const grown = scoreCelebration(snapshotOf(setup), { ...emerging, railEligible: false })!;
	assertEquals(grown.milestone, "setup_complete");
	assertEquals(grown.summary, "Setup complete");
	assert(grown.detail.startsWith(`+${emerging.score - setup.score} pts · `));
	const railed = scoreCelebration(snapshotOf(setup), emerging)!;
	assertEquals(railed.milestone, "explore_rails");
	assertEquals(railed.summary, "You're on Explore");
});

Deno.test("nothing to celebrate: no change, a fall, another subject", () => {
	const s = simulatedScore("emerging", "freelancer", "ren")!;
	assertEquals(scoreCelebration(snapshotOf(s), s), null);
	const established = simulatedScore("established", "freelancer", "ren")!;
	assertEquals(scoreCelebration(snapshotOf(established), s), null);
	assertEquals(
		scoreCelebration(snapshotOf(s), simulatedScore("established", "team", "ren")!),
		null,
	);
	assertEquals(
		scoreCelebration(snapshotOf(s), { ...established, handle: "someone-else" }),
		null,
	);
});

Deno.test("a snapshot survives storage; a corrupt one is refused", () => {
	const snap = snapshotOf(simulatedScore("gated", "freelancer", "@ren")!);
	assertEquals(snap.handle, "ren");
	assert(isSnapshot(JSON.parse(JSON.stringify(snap))));
	assertEquals(isSnapshot({ score: 3 }), false);
	assertEquals(isSnapshot(null), false);
});
