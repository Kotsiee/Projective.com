import { assertEquals, assertStrictEquals } from "@std/assert";
import type { SettingsSectionDataOf } from "@projective/types/settings";
import { simulatedAccountData, simulatedErasureCheck } from "./account-simulation.ts";
import { test } from "@projective/testing";

const NOW = new Date(Date.UTC(2026, 9, 8));

const REAL: SettingsSectionDataOf<"account"> = {
	section: "account",
	identity: { firstName: "Juno", lastName: "Reyes", username: "juno", dob: "1994-05-02" },
	emails: [],
	handlePolicy: {
		handle: "juno",
		remaining: 2,
		windowEndsAt: null,
		lockedUntil: null,
		lastChangedAt: null,
		totalChanges: 0,
	},
	lifecycle: null,
	connected: null,
	dataExport: null,
};

test("account simulation — auto passes the real reads through untouched", () => {
	assertStrictEquals(simulatedAccountData("auto", REAL, NOW), REAL);
});

test("account simulation — the handle positions substitute the policy only", () => {
	const window = simulatedAccountData("handle-window", REAL, NOW);
	assertEquals(window.handlePolicy?.remaining, 1);
	assertEquals(window.handlePolicy?.windowEndsAt, "2026-10-10T00:00:00.000Z");
	const locked = simulatedAccountData("handle-locked", REAL, NOW);
	assertEquals(locked.handlePolicy?.remaining, 0);
	assertEquals(locked.handlePolicy?.handle, "juno");
	assertStrictEquals(locked.lifecycle, null);
});

test("account simulation — the removal positions schedule against a set-up seller", () => {
	const removal = simulatedAccountData("removal-scheduled", REAL, NOW);
	assertEquals(removal.lifecycle?.isFreelancer, false);
	assertEquals(removal.lifecycle?.freelancerRemoval?.scheduledFor, "2027-01-01T00:00:00.000Z");
	assertEquals(removal.lifecycle?.freelancerRemoval?.explicit, false);
	const deletion = simulatedAccountData("deletion-scheduled", REAL, NOW);
	assertEquals(deletion.lifecycle?.accountDeletion?.scope, "account");
	assertEquals(deletion.lifecycle?.accountDeletion?.scheduledFor, "2026-11-02T00:00:00.000Z");
});

test("account simulation — an explicit freelancer erasure runs inside the erasure window (ERA2)", () => {
	const erasure = simulatedAccountData("erasure-scheduled", REAL, NOW);
	assertEquals(erasure.lifecycle?.isFreelancer, false);
	assertEquals(erasure.lifecycle?.freelancerRemoval?.explicit, true);
	assertEquals(erasure.lifecycle?.freelancerRemoval?.scheduledFor, "2026-11-02T00:00:00.000Z");
	assertEquals(erasure.lifecycle?.windows, { freelancerProfileDays: 90, erasureDays: 30 });
});

test("account simulation — the erasureCheck axis substitutes only the question (Decision #743)", () => {
	assertStrictEquals(simulatedErasureCheck("auto", REAL), REAL);
	const google = simulatedErasureCheck("google", REAL);
	assertEquals(google.lifecycle?.erasureCheck, "google");
	assertEquals(google.lifecycle?.windows, { freelancerProfileDays: 90, erasureDays: 30 });
	assertEquals(google.handlePolicy, REAL.handlePolicy);
	const scheduled = simulatedAccountData("deletion-scheduled", REAL, NOW);
	const code = simulatedErasureCheck("code", scheduled);
	assertEquals(code.lifecycle?.erasureCheck, "code");
	assertEquals(code.lifecycle?.accountDeletion, scheduled.lifecycle?.accountDeletion);
});
