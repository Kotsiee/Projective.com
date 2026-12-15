import { assertEquals, assertRejects } from "@std/assert";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { test } from "@projective/testing";
import {
	appUrlEnv,
	denoEnv,
	ENV_FILES,
	exportEnvFiles,
	schedulerBearerEnv,
	serverEnv,
} from "./env.ts";

// #region Fixture
/** Run `fn` with `values` set (`undefined` unsets a name), then put every name back as it was. */
function withEnv(values: Record<string, string | undefined>, fn: () => void): void {
	const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]));
	const apply = (set: Record<string, string | undefined>) => {
		for (const [name, value] of Object.entries(set)) {
			if (value === undefined) delete process.env[name];
			else process.env[name] = value;
		}
	};
	try {
		apply(values);
		fn();
	} finally {
		apply(before);
	}
}

/** A stand-in bearer of the length the scheduler routes accept; not a key anywhere. */
const BEARER_FIXTURE = "b".repeat(40);
// #endregion

// #region DENO_ENV (IW-M1 / K10)
test("an unset or empty DENO_ENV resolves to production", () => {
	withEnv({ DENO_ENV: undefined }, () => assertEquals(serverEnv().appEnv, "production"));
	withEnv({ DENO_ENV: "" }, () => assertEquals(serverEnv().appEnv, "production"));
});

test("an explicit DENO_ENV is taken as given", () => {
	withEnv({ DENO_ENV: "development" }, () => assertEquals(serverEnv().appEnv, "development"));
	withEnv({ DENO_ENV: "production" }, () => assertEquals(serverEnv().appEnv, "production"));
});

test("denoEnv() is serverEnv().appEnv on its own, production when unset", () => {
	for (const value of [undefined, "", "development", "Staging"]) {
		withEnv({ DENO_ENV: value }, () => assertEquals(denoEnv(), serverEnv().appEnv));
	}
	withEnv({ DENO_ENV: undefined }, () => assertEquals(denoEnv(), "production"));
});
// #endregion

// #region APP_URL
test("appUrlEnv() has no default: unset APP_URL reads as undefined, not serverEnv()'s localhost", () => {
	withEnv({ APP_URL: undefined, PORT: undefined }, () => {
		assertEquals(appUrlEnv(), undefined);
		assertEquals(serverEnv().appUrl, "http://localhost:3000");
	});
	withEnv({ APP_URL: "", PORT: "8000" }, () => {
		assertEquals(appUrlEnv(), undefined);
		assertEquals(serverEnv().appUrl, "http://localhost:8000");
	});
	withEnv({ APP_URL: "https://app.example.test" }, () => {
		assertEquals(appUrlEnv(), "https://app.example.test");
		assertEquals(serverEnv().appUrl, "https://app.example.test");
	});
});
// #endregion

// #region Scheduler bearers
test("schedulerBearerEnv() reads a live scheduler bearer the registry names", () => {
	withEnv({ FINANCE_CRON_SECRET: BEARER_FIXTURE }, () => {
		assertEquals(schedulerBearerEnv("FINANCE_CRON_SECRET"), BEARER_FIXTURE);
	});
	withEnv({ FINANCE_CRON_SECRET: "" }, () => {
		assertEquals(schedulerBearerEnv("FINANCE_CRON_SECRET"), undefined);
	});
});

test("schedulerBearerEnv() reads nothing but a scheduler bearer, whatever a registry row names", () => {
	withEnv({
		SUPABASE_SERVICE_ROLE_KEY: BEARER_FIXTURE,
		UNKNOWN_CRON_SECRET: BEARER_FIXTURE,
	}, () => {
		assertEquals(schedulerBearerEnv("SUPABASE_SERVICE_ROLE_KEY"), undefined);
		assertEquals(schedulerBearerEnv("UNKNOWN_CRON_SECRET"), undefined);
	});
});
// #endregion

// #region Single names
test("OPS_HEALTH_TOKEN is read as the heartbeat's bearer, and is optional (OPS5)", () => {
	withEnv({ OPS_HEALTH_TOKEN: undefined }, () => {
		assertEquals(serverEnv().opsHealthToken, undefined);
	});
	withEnv({ OPS_HEALTH_TOKEN: "health-token-fixture" }, () => {
		assertEquals(serverEnv().opsHealthToken, "health-token-fixture");
	});
});

test("the Turnstile pair is read from its canonical names", () => {
	withEnv({ TURNSTILE_SITE_KEY: "site-key", TURNSTILE_SECRET_KEY: "secret-key" }, () => {
		assertEquals(serverEnv().turnstileSiteKey, "site-key");
		assertEquals(serverEnv().turnstileSecretKey, "secret-key");
	});
	withEnv({ TURNSTILE_SITE_KEY: undefined, TURNSTILE_SECRET_KEY: undefined }, () => {
		assertEquals(serverEnv().turnstileSiteKey, undefined);
		assertEquals(serverEnv().turnstileSecretKey, undefined);
	});
});

test("USE_MOCKS is the no-database switch's one name", () => {
	withEnv({ USE_MOCKS: "TRUE" }, () => assertEquals(serverEnv().useMocks, true));
	withEnv({ USE_MOCKS: undefined }, () => assertEquals(serverEnv().useMocks, false));
});

test("HASH_MATCH_LIVE is a boolean gate that defaults off (T&S H1, #731)", () => {
	withEnv({ HASH_MATCH_LIVE: undefined }, () => assertEquals(serverEnv().hashMatchLive, false));
	withEnv({ HASH_MATCH_LIVE: "XXXX-XXXX" }, () => assertEquals(serverEnv().hashMatchLive, false));
	withEnv({ HASH_MATCH_LIVE: "true" }, () => assertEquals(serverEnv().hashMatchLive, true));
});

test("AUTH_SSO_ENABLED is a boolean gate that defaults off (IDENTITY SSO1)", () => {
	withEnv({ AUTH_SSO_ENABLED: undefined }, () => assertEquals(serverEnv().authSsoEnabled, false));
	withEnv({ AUTH_SSO_ENABLED: "XXXX-XXXX" }, () => assertEquals(serverEnv().authSsoEnabled, false));
	withEnv({ AUTH_SSO_ENABLED: "TRUE" }, () => assertEquals(serverEnv().authSsoEnabled, true));
});
// #endregion

// #region Env files (RT11)
const FIXTURE_NAMES = ["A", "B", "C", "D"].map((letter) => `PJ_ENV_FILES_FIXTURE_${letter}`);
const fixture = (name: string) =>
	fileURLToPath(new URL(`./env-files.${name}.fixture.env`, import.meta.url));

/** Run `fn` with `values` set and every fixture name otherwise unset, then put them all back. */
async function withFixtureEnv(
	values: Record<string, string>,
	fn: () => Promise<void>,
): Promise<void> {
	const before = Object.fromEntries(FIXTURE_NAMES.map((name) => [name, process.env[name]]));
	const apply = (set: Record<string, string | undefined>) => {
		for (const name of FIXTURE_NAMES) {
			if (set[name] === undefined) delete process.env[name];
			else process.env[name] = set[name];
		}
	};
	try {
		apply(values);
		await fn();
	} finally {
		apply(before);
	}
}

test("the server entries load .env.local, then .env", () => {
	assertEquals(ENV_FILES, [".env.local", ".env"]);
});

test("an env file sets only names the process lacks, and the first file to set a name wins", async () => {
	await withFixtureEnv({ PJ_ENV_FILES_FIXTURE_B: "host" }, async () => {
		await exportEnvFiles([fixture("local"), fixture("missing"), fixture("base")]);
		assertEquals(process.env.PJ_ENV_FILES_FIXTURE_A, "local");
		assertEquals(process.env.PJ_ENV_FILES_FIXTURE_B, "host");
		assertEquals(process.env.PJ_ENV_FILES_FIXTURE_C, "base # quoted");
		assertEquals(process.env.PJ_ENV_FILES_FIXTURE_D, "exported");
	});
});

test("an empty variable counts as set, as @std/dotenv's export rule has it", async () => {
	await withFixtureEnv({ PJ_ENV_FILES_FIXTURE_A: "" }, async () => {
		await exportEnvFiles([fixture("local")]);
		assertEquals(process.env.PJ_ENV_FILES_FIXTURE_A, "");
		assertEquals(process.env.PJ_ENV_FILES_FIXTURE_B, "local");
	});
});

test("a missing env file sets nothing; any other read error is thrown", async () => {
	await withFixtureEnv({}, async () => {
		await exportEnvFiles([fixture("missing")]);
		for (const name of FIXTURE_NAMES) assertEquals(process.env[name], undefined);
		await assertRejects(() => exportEnvFiles([fileURLToPath(new URL(".", import.meta.url))]));
	});
});
// #endregion
