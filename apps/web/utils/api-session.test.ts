import { assertEquals } from "@std/assert";
import { stub } from "@std/testing/mock";
import { GUEST_CONTEXT, type UserContext } from "@projective/types/auth";
import { ok } from "@server/services/ServiceResult.ts";
import { UserBackendService } from "@server/services/user/UserBackendService.ts";
import { handler as meRoute } from "../routes/api/user/me.ts";
import { handler as preferencesRoute } from "../routes/api/user/preferences.ts";
import { readActor, readUserSession } from "./api-session.ts";
import type { State } from "./state.ts";
import { test } from "@projective/testing";
import process from "node:process";

function withDenoEnv(value: string, fn: () => void): void {
	const before = process.env.DENO_ENV;
	try {
		process.env.DENO_ENV = value;
		fn();
	} finally {
		if (before === undefined) delete process.env.DENO_ENV;
		else process.env.DENO_ENV = before;
	}
}

const PERSON = { userId: "u-1", contextType: "personal", contextId: "" } as UserContext;

function ctxWith(cookie: string, userContext: UserContext | null = PERSON) {
	return {
		req: new Request("http://localhost/api/checkout/session", { headers: { cookie } }),
		state: { userContext, accessToken: "token" } as State,
	};
}

test("#436: a development build carries the FX and plan-gate overrides on the actor", () => {
	withDenoEnv("development", () => {
		const actor = readActor(ctxWith("pj.dev.fx-checkout=on; pj.dev.plan-gates=enforced"));
		assertEquals([actor.userId, actor.fxCheckoutOverride, actor.planGatesOverride], [
			"u-1",
			"on",
			"enforced",
		]);
	});
});

test("#436: production ignores every override cookie", () => {
	withDenoEnv("production", () => {
		const actor = readActor(ctxWith("pj.dev.fx-checkout=on; pj.dev.plan-gates=free"));
		assertEquals([actor.fxCheckoutOverride, actor.planGatesOverride], [undefined, undefined]);
	});
});

test("#436: an unknown value, or a guest, carries no override", () => {
	withDenoEnv("development", () => {
		assertEquals(readActor(ctxWith("pj.dev.fx-checkout=maybe")).fxCheckoutOverride, undefined);
		assertEquals(readActor(ctxWith("pj.dev.fx-checkout=off", null)).fxCheckoutOverride, undefined);
	});
});

// #region readUserSession (IDENTITY LOW1 item 9)
function sessionCtx(cookie: string, state: State) {
	return { req: new Request("http://localhost/api/user/me", { headers: { cookie } }), state };
}

test("readUserSession: the guard-renewed token in ctx.state wins over the stale cookie", () => {
	const session = readUserSession(
		sessionCtx("sb-access-token=stale", { userContext: PERSON, accessToken: "renewed" }),
	);
	assertEquals(session, { context: PERSON, accessToken: "renewed" });
});

test("readUserSession: with nothing in ctx.state, the cookie's token and a guest context", () => {
	const session = readUserSession(sessionCtx("sb-access-token=from-cookie", {}));
	assertEquals(session.accessToken, "from-cookie");
	assertEquals(session.context, GUEST_CONTEXT);
	assertEquals(readUserSession(sessionCtx("", {})).accessToken, undefined);
});

test("readActor carries readUserSession's token, so the two can never disagree", () => {
	const ctx = sessionCtx("sb-access-token=stale", { userContext: PERSON, accessToken: "renewed" });
	assertEquals(readActor(ctx).accessToken, readUserSession(ctx).accessToken);
});

test("/api/user/me and GET /api/user/preferences resolve the session through readUserSession", async () => {
	const seen: Array<{ context: UserContext; accessToken?: string; verified?: boolean }> = [];
	const record = (input: { context: UserContext; accessToken?: string; verified?: boolean }) => {
		seen.push(input);
		return Promise.resolve(ok({}));
	};
	const me = stub(UserBackendService, "chrome", record as typeof UserBackendService.chrome);
	const prefs = stub(
		UserBackendService,
		"preferences",
		record as typeof UserBackendService.preferences,
	);
	try {
		for (const [route, path] of [[meRoute, "me"], [preferencesRoute, "preferences"]] as const) {
			const url = new URL(`http://localhost/api/user/${path}`);
			const ctx = {
				req: new Request(url, { headers: { cookie: "sb-access-token=stale" } }),
				url,
				params: {},
				state: { userContext: PERSON, accessToken: "renewed" } as State,
			};
			await (route as unknown as { GET: (c: unknown) => Promise<Response> }).GET(ctx);
		}
	} finally {
		me.restore();
		prefs.restore();
	}
	assertEquals(seen, [
		// /api/user/me also says whether the middleware verified the session (Decision #697): the
		// server caches the account chrome only for a verified read (WP13).
		{ context: PERSON, accessToken: "renewed", verified: false },
		{ context: PERSON, accessToken: "renewed" },
	]);
});

test("/api/user/me marks a read verified only when the middleware authenticated the session", async () => {
	const seen: boolean[] = [];
	const me = stub(
		UserBackendService,
		"chrome",
		((input: { verified?: boolean }) => {
			seen.push(input.verified === true);
			return Promise.resolve(ok({}));
		}) as unknown as typeof UserBackendService.chrome,
	);
	try {
		for (const isAuthenticated of [true, false, undefined]) {
			const url = new URL("http://localhost/api/user/me");
			const ctx = {
				req: new Request(url),
				url,
				params: {},
				state: { userContext: PERSON, accessToken: "token", isAuthenticated } as State,
			};
			await (meRoute as unknown as { GET: (c: unknown) => Promise<Response> }).GET(ctx);
		}
	} finally {
		me.restore();
	}
	assertEquals(seen, [true, false, false]);
});
// #endregion
