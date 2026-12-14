import { assert, assertEquals } from "@std/assert";
import {
	AccountLifecycleRowSchema,
	ERASURE_GOOGLE_CREDENTIAL_MAX_LENGTH,
	ErasureCheck,
	ScheduleDeletionSchema,
} from "./account-lifecycle.ts";
import { REAUTH_PASSWORD_MAX_LENGTH } from "./user-emails.ts";
import { test } from "@projective/testing";

/**
 * account-lifecycle_test — the erasure confirmation's wire shapes (Decision #743): how
 * `org.get_account_lifecycle` says an erasure asks the person to confirm it is them, and what
 * `POST /api/user/lifecycle` accepts as that proof.
 */

const ROW = {
	is_freelancer: true,
	has_freelancer_profile: true,
	freelancer_removal: null,
	account_deletion: null,
	freelancer_blockers: [],
	account_blockers: [],
	windows: { freelancer_profile_days: 90, erasure_days: 30 },
	seats: { freelancer_profile: [], account: [] },
	erasure_check: "google",
};

test("AccountLifecycleRow — erasure_check reads into erasureCheck, and only its three values", () => {
	const parsed = AccountLifecycleRowSchema.safeParse(ROW);
	assert(parsed.success);
	assertEquals(parsed.data.erasureCheck, "google");
	assertEquals(ErasureCheck.options, ["code", "password", "google"]);
	assert(!AccountLifecycleRowSchema.safeParse({ ...ROW, erasure_check: "sms" }).success);
	assert(!AccountLifecycleRowSchema.safeParse({ ...ROW, erasure_check: undefined }).success);
});

test("ScheduleDeletion — an erasure may carry a password with the bot check, or a Google token", () => {
	assert(ScheduleDeletionSchema.safeParse({ scope: "account", confirmation: "CONFIRM" }).success);
	assert(
		ScheduleDeletionSchema.safeParse({
			scope: "account",
			confirmation: "CONFIRM",
			password: "pw",
			captchaToken: "cap",
		}).success,
	);
	assert(
		ScheduleDeletionSchema.safeParse({
			scope: "freelancer_profile",
			confirmation: "CONFIRM",
			explicit: true,
			googleCredential: "a.b.c",
		}).success,
	);
});

test("ScheduleDeletion — never both proofs, never on a switch to client, never empty or oversized", () => {
	const both = ScheduleDeletionSchema.safeParse({
		scope: "account",
		confirmation: "CONFIRM",
		password: "pw",
		googleCredential: "a.b.c",
	});
	assert(!both.success);
	assertEquals(both.error.issues[0].path, ["password"]);
	const onSwitch = ScheduleDeletionSchema.safeParse({
		scope: "freelancer_profile",
		confirmation: "CONFIRM",
		password: "pw",
	});
	assert(!onSwitch.success);
	assertEquals(onSwitch.error.issues[0].message, "Only an erasure asks you to confirm it's you.");
	for (
		const extra of [
			{ password: "" },
			{ password: "x".repeat(REAUTH_PASSWORD_MAX_LENGTH + 1) },
			{ googleCredential: "" },
			{ googleCredential: "x".repeat(ERASURE_GOOGLE_CREDENTIAL_MAX_LENGTH + 1) },
			{ token: "stray" },
		]
	) {
		assert(
			!ScheduleDeletionSchema.safeParse({ scope: "account", confirmation: "CONFIRM", ...extra })
				.success,
			JSON.stringify(extra).slice(0, 40),
		);
	}
});
