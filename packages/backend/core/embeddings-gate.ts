import {
	CONTEXT_RANKING_OVERRIDE_COOKIE,
	type ContextRankingOverride,
	EMBEDDING_MODEL,
	EMBEDDINGS_OVERRIDE_COOKIE,
	type EmbeddingsOverride,
	type EmbeddingsStatus,
	parseContextRankingOverride,
	parseEmbeddingsOverride,
} from "@projective/types/explore";

/**
 * embeddings-gate — the pure decision behind `isEmbeddingsLive` (`core/supabase.ts`, Decision #179),
 * separated from the environment so every combination can be tested without touching the environment.
 */

/** Everything the gate reads, already resolved. */
export interface EmbeddingsGateFacts {
	useMocks: boolean;
	supabaseConfigured: boolean;
	keyPresent: boolean;
	/** `EMBEDDINGS_ENABLED`. */
	envEnabled: boolean;
	/** `DENO_ENV === "development"` — the only environment that may honour an override. */
	development: boolean;
	/** The request's `pj.dev.embeddings` cookie, or `null` when there is no request or no cookie. */
	override: EmbeddingsOverride | null;
}

/**
 * Resolve the switch. Semantic only when nothing is mocked, Supabase is configured, a Voyage key is
 * present and the effective setting is on — the override when one counts, else the environment.
 * An override reaches past the environment, never past the key.
 */
export function resolveEmbeddingsGate(facts: EmbeddingsGateFacts): EmbeddingsStatus {
	const override = facts.development ? facts.override : null;
	const setting = override === null ? facts.envEnabled : override === "on";
	const live = !facts.useMocks && facts.supabaseConfigured && facts.keyPresent && setting;
	return {
		ranking: live ? "semantic" : "heuristic",
		override,
		envEnabled: facts.envEnabled,
		keyPresent: facts.keyPresent,
		mocks: facts.useMocks,
		supabaseConfigured: facts.supabaseConfigured,
		model: EMBEDDING_MODEL,
	};
}

/** The `pj.dev.embeddings` override a `Cookie` header carries, or `null`. */
export function readEmbeddingsOverride(cookieHeader: string | null): EmbeddingsOverride | null {
	if (!cookieHeader) return null;
	for (const part of cookieHeader.split(";")) {
		const eq = part.indexOf("=");
		if (eq === -1 || part.slice(0, eq).trim() !== EMBEDDINGS_OVERRIDE_COOKIE) continue;
		try {
			return parseEmbeddingsOverride(decodeURIComponent(part.slice(eq + 1)));
		} catch {
			return null;
		}
	}
	return null;
}

/** Everything the context-ranking switch reads, already resolved (Decision #585). */
export interface ContextRankingGateFacts {
	useMocks: boolean;
	supabaseConfigured: boolean;
	/** Whether the embeddings switch is on for the request (`resolveEmbeddingsGate`): what `auto` follows. */
	semantic: boolean;
	/** `DENO_ENV === "development"` — the only environment that may honour an override. */
	development: boolean;
	/** The request's `pj.dev.context-ranking` cookie, or `null` when there is no request or no cookie. */
	override: ContextRankingOverride | null;
}

/**
 * Whether a signed-in viewer's own context may re-rank their discovery orders. It follows the
 * embeddings switch, because both rank with voyage-4 vectors and one owner gate governs them. A
 * development override reaches past that switch, never past mocks or an unconfigured Supabase: the
 * context is read from stored vectors, so it needs no Voyage key.
 */
export function resolveContextRankingGate(facts: ContextRankingGateFacts): boolean {
	const override = facts.development ? facts.override : null;
	const setting = override === null ? facts.semantic : override === "on";
	return !facts.useMocks && facts.supabaseConfigured && setting;
}

/** The `pj.dev.context-ranking` override a `Cookie` header carries, or `null`. */
export function readContextRankingOverride(
	cookieHeader: string | null,
): ContextRankingOverride | null {
	if (!cookieHeader) return null;
	for (const part of cookieHeader.split(";")) {
		const eq = part.indexOf("=");
		if (eq === -1 || part.slice(0, eq).trim() !== CONTEXT_RANKING_OVERRIDE_COOKIE) continue;
		try {
			return parseContextRankingOverride(decodeURIComponent(part.slice(eq + 1)));
		} catch {
			return null;
		}
	}
	return null;
}

/** A Voyage AI platform key: `pa-` and the rest of the key, no whitespace. */
const VOYAGE_KEY_SHAPE = /^pa-\S+$/;

/**
 * Whether a configured key is a Voyage key at all. Blank, the `XXXX-XXXX` placeholder and any key
 * that is not a Voyage platform key (`pa-…`), such as an Atlas key, count as absent (EPI §3.2;
 * Decision #412 flag (d), ruled 2026-11-19), so discovery ranks heuristically rather than sending
 * every query to Voyage to be refused.
 */
export function hasVoyageKey(key: string | undefined): boolean {
	const value = key?.trim() ?? "";
	return VOYAGE_KEY_SHAPE.test(value);
}
