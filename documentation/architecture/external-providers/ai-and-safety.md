# Voyage AI and the safety node

Semantic search, and the self-hosted node that screens private content.

Part of [`external-providers.md`](../external-providers.md). Section numbers never change, so cite `external-providers.md §<n>`. The status marks (Shipped, Wired, Stub, Planned, Proposed) are defined there.

## 5. AI and search: Voyage AI

**Authority:** `SYSTEM_ARCHITECTURE.md` §Discovery (Explore) services → "Semantic ranking" and
§Searching & Recommender System; Decision #179.

### 5.1 Architectural role and wiring

Voyage `voyage-4` produces 1024-dimension, unit-length vectors. Discovery blends them into its
heuristic ranking (`SEMANTIC_BLEND_WEIGHT`) and serves the `/view` "Similar" rail from them.

| Concern | File |
| :-- | :-- |
| The single switch | `isEmbeddingsLive(req?)` in `packages/backend/core/supabase.ts` (gate logic in `core/embeddings-gate.ts`) |
| HTTP client (Voyage only, T5) | `services/search/voyage-client.ts` (`VOYAGE_PLATFORM_EMBEDDINGS_URL`) |
| Query embedding, cache, breaker | `services/search/EmbeddingBackendService.ts` |
| Text to embed | `packages/backend/core/embedding-text.ts` |
| Post-commit re-embed | `services/search/embedding-sync.ts` (30 s settle, `REEMBED_SETTLE_MS`) |
| Backfill | `scripts/embeddings-backfill.ts` (`deno task embeddings:backfill`) |
| Scheduled backfill | `services/search/embedding-sync.ts` `runScheduledBackfill` (job `search-embeddings-backfill`) |
| Per-caller query budget | `services/search/EmbeddingBackendService.ts` (30 a minute per caller, `client` from the route) |
| Re-rank | `services/explore/semantic.ts` · `similarity-cache.ts` |

### 5.2 Data contract

- **Sent to the provider:**
  - for documents: the public projection only (`embedding-text.ts`): type label · title · category ·
    skills · tags · summary · search description, capped at 2,000 characters;
  - for queries: the normalised search text. A query shorter than 3 characters, or with no letter,
    is never sent.
  - Every call sends `model: "voyage-4"`, `input_type: "query" | "document"` and
    `output_dimension: 1024`.
- **Stored:** `embedding vector(1024)`, `embedding_model`, `embedding_hash` (the SHA-256 of the
  text) and `embedded_at`, in `search.profiles_index`, `projects_index`, `services_index` and
  `catalogue_index`.
- **Indexes:** HNSW `vector_ip_ops` on all four (`00004004_indexes_search.sql`). Inner product ranks
  as cosine because the vectors are unit length.
- **Doors:**
  - writes go through `search.fn_set_embedding`, service role only;
  - reads go through `search.fn_nearest` and `fn_nearest_to_entity`, which return ids and scores
    over public rows;
  - `anon` and `authenticated` cannot select a vector column.
- **Cache:** a per-isolate LRU (512 entries, 6 h), then the shared tier (7 days; SA §The shared
  tier), under
  `["cache","embeddings",model,dims,"query",sha256(normalised)]`.
- **Excluded by rule:** private projects, messages and any non-public row. Minors are excluded
  structurally (§3.5).

### 5.3 Setup runbook

1. **The host is Voyage AI.** Every call goes to `https://api.voyageai.com` with a Voyage platform
   key (`pa-…`) (Decision #340, ruling T5; #339 (d)). A key of any other shape, an Atlas key
   included, counts as absent, so discovery ranks heuristically and nothing is sent (Decision #412
   (d)). MongoDB Atlas is not a processor. Set `VOYAGE_API_BASE` only to point the client at a mock.
2. Put `VOYAGE_API_KEY` in the host's secret store. It is server-only and never logged.
3. Run `deno task db:reset` (local) or apply the migrations (hosted) so that pgvector and the HNSW
   indexes exist.
4. Run **`deno task embeddings:backfill`**: once per environment, and again after every `db:reset`,
   which empties every vector. After that, the hourly `search-embeddings-backfill` job catches up on
   any item whose text changed while its re-embed was lost: put `SEARCH_CRON_SECRET` (at least 32
   characters) in the host's secret store and in Vault under the same name, beside `CRON_APP_URL`.
   It embeds at most 50 items a run and does nothing while `EMBEDDINGS_ENABLED` is false.
5. Optional: share the query cache between processes through the shared tier (SA §The shared tier):
   Deno KV under `--unstable-kv` (`deno task serve` passes it), or Valkey through
   `SHARED_STORE_URL`. With no store, `openSharedStore` answers `null` and only the memory layer
   runs.
6. Once Voyage's written no-training and retention terms are on file (ruling T5), set
   `EMBEDDINGS_ENABLED=true`.
7. Verify. In development, responses carry `x-discovery-ranking: semantic`, and
   `GET /api/explore/ranking` shows the effective state (404 in production).

**HNSW tuning.**

- The indexes use pgvector's default build parameters.
- `search.fn_nearest` and `search.fn_nearest_to_entity` set `hnsw.ef_search = 200` and
  `hnsw.iterative_scan = relaxed_order` on themselves (Decision #339 ruling N4). The image ships
  pgvector 0.8.2. HNSW post-filters, so at the default of 40 candidates a narrow category starved.
  The iterative scan keeps walking the graph until each branch fills its limit, up to
  `hnsw.max_scan_tuples` (default 20,000). `supabase/probes/search_recall.sql` proves it at 1,000
  and 2,000 rows.
- If a filtered search still returns too few neighbours, raise `hnsw.max_scan_tuples` on those two
  functions before rebuilding anything.
- Measure recall with the `/view` "Similar" rail before and after any change.

**Changing the model or the width.** Change `EMBEDDING_MODEL` / `EMBEDDING_DIMENSIONS`, edit the
`vector(n)` columns in place, then reset and backfill. The KV namespace includes the model and
width, so stale cached vectors are never read.

### 5.4 Resilience

The full behaviour is in the SSOT. In outline:

- a timeout and a deadline;
- up to two retries on 5xx or network errors, and on 429 for documents only;
- a 429 on a query is returned at once with its `Retry-After`;
- a circuit breaker opens after 3 transient failures for 30 s (up to 5 min after a 429);
- a token bucket allows a burst of 20 and refills at 5 per second;
- an open breaker or an empty bucket refuses without touching the network, and the search ranks
  heuristically.

### 5.5 Development and production fallbacks

| Condition | Behaviour |
| :-- | :-- |
| `EMBEDDINGS_ENABLED=false`, or the key absent / placeholder | Byte-for-byte heuristic ranking. Nothing calls Voyage |
| Development, with `pj.dev.embeddings=on` / `off` | Overrides the gate per browser. Production ignores the cookie |
| `USE_MOCKS=true` | Never live |
| Any Voyage or database failure | Heuristic ranking for that request, plus one `[embeddings]` log line |
| Missing vectors (after `db:reset`) | The heuristic "Similar" rail; search ranks heuristically for those items |

---

## 6. Content moderation and upload safety: the safety node

> **As built (2026-10-30; Decision #345).** The node is its own repository, `Projective-Safety`
> ([`build-prompts/trust-safety.md`](../../build-prompts/trust-safety.md) §8).
> Its route contract is that repo's `contract/openapi.yaml`: `GET /healthz`, `POST /scan/file`,
> `POST /scan/large` (a file sold as a product, up to 2147483645 bytes, one at a time; #659),
> `POST /screen/image`, `POST /screen/video`, `POST /presidio/analyzer/analyze`, and the
> `POST /remux/video` its N3 adds. Where this section's examples say `/v1/…`, the contract wins.
> Every verdict carries `{verdict, scores, model, version, ms}`; an engine failure is a typed `503`,
> as is a route whose slots are all taken (`busy`, retryable; contract 0.5.0, TRUST N7), and a
> missing or wrong bearer a typed `401`, never a verdict. That repo's `compose.yaml`,
> `gateway/Caddyfile`, `clamav/clamd.conf` and `safety-api/Dockerfile` are the node's
> configuration; §6.1 keeps the design and does not restate them. The app side is
> `build-prompts/trust-safety.md` (Decision #340).

**Authority:** `SYSTEM_ARCHITECTURE.md` §Contact & financial leakage prevention (Decision #147),
§Content moderation: the Two-Zone model (Decision #148) and §Storage Lifecycle; `PRODUCT_SPEC.md`
§Messaging 1.A–1.C. Both decisions say the queue, the review table, the worker and the env keys are
**not yet designed**. Everything in §6 below is therefore **Proposed** unless it is marked
otherwise.

### 6.1 Topology, sizing and the node's configuration

**Proposal: one private VM** that runs every self-hosted classifier behind **one authenticated
internal endpoint**, as Decision #148 asks. No inference container is reachable from the internet,
and none keeps a payload after it answers.

| Service | Image | RAM (steady) | CPU | Internal port | Egress |
| :-- | :-- | :-- | :-- | :-- | :-- |
| `gateway` | `caddy:2`, pinned by digest | < 100 MB | 0.25 | 8443 | none |
| `presidio-analyzer` | `mcr.microsoft.com/presidio-analyzer`, pinned by digest | ~1.5–2 GB (spaCy `en_core_web_lg`) | 1–2 | 3000 | none |
| `presidio-anonymizer` | `mcr.microsoft.com/presidio-anonymizer`, pinned by digest | ~200 MB | 0.5 | 3000 | none |
| `safety-api` | Projective-built: FastAPI + NudeNet + Presidio Image Redactor + Tesseract + ffmpeg | ~1–1.5 GB | 1–2 | 8080 | none (models baked in) |
| `clamav` | `clamav/clamav:stable`, pinned by digest | ~1.2 GB; about double during a signature reload unless `ConcurrentDatabaseReload no` | 1 | 3310 | `database.clamav.net` |

**Sizing: 4 vCPU and 8 GB RAM.** The SSOT budget ("a 2 GB RAM VPS, ~$10–15/month") was set for
Presidio alone. Adding image screening, OCR and ClamAV does not fit in it. That is a cost-line
change for a human (flag (g)). The alternative is two nodes: text (Presidio) and media (safety-api
plus ClamAV). On the VM, the memory caps add up to 7040 MiB (gateway 128, presidio-analyzer 2048,
presidio-anonymizer 256, safety-api 2048, clamav 2560), each above its service's peak as TRUST N7
measured it under a burst and a signature reload, so the host keeps 1152 MiB (`Projective-Safety`
README, Capacity). A further service needs its own host or a larger one (Decision #580). The committed
`compose.yaml` gives clamav 7168 MiB and a 5 GB tmpfs, so a development machine can spool a
2 GiB file in RAM (#659); on the VM, `compose.vm.yaml` binds that spool to the encrypted scratch
volume `deploy/encrypted-spool.sh` mounts at boot (#660, #661) and returns clamav to 2560 MiB (N7).

**Network and authentication.**

- The app reaches the node over a private link only: the cloud VPC, or WireGuard / Tailscale when
  the app runs elsewhere.
- The gateway binds the private interface, never `0.0.0.0`.
- Every request needs `Authorization: Bearer ${SAFETY_NODE_TOKEN}`. **mTLS is preferred** wherever
  the app's host can present a client certificate.
- clamd's TCP port is **not** exposed. Only `safety-api` reaches it, on the internal Docker network,
  so the node offers one HTTP surface.

**The node's configuration** lives in `Projective-Safety`, not here (Decision #345):

- `compose.yaml`: the five services, every image pinned by digest, their memory caps, and the
  `safety_internal` · `edge` · `updates` networks;
- `gateway/Caddyfile`: the only HTTP surface, with the bearer check through `forward_auth`, the
  per-route body caps and timeouts the contract's `x-gateway` block sets, and typed errors;
- `safety-api/Dockerfile` and `requirements.txt`: Tesseract, ffmpeg and NudeNet, every package
  pinned with `==`, models fetched at build time. OCR text goes to the `presidio-analyzer`
  service, so the image carries no in-process Presidio Image Redactor and no second spaCy model;
- `clamav/clamd.conf`: clamd's limits and the AV-5 macro flag (§6.4).

That repo's README, "Where this differs from the EPI §6.1 reference", lists every departure from
this section's design, including the gateway's outbound access through `edge`, which the host's
firewall closes at deploy (TRUST H3). The reference compose, Caddyfile and Dockerfile that
used to stand here were drafts of those files and are in git history.

**Data-handling rules for the node.**

- No volume holds content, with one exception (#660): on a production node clamd spools a
  scanned file on an encrypted scratch volume whose key is made at boot and never written down,
  wiped after each scan and holding one large scan at a time, so nothing on it is readable once
  the node restarts. Built (#661): `deploy/encrypted-spool.sh`, its systemd unit and
  `compose.vm.yaml`; a missing volume leaves an immutable mount point, so every scan fails closed.
  In development the spool is a tmpfs. `clamav_db` holds signatures only.
- uvicorn's access log is off, and Presidio's log level stays at `WARNING`, so request text never
  reaches a log.
- `safety-api` writes temporary frames to `tmpfs` and deletes them before it answers.
- Images are rebuilt monthly for spaCy, NudeNet and Tesseract updates. A model upgrade is a deploy,
  not a runtime download.

### 6.2 Presidio: Tier 3 leakage scoring (asynchronous, review-only)

**Role.** Score obfuscated contact and payment intent that the regular expressions in Tier 2 miss:
spelled-out numerals, "name at domain dot com", split handles, payment handles, and confusables.
Tier 3 **never edits, deletes or delays a message**. Its output is evidence for the Consequences
ladder (`PRODUCT_SPEC.md` §Messaging 1).

**Wiring (built, T&S SN6, #653).** This reuses the one scheduler, so no new runtime is added (Decision #203):

```text
comms.project_messages / comms.dm_messages
  └─ AFTER INSERT OR UPDATE OF body trigger (protected phase only: same predicate as Tier 2)
       └─ INSERT ops.moderation_queue (message_kind, message_id, reason: 'unmasked' | 'near_miss')
pg_cron ── ops.scheduled_jobs 'moderation-drain' (every minute, http)
  └─ POST /api/ops/cron/moderation?limit=100   Authorization: Bearer MODERATION_CRON_SECRET
       └─ ModerationBackendService.drainQueue()        (services/moderation/, service role)
            1. lease rows: FOR UPDATE SKIP LOCKED, leased_until = now() + 2 min
            2. read the stored body (already Tier-2 masked) and the sender's fragmentation
               window through ops.tier3_window (service role)
            3. normalise as P1d does (normalizePii); the window's join keeps an offset map from
               each character to its message
            4. POST {SAFETY_NODE_URL}/presidio/analyzer/analyze
            5. score (below) → over threshold: one review row (source 'automated') + evidence;
               then the window joined, a finding across messages → one evasion_fragmentation row
            6. delete the queue row, or record the attempt and back off on failure
```

**Schema.** Built (T&S SN6, #653), with its Zod schema (`@projective/types/ops` `tier3.ts`) and
[`database/ops/*`](../../database/ops/Tables.md):

- `ops.moderation_queue`: `id`, `message_kind`, `message_id`, `reason`, `enqueued_at`, `attempts`,
  `leased_until`, `last_error` (`00000013`); its doors `ops.lease_moderation_queue`,
  `ops.complete_moderation_queue`, `ops.retry_moderation_queue` and `ops.tier3_window`
  (`00001665`) are the service role's alone, and no role reads the table.
- **The review sink.** Built (T&S R1; flag (g) ruled by Decision #340 T4): `ops.reports.source` is
  `user` · `automated` · `notice` (#496 (A)), and `reporter_user_id` is set exactly on a `user` row.
  A detector files through `ops.file_automated_finding` (service role) with ids, categories and
  scores only ([`database/ops/Functions.md`](../../database/ops/Functions.md)).

**The analyzer request contract.** Projective's recognisers travel per request as
`ad_hoc_recognizers`. They are version-controlled in TypeScript next to `comms.mask_pii`'s patterns,
and no custom analyzer image is needed. Built: `packages/types/comms/pii-recognizers.ts` holds the six
the node was tuned with, twelve entities in all; the example below is abridged.

```json
{
	"text": "<normalised message body>",
	"language": "en",
	"score_threshold": 0.35,
	"entities": [
		"EMAIL_ADDRESS",
		"PHONE_NUMBER",
		"URL",
		"CREDIT_CARD",
		"IBAN_CODE",
		"CRYPTO",
		"PJ_OBFUSCATED_EMAIL",
		"PJ_SPELLED_NUMBER",
		"PJ_PAYMENT_HANDLE"
	],
	"ad_hoc_recognizers": [
		{
			"name": "pj_obfuscated_email",
			"supported_language": "en",
			"supported_entity": "PJ_OBFUSCATED_EMAIL",
			"patterns": [{
				"name": "at-dot",
				"regex": "\\b[\\w.+-]{2,}\\s*[\\[(]?\\s*(?:at|@)\\s*[\\])]?\\s*[\\w-]{2,}\\s*[\\[(]?\\s*(?:dot|\\.)\\s*[\\])]?\\s*[a-z]{2,}\\b",
				"score": 0.6
			}],
			"context": ["email", "mail", "reach", "contact", "write"]
		},
		{
			"name": "pj_spelled_number",
			"supported_language": "en",
			"supported_entity": "PJ_SPELLED_NUMBER",
			"patterns": [{
				"name": "seven-plus-words",
				"regex": "\\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\\s,.-]*){7,}\\b",
				"score": 0.55
			}],
			"context": ["call", "text", "whatsapp", "phone", "number", "signal", "telegram"]
		},
		{
			"name": "pj_payment_handle",
			"supported_language": "en",
			"supported_entity": "PJ_PAYMENT_HANDLE",
			"patterns": [
				{ "name": "cashtag", "regex": "(?<![\\w$])\\$[A-Za-z][A-Za-z0-9_]{2,19}\\b", "score": 0.5 },
				{
					"name": "pay-link",
					"regex": "\\b(?:paypal\\.me|venmo\\.com|cash\\.app|wise\\.com/pay|revolut\\.me|ko-fi\\.com)/\\S+",
					"score": 0.85
				}
			],
			"context": ["pay", "send", "transfer", "invoice", "outside", "direct"]
		}
	]
}
```

The response is an array of `{ entity_type, start, end, score }`. The worker maps each span back
through the offset map and stores the **category and score**, not the span text. The evidence
snapshot is built server-side from the stored row (the SSOT reporting workflow).

**Scoring.** `leakage = max over findings of (score × category_weight)`. A row goes to review when
`leakage ≥ moderation_tier3_review_threshold`. Thresholds and weights live in
`security.platform_params` (seeded in `00005001`: `moderation_tier3_review_threshold` `0.65`,
`moderation_tier3_category_weights`, 1 for each entity and 0.5 for a bare `URL`, and
`moderation_fragment_window`, 5 minutes and 8 messages). They are tunable configuration, not code (Decision
#148).

**Languages.** The official analyzer image is English only. Projective supports RTL locales and
global currencies. Before launching a non-English market:

- build a derived analyzer image with an NLP config that adds a spaCy model per launch language (or
  a multilingual model);
- send the sender's locale (`org.user_preferences`) as the `language` hint.

Until then, a non-English message is scored by the pattern recognisers only: a known gap, recorded
in SA §Tier 3.

**The Anonymizer's role** is narrow and optional. It produces a **redacted excerpt** wherever a
flagged message is shown to someone who is not a trust-and-safety operator: the "your message was
flagged" notice, and any sample exported for threshold tuning. Operators see the server-built
evidence snapshot, never the anonymised one.

```json
{
	"text": "<excerpt>",
	"analyzer_results": [
		{ "entity_type": "PJ_OBFUSCATED_EMAIL", "start": 14, "end": 39, "score": 0.82 }
	],
	"anonymizers": { "DEFAULT": { "type": "replace", "new_value": "[contact hidden]" } }
}
```

### 6.3 NudeNet and image OCR: the publication gate

**Role.** Screen every object **before** it is written to a public bucket (`avatars`, `showcase`,
`catalogue`, `public_assets`). Screening happens at publication, never in quarantine, so the private
zone stays exempt (Decision #148).

**Hook points:**

- the rendition cut into `avatars` / `showcase` (`services/media/showcase-rendition.ts` `writeRendition`:
  avatars, showcase slots, group photos) and the copy a library picture made Public is served as
  (`services/files/public-copy.ts`, ruling T3 (a));
- the catalogue media writes (`/api/catalogue/media*`), which go through `cutShowcaseRendition` since
  T·E8 (Decision #148 flag (b));
- every `public_assets` write except re-hosted favicons, which are already image-sniffed and capped
  at 64 KiB.

The gate runs on the **decoded** still from `image-worker.ts`. For a video (T&S SN5, #654) it runs on
the poster, screened as a picture of its own, plus the frames `/screen/video` samples from the video
as `POST /remux/video` rewrote it (every tag, chapter and extra stream gone; the answer hash-checked
and re-sniffed in the app), so what is screened is exactly what is published; the poster's tiers are
cut from the screened decode.

**The contract (`safety-api`).**

```http
POST /screen/image HTTP/1.1
Authorization: Bearer XXXX-XXXX
Content-Type: multipart/form-data; boundary=…

image=<decoded PNG/WebP of the original, longest edge ≤ 1280 px>
purpose=avatar|showcase|catalogue|public_asset
moderation_image_thresholds=<optional JSON: the platform_params value; absent → the node's env defaults>
```

A video or GIF goes to `POST /screen/video` (`video`, `purpose`, the same optional
`moderation_image_thresholds`) instead; the node samples its frames per ruling T2 (Decision #340).
Both answer the same envelope:

```json
{
	"verdict": "flagged",
	"scores": {
		"frames": 1,
		"categories": [{ "label": "FEMALE_BREAST_EXPOSED", "score": 0.81, "frame": 0 }],
		"text_entities": [{ "entity_type": "PHONE_NUMBER", "score": 0.74, "frame": 0 }]
	},
	"model": "nudenet+ocr",
	"version": { "nudenet": "3.x / 320n", "ocr": "presidio-image-redactor x.y + tesseract z" },
	"ms": 412
}
```

**Policy.** Thresholds live in `security.platform_params` `moderation_image_thresholds`
(`00005001`, T&S SN3). The app sends them with each request, and the node decides with them; the node's env
holds the table below as the fallback when the field is absent (Decision #345 (e)). A starting
point:

| Signal | Default threshold | Verdict |
| :-- | :-- | :-- |
| `FEMALE_GENITALIA_EXPOSED` · `MALE_GENITALIA_EXPOSED` · `ANUS_EXPOSED` | 0.45 | `flagged` |
| `FEMALE_BREAST_EXPOSED` · `BUTTOCKS_EXPOSED` | 0.60 | `flagged` |
| Any covered or face label | n/a | ignored |
| OCR text entity `EMAIL_ADDRESS` · `PHONE_NUMBER` · `URL` · `CREDIT_CARD` · `IBAN_CODE` · `PJ_PAYMENT_HANDLE` | 0.60 | `flagged` (the public-copy contact ban, Decision #147 §1.B) |

**Outcomes** follow `SYSTEM_ARCHITECTURE.md` §Content moderation, steps 1–4:

- **clean:** cut the tiers, write the object, attach it;
- **flagged:** write no public object, answer 422 with the category, send a correction notice (a
  `comms.fn_notify` type added to the catalog seed), and leave the library original `uploaded`;
- **unavailable:** answer 503, retryable. Nothing publishes unscreened.

**Verdict record (built, T&S SN3).** `files.publication_screenings`: `id`, `item_id`, `purpose`,
`verdict`, `scores jsonb` (Zod-typed; the response's `scores` plus `tier1`, the PII category names
the app's Tier 1 found in `ocr_text`), `model_versions jsonb` (its `version`), `decided_at`,
`actor_user_id`. Every verdict is kept so that a disputed refusal can be audited (Decision #148),
written by `files.record_publication_screening`, which also sends the `publication.refused` notice.
The app's purposes map onto the contract's four: a group photo is screened as `avatar`, a Public
library copy as `public_asset`. `PJ_PAYMENT_HANDLE` in the table above joins once the app sends its
recognisers (T&S SN6): the node refuses a threshold no recogniser in the request supplies.

**The hosted classifier (built, T&S SN4; Decision #340, ruling T2 (b), (c)).** Sightengine is the
ruled stack's second half, not a fallback: it screens what the node does not, and nudity never falls
back to it. A picture the node passed goes to its `check.json` with `models=violence,offensive-2.0`:
the same 1280 px still and, for an animation or a video, the very frames `/screen/video` sampled (its
`return_frames=webp`, contract 0.2.0). Public copy goes to `text/check.json` in ML mode
(`models=general`): a headline, a bio, listing, product, article and service copy and a project's
brief, before it is saved (`services/moderation/public-text-screen.ts`). The thresholds are
`security.platform_params` `moderation_hosted_thresholds` (`00005001`): per class of each model; a
class left out is ignored (a combat sport, a temple's swastika, a raised finger), and `textLanguages`
is sent as the `lang`. A flagged picture is the same 422, notice and automated finding as the node's
(detector `sightengine`, reasons `violence` and `hate`); flagged text is a 422 on the field. A picture
the node refused is not sent. Unavailable, or `HOSTED_MODERATION_LIVE` off in production, is a 503;
development lets it through with one log line and `pj.dev.moderation` decides there. A request can
only be built from a Glass Front target (`glassFrontImage`, `glassFrontText`), so a private file, a
message or a submission cannot reach it (§3.5 rule 2). Sightengine is a sub-processor (§3.4): its
data-processing terms, retention and no-training options are a human's to sign and set before the gate
is turned on.

### 6.4 ClamAV (and VirusTotal): upload hygiene

**Role.** Run a real anti-virus scan between the magic-byte sniff and promotion out of quarantine.

> **As built (T&S SN1, Decision #621).** `services/files/malware-scan.ts` `scanForMalware` is the one
> scan, called by all three hooks below on the bytes they already hold; `core/safety-node.ts` is the
> app's one client of the node (URL, bearer, timeouts, the placeholder rule); the contract's
> `FileScanVerdict` is copied as Zod in `@projective/types/files` (`malware.ts`). The verdict lands on
> the row as `files.items.metadata.av = { engine, db_version, verdict, signature?, flags?, at }`
> (AV-2), which only the server writes. The daily `files-av-rescan` job (`00005060`,
> `FILES_CRON_SECRET`) rescans originals scanned within `av_rescan_days` (`00005001`, 7) under an
> older signature database, and `deno task files:av-backfill` scans those admitted before the scan
> existed (AV-3); a hit tells the file's owner with the mandatory `file.quarantined` notice, once
> per file (PRD-D16, Decision #732). Both read the node's current database from `/healthz`'s
> `details.clamd`, from a `503` too while only a Presidio service is down (contract 0.5.0,
> PRD-D22). SN2 folded the three hooks into one admission sequence (`services/files/admission.ts`,
> #637), where the scan has its one call site.

**Hook points:**

- `services/files/live-uploads.ts` `completeUpload`: after `sniffBytes(...)` refuses executables and
  before the promote;
- `services/contact/live-attachments.ts`: after `classifyContactBytes`;
- `services/media/library.ts` (library originals).

The bytes are already in memory (`downloadObject("quarantine", …)`), so the scan adds one internal
request and no extra storage read.

**The contract.**

```http
POST /scan/file HTTP/1.1
Authorization: Bearer XXXX-XXXX
Content-Type: application/octet-stream
X-Content-SHA256: <hex>
Content-Length: <n>

<file bytes>
```

```json
{
	"verdict": "infected",
	"signature": "Eicar-Test-Signature",
	"flags": [],
	"scores": {},
	"model": "clamav",
	"version": { "clamav": "1.x", "db_version": "27xxx", "db_time": "2026-10-29T03:12:00Z" },
	"ms": 38
}
```

`safety-api` streams the body to clamd with the `zINSTREAM` command: 4-byte big-endian
length-prefixed chunks, ended by a zero-length chunk. It maps `stream: OK` to `clean` and `… FOUND`
to `infected`. `INSTREAM size limit exceeded` answers a typed `413` and a socket error a typed
`503`; neither is a verdict (Decision #345).

**Status mapping.** Use the existing helpers and the real enum (`files.file_status`:
`pending_upload` · `scanning` · `uploaded` · `error` · `quarantined`):

| Verdict | Action |
| :-- | :-- |
| `clean` | Continue to the promote |
| `infected` | `refuse(row, hostile = true, …)`: the quarantine object is deleted and the row becomes `quarantined` with a person-readable reason |
| `503` / unreachable, `MALWARE_SCAN_LIVE=true` | `markRow(id, "pending_upload")` and answer 503. The client retries `uploadComplete` |
| `MALWARE_SCAN_LIVE=false` | Development: skip, with one log line per upload. Production: 503 and nothing promoted; the object stays in quarantine (#621 (A)) |
| `413` (past clamd's stream limit) | `refuse(row, hostile = false, …)`: nothing unscanned is promoted |

**`clamd.conf` essentials.**

- `StreamMaxLength 2048M` and `MaxFileSize 2048M`: a file sold as a product (#659). clamd clamps
  the file limit to 2147483645 bytes, the node's `/scan/large` limit; `/scan/file` keeps 64 MiB in
  safety-api.
- `MaxScanSize 4000M`, `MaxFiles 20000`, `MaxRecursion 16` and `MaxScanTime 840000`: the app's
  archive bounds, and under `/scan/large`'s 870 s.
- `AlertExceedsMax yes`: a file past any limit is `Heuristics.Limits.Exceeded.*`, answered 413, never
  `clean`.
- `ConcurrentDatabaseReload yes` (TRUST N7; was `no`). With `no`, a signature reload paused every scan
  for 131 s on the measured node, and a burst of uploads got 503s meanwhile. With `yes`, clamd keeps
  scanning on the old database while it loads the new one, holding a second copy (about 1 GiB)
  until it is done: 1892 MiB measured, inside clamav's 2560 MiB.
- `AlertEncrypted yes` (Decision #662; was `no`). Password-protected archives are a normal creative
  deliverable, so they are admitted, but never as a plain `clean`: clamd read nothing inside one. It
  raises `Heuristics.Encrypted.*`, the node answers `clean` with `flags: ["encrypted"]`, the row gets
  `metadata.encrypted = true`, and a download of it asks first (`downloadRisk`). The app also marks a
  ZIP with an encrypted entry, a password-saved Office file and an encrypted PDF itself
  (`isPasswordProtected`), so the mark survives a development build that skips the node. **Deploy the
  app first:** it reads a flag it does not know as a broken answer and fails closed.
- freshclam runs inside the image. Alert when `db_time` is older than 48 h: the app writes an
  `ops.log_entries` `warn` row with `scope = 'files.malware_scan'`. Not 24 h: the daily database is
  published about once a day, so a healthy node's `db_time` is already past 24 h just before the
  next release (Decision #345).

**VirusTotal: hash lookups only, and only under a Premium licence.**

- The public VirusTotal API is licensed for non-commercial use and rate-limited.
- **Uploading** a file shares it with VirusTotal's community, which would publish a client's private
  file. Never call `POST /files`.
- If a second opinion is ever wanted, call `GET https://www.virustotal.com/api/v3/files/{sha256}`
  with `x-apikey`, which sends a hash only, and only under a Premium agreement. Recommendation:
  **leave it off for the MVP.** `VIRUSTOTAL_API_KEY` stays out of the env contract.

**Development.** Upload the EICAR test file and expect `quarantined`. Set `pj.dev.malware` to
exercise each branch without the node.

### 6.5 Link safety: Google Web Risk

**Built (Decision #128, #314):**

- `link-guards.ts`: refuses IP literals, credentials in the URL, look-alike hosts, non-standard
  ports, and loopback, link-local (including `169.254.169.254`), private, CGNAT, unique-local,
  multicast, reserved and unspecified ranges, including mapped, NAT64, 6to4 and Teredo forms.
- `link-fetch.ts`: `https:` only. Resolves DNS first and refuses the whole host if **any** answer is
  forbidden (the DNS-rebinding guard). Then connects to the **pinned, checked address** with
  `node:tls` (`pinnedTlsOptions`), so SNI and certificate checks still name the host. Re-validates
  every redirect (2 at most), has a 5 s deadline and a stream-enforced 512 KiB cap.
- `link-favicon.ts`: **re-hosts** the favicon into `public_assets` (the same guarded fetch, an image
  sniff, 64 KiB) so viewers' IP addresses never reach the link author's host.
- Verdict cache: safe 1 h · flagged 24 h, never past the listing's `expireTime` · unscannable 10
  min. A link stays `pending` behind `/exit` until the service role writes its verdict.
- **No check, no `safe` (Decision #624, LK1).** A page that answers is `safe` only when Web Risk
  answered `clean`. With no key, a placeholder, a timeout or an error it is `unscannable` ("We
  couldn't check this site's reputation"), titled from its URL, and its pictures are never fetched.
  A stored `unscannable` verdict in `/files` is rescanned by the next read once it is 30 minutes old
  (`link-rescan.ts`). Production with no key prints one boot warning, and a key Web Risk refuses
  (401 / 403) is logged once, by its status alone; links still open, through `/exit`.

**Why Web Risk (flag (c), ruling T5).** Google licenses the Safe Browsing APIs for
**non-commercial** use and points commercial users to the **Web Risk API**. Projective is
commercial, so `services/files/link-reputation.ts` calls Web Risk. The env name
`LINK_SAFETY_API_KEY` is provider-neutral and stayed.

| Item | Before (Safe Browsing v4) | Built (Web Risk) |
| :-- | :-- | :-- |
| Endpoint | `POST https://safebrowsing.googleapis.com/v4/threatMatches:find` | `GET https://webrisk.googleapis.com/v1/uris:search?uri=<enc>&threatTypes=MALWARE&threatTypes=SOCIAL_ENGINEERING&threatTypes=UNWANTED_SOFTWARE` |
| Auth | `?key=` query | `x-goog-api-key` header (keeps the key out of URL logs) |
| Clean | `{}` | `{}` |
| Listed | `{ matches: [{ threatType }] }` | `{ threat: { threatTypes: [...], expireTime } }`; the flagged-verdict TTL is capped at it |
| Timeout | 2.5 s → `unavailable` | unchanged |

**Setup.**

1. Create a Google Cloud project per environment and enable billing (Web Risk has a free monthly
   tier; check current pricing).
2. Enable the **Web Risk API**.
3. Create an API key **restricted to the Web Risk API** and to the app's egress IPs. Store it in
   `LINK_SAFETY_API_KEY`.
4. Set `FILES_BACKEND_LIVE=true` for the live fetch path.

**Development.** With `FILES_BACKEND_LIVE=false` the scan is offline: the Safe Browsing test host is
`blocked`, a suspicious shape is `suspicious`, and anything else is `unscannable` ("link checks are
off in this environment"), never `safe`. No network is touched.

### 6.6 Development and production summary for the safety node

| Environment | Presidio Tier 3 | Publication gate | Malware scan |
| :-- | :-- | :-- | :-- |
| `dev:mock` / gates off | No queue drained | `pj.dev.moderation` decides; `auto` = unscreened, one log line | `pj.dev.malware` decides; `auto` = skip |
| `dev` + local node | `docker compose up`; `SAFETY_NODE_URL=http://127.0.0.1:8443` | Real verdicts | Real clamd, EICAR test |
| Staging | Real node, shadow mode (reviews created, nobody notified) | Enforced | Enforced |
| Production | Enforced | Enforced, fail closed | Enforced, fail closed |
