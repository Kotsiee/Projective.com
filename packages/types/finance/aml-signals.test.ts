import { assertEquals, assertExists, assertStringIncludes } from "@std/assert";
import { MFA_RESET_HOLD_HOURS } from "../auth/mfa.ts";
import { AmlHoldFactsSchema, safetyHoldSentence, SafetyHoldTrigger } from "./aml-signals.ts";
import { test } from "@projective/testing";
import { readFileSync } from "node:fs";

test("safetyHoldSentence: the hold's end in plain words, in UTC, naming no trigger", () => {
	const sentence = safetyHoldSentence("2026-11-26T14:05:31.123+00:00");
	assertEquals(
		sentence,
		"For your security, withdrawals from this account are paused until 26 November 2026 at 14:05 UTC. Your money stays in your wallet, and you can withdraw it after then.",
	);
	assertStringIncludes(safetyHoldSentence("2026-12-31T23:59:00Z"), "31 December 2026 at 23:59 UTC");
});

test("MFA_RESET_HOLD_HOURS is the seeded security.platform_params.mfa_reset_hold_hours", () => {
	const sql = readFileSync(
		new URL("../../../supabase/migrations/00005001_seed_platform_params.sql", import.meta.url),
		"utf8",
	);
	const seeded = sql.match(/\('mfa_reset_hold_hours',\s*'(\d+)'::jsonb/);
	assertExists(seeded, "mfa_reset_hold_hours is no longer seeded in 00005001");
	assertEquals(MFA_RESET_HOLD_HOURS, Number(seeded[1]));
});

test("a safety_hold signal may name the two-step reset hold, which is no listed trigger", () => {
	const facts = AmlHoldFactsSchema.parse({
		heldUntil: "2026-12-14T03:00:00.123+00:00",
		triggers: ["mfa_reset", "sign_in_change"],
	});
	assertEquals(facts.triggers, ["mfa_reset", "sign_in_change"]);
	assertEquals(SafetyHoldTrigger.safeParse("mfa_reset").success, false);
});
