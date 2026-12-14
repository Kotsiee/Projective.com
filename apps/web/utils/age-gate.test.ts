import { assert, assertEquals } from "@std/assert";
import {
	AGE_RESTRICTED_REASON,
	GUEST_CONTEXT,
	RESTRICTED_REFUSAL,
	type UserContext,
} from "@projective/types/auth";
import { ageOverrideOf, isRestrictedRequest, refuseIfRestricted } from "./age-gate.ts";
import { test } from "@projective/testing";
import process from "node:process";

const adult: UserContext = { ...GUEST_CONTEXT, role: "member", userId: "u1", restricted: false };
const minor: UserContext = { ...adult, restricted: true };

function request(cookie?: string): Request {
	return new Request("http://localhost/api/checkout/create", cookie ? { headers: { cookie } } : {});
}

function withEnv(value: string | undefined, run: () => void | Promise<void>) {
	return async () => {
		const prior = process.env.DENO_ENV;
		if (value === undefined) delete process.env.DENO_ENV;
		else process.env.DENO_ENV = value;
		try {
			await run();
		} finally {
			if (prior === undefined) delete process.env.DENO_ENV;
			else process.env.DENO_ENV = prior;
		}
	};
}

test(
	"age gate: a restricted token is refused with the shared 403 copy",
	withEnv("production", async () => {
		const response = refuseIfRestricted(request(), minor);
		assert(response);
		assertEquals(response.status, 403);
		const body = await response.json();
		assertEquals(body.message, RESTRICTED_REFUSAL);
		assertEquals(body.details.reason, AGE_RESTRICTED_REASON);
		assertEquals(refuseIfRestricted(request(), adult), null);
		assertEquals(refuseIfRestricted(request(), undefined), null);
	}),
);

test(
	"age gate: the switcher cookie overrides the token in development, both ways",
	withEnv("development", () => {
		assert(isRestrictedRequest(request("pj.dev.age=minor"), adult));
		assert(isRestrictedRequest(request("pj.dev.age=under16"), adult), "13–15 is restricted too");
		assertEquals(ageOverrideOf(request("pj.dev.age=under16")), "under16");
		assertEquals(isRestrictedRequest(request("pj.dev.age=adult"), minor), false);
		assert(isRestrictedRequest(request("pj.dev.age=maybe"), minor), "an unknown value is ignored");
	}),
);

test(
	"age gate: an unset DENO_ENV is production, so the switcher cookie is ignored (IW-M1)",
	withEnv(undefined, () => {
		assertEquals(isRestrictedRequest(request("pj.dev.age=minor"), adult), false);
	}),
);

test(
	"age gate: production ignores the switcher cookie",
	withEnv("production", () => {
		assertEquals(isRestrictedRequest(request("pj.dev.age=minor"), adult), false);
		assert(isRestrictedRequest(request("pj.dev.age=adult"), minor));
		assertEquals(ageOverrideOf(request("pj.dev.age=under16")), null, "never read in production");
	}),
);
