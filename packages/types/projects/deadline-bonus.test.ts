/**
 * The deadline bonus dial (Decision #337, ruling M7 (A); Decision #341, ruling E1 Q15; FBP DB13):
 * {@link DEADLINE_BONUS_RATE} is the seeded `security.platform_params.deadline_bonus_bp` as a
 * fraction, so a surface never states an uplift the hold does not take.
 */
import { assertEquals, assertExists } from "@std/assert";
import { DEADLINE_BONUS_FUNDED, DEADLINE_BONUS_RATE } from "./create.ts";

const SEED = new URL(
	"../../../supabase/migrations/00005001_seed_platform_params.sql",
	import.meta.url,
);

Deno.test("DEADLINE_BONUS_RATE is the seeded deadline_bonus_bp", () => {
	const seeded = Deno.readTextFileSync(SEED).match(/\('deadline_bonus_bp',\s*'(\d+)'::jsonb/);
	assertExists(seeded, "deadline_bonus_bp is no longer seeded in 00005001");
	assertEquals(DEADLINE_BONUS_RATE, Number(seeded[1]) / 10_000);
});

Deno.test("a deadline bonus is held with its escrow", () => {
	assertEquals(DEADLINE_BONUS_FUNDED, true);
});
