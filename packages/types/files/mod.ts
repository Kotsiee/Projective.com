/**
 * `@projective/types/files` — the asset domain barrel.
 *
 * Two layers, deliberately separated:
 *
 *   * **Storage plumbing** — the bucket registry, access tiers, size/MIME limits and the path builders
 *     that emit the RLS anchor the storage policies key on ({@link ./storage.ts}). Kept in lockstep
 *     with `00005040_seed_storage_buckets.sql`, `00002017_policies_storage.sql` and
 *     `documentation/database/files/Storage.md`.
 *   * **The asset model** — what a thing IS ({@link ./kinds.ts}, {@link ./categories.ts}), the
 *     universal row every card, table, preview and picker renders ({@link ./assets.ts}), what was read
 *     out of its bytes at upload time ({@link ./metadata.ts}), the folders
 *     and navigation tree it sits in ({@link ./folders.ts}), and the four concerns that surround it:
 *     the allowance it consumes ({@link ./quota.ts}), the read-only capability URLs it can be shared
 *     through ({@link ./sharing.ts}), the content-addressed duplicate check that precedes an upload
 *     ({@link ./dedup.ts}), the ledger of who took a copy ({@link ./downloads.ts}), and the
 *     init/ticket/complete handshake plus every mutation that writes it ({@link ./upload.ts}).
 *
 * The projects domain NARROWS this model rather than forking it (`projects/files.ts` re-expresses
 * `FileItemSchema` as `AssetItemSchema` with message provenance re-mandated), so the dependency edge
 * runs projects → files and never back.
 *
 * @module
 */
export * from "./kinds.ts";
export * from "./storage.ts";
export * from "./categories.ts";
export * from "./accept.ts";
export * from "./accept-tree.ts";
export * from "./assets.ts";
export * from "./metadata.ts";
export * from "./malware.ts";
export * from "./holds.ts";
export * from "./screening.ts";
export * from "./message-screening.ts";
export * from "./aspect.ts";
export * from "./folders.ts";
export * from "./listing.ts";
export * from "./quota.ts";
export * from "./sharing.ts";
export * from "./dedup.ts";
export * from "./downloads.ts";
export * from "./download-risk.ts";
export * from "./upload.ts";
export * from "./variants.ts";
export * from "./crop.ts";
export * from "./sniff.ts";
export * from "./inspect.ts";
export * from "./embed.ts";
export * from "./families.ts";
export * from "./software.ts";
export * from "./blurhash.ts";
export * from "./colors.ts";
export * from "./library.ts";
export * from "./access.ts";
