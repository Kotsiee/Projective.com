import { z } from "zod";
import { DiscoveryEntityKind } from "./signals.ts";

/**
 * explore.embeddings — the Zod SSOT for discovery's voyage-4 vectors (Decision #179): the embedding
 * columns of `search.{profiles,projects,services,catalogue}_index` and `search.query_logs`, the RPCs
 * that write (`search.fn_set_embedding`) and read (`search.fn_nearest`, `search.fn_nearest_to_entity`)
 * them, and the switch that turns semantic ranking on per request. Migrations 00000018 · 00001400 ·
 * 00001800 · 00002510 · 00002520 · 00004004; documented in `documentation/database/search/*`.
 */

// #region Model
/** The model every stored and query vector comes from. */
export const EMBEDDING_MODEL = "voyage-4";

/** The vector width — `output_dimension`, and the `vector(1024)` columns. */
export const EMBEDDING_DIMENSIONS = 1024;

/** One vector: {@link EMBEDDING_DIMENSIONS} finite floats, unit length (inner product = cosine). */
export const EmbeddingVectorSchema = z.array(z.number().finite()).length(EMBEDDING_DIMENSIONS);
export type EmbeddingVector = z.infer<typeof EmbeddingVectorSchema>;

/** How far a stored vector's L2 norm may stray from 1: `search.fn_set_embedding` refuses beyond it (CAS S3). */
export const EMBEDDING_NORM_TOLERANCE = 1e-3;

/**
 * The SQLSTATEs `search.fn_set_embedding` raises beyond `22023` (a wrong width, a blank model or
 * hash, an unknown entity type), so the sync maps a refusal without matching on message text.
 */
export const EMBEDDING_SQLSTATE = {
	/** The vector's L2 norm is outside 1 ± {@link EMBEDDING_NORM_TOLERANCE}: logged and skipped, never stored. */
	notUnitLength: "PV422",
} as const;

/** Voyage's `input_type`: listings are embedded as documents, searches as queries. Always sent. */
export const EmbeddingInputType = z.enum(["document", "query"]);
export type EmbeddingInputType = z.infer<typeof EmbeddingInputType>;
// #endregion

// #region Rows
/**
 * The bookkeeping beside every stored vector. Only `fn_set_embedding` writes it, so `embedded_at` is
 * set exactly when a vector is. Readable by `service_role` alone (00002520).
 */
export const EmbeddingStateSchema = z.object({
	embedding_model: z.string().nullable(),
	/** SHA-256 of the text the vector was made from — an unchanged text is never re-embedded. */
	embedding_hash: z.string().nullable(),
	embedded_at: z.string().nullable(),
});
export type EmbeddingState = z.infer<typeof EmbeddingStateSchema>;

/** The two entity types `search.catalogue_index` files: the discovery entities no other index covered. */
export const CatalogueIndexEntityType = z.enum(["product", "article"]);
export type CatalogueIndexEntityType = z.infer<typeof CatalogueIndexEntityType>;

/** One `search.catalogue_index` row as `anon` may select it — never the vector or its bookkeeping. */
export const CatalogueIndexRowSchema = z.object({
	entity_type: CatalogueIndexEntityType,
	entity_id: z.string().uuid(),
	title: z.string(),
	/** A product listing's tags (`catalogue.listing_tags`, at most 10); empty for an article. */
	tags: z.array(z.string()),
	is_public: z.boolean(),
	updated_at: z.string().nullable(),
});
export type CatalogueIndexRow = z.infer<typeof CatalogueIndexRowSchema>;

/** One row of `search.fn_nearest` / `search.fn_nearest_to_entity`: a public entity and its cosine similarity. */
export const NearestEntityRowSchema = z.object({
	entity_type: DiscoveryEntityKind,
	entity_id: z.string().uuid(),
	score: z.union([z.number(), z.string()]),
});
export type NearestEntityRow = z.infer<typeof NearestEntityRowSchema>;

/** `search.fn_set_embedding`'s arguments (service role only). The vector travels as a pgvector literal. */
export const SetEmbeddingArgsSchema = z.object({
	p_entity_type: DiscoveryEntityKind,
	p_entity_id: z.string().uuid(),
	p_embedding: z.string().regex(/^\[[^\]]+\]$/),
	p_model: z.string().min(1),
	p_hash: z.string().min(1),
});
export type SetEmbeddingArgs = z.infer<typeof SetEmbeddingArgsSchema>;
// #endregion

// #region The switch
/** How a discovery response was ordered: by voyage-4 vectors, or by the heuristic alone. */
export const DiscoveryRanking = z.enum(["semantic", "heuristic"]);
export type DiscoveryRanking = z.infer<typeof DiscoveryRanking>;

/** The development-only response header that reports {@link DiscoveryRanking} on `/explore` and `/api/explore/*`. */
export const DISCOVERY_RANKING_HEADER = "x-discovery-ranking";

/**
 * Why a search that could have ranked semantically ranked heuristically. `client_budget`: the caller
 * spent its query embeddings for the minute (COMMS SR2, CAS S30).
 */
export const DiscoveryRankingReason = z.enum(["client_budget"]);
export type DiscoveryRankingReason = z.infer<typeof DiscoveryRankingReason>;

/** The development-only header that carries a {@link DiscoveryRankingReason} beside the ranking. */
export const DISCOVERY_RANKING_REASON_HEADER = "x-discovery-ranking-reason";

/** Query embeddings one caller may cause in a minute (a signed-in user, else a client address). */
export const CLIENT_QUERY_EMBEDDINGS_PER_MINUTE = 30;

/** The Dev Context Switcher's override of `EMBEDDINGS_ENABLED`. Absent = follow the environment. */
export const EmbeddingsOverride = z.enum(["on", "off"]);
export type EmbeddingsOverride = z.infer<typeof EmbeddingsOverride>;

/** The cookie that carries {@link EmbeddingsOverride}. The server honours it in development only. */
export const EMBEDDINGS_OVERRIDE_COOKIE = "pj.dev.embeddings";

/** Read the override from a cookie value; anything unrecognised means "no override", never a guess. */
export function parseEmbeddingsOverride(raw: string | null | undefined): EmbeddingsOverride | null {
	const parsed = EmbeddingsOverride.safeParse(raw?.trim());
	return parsed.success ? parsed.data : null;
}

/**
 * The Dev Context Switcher's override of context-aware ranking (Decision #585): `on` ranks with the
 * viewer's own context even while the embeddings switch is off (it calls Voyage never, only reads
 * stored vectors), `off` never does. Absent = follow the embeddings switch.
 */
export const ContextRankingOverride = z.enum(["on", "off"]);
export type ContextRankingOverride = z.infer<typeof ContextRankingOverride>;

/** The cookie that carries {@link ContextRankingOverride}. The server honours it in development only. */
export const CONTEXT_RANKING_OVERRIDE_COOKIE = "pj.dev.context-ranking";

/** Read the context override from a cookie value; anything unrecognised means "no override". */
export function parseContextRankingOverride(
	raw: string | null | undefined,
): ContextRankingOverride | null {
	const parsed = ContextRankingOverride.safeParse(raw?.trim());
	return parsed.success ? parsed.data : null;
}

/** The effective switch with every input that decided it — the switcher's status line. */
export const EmbeddingsStatusSchema = z.object({
	ranking: DiscoveryRanking,
	/** The override that counted: `null` when there was none, or outside development. */
	override: EmbeddingsOverride.nullable(),
	envEnabled: z.boolean(),
	keyPresent: z.boolean(),
	mocks: z.boolean(),
	supabaseConfigured: z.boolean(),
	model: z.string(),
});
export type EmbeddingsStatus = z.infer<typeof EmbeddingsStatusSchema>;
// #endregion
