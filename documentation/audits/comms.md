# Messaging, notifications, files and search: open findings

> **Evaluation, not binding.** What the 2026-10 and 2026-11 audit of messaging and the inbox, the notification engine, file storage and streaming, and discovery search. Anything an attacker can reach is in [`trust-safety.md`](trust-safety.md) found and nobody has
> closed yet. Work orders: [`build-prompts/comms.md`](../build-prompts/comms.md).
> Rulings: #339, indexed in [`rulings.md`](rulings.md).
>
> Cited elsewhere as **CAS**. Short names and file codes: [`README.md`](README.md). Findings `M` (messaging), `N` (notifications), `F` (files), `S` (search), `D` (design); Decision #339's flags `(a)`–`(n)`.
>
> The full audit, with its evidence, option analyses and fixed findings: `git show d684ae86:documentation/architecture/COMMUNICATIONS_ASSETS_SEARCH_AUDIT.md`.
> Section numbers below are that text's.

## Open findings

### 1.1 Addressing and the unified-thread promise

| # | Capability | Spec | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| M2 | One chat stack everywhere | ROUTING:152 | `ConversationChat` wraps the project `ChatFeed` verbatim (`ConversationChat.island.tsx:18-25`); rooms, DMs and entity channels share `ChatFeed` + `ChatComposer` — but pass `projectId={conversationId}` | ✅ (naming debt) | Open (no prompt) — naming debt only |

### 1.2 Real-time delivery

| # | Capability | Spec | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| M8 | Presence, typing, read receipts | PS:3566 (`usePresence`) | None. `usePresence` is an overlay mount hook in `@projective/ui/overlay`; presence is hard-coded `online: false` | ❌ | Open (no prompt) — SSE is "later" under N2; COMMS MS5 hid the dead switches (D1, #595) |

### 1.3 Message lifecycle

| # | Capability | Spec | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| M10 | Read marks / unread | PS:1135-1139 | `dm_participants.last_read_at` has no writer (no RPC, no policy), so on the live path **every thread with a message is unread forever** (`msg/live-queries.ts:421-424`); project rooms always report `unread: false` (`live-detail.ts:327-330`) | ❌ | Partly fixed (DM threads: `comms.mark_dm_read`, Wave 0, `48c1d1a5`; since SAC3 written by the chat island's `POST /api/messaging/conversations/[id]/read` once the thread has painted in a visible tab, never by the page's GET, PRD-C11) · project-room read marks Open (no writer, no prompt) |

### 1.4 Service and route quality

| # | Check | Evidence | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| M21 | Zod at the route | GET routes hand-parse queries (`api/messaging/messages.ts:25-33`, `conversation.ts`, `contacts.ts`, `members.ts`, `context.ts`, `messages/[id]/pin.ts`) | ⚠️ | Open (no prompt) |

### 2.2 `comms.fn_notify` execution

| # | Capability | Spec | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| N4 | Payload hygiene | — | Copied verbatim from the caller. No `message.*` emitter exists, and the `application.received` excerpts are masked first (`00001130:1143-1144`). But `enterprise.domain_colleague` puts a newcomer's full email in the body (`services/auth/AuthBackendService.ts:503-513`) — already Decision #336 (e) / IW-H1 | ⚠️ | Open (no prompt); the domain-colleague half is IWA's (FQ S7 (a): the alerts stay off until rebuilt on verified domains) |
| N5 | Callers | — | ~70 SQL call sites across org, projects, finance, scheduling, ops and community; one TypeScript caller (service role); zero from messaging. Legacy underscored keys still emitted (`00001150:1256, 1643, 1696`; Decision #57 (a)) | ⚠️ | Open (no prompt); messaging's callers → COMMS MS4 |
| N7 | Action URLs follow Decision #88 | — | 39 templates build `/projects/{context_id}` uuid links that #88 says 404; the emitters checked pass an explicit slug URL, so this is latent | ⚠️ | `message.*` Fixed (COMMS MS4, #590: the three templates are NULL); the rest Open (no prompt) |

### 2.3 Transports

| Transport | Designed | Built | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| SMS | Security and time-critical alerts | Enum, preferences and Settings UI only; 0 catalog rows | ❌ | Ruled → P3 (n): built now on `XXXX-XXXX` placeholders, the toggle shown only once Twilio is configured · Open → COMMS NT5 |

### 3.2 Sniff and decode

| # | Capability | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| F9 | Formats | Stills decoded: JPEG, PNG, GIF, WebP. Video: container sniff + client-supplied poster (`media/library.ts:596-607`). HEIC / TIFF / PSD: stored preview only (PS:3317) | ⚠️ — PS promises HEIC/TIFF/PSD previews the server never cuts | Open (no prompt) |

### 3.4 The streaming proxy — `/api/media/proxy/[fileId]`

| # | Capability | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| F21 | Caching | `private, no-transform, max-age=3600` + `vary: cookie`; share reads `no-store` (`stream.ts:126`). A revoked reader keeps a cached copy for up to an hour | ⚠️ — `max-age=300` or `no-cache` + ETag | Open (no prompt) |
| F22 | Rate limit | 1,200/min sliding window, in-memory per process (`stream.ts:181`) | ⚠️ | Open (no prompt) |

### 3.5 The File Inspector — `/inspect/[fileSlug]` (a `fil-` slug since #563)

| # | Capability | Spec | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| F28 | Script vectors | — | Markdown through DOMPurify (`markdown-runtime.ts:127`); SVG only via `<img>`; DOCX altChunks off, links vetted, scripts stripped — but `harden()` runs **after** insertion into the live DOM (`docx-runtime.ts:54-93`) | ✅ / ⚠️ — render into a detached node, harden, then adopt | Open (no prompt) |

### 3.6 The `/files` hub

| # | Capability | Spec | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| F31 | URL state | ROUTING:114-115, 470-472 | Folders are path segments (`/files/a/b`); the team and business drive uses `?path=` (#315). Sort, search and facets are client signals (`files-state.ts:116-137`) | ⚠️ #315 flag (a) still open | Ruled → P7 · Partly fixed (the facets are in the URL, `4a6211df`) · sort and search Open (no prompt) |
| F33 | Service quality | — | Thin routes with Zod (`api/files/upload-init.ts:48`, `visibility.ts`, `list.ts`); islands never touch Supabase. The `live-*` modules redeclare a local `Result<T>` instead of `ServiceResult<T>` (`live-uploads.ts:48-53`); media routes import `@features/profile/core/respond.ts` | ⚠️ minor | Open (no prompt) |

### 4.2 `search.fn_nearest` and `search.fn_nearest_to_entity`

| # | Capability | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| S12 | Bounds | `k` clamped 1..100 (F1400:1006, :1033); `p_exclude` unbounded | ✅ / P3 | Open (no prompt) (`p_exclude`) |

### 4.3 Index maintenance

| # | Capability | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| S13 | Lexical index | `fts` + GIN maintained by the sync triggers (F1400:70-329; `00001800:10-39`) — but the live lexical match is a JavaScript substring AND over title, owner, summary, skills and category (`explore/query.ts:165-176`). `fts` is read only by the two dead definers (SEC E5) | 📄 dead weight | Partly: the two definers deleted (Q0.2 (f), T·E8 `dd4206d3`), so `fts` now has no reader · Open (no prompt) |
| S18 | Articles | No live write path, so articles are embedded only by the backfill (Decision #179 flag (e)) | ⚠️ known | Open (no prompt) |

### 4.4 Ranking

| # | Capability | Spec | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| S25 | Personalisation | SA:2335-2339 (user vectors) | Empty hook region (`ExploreBackendService.ts:403-404`); personal rails use `interest_history × relevance` (`explore/personalise.ts:153-160`) | 📄 (#339 (c)) | Ruled → P3: build now (not ⭐ Planned) · Closed → COMMS SR3 (#585: ruled A, 0.25); SR4 adds $W_i$ and the Reliability Index (#338 P4) |

### 4.5 Failure modes, cost and privacy

| # | Capability | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| S32 | Processor disclosure | The privacy page names Voyage AI (`features/legal/core/content/privacy.ts:172`), but the default endpoint is MongoDB Atlas; EPI §3.4 lists "Voyage AI / MongoDB Atlas" and asks for written no-training terms before `EMBEDDINGS_ENABLED` goes on | ⚠️ (#339 (d)) | Fixed (T·W1, `bc805dff`: every call goes to Voyage) · 🧑 the no-training terms before `EMBEDDINGS_ENABLED` |

### 4.6 `/explore` front end

| # | Capability | Implementation | Audit | Status |
| :-- | :-- | :-- | :-- | :-- |
| S39 | Tests | semantic 15, ranking 12, query 7, personalise 11, EmbeddingBackendService 34, embedding-sync 5, gate 8 — **none** for `semanticSimilarTo`, and no SQL test of `fn_nearest` visibility | ⚠️ | Open (no prompt) |

### 5. Design-system & routing defect log

| # | Defect | Gate | Evidence | Fix | Status |
| :-- | :-- | :-- | :-- | :-- | :-- |
| D4 | `.apk__title`, an `h2`, at `--fw-bold` | §3.8 | `asset-picker.css:115` (`AssetPicker.island.tsx:1895`) | `--fw-semibold` (or the section-header register) | Open (no prompt) |
| D5 | SMS rendered as a selectable transport that can never send | §3.11 | Settings notification matrix; §2.3 | Lock with a reason, or remove until §2.5 step 5 | Ruled → P3 (n): shown only once Twilio is configured · Open → COMMS NT5 |
| D8 | `/files` sort, search and facets held in client signals rather than the URL | URL-addressable state | F31 | Owner ruling pending (#315 (a)) | Ruled → P7 · Partly fixed (the facets are in the URL, `4a6211df`) · Open (no prompt) |

### 7. Decision #339 — communications, assets & search flags

| Flag | Question | Proposal | Ruled (FQ Part C) | Status |
| :-- | :-- | :-- | :-- | :-- |
| (d) | Voyage is the disclosed processor; the default endpoint is MongoDB Atlas (SA:3639; `voyage-client.ts:26-37`) | Disclose MongoDB as the processor when an Atlas key is used, or pin `VOYAGE_API_BASE` to Voyage | T5: pin to Voyage | Fixed (T·W1, `bc805dff`); 🧑 no-training terms before `EMBEDDINGS_ENABLED` |
| (j) | SA:683-684 calls for end-to-end AES-GCM encryption of private messages; PS §Messaging 1.A relies on the database reading plaintext bodies (masking, search, previews), and E2EE is not implemented | Owner ruling; recommended: drop E2EE from SA — server-side masking and dispute evidence (PS §Dispute Resolution) require plaintext; keep encryption at rest | P3: Planned after MVP (not ⭐ "drop"), encryption at rest now | Open → COMMS Z1 (marks SA's two E2EE passages Planned) |
| (n) | PS:1239 promises SMS; 0 catalog rows route to it | Correct PS until §2.5 step 5 | P3 (n): build now on placeholders | Open → COMMS NT5 |

### 8. Remediation map

| ID(s) | Priority | Prompt | Status |
| :-- | :-- | :-- | :-- |
| M24, M10, M5 | P1 | Wave 0 S-A3 | Fixed (`48c1d1a5`); M10's project-room half Open (no prompt) |
| F14 | P1 | PROJECTS FL1; T·SN2 | Partly fixed (#564; SN2's sweep releases stale reservations, #637) · Open → #58 flip |
| D1, D2, D5 | P1 | COMMS MS3, MS4, MS5; NT5 | D1, D2 Fixed (D1: Chat sound, MS3 #591; New messages, Mentions, Group activity, MS4 #590; Read receipts and Typing indicator hidden until presence exists, MS5 #595; D2: MS5 #595) · D5 Open → NT5 |
| §6.1 (M1, M3, M4) | P2 | COMMS MS1, MS2 | Ruled N1 · Open |
| §2.5 transports (email → web push → SMS; the signed webhook) | P2 | COMMS NT2–NT5 | Partly fixed (NT3 step 1, `527b4cd6`) · Open → NT2–NT5 |
| F20, F21, F23, F26, F28, F29 | P2 | PROJECTS FL3 (F20, F26) | F20, F26 Closed (#563); F29 Fixed (`12a80862`); F21, F23, F28 Open (no prompt) |
| S21, S39 | P2 | DS1 (S21) | S21 Fixed (#459) · S39 Open (no prompt) |
| D4, M21 | P3 | — | Open (no prompt) |
| D9, M4 | P3 | COMMS MS2 (M4 also MS1) | Open |
| N7 | P3 | COMMS MS4 (`message.*` only) | `message.*` Fixed (MS4, #590); the rest Open (no prompt) |
| Doc corrections after #339 | P3 | Wave 1.1 (Q0.4); COMMS Z1 | Partly fixed ((e), (i), (k), (l) in `94d22e84`) · Open → Z1 |

## The work order has landed, the finding is not re-checked

The last sweep left these open, waiting on a prompt that has since landed. Check the code before you
rely on either state; the track's docs sweep closes them.

- §1.1: M1, M3, M4
- §1.3: M12, M13, M16
- §1.4: M25
- §2.3: Push, Email
- §2.4: N8, N11
- §3.2: F8
- §3.3: F13, F14
- §4.1: S3, S7
- §4.2: S11
- §4.3: S14
- §4.5: S30, S33
- §4.6: S37
- §5: D1, D2, D3, D9
- §7: (f), (g), (h), (l), (m)
- §8: N8, S11, S14, S37, S30, F13, S3

## Closed

Fixed, ruled with nothing to build, superseded, or compliant when audited.

- §1.1: M5
- §1.2: M6, M7, M9
- §1.3: M11, M14, M15, M17, M18, M19
- §1.4: M20, M22, M23, M24
- §2.2: N1, N2, N3, N6
- §2.3: In-app
- §2.4: N9, N10, N12
- §3.1: F1, F2, F3, F4
- §3.2: F5, F6, F7, F10
- §3.3: F11, F12, F15
- §3.4: F16, F17, F18, F19, F20, F23
- §3.5: F24, F25, F26, F27, F29, F30
- §3.6: F32
- §4.1: S1, S2, S4, S5, S6
- §4.2: S8, S9, S10
- §4.3: S15, S16, S17
- §4.4: S19, S20, S21, S22, S23, S24
- §4.5: S26, S27, S28, S29, S31
- §4.6: S34, S35, S36, S38
- §5: D6, D7
- §7: (a), (b), (c), (e), (i), (k)
- §8: SEC §8 P0 block, M6, M7, N12, N1, N9, N10, F15, M11, M15, M18, M12, M13, M16, §6.4 one admission contract, S24, D3, D6, D7
