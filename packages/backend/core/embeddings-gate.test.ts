import { assert, assertEquals, assertFalse } from "@std/assert";
import type { EmbeddingsOverride } from "@projective/types/explore";
import {
	hasVoyageKey,
	readContextRankingOverride,
	readEmbeddingsOverride,
	resolveContextRankingGate,
	resolveEmbeddingsGate,
} from "./embeddings-gate.ts";
import { embeddingsStatus, isContextRankingLive, isEmbeddingsLive } from "./supabase.ts";
import { test } from "@projective/testing";
import process from "node:process";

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

function requestWith(cookie?: string): Request {
	return new Request("http://localhost/explore?q=logo", {
		headers: cookie ? { cookie } : {},
	});
}

const CONFIGURED: Record<string, string | undefined> = {
	USE_MOCKS: undefined,
	VITE_USE_MOCKS: undefined,
	SUPABASE_URL: "http://127.0.0.1:54321",
	SUPABASE_ANON_KEY: "anon-key",
	VOYAGE_API_KEY: "pa-test-key-not-real",
	EMBEDDINGS_ENABLED: "false",
	DENO_ENV: "development",
};

test("embeddings gate — the full env × cookie × dev/prod × key truth table", () => {
	const overrides: Array<EmbeddingsOverride | null> = [null, "on", "off"];
	let rows = 0;
	for (const envEnabled of [false, true]) {
		for (const override of overrides) {
			for (const development of [true, false]) {
				for (const keyPresent of [true, false]) {
					const status = resolveEmbeddingsGate({
						useMocks: false,
						supabaseConfigured: true,
						keyPresent,
						envEnabled,
						development,
						override,
					});
					const counted = development ? override : null;
					const setting = counted === null ? envEnabled : counted === "on";
					assertEquals(
						status.ranking,
						keyPresent && setting ? "semantic" : "heuristic",
						`env=${envEnabled} cookie=${override} dev=${development} key=${keyPresent}`,
					);
					assertEquals(status.override, counted, "an override outside development is not reported");
					rows++;
				}
			}
		}
	}
	assertEquals(rows, 24);
});

test("embeddings gate — USE_MOCKS or an unconfigured Supabase keeps it off whatever else says on", () => {
	const on = {
		keyPresent: true,
		envEnabled: true,
		development: true,
		override: "on" as const,
	};
	assertEquals(
		resolveEmbeddingsGate({ ...on, useMocks: true, supabaseConfigured: true }).ranking,
		"heuristic",
	);
	assertEquals(
		resolveEmbeddingsGate({ ...on, useMocks: false, supabaseConfigured: false }).ranking,
		"heuristic",
	);
	assertEquals(
		resolveEmbeddingsGate({ ...on, useMocks: false, supabaseConfigured: true }).ranking,
		"semantic",
	);
});

test("isEmbeddingsLive — follows EMBEDDINGS_ENABLED when no request is given", () => {
	withEnv({ ...CONFIGURED, EMBEDDINGS_ENABLED: undefined }, () => {
		assertFalse(isEmbeddingsLive(), "the default is off");
	});
	withEnv({ ...CONFIGURED, EMBEDDINGS_ENABLED: "true" }, () => {
		assert(isEmbeddingsLive());
	});
});

test("isEmbeddingsLive — the development cookie overrides the environment both ways", () => {
	withEnv({ ...CONFIGURED, EMBEDDINGS_ENABLED: "false" }, () => {
		assert(isEmbeddingsLive(requestWith("pj.a11y=x; pj.dev.embeddings=on")));
		assertFalse(isEmbeddingsLive(requestWith("pj.dev.embeddings=off")));
		assertFalse(isEmbeddingsLive(requestWith()), "no cookie follows the environment");
	});
	withEnv({ ...CONFIGURED, EMBEDDINGS_ENABLED: "true" }, () => {
		assertFalse(isEmbeddingsLive(requestWith("pj.dev.embeddings=off")));
		assert(isEmbeddingsLive(requestWith("pj.dev.embeddings=maybe")), "an unknown value is ignored");
	});
});

test("isEmbeddingsLive — production ignores the cookie completely", () => {
	withEnv({ ...CONFIGURED, DENO_ENV: "production", EMBEDDINGS_ENABLED: "false" }, () => {
		assertFalse(isEmbeddingsLive(requestWith("pj.dev.embeddings=on")));
		assertEquals(embeddingsStatus(requestWith("pj.dev.embeddings=on")).override, null);
	});
	withEnv({ ...CONFIGURED, DENO_ENV: "production", EMBEDDINGS_ENABLED: "true" }, () => {
		assert(isEmbeddingsLive(requestWith("pj.dev.embeddings=off")));
	});
});

test("isEmbeddingsLive — turning it on through the cookie still requires the key", () => {
	withEnv({ ...CONFIGURED, VOYAGE_API_KEY: undefined }, () => {
		assertFalse(isEmbeddingsLive(requestWith("pj.dev.embeddings=on")));
		assertFalse(embeddingsStatus().keyPresent);
	});
	withEnv({ ...CONFIGURED, VOYAGE_API_KEY: "XXXX-XXXX" }, () => {
		assertFalse(isEmbeddingsLive(requestWith("pj.dev.embeddings=on")), "the placeholder is no key");
	});
	withEnv({ ...CONFIGURED, USE_MOCKS: "true" }, () => {
		assertFalse(isEmbeddingsLive(requestWith("pj.dev.embeddings=on")));
	});
});

test("readEmbeddingsOverride — reads only its own cookie and only its own vocabulary", () => {
	assertEquals(readEmbeddingsOverride(null), null);
	assertEquals(readEmbeddingsOverride("pj.dev.embeddings=on"), "on");
	assertEquals(readEmbeddingsOverride("a=1; pj.dev.embeddings=off; b=2"), "off");
	assertEquals(readEmbeddingsOverride("pj.dev.embeddings=%6Fn"), "on");
	assertEquals(readEmbeddingsOverride("pj.dev.embeddings=ON"), null);
	assertEquals(readEmbeddingsOverride("pj.dev.embeddingsx=on"), null);
	assertEquals(
		readEmbeddingsOverride("pj.dev.embeddings=%E0%A4%A"),
		null,
		"a malformed escape is ignored",
	);
});

test("hasVoyageKey — blank, the placeholder and a key of another shape are absent", () => {
	assertFalse(hasVoyageKey(undefined));
	assertFalse(hasVoyageKey("   "));
	assertFalse(hasVoyageKey("XXXX-XXXX"));
	assertFalse(hasVoyageKey("al-abc123"), "an Atlas-shaped key is not a Voyage platform key");
	assert(hasVoyageKey("pa-abc123"));
});

test("an Atlas-shaped key leaves the gate off, like no key at all", () => {
	withEnv({ ...CONFIGURED, VOYAGE_API_KEY: "al-test-key-not-real" }, () => {
		assertFalse(isEmbeddingsLive(requestWith("pj.dev.embeddings=on")));
		assertFalse(embeddingsStatus().keyPresent);
	});
});

// #region Context-aware ranking (Decision #585)
test("context ranking gate — follows the embeddings switch; a dev override reaches past it", () => {
	const base = {
		useMocks: false,
		supabaseConfigured: true,
		semantic: false,
		development: true,
		override: null,
	} as const;
	assertFalse(resolveContextRankingGate(base), "auto follows an embeddings switch that is off");
	assert(resolveContextRankingGate({ ...base, semantic: true }));
	assert(resolveContextRankingGate({ ...base, override: "on" }), "on needs no Voyage key");
	assertFalse(resolveContextRankingGate({ ...base, semantic: true, override: "off" }));
	assertFalse(
		resolveContextRankingGate({ ...base, development: false, override: "on" }),
		"production ignores the override",
	);
	assert(
		resolveContextRankingGate({ ...base, semantic: true, development: false, override: "off" }),
	);
	assertFalse(resolveContextRankingGate({ ...base, override: "on", useMocks: true }));
	assertFalse(resolveContextRankingGate({ ...base, override: "on", supabaseConfigured: false }));
});

test("isContextRankingLive — the cookie counts in development only, and never with mocks", () => {
	withEnv({ ...CONFIGURED, EMBEDDINGS_ENABLED: "false", VOYAGE_API_KEY: undefined }, () => {
		assertFalse(isContextRankingLive(), "the default follows EMBEDDINGS_ENABLED: off");
		assert(isContextRankingLive(requestWith("pj.dev.context-ranking=on")));
		assertFalse(isContextRankingLive(requestWith("pj.dev.context-ranking=maybe")));
	});
	withEnv({ ...CONFIGURED, EMBEDDINGS_ENABLED: "true" }, () => {
		assert(isContextRankingLive());
		assertFalse(isContextRankingLive(requestWith("pj.dev.context-ranking=off")));
	});
	withEnv({ ...CONFIGURED, DENO_ENV: "production", EMBEDDINGS_ENABLED: "false" }, () => {
		assertFalse(isContextRankingLive(requestWith("pj.dev.context-ranking=on")));
	});
	withEnv({ ...CONFIGURED, USE_MOCKS: "true" }, () => {
		assertFalse(isContextRankingLive(requestWith("pj.dev.context-ranking=on")));
	});
});

test("readContextRankingOverride — reads only its own cookie and only its own vocabulary", () => {
	assertEquals(readContextRankingOverride(null), null);
	assertEquals(readContextRankingOverride("pj.dev.embeddings=on"), null);
	assertEquals(readContextRankingOverride("a=1; pj.dev.context-ranking=off"), "off");
	assertEquals(readContextRankingOverride("pj.dev.context-ranking=%6Fn"), "on");
	assertEquals(readContextRankingOverride("pj.dev.context-ranking=%E0%A4%A"), null);
});
// #endregion
