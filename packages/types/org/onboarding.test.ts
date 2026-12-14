import { assert, assertEquals } from "@std/assert";
import {
	pendingSetupSteps,
	ProfileSetupProgressRowSchema,
	PublicNameRefusalSchema,
	SETUP_STEP_ORDER,
} from "./onboarding.ts";
import { test } from "@projective/testing";

test("setup progress — the RPC row parses into camelCase", () => {
	const parsed = ProfileSetupProgressRowSchema.safeParse({
		score: 40,
		completed_keys: ["account", "email_verified", "skills"],
		next_suggested_action: "add_photo",
	});
	assert(parsed.success);
	assertEquals(parsed.data, {
		score: 40,
		completedKeys: ["account", "email_verified", "skills"],
		notApplicableKeys: [],
		nextSuggestedAction: "add_photo",
	});
});

test("setup progress — a finished profile has no next action", () => {
	const parsed = ProfileSetupProgressRowSchema.safeParse({
		score: 100,
		completed_keys: [...SETUP_STEP_ORDER],
		next_suggested_action: null,
	});
	assert(parsed.success);
	assertEquals(pendingSetupSteps(parsed.data), []);
});

test("setup progress — refuses an unknown step, action or out-of-range score", () => {
	const base = { score: 40, completed_keys: ["account"], next_suggested_action: null };
	assert(
		!ProfileSetupProgressRowSchema.safeParse({ ...base, completed_keys: ["login_streak"] }).success,
	);
	assert(
		!ProfileSetupProgressRowSchema.safeParse({ ...base, next_suggested_action: "spin_wheel" })
			.success,
	);
	assert(!ProfileSetupProgressRowSchema.safeParse({ ...base, score: 140 }).success);
	assert(!ProfileSetupProgressRowSchema.safeParse({ ...base, score: 40.5 }).success);
});

test("setup progress — a step that does not apply is neither pending nor counted against the person", () => {
	const parsed = ProfileSetupProgressRowSchema.parse({
		score: 50,
		completed_keys: ["account", "email_verified"],
		not_applicable_keys: ["working_hours"],
		next_suggested_action: "add_photo",
	});
	assertEquals(parsed.notApplicableKeys, ["working_hours"]);
	assert(!pendingSetupSteps(parsed).includes("working_hours"));
	const legacy = ProfileSetupProgressRowSchema.parse({ score: 40, completed_keys: [], next_suggested_action: null });
	assertEquals(legacy.notApplicableKeys, []);
});

test("PublicNameRefusal — org.check_public_name's answer: either half, both, or none", () => {
	assertEquals(PublicNameRefusalSchema.parse({}), {});
	const both = {
		first_name: "Public text can't include email addresses.",
		last_name: "Public text can't include social media handles.",
	};
	assertEquals(PublicNameRefusalSchema.parse(both), both);
	assert(!PublicNameRefusalSchema.safeParse({ full_name: "x" }).success);
	assert(!PublicNameRefusalSchema.safeParse({ first_name: "" }).success);
});

test("pendingSetupSteps — checklist order, whatever order the keys arrive in", () => {
	assertEquals(
		pendingSetupSteps({
			score: 50,
			completedKeys: ["avatar", "account"],
			nextSuggestedAction: "verify_email",
		}),
		["email_verified", "skills", "profile_copy", "working_hours"],
	);
});
