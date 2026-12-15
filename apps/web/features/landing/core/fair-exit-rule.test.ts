/**
 * fair-exit-rule.test — the landing's Fair Exit rule against the SSOT (RED L-19, ADC Q15 B): the tiers
 * and the floors are `@projective/types/projects`' own, the contest window is the seeded
 * `fair_exit_contest_hours`, and every landing surface that restates the rule says it in those terms
 * and no others — so the landing can never promise a tier set the doors refuse.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
	FAIR_EXIT_TIERS as SSOT_TIERS,
	FairExitFloorTier as SsotFloorTier,
	FairExitTier as SsotTier,
} from "@projective/types/projects";
import {
	CONTEST_WINDOW_HOURS,
	contestWindowPhrase,
	FAIR_EXIT_FLOOR_TIERS,
	FAIR_EXIT_TIERS,
	isFairExitTier,
	tierList,
	tiersFrom,
} from "./fair-exit-rule.ts";
import {
	FAIR_EXIT_DEMO_FLOOR,
	FAIR_EXIT_TIERS as DEMO_TIERS,
	fairExitPrompt,
	offeredDemoTiers,
	paymentsFrames,
} from "./demos/payments-model.ts";
import { faqEntries } from "./faq.ts";
import { publishedFees } from "@features/marketing/core/fee-schedule.ts";
import { PROTECTION_COPY } from "../components/PaymentProtection.tsx";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

const PARAMS_SQL = new URL(
	"../../../../../supabase/migrations/00005001_seed_platform_params.sql",
	import.meta.url,
);

// #region Parity with the SSOT
test("parity: the tiers are @projective/types/projects' FAIR_EXIT_TIERS, in order", () => {
	assertEquals([...FAIR_EXIT_TIERS], [...SSOT_TIERS]);
	assertEquals([...DEMO_TIERS], [...SSOT_TIERS], "the demo re-exports the same tiers");
	for (let n = -1; n <= 101; n++) {
		assertEquals(isFairExitTier(n), SsotTier.safeParse(n).success, `${n}`);
	}
});

test("parity: the floors are the SSOT's FairExitFloorTier, and the demo's floor is one of them", () => {
	for (let n = -1; n <= 101; n++) {
		assertEquals(
			(FAIR_EXIT_FLOOR_TIERS as readonly number[]).includes(n),
			SsotFloorTier.safeParse(n).success,
			`${n}`,
		);
	}
	assert(SsotFloorTier.safeParse(FAIR_EXIT_DEMO_FLOOR).success);
});

test("parity: the contest window is the seeded fair_exit_contest_hours", async () => {
	const sql = await readFile(PARAMS_SQL, "utf8");
	const seeded = sql.match(/'fair_exit_contest_hours',\s*'(\d+)'::jsonb/);
	assert(seeded, "fair_exit_contest_hours is seeded");
	assertEquals(CONTEST_WINDOW_HOURS, Number(seeded[1]));
	assertEquals(contestWindowPhrase(), `the ${CONTEST_WINDOW_HOURS}-hour contest window`);
});
// #endregion

// #region The rule, as the landing says it
test("a client only raises the floor: the tiers offered over a floor are the ones at or above it", () => {
	assertEquals(tiersFrom(0), [0, 25, 50, 75, 100]);
	assertEquals(tiersFrom(50), [50, 75, 100]);
	assertEquals(tiersFrom(100), [100]);
	assertEquals(offeredDemoTiers(), tiersFrom(FAIR_EXIT_DEMO_FLOOR));
	assertEquals(tierList(), "0%, 25%, 50%, 75% or 100%");
	assertEquals(tierList([50, 75, 100]), "50%, 75% or 100%");
});

/** A tier set other than the SSOT's, written out: the old 25/50/75 pick above all. */
const STALE_TIERS = /\b25%, 50%,? or 75%|\b25, 50 (or|and) 75\b/;

test("no landing surface restates another tier set or a refund 'straight back'", () => {
	const text = [
		...paymentsFrames(publishedFees()).flatMap((frame) => frame.lines),
		...paymentsFrames(null).flatMap((frame) => frame.lines),
		fairExitPrompt(),
		...PROTECTION_COPY.points.map((point) => point.body),
		...faqEntries(publishedFees()).map((entry) => entry.answer),
		...faqEntries(null).map((entry) => entry.answer),
	];
	for (const line of text) {
		assertFalse(STALE_TIERS.test(line), line);
		if (/Fair Exit/.test(line)) assertFalse(/straight (back|away)/.test(line), line);
	}
	const protection = PROTECTION_COPY.points.find((point) => point.title === "A fair way out");
	assert(protection?.body.includes(tierList()), "the section names every tier");
	assert(protection?.body.includes(contestWindowPhrase().replace(/^the /, "")));
	const faq = faqEntries(publishedFees()).find((entry) => entry.id === "fair-exit");
	assert(faq?.answer.includes(tierList()), "the FAQ names every tier");
	assert(faq?.answer.includes(contestWindowPhrase().replace(/^the /, "")));
});
// #endregion
