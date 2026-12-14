import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
	checkRecoveryCode,
	confirmRecovery,
	newRecoveryCode,
	RECOVERY_CODE_TTL_SECONDS,
	recoveryKey,
	type RecoveryPorts,
	sealRecoveryCode,
	startRecovery,
} from "./mfa-recovery.ts";
import { twoStepRecoveryMessage } from "../mail/two-step-recovery-mailer.ts";
import { test } from "@projective/testing";

/**
 * Recovery when an authenticator is lost (Decision #612 (A)): the password, then a code mailed to
 * the sign-in address, sealed in a cookie the server alone can check; only both open a request.
 */

// #region Harness
const USER = "7d1f0c4e-0000-4000-8000-000000000003";
const NOW = 1_800_000_000;
const KEY = await recoveryKey("service-role-key-for-tests");

function ports(overrides: Partial<RecoveryPorts> = {}): RecoveryPorts & { recorded: string[][] } {
	const recorded: string[][] = [];
	return Object.assign({
		account: () => Promise.resolve({ email: "ada@example.com", twoStep: true }),
		checkPassword: () => Promise.resolve("ok" as const),
		sendCode: () => Promise.resolve("sent" as const),
		recordRequest: (proofs: readonly string[]) => {
			recorded.push([...proofs]);
			return Promise.resolve(true);
		},
		...overrides,
	}, { recorded });
}
// #endregion

// #region The sealed code
test("recovery: the right code, for the same account, inside ten minutes, checks out", async () => {
	const sealed = await sealRecoveryCode(KEY, USER, "042913", NOW);
	assertEquals(sealed.includes("042913"), false);
	assertEquals(await checkRecoveryCode(KEY, sealed, USER, "042913", NOW + 60), "ok");
	assertEquals(await checkRecoveryCode(KEY, sealed, USER, "042914", NOW + 60), "wrong");
	assertEquals(
		await checkRecoveryCode(KEY, sealed, USER, "042913", NOW + RECOVERY_CODE_TTL_SECONDS + 1),
		"expired",
	);
});

test("recovery: another account, another key or a tampered cookie proves nothing", async () => {
	const sealed = await sealRecoveryCode(KEY, USER, "042913", NOW);
	assertEquals(await checkRecoveryCode(KEY, sealed, "someone-else", "042913", NOW), "invalid");
	const otherKey = await recoveryKey("a-different-secret");
	assertEquals(await checkRecoveryCode(otherKey, sealed, USER, "042913", NOW), "wrong");
	const [head, mac] = sealed.split(".");
	const forged = `${btoa(JSON.stringify({ u: USER, e: NOW + 99_999 })).replace(/=+$/, "")}.${mac}`;
	assertEquals(await checkRecoveryCode(KEY, forged, USER, "042913", NOW), "wrong");
	assertEquals(await checkRecoveryCode(KEY, undefined, USER, "042913", NOW), "invalid");
	assertEquals(await checkRecoveryCode(KEY, `${head}`, USER, "042913", NOW), "invalid");
});

test("recovery: codes are six digits, and an out-of-range draw is redrawn, never folded", () => {
	const draws = [0xffff_ffff, 1_234_567];
	const code = newRecoveryCode((buffer) => {
		buffer[0] = draws.shift()!;
		return buffer;
	});
	assertEquals(code, "234567");
	assert(/^\d{6}$/.test(newRecoveryCode()));
});
// #endregion

// #region The flow
test("recovery: a wrong password sends nothing", async () => {
	let sent = false;
	const result = await startRecovery(
		ports({
			checkPassword: () => Promise.resolve("incorrect"),
			sendCode: () => {
				sent = true;
				return Promise.resolve("sent");
			},
		}),
		{ password: "nope" },
		"111111",
	);
	assertEquals([result.status, typeof result.errors?.password, sent], [422, "string", false]);
});

test("recovery: an account without two-step verification has nothing to reset", async () => {
	const result = await startRecovery(
		ports({ account: () => Promise.resolve({ email: "ada@example.com", twoStep: false }) }),
		{ password: "right" },
		"111111",
	);
	assertEquals(result.status, 409);
});

test("recovery: the password then the code record ONE request carrying both proofs", async () => {
	const p = ports();
	const started = await startRecovery(p, { password: "right" }, "111111");
	assertEquals([started.ok, started.data?.delivery], [true, "sent"]);
	const wrong = await confirmRecovery(p, "wrong");
	assertEquals([wrong.status, p.recorded.length], [422, 0]);
	const done = await confirmRecovery(p, "ok");
	assert(done.ok);
	assertEquals(p.recorded, [["password", "sign_in_address"]]);
	assertEquals((await confirmRecovery(p, "expired")).status, 410);
});

test("recovery: the email says what the code is for, and what to do if it wasn't you", () => {
	const mail = twoStepRecoveryMessage("ada@example.com", "042913", "https://projective.test/");
	assertStringIncludes(mail.text, "042913");
	assertStringIncludes(mail.text, "10 minutes");
	assertStringIncludes(mail.text, "https://projective.test/contact");
});
// #endregion
