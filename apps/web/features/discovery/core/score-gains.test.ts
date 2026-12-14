import { assert, assertEquals } from "@std/assert";
import type { DiscoveryScore } from "@projective/types/explore";
import { simulatedScore } from "./score-model.ts";
import { isSnapshot, scoreCelebration, snapshotOf, trustDoneOf } from "./score-gains.ts";
import { test } from "@projective/testing";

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

test("a finished part: +2 pts · its own words, and the new figure", () => {
	const before = simulatedScore("gated", "freelancer", "ren")!;
	const after = withPart(before, "skills");
	const rise = scoreCelebration(snapshotOf(before), after)!;
	assertEquals(rise.gains, [{ id: "setup_profile/skills", points: 2, label: "Skills added" }]);
	assertEquals(rise.summary, "+2 pts · Skills added");
	assertEquals(rise.detail, `Discovery Score ${after.score} / 100`);
	assertEquals(rise.milestone, null);
});

test("two finished parts at once read as a count", () => {
	const before = simulatedScore("gated", "freelancer", "ren")!;
	const after = withPart(withPart(before, "skills"), "hours");
	const rise = scoreCelebration(snapshotOf(before), after)!;
	assertEquals(rise.gains.length, 2);
	assertEquals(rise.summary, "+4 pts · 2 steps complete");
});

test("a single-action step celebrates by its own points; a completed one by its name", () => {
	const before = simulatedScore("gated", "freelancer", "ren")!;
	const after: DiscoveryScore = {
		...before,
		score: before.score + 6,
		checklist: before.checklist.map((i) =>
			i.id === "setup_identity" ? { ...i, earned: 6, completed: true } : i
		),
	};
	const rise = scoreCelebration(snapshotOf(before), after)!;
	assertEquals(rise.gains, [{ id: "setup_identity", points: 6, label: "Identity verified" }]);
	assertEquals(rise.summary, "+6 pts · Identity verified");
	assertEquals(rise.trustComplete, false, "the profile and the payout account are still open");
});

/** `s` with every Profile & trust step finished but the given one, as the SQL would score it. */
function trustAllBut(s: DiscoveryScore, open: string | null): DiscoveryScore {
	const checklist = s.checklist.map((item) => {
		if (item.stage !== "trust" || item.id === open) return item;
		return {
			...item,
			earned: item.points,
			completed: true,
			parts: item.parts.map((p) => ({ ...p, done: true })),
		};
	});
	const setup = checklist.reduce((sum, i) => sum + i.earned, 0);
	return { ...s, checklist, setupPoints: setup, score: setup };
}

test("the reading that finishes Profile & trust is the Phase 2 moment (Decision #690)", () => {
	const gated = simulatedScore("gated", "freelancer", "ren")!;
	const almost = trustAllBut(gated, "setup_payout");
	const done = trustAllBut(gated, null);
	const rise = scoreCelebration(snapshotOf(almost), done)!;
	assertEquals(rise.trustComplete, true);
	assertEquals(rise.milestone, "trust_complete");
	assertEquals(rise.summary, "Phase 2 complete");
	assert(rise.detail.startsWith("+6 pts · Phase 3 is unlocked"));
	// Only once: the next reading starts from a finished Profile & trust.
	assertEquals(scoreCelebration(snapshotOf(done), done), null);
	// A team has no profile visibility to choose: no Phase 2 moment.
	const team = simulatedScore("gated", "team", "studio")!;
	const teamDone = trustAllBut(team, null);
	assertEquals(scoreCelebration(snapshotOf(team), teamDone)?.trustComplete ?? false, false);
});

test("a baseline kept before the split reads Phase 2 from the old 12-point step", () => {
	const gated = simulatedScore("gated", "freelancer", "ren")!;
	const done = trustAllBut(gated, null);
	const legacy = (payouts: number) => {
		const snap = snapshotOf(gated);
		const steps: Record<string, number> = {
			...snap.steps,
			setup_payouts: payouts,
			setup_profile: 10,
		};
		delete steps.setup_identity;
		delete steps.setup_payout;
		const { trustDone: _gone, ...rest } = snap;
		return { ...rest, steps };
	};
	assertEquals(trustDoneOf(legacy(0)), false);
	assertEquals(trustDoneOf(legacy(12)), true);
	assertEquals(scoreCelebration(legacy(6), done)!.trustComplete, true);
	assertEquals(scoreCelebration(legacy(12), done)?.trustComplete ?? false, false);
	const { trustDone: _x, ...unknown } = snapshotOf(gated);
	assertEquals(trustDoneOf({ ...unknown, steps: {} }), null, "never celebrated on a guess");
});

test("crossing setup's 40 is its own toast; reaching the rails outranks it", () => {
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

test("nothing to celebrate: no change, a fall, another subject", () => {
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

test("a snapshot survives storage; a corrupt one is refused", () => {
	const snap = snapshotOf(simulatedScore("gated", "freelancer", "@ren")!);
	assertEquals(snap.handle, "ren");
	assert(isSnapshot(JSON.parse(JSON.stringify(snap))));
	assertEquals(isSnapshot({ score: 3 }), false);
	assertEquals(isSnapshot(null), false);
});
