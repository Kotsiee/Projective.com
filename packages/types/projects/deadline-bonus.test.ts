/**
 * The deadline bonus dial (Decision #337, ruling M7 (A); Decision #341, ruling E1 Q15; FBP DB13):
 * {@link DEADLINE_BONUS_BP} is the seeded `security.platform_params.deadline_bonus_bp`, so a surface
 * never states an uplift the hold does not take, and {@link deadlineBonusMinor} floors exactly as
 * `projects.fn_deadline_bonus_minor` does, so a bought One-Off's basket line charges what its holds
 * debit (FBP DB13b).
 */
import { assertEquals, assertExists } from "@std/assert";
import {
	DEADLINE_BONUS_BP,
	DEADLINE_BONUS_FUNDED,
	DEADLINE_BONUS_RATE,
	deadlineBonusMinor,
} from "./create.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

const SEED = new URL(
	"../../../supabase/migrations/00005001_seed_platform_params.sql",
	import.meta.url,
);

test("DEADLINE_BONUS_BP is the seeded deadline_bonus_bp, and the rate is its fraction", () => {
	const seeded = readFileSync(SEED, "utf8").match(/\('deadline_bonus_bp',\s*'(\d+)'::jsonb/);
	assertExists(seeded, "deadline_bonus_bp is no longer seeded in 00005001");
	assertEquals(DEADLINE_BONUS_BP, Number(seeded[1]));
	assertEquals(DEADLINE_BONUS_RATE, DEADLINE_BONUS_BP / 10_000);
});

test("deadlineBonusMinor floors as the SQL does, and is 0 on nothing", () => {
	assertEquals(deadlineBonusMinor(40_000), 4_000);
	assertEquals(deadlineBonusMinor(12_345), 1_234);
	assertEquals(deadlineBonusMinor(9), 0);
	assertEquals(deadlineBonusMinor(0), 0);
	assertEquals(deadlineBonusMinor(-500), 0);
	assertEquals(deadlineBonusMinor(Number.NaN), 0);
});

test("a deadline bonus is held with its escrow", () => {
	assertEquals(DEADLINE_BONUS_FUNDED, true);
});
