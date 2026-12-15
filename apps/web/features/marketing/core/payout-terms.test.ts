/**
 * payout-terms.test — the public pages' clearing days and withdrawal minimum against the seeds the
 * database reads them from (`00005001_seed_platform_params.sql`, `00005020_seed_standing_levels.sql`).
 */
import { readFileSync } from "node:fs";
import { assert, assertEquals } from "@std/assert";
import {
	CLEARS_IN_DAYS,
	CLEARS_SOONER,
	MIN_WITHDRAWAL_MINOR,
	minWithdrawalWords,
	soonerWords,
} from "./payout-terms.ts";
import { test } from "@projective/testing";

const MIGRATIONS = new URL("../../../../../supabase/migrations/", import.meta.url);
const params = readFileSync(new URL("00005001_seed_platform_params.sql", MIGRATIONS), "utf8");
const standing = readFileSync(new URL("00005020_seed_standing_levels.sql", MIGRATIONS), "utf8");

test("the clearing window is the seeded pending_release_days", () => {
	const seeded = params.match(/'pending_release_days',\s*'(\d+)'/);
	assert(seeded, "the seed names pending_release_days");
	assertEquals(CLEARS_IN_DAYS, Number(seeded[1]));
});

test("the rungs that clear sooner are the seeded ladder's, and the rest clear in the window", () => {
	// (level, code, label, min_score, min_completed_stages, listing_base, proposal_bonus,
	//  discovery_weight_bp, clearing_days, earned_placements, description)
	const rungs = [
		...standing.matchAll(
			/\(\d, 'l\d_\w+',\s*'(\w+)',\s*[\d.]+,\s*\d+,\s*\d+,\s*\d+,\s*\d+,\s*(\d+),/g,
		),
	].map(([, label, days]) => ({ standing: label, days: Number(days) }));
	assertEquals(rungs.length, 5);
	assertEquals(rungs.filter((rung) => rung.days !== CLEARS_IN_DAYS), [...CLEARS_SOONER]);
});

test("the smallest withdrawal is the seeded GBP minimum", () => {
	const seeded = params.match(/'min_withdrawal_minor',\s*'\{[^}]*"GBP": (\d+)/);
	assert(seeded, "the seed names min_withdrawal_minor");
	assertEquals(MIN_WITHDRAWAL_MINOR, Number(seeded[1]));
});

test("the words a sentence needs", () => {
	assertEquals(soonerWords(), "5 days at Trusted, 4 at Expert and 3 at Elite");
	assertEquals(minWithdrawalWords(), "£50");
});
