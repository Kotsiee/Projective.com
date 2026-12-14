import { assert, assertFalse, assertThrows } from "@std/assert";
import {
	CookieStore,
	getAnonClient,
	getOAuthClient,
	getServiceClient,
	getUserClient,
	isMocksForced,
	MocksForcedError,
} from "./supabase.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * `USE_MOCKS` means no database (LD3, PRD-B4). The per-domain `isXBackendLive()` predicates already
 * AND in `!useMocks()`, but a service with no gate never asks them, so the guarantee has to live where
 * every database call starts: the client factories. Under `USE_MOCKS` none of them hands out a client,
 * even with a fully configured Supabase, and the refusal is a typed error a service can map to its
 * own 503.
 */

/** Run `fn` with `vars` applied, restoring the previous environment afterwards. */
function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
	const prior = new Map<string, string | undefined>();
	for (const key of Object.keys(vars)) prior.set(key, process.env[key]);
	try {
		for (const [key, value] of Object.entries(vars)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		fn();
	} finally {
		for (const [key, value] of prior) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

const CONFIGURED: Record<string, string> = {
	SUPABASE_URL: "http://127.0.0.1:54321",
	SUPABASE_ANON_KEY: "anon-key",
	SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
};

const FACTORIES: ReadonlyArray<readonly [string, () => unknown]> = [
	["getUserClient", () => getUserClient("caller-jwt")],
	["getServiceClient", () => getServiceClient()],
	["getAnonClient", () => getAnonClient()],
	["getOAuthClient", () => getOAuthClient(new CookieStore())],
];

test("USE_MOCKS=true: no client factory hands out a client, even fully configured", () => {
	withEnv({ ...CONFIGURED, USE_MOCKS: "true" }, () => {
		for (const [name, make] of FACTORIES) {
			const error = assertThrows(make, MocksForcedError, undefined, `${name} must refuse`);
			assert(isMocksForced(error), `${name}'s refusal is recognisable as MocksForced`);
		}
	});
});

test("USE_MOCKS off: the factories hand out clients as before", () => {
	withEnv({ ...CONFIGURED, USE_MOCKS: "false" }, () => {
		for (const [name, make] of FACTORIES) assert(make(), `${name} returns a client`);
	});
});

test("an unconfigured Supabase is still a plain configuration error, not MocksForced", () => {
	withEnv({
		USE_MOCKS: "false",
		SUPABASE_URL: undefined,
		SUPABASE_ANON_KEY: undefined,
		SUPABASE_SERVICE_ROLE_KEY: undefined,
	}, () => {
		for (const [, make] of FACTORIES) {
			const error = assertThrows(make);
			assertFalse(isMocksForced(error));
		}
	});
});

test("isMocksForced recognises only the typed refusal", () => {
	assert(isMocksForced(new MocksForcedError("getServiceClient")));
	assertFalse(isMocksForced(new Error("Supabase is not configured")));
	assertFalse(isMocksForced("MocksForced"));
	assertFalse(isMocksForced(null));
});
