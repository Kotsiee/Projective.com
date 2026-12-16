import { assertEquals } from "@std/assert";
import process from "node:process";
import type { Context } from "@projective/render";
import { test } from "@projective/testing";
import { appUrlEnv } from "@projective/backend/core/env.ts";
import apiGuard from "../routes/api/_middleware.ts";
import { appEnv, isProductionEnv } from "./app-env.ts";
import { cspSupabaseOrigin } from "./csp.ts";
import { refuseCrossSitePageWrite, refuseCrossSiteWrite } from "./csrf.ts";
import type { State } from "./state.ts";

/**
 * The web layer's environment reads go through `core/env.ts` (CFG1), and each behaves as the direct
 * read it replaced: an unset `APP_URL` trusts only the request's own origin, an unset
 * `SUPABASE_PUBLIC_URL` falls back to `SUPABASE_URL`'s origin, and an unset `DENO_ENV` is production.
 */

// #region Fixture
/** Run `fn` with `values` set (`undefined` unsets a name), then put every name back as it was. */
async function withEnv(
	values: Record<string, string | undefined>,
	fn: () => void | Promise<void>,
): Promise<void> {
	const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
	const apply = (set: Record<string, string | undefined>) => {
		for (const [name, value] of Object.entries(set)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	};
	try {
		apply(values);
		await fn();
	} finally {
		apply(before);
	}
}

/**
 * A write from `http://localhost:3000` to a deployment at `https://app.example.test`: refused when
 * only the request's own origin is trusted, allowed if the guard were handed `serverEnv().appUrl`'s
 * localhost default.
 */
function crossSiteWrite(path: string): Request {
	return new Request(`https://app.example.test${path}`, {
		method: "POST",
		headers: { origin: "http://localhost:3000", "content-type": "application/json" },
		body: "{}",
	});
}

/** The slice of a request context the two guards read on a refused write. */
function contextFor(req: Request, route: string): Context<State> {
	return {
		req,
		route,
		state: {},
		next: () => Promise.resolve(new Response("next")),
	} as unknown as Context<State>;
}
// #endregion

// #region APP_URL
test("/api guard: an unset APP_URL refuses a localhost write to another origin, as before", async () => {
	await withEnv({ APP_URL: undefined, PORT: undefined }, async () => {
		const path = "/api/projects";
		const res = await apiGuard(contextFor(crossSiteWrite(path), path));
		assertEquals(res.status, 403);
		assertEquals(refuseCrossSiteWrite(crossSiteWrite(path), undefined)?.status, 403);
		assertEquals(refuseCrossSiteWrite(crossSiteWrite(path), "http://localhost:3000"), null);
	});
});

/**
 * The root middleware imports the page shell, whose stylesheets `deno test` cannot load, so this
 * evaluates the guard call it makes; `page-write-routes.test.ts` holds the middleware to that call.
 */
test("page guard: an unset APP_URL refuses a localhost form post to another origin, as before", async () => {
	await withEnv({ APP_URL: undefined, PORT: undefined }, () => {
		const route = "/settings";
		assertEquals(refuseCrossSitePageWrite(crossSiteWrite(route), route, appUrlEnv())?.status, 403);
		assertEquals(refuseCrossSitePageWrite(crossSiteWrite(route), route, undefined)?.status, 403);
		assertEquals(
			refuseCrossSitePageWrite(crossSiteWrite(route), route, "http://localhost:3000"),
			null,
		);
	});
});

test("/api guard: a configured APP_URL is still trusted alongside the request's own origin", async () => {
	await withEnv({ APP_URL: "http://localhost:3000" }, async () => {
		const path = "/api/projects";
		const res = await apiGuard(contextFor(crossSiteWrite(path), path));
		assertEquals(await res.text(), "next");
	});
});
// #endregion

// #region SUPABASE_PUBLIC_URL
test("CSP: the Supabase origin is SUPABASE_PUBLIC_URL's, else SUPABASE_URL's, else none", async () => {
	await withEnv({
		SUPABASE_PUBLIC_URL: "http://localhost:54321/storage",
		SUPABASE_URL: "http://127.0.0.1:54321",
	}, () => assertEquals(cspSupabaseOrigin(), "http://localhost:54321"));
	await withEnv({
		SUPABASE_PUBLIC_URL: undefined,
		SUPABASE_URL: "http://127.0.0.1:54321/rest/v1",
	}, () => assertEquals(cspSupabaseOrigin(), "http://127.0.0.1:54321"));
	await withEnv(
		{ SUPABASE_PUBLIC_URL: undefined, SUPABASE_URL: undefined },
		() => assertEquals(cspSupabaseOrigin(), null),
	);
});
// #endregion

// #region DENO_ENV
test("app-env: an unset DENO_ENV is production", async () => {
	await withEnv({ DENO_ENV: undefined }, () => {
		assertEquals(appEnv(), "production");
		assertEquals(isProductionEnv(), true);
	});
	await withEnv({ DENO_ENV: " Development " }, () => assertEquals(appEnv(), "development"));
});
// #endregion
