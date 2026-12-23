# API routes: account, profile and settings

`/api/auth/*`, profile and media, the settings engine, Saved, and asset delivery.

Part of [`ROUTING.md`](../ROUTING.md). Section names never change, so cite `ROUTING.md §<section>`.

## The owner edits their profile in place

`/:handle` is both the page visitors read and the page its owner edits (Decision #439, superseding
the Preview · Edit · Availability owner nav of #408). There is no owner route: the owner's page is
the visitor's layout with each block's pencil swapping it for its form in place, and ownership is
the live read's `viewer.isOwner`, with the owner's edit model read once by
`[handle]/_middleware.ts` (`ctx.state.profileEdit`) for the in-place editors. A visitor's page holds
none of the owner markup.

**Edit mode and Visitor preview (Decision #689).** The owner's page has two modes on the same
addresses. Edit mode is the default. **`?preview=1`** is Visitor preview: the page exactly as a
visitor reads it, all four sections. It is honoured on `/:handle` and every `/:handle/:tab`, and
only for the owner; a visitor's `?preview=1` changes nothing. The Preview toggle writes or removes
it with `replaceState`, and a section switch keeps it. In Edit mode only Work and Experience are
tabs, so `/:handle/reviews` and `/:handle/posts` open in Visitor preview for the owner (there is no
edit-mode view of a section the owner does not fill); leaving preview there lands on Work
(`replaceState`). Any other value is Edit mode. A block anchor is a request to edit, so it opens in
Edit mode whatever the query says. Builders: `opensInPreview` · `PREVIEW_PARAM`
(`features/profile/core/owner-edit.ts`).

**Block anchors.** A block's editor is addressable by fragment, so a link elsewhere can open it:
`/:handle#basics` (the name) · `#headline` · `#story` (Decision #689; `#about` still opens the
headline, for links already in the world) · `#location` · `#availability` ·
`#skills` · `#languages` · `#showcase` · `#work` (opens Add work) on `/:handle`, and
`/:handle/experience#experience`; `#privacy` opens Settings → Profile as the contextual modal. A
fragment no block on the page owns is ignored, and a taken fragment is an instruction, not page
state: it is stripped with `replaceState` (the `?add=1` precedent), so a reload does not reopen the
editor. Builder: `ownerBlockHref` (`features/profile/core/owner-edit.ts`); the kind decides the
blocks (`editAnchorsFor`, matching `ProfileEditModel.sections`).

**Retired.** `/:handle/edit` **308s** to `/:handle`, query kept; the browser carries an old fragment
across, so `/:handle/edit#skills` still opens the skills editor. `/:handle/edit/availability`
**308s** to `/:handle#availability`. Settings → Profile (visibility, display switches), Settings →
Account (the handle) and Settings → Scheduling (call terms) hold the account-level settings the old
pages carried.

## Auth API (`/api/auth/*`)

Thin routes over the fat `AuthBackendService`, all gated by `AUTH_BACKEND_LIVE` (stub otherwise).
Every `POST` is throttled per client, and per identifier where it names one, with a uniform `429` +
`Retry-After` (`features/auth/core/throttle.ts`, IW-H3; a throttled confirm press `303`s back to its
page instead), and `routes/api/auth/_middleware.ts` forwards the
caller's address to GoTrue as `X-Forwarded-For`. The route list is the code's (IDG §4.5); the flows
are in `SYSTEM_ARCHITECTURE.md` §Authentication & Identity.

| Route | Method | Purpose |
| :-- | :-- | :-- |
| `/api/auth/login` | `POST` | Email-or-`@handle` password sign-in; one generic refusal for every failure but a bot check |
| `/api/auth/join` | `POST` | Sign-up, or a signed-in completion (re-issues the session, #666); under-13 DoB locks `/join` |
| `/api/auth/verify` | `POST` | The 6-digit email code |
| `/api/auth/resend` | `POST` | Re-send the code; always reports success, except a failed bot check (#447) |
| `/api/auth/captcha` | `GET` | The public Turnstile site key for the sign-in dialog (`no-store`, Decision #447) |
| `/api/auth/verification-status` | `GET` | `/verify`'s confirmation poll, keyed on the `pj_pending_verification` cookie (Decision #185) |
| `/api/auth/confirm` | `POST` | `/verify/confirm`'s Confirm press (a form body): spends the token, session cookies (#445) |
| `/api/auth/confirm` | `GET` | Spends nothing: `303` to `/verify/confirm` with the same query (links mailed before #445) |
| `/api/auth/forgot-password` | `POST` | Begin recovery; anti-enumeration (always the same answer) |
| `/api/auth/reset` | `POST` | The recovery code plus the new password |
| `/api/auth/oauth/google` | `GET` | Google OAuth entry (PKCE; sets the verifier cookie) |
| `/api/auth/oauth/one-tap` | `GET` | Google One Tap's hashed nonce; the raw one in an `HttpOnly` cookie; `404` while off (#665) |
| `/api/auth/oauth/one-tap` | `POST` | Exchange a One Tap ID token (GoTrue, nonce-checked); lands as the callback does (#665) |
| `/api/auth/sso` | `POST` | Enterprise SSO discovery by corporate domain; `404` while `AUTH_SSO_ENABLED` is off (SSO1) |
| `/api/auth/callback` | `GET` | The OAuth / SSO PKCE callback; a Settings connect that fails returns `?connect=failed` |
| `/api/auth/refresh` | `POST` | Silent session renewal for the client 401 interceptor |
| `/api/auth/logout` | `POST` | End the session |

**Two-step verification (`/api/auth/mfa/*`, Decision #336 ruling I3; Decision #612).** Thin routes over
`MfaBackendService`, which calls GoTrue's factor API under the person's own token (`503` when the
auth backend is the stub). A `401` with `stepUp: true` asks the caller to verify a code first: the
island opens `StepUpDialog` and retries once (`features/auth/core/two-step-client.ts`).

| Route | Method | Purpose |
| :-- | :-- | :-- |
| `/api/auth/mfa/factors` | `GET` | The person's authenticators (verified first) and the session's `aal` |
| `/api/auth/mfa/enroll` | `POST` | `{ name }` → the QR code and secret, shown once; `name` taken 422, too many 409 |
| `/api/auth/mfa/verify` | `POST` | `{ factorId, code }`: confirms an authenticator, answers the sign-in code step or steps up; the `two_step` throttle (every wrong code per account); the `aal2` session's cookies ride the answer |
| `/api/auth/mfa/unenroll` | `POST` | `{ factorId }`: removes one; a verified one from an `aal1` session is `401 { stepUp: true }` |
| `/api/auth/mfa/recovery` | `POST` | `{ password, captchaToken? }`: a lost authenticator; the `reauth` throttle; mails a code to the sign-in address and sets `pj_two_step_recovery` (HttpOnly, `SameSite=Strict`, this path only, 10 min) |
| `/api/auth/mfa/recovery/confirm` | `POST` | `{ code }`: a right code records the reset request for an operator and drops the cookie; wrong 422, expired 410, none asked for 409 |
| `/api/auth/mfa/resets` | `GET` | Operators: every open reset request (`security.list_mfa_reset_requests`; 403 otherwise) |
| `/api/auth/mfa/resets/[userId]` | `POST` | Operators: `{ method, reverified: true }` resets one person (`security.record_mfa_reset`, then GoTrue's admin factor delete); no open request 409, wrong method 422 |

**The six sensitive actions (Decision #729; IDENTITY MFA2).** Before their service runs, these
routes check that the session was not signed out elsewhere (`security.fn_session_is_live`, held 30 s
per session id) and that a code was given within `step_up_window_minutes` (10)
(`apps/web/utils/sensitive-guard.ts`). A withdrawal: `POST /api/wallet/payouts` and
`POST /api/wallet/action` with `withdraw`. The payout account: `POST /api/finance/connect/onboarding`
and `GET /api/finance/connect/refresh`. `POST /api/workspace/transfer-ownership`. A co-owner grant:
`POST /api/workspace/member` checks the session at the route, and `org.fn_assert_reserved_change`
asks for the code when a reserved right is added. An erasure: `POST /api/user/lifecycle` with the
account scope or `explicit`. `POST /api/user/emails/[id]/sign-in`. Their SQL doors assert the same
(`security.fn_assert_step_up`, `PT401`). The answer is `401 { ok: false, message, reason, stepUp: true }`
with `x-pj-step-up: <reason>` and `cache-control: no-store`: `step_up_required` asks for a code,
`two_step_required` asks the person to turn two-step verification on first. An erasure and a
sign-in change admit a person with no authenticator on a re-check of their own: the current
password, or for an erasure by an account that only signs in with Google a fresh Google sign-in
(Decision #743). `apiFetch` returns a 401 carrying that header
as it is, never refreshing or redirecting to sign-in, and the island's `runWithStepUp` opens
`StepUpDialog` and retries once. A session signed out elsewhere answers
`401 { ok: false, message, reason: "session_revoked" }` and clears the session cookies; a check that
cannot run answers `503` (fail closed). The refresh `GET` is a redirect, so it carries the question
to its landing as `?payouts=step_up_required` or `?payouts=two_step_required`.

## Profile and media API

| Route | Methods | Purpose |
| :-- | :-- | :-- |
| `/api/profile/[handle]` | `GET · HEAD · OPTIONS` | The profile overview / a section payload (`?tab=`), through the shared read-endpoint factory (ETag, 304). |
| `/api/profile/[handle]/save` | `POST` | Owner edits → `org.save_profile`; answers the fresh edit model. Refusals are field-keyed 422s. |
| `/api/profile/[handle]/media` | `POST` | Cut an avatar or showcase rendition from a library asset (crop in source pixels) and attach it. |
| `/api/profile/[handle]/showcase` | `PUT` | Reorder / empty showcase slots → `org.save_showcase`. |
| `/api/profile/[handle]/portfolio` | `POST` | Create or edit one portfolio piece (`SavePortfolioPieceSchema`; a new piece needs a cover cut from a library asset) → `org.save_portfolio_piece`; answers the owner's portfolio as stored. Freelancers only (Decision #439). |
| `/api/profile/[handle]/portfolio/archive` | `POST {id}` | Archive one portfolio piece → `org.archive_portfolio_piece`; answers the owner's portfolio as stored. |
| `/api/profile/[handle]/availability` | `GET` (`no-store`) · `PUT` | The owner's schedule, weekly hours and call terms → `scheduling.save_owner_availability`. |
| `/api/profile/[handle]/follow` | `POST {follow}` | Follow / unfollow as the caller (idempotent; following yourself is refused). |
| `/api/profile/[handle]/connections` | `GET ?direction=&cursor=` | One page of the profile's `followers` or (a person's) `following` (Decision #180): `ProfileConnectionsParamsSchema` → `ProfileBackendService.connections` → `org.profile_follows` edges + `org.get_profile_cards` (a profile the caller may not see is left out) → `{ data: { items, nextCursor } }`, keyset on the follow instant. Public, like the edge. |
| `/api/lookup/[kind]` | `GET ?q=&issuer=&limit=` | The profile directories' suggestions for the Add education ⁄ role ⁄ certification dialogs (Decision #694). `:kind` ∈ `universities` · `organizations` · `issuers` · `certifications` · `qualifications` · `fields` · `roles` (else 422); `DirectoryLookupQuerySchema` → `lookupDirectory` (`services/profile/directory.ts`) → the `org.lookup_*` functions in the caller's JWT → `{ data: { kind, options } }`, each option `{id, label, meta[], logo?, source?, issuer?}`. Signed-in only (401); a query under the kind's minimum answers no options. `private, max-age=300`. |
| `/api/lookup/logo/[domain]` | `GET` · `HEAD` | A directory row's logo, same-origin (Decision #694 (C)): a `302` to the platform's own `public_assets` copy (`public, max-age=86400`), fetched and re-hosted once by `directoryLogo` (`directory-logo.ts`) the first time it is asked for; `404` (`max-age=3600`) when the domain is in no directory or has no usable icon. A visitor's browser never loads a third party's URL. |
| `/api/media/library` | `GET` (`no-store`) | The caller's own library images and videos, newest first, keyset-paged. |
| `/api/media/upload-init` | `POST` | Declare an upload: a `pending_upload` row in `quarantine` + a signed upload URL. |
| `/api/media/upload-complete` | `POST` | Run the pipeline: claim → sniff → decode → WebP tiers → admit (see `database/files/Storage.md`). |
| `/api/media/sign-in-picture` | `GET` (`?p=<lhN/a/…>&s=<signature>`) | A person's Google picture from the server's own 192px copy (Decision #797), the address every avatar projection sends in place of Google's (`personAvatarUrl`). Public, like the picture. `SignInPictureParamsSchema`; the server signs `p`, so nobody can have it fetch a picture of their choosing. `private, max-age=86400`, then a week of `stale-while-revalidate` and `stale-if-error`. Refusals are bodiless and `no-store`: `404` unsigned, malformed or gone at Google, `503` no copy yet and Google cannot be asked. |
| `/api/media/oauth-avatar-sync` | `GET` · `POST` | `GET`: the caller's sign-in provider + allowlisted picture URL. `POST`: fetch it server-side and run it through the same pipeline into the caller's library (URL read from the verified identity, never the request). |
| `/api/media/proxy/[fileId]` | `GET` · `HEAD` | An asset's bytes STREAMED through the app after the read gate `objectFor` (`live-objects.ts`): `?tier=sm\|md\|lg` (a WebP rendition, else the original), `?download=1` (attachment), `?share=<slug>`. A top-level `GET` navigation (`Sec-Fetch-Dest: document`; without Fetch Metadata, an HTML-first `Accept`) is a `303` to `/inspect/[fileId]` (keeping `?share=`) unless `?raw=1` / `?download=1`; byte responses add `vary: sec-fetch-dest` (`features/inspector/core/proxy-navigation.ts`). Forwards `Range` / `If-Range` / `If-None-Match` / `If-Modified-Since` (206 · 304 · 416); headers from an allowlist, never copied from storage; never counts a download. Refusals are a bodiless `404` (also a malformed id), `429` with `retry-after`, or `503` — all `no-store`. `mediaProxyHref(id, opts)` builds it (Decision #161(A)); see `database/files/Storage.md`. Since Decision #162(A) it is the `url` / `thumbnailUrl` of every stored asset row (grid thumbnails `?tier=sm`, chat tiles `?tier=md`). |
| `/api/files/object/[id]` | `GET` | **Retired** (ASSET phase 1, Decision #SC9P1): a permanent `308` to `/api/media/proxy/[id]` with the same query (`?tier=`, `?download=1`, `?share=`), so a link already issued keeps working behind the proxy's gate. Reads and signs nothing; `public, max-age=86400`. |
| `/api/downloads/[entitlement]/[fileId]` | `GET` · `HEAD` | One file of a bought product, streamed to its holder through the app (Decision #488; `architecture/asset-delivery.md` §6, §11). `:entitlement` is the purchase's `ent-…` slug, `:fileId` a file of the version it bought. Thin over `DeliveryBackendService.stream`: the entitlement and its version are read under the caller's own JWT, the acting context must BE the holder (a business member acting personally is refused), the purchase must be `active`, the file must be in the version; then the bytes come from the policy-less `originals` bucket as the service role — never a signed URL. Forwards `Range` / `If-Range` / `If-None-Match` / `If-Modified-Since` (200 · 206 · 304 · 416) with the `delivery` headers: `private, no-store`, `attachment` named from the version, `same-origin`, `default-src 'none'; sandbox`, `nosniff`, `noindex`. Refusals: a bodiless `404` for every one (malformed address, another account's purchase, a refunded or revoked one, a file outside the version); `Sec-Fetch-Site: cross-site` on anything but a navigation is a `404`; a signed-out navigation `303`s to `/login?redirectTo=`; `429` with `retry-after` past 120 fresh downloads a minute; `503` with `retry-after` while the version's copy lands or storage is unreachable. A response that streams a whole file to its last byte is recorded (`catalogue.fn_record_delivery`: `entitlements.first_delivered_at` once, a `files.download_events` row `via = 'purchase'`). `downloadHref(slug, fileId)` (`@projective/types/catalogue`) builds it. |
| `/api/entitlements/[entitlement]/tokens` | `GET` · `POST` (`{ label }`) | A source-code purchase's registry tokens (MARKETPLACE SC9 phase 6, Decision #656). Thin over `RegistryBackendService`: the purchase is read under the caller's own JWT and the acting context must BE its holder (the download gate's rule); the product must be `source_code` with a version. `GET` → `{ package: { name, version }, tokens }`, live tokens newest first, never a secret or hash. `POST` → `201 { token, secret }`, the only time the secret is sent (`no-store`); `catalogue.create_licence_token` stores its SHA-256. Refusals: 401 · 404 (not this caller's source-code purchase) · 409 (refunded or withdrawn; 10 live tokens) · 422 (a name it cannot keep) · 503. |
| `/api/entitlements/[entitlement]/tokens/[id]` | `DELETE` | Revoke one token (`catalogue.revoke_licence_token`, idempotent, the row kept); the registry answers it `404` from the next request. 401 · 404 · 503. |
| `/api/registry/[...path]` | `GET` | The private npm registry (Decision #656): `@projective-kits/prd-…` (the packument; npm sends the slash as `%2f`) and `@projective-kits/prd-…/-/prd-…-N.0.0.tgz` (the tarball). `Authorization: Bearer pjt_…` only, no cookie. The packument lists one version, the purchase's, with `dist.integrity` (sha512) and `shasum`; the tarball is built per buyer (`registry-package.ts`), byte-for-byte the same on every request, streamed with its exact `content-length`. **Every refusal is `404`** (no, unknown, revoked or refunded token; another product; a version not bought; any other path) with npm's `{ "error" }` body; `429` past 600 a minute per token and `503` (no signing key, files still landing) carry `Retry-After`. `private, no-store`. A buyer's `.npmrc`: `@projective-kits:registry=<origin>/api/registry/` and `//<host>/api/registry/:_authToken=pjt_…` (`npmrcLines`). |
| `/api/licences/verify` | `POST` (`{ token, product, version }`) | The licence gateway (Decision #656): `{ valid, statement, expiresAt }`, the verdict signed with `LICENCE_SIGNING_KEY` (Ed25519 over RFC 8785) and expiring after 24 hours; the licence and seats only when valid, so a wrong token learns nothing. Machine to machine: exempt from the same-origin write guard (`utils/csrf.ts`, an exact path), no cookie read. 400 malformed · 429 past 60 a minute per token · 503 with no key; a kit treats any of those, or no answer, as "unverified, continue" (`checkLicence`). |
| `/api/licences/keys` | `GET` | The gateway's published key: `{ algorithm: "Ed25519", canonicalization: "RFC 8785", keys: [{ keyId, publicKey }] }`, public, `max-age=300`; empty while no key is configured. |
| `/api/files/tree` | `GET` (`?scope=workspace&subjectId=<entity uuid>` or `?path=<segments>` optional) | A files navigation tree, through `FilesBackendService.tree` (`FilesService.tree` on the client). With `path`, the nodes beneath a connected drive's folder or a mounted engagement, read when that row is opened (`FilesBackendService.treeChildren`, Decision #394). With no scope, the `/files` hub's (the acting library · mounted engagements · connected drives). With `scope=workspace`, one team's or business's drive — its root and every live folder, each counting its subtree's files (`library-tree.ts`), every node `readOnly` when the entity is archived — read only through the caller's active seat (`entitySeatOf`): a stranger, a departed member and an unknown id all get the same `404` as the drive's listing. `400` for any other scope or a missing `subjectId`; `503` when the read fails (Decision #317). |
| `/api/files/folder-color` | `POST` (`{ folderId, color }`) | Set a folder's `#rrggbb` colour, or clear it with `null`, through `FilesBackendService.setFolderColor` (`FilesService.setFolderColor` on the client). Only the folder's owner may, and never on a mounted folder: anything else is the same `404` (Decision #395). |
| `/api/files/folder-rename` | `POST` (`{ folderId, name }`) | Rename a folder through `FilesBackendService.renameFolder` (`FilesService.renameFolder` on the client): a sibling of the same name is refused, because a folder is addressed by its name, and every folder beneath it has its `path` rewritten. A mounted folder is refused. |
| `/api/files/copy` | `POST` (`{ assetIds, folderIds, targetFolderId }`) | Copy assets and folders into a folder of their own library (`null` is its root) through `FilesBackendService.copy` (`FilesService.copy` on the client). A folder brings its subtree; bytes are copied in storage (`items_storage_object_unique`), the quota trigger meters them, and a copy starts private with no share link. Bounded at 200 files a paste. |
| `/api/files/inspect` | `GET` (`?id=<uuid>&share=<slug>`) | One stored asset's `InspectAsset` for the preview modal (Decision #162) — the same DTO `/inspect/[fileSlug]` renders, through `FilesBackendService.inspect` (`FilesService.inspect` on the client). `400` with no `id`; every refusal `404`; `503` when the read fails. |
| `/api/files/upload-status` | `GET` (`?assetId=<uuid>`) | Where one of the caller's own uploads stands (`UploadStatusSchema`): a file to sell over 50 MB is answered `202` by `upload-complete` and checked in the background (Decision #659), so the product editor's upload asks here until it is `uploaded` (with the file), `error` or `quarantined` (with the reason), or back at `pending_upload` to finish again. Through `FilesBackendService.uploadStatus`, under the caller's session; `no-store` |
| `/api/files/access` | `GET` (`?id=<uuid>`) · `POST` (`SetItemAccess`) | The inspector's Access tab (Decision #402), through `FilesBackendService.access` / `setAccess` (`FilesService.access` / `setAccess` on the client). `GET` answers `ItemAccess` — the tier, the library, the caller's standing, the grants for the owner and editors, the message shares and live share link for the owner. `POST` saves the tier, the member switch and the whole grant list in one transaction (`files.set_item_access`) and answers the fresh `ItemAccess`. `401` signed out · `400` no `id` · `403` not the caller's to change · `404` every refusal to read · `422` a payload or grant the rules refuse (`errors.grants`) · `503` the read failed. |
| `/api/files/access-targets` | `GET` (`?q=<text>` optional) | The teams, businesses and projects the caller may grant a file to — the ones they belong to — for the Access tab's picker, through `FilesBackendService.accessTargets` (`FilesService.accessTargets`; `files.list_access_targets`). `q` is trimmed to 80 characters. People come from `/api/messaging/suggestions`. `401` signed out · `503` the read failed. |
| `/api/files/drive-thumbnail` | `GET` (`?connectionId=<uuid>&id=<provider object id>&v=<change token>`) | A connected drive object's card picture (Decision #401), the `thumbnailUrl` a connector row carries when the provider reports one (`driveThumbnailHref`). `DriveThumbnailParamsSchema` → `IntegrationsBackendService.thumbnail`, under the caller's OWN storage-granted connection: the adapter reads the provider's short-lived link and fetches the bytes server-side from the provider's own picture hosts only (Google: `lhN.googleusercontent.com`, `docs.google.com`, `drive.google.com`), 8 s, 2 MiB stream-capped, kept only when sniffed PNG / JPEG / GIF / WebP. Answers those bytes with this route's own headers (`private, max-age=3600`, `nosniff`, `sandbox`); `v` is a cache key and is never read. Every refusal is bodiless (`404` someone else's connection or no picture, `409` reconnect, `429` past 600 a minute, `502` the provider, `503` gate off) and the card keeps its tile. |

`/api/profile/*` and `/api/media/*` are thin: HTTP parsing, Zod (`@projective/types/profile`,
`@projective/types/files`), then `ProfileBackendService` / `MediaBackendService`.

`/api/user/blocks` is the person's own blocks (Decision #749, PJ-78). `GET` lists the people they
have blocked, newest first (`{ ok, people }`, `no-store`); `POST { handle }` blocks one and
`DELETE { handle }` unblocks, each answering `{ ok, message, blocked, userId, name }` or the service's
refusal (401 · 404 · 422 · 503). Thin over `BlocksBackendService`: the blocker is always the session,
never the body. It adds no page or URL state: the Blocked people list is the `blocked` anchor of
Settings' `privacy` section, and every other Block control is a menu row or a button that opens a
dialog.

`/api/user/promotions` is whether the person's own activity may choose the promoted listings on their Explore
home (Decision #770). `GET` answers `{ ok, offered, personalised }` (`no-store`; `offered` is false while
nobody's activity is used, and for a 13–17 account); `PATCH { personalised }` saves it (401 · 422 · 503).
Thin over `PromotionsBackendService`; no URL state: it is the `promotions` anchor of Settings' `privacy`
section.

The account popover's own reads sit under `/api/user/*`. `GET /api/user/me` answers the whole
account chrome in one read (O·WP13): `{user, setup}` (`AccountChromeSchema`), the identity
projection and the PERSON's setup progress (score, completed steps and the next suggested action,
computed by `org.fn_compute_profile_setup_progress`, with the verification stamp, published hours
and Standing, composed from `org.get_party_cards` and `org.get_profile_view`; `setup: null` when the
read cannot be made, 401 only for a guest; Decisions #149 / #155). `UserBackendService.chrome`
serves it from one entry per reader and acting context in the chrome cache (30 s, keyed by the
person's chrome version, which their profile, preference, handle, presence, hours and
email-confirmation writes bump), so a navigation on a warm entry reads nothing from the database,
and the layouts' first-byte shell identity reads the same entry. `GET /api/user/setup` is a thin
wrapper over the same read that answers `{setup}`. The setup read also carries the person's own status document (`presence`,
Decision #701). Its one write is `PUT /api/user/presence`. That route takes `SetPresenceInputSchema`:
`availabilityStatus` (one of the five, Decision #718), `availabilityNote`, `availabilityUntil`,
`autoFromCalendar` and `showAvailabilityStatus`, each optional, and a key left out stays as it is. It answers `{ok, presence}` with the stored document,
or the door's refusal as `{ok: false, message}`. It goes through `UserBackendService.setPresence` →
`org.set_my_presence`. It is the only thing the status picker writes from the header, `/home` and
Settings, and it puts no state in the URL. `GET /api/user/discovery` (`?team=<uuid>` for a team the caller edits) is the
caller's own Discovery Score in full, with each step's atomic parts. The shared Discovery Score modal
reads it when it opens, and an owner's save on `/[handle]` re-reads it (Decision #687). It goes
through `DiscoveryScoreBackendService.forOwner` and answers `{ ok, score }` (`score: null` for a
person with no seller profile) or `{ ok: false, message }` at the service's status, always
`no-store`. The modal is not an address: the popover row's `/home#discovery-score` href serves only a
modified click, and on Home that hash opens the modal once and is dropped when it closes. The split
strip's phase popover (Decision #690) is not an address either: it is a transient view of the same
read, and every step in it links to an addressable editor (`/@handle#skills`,
`/settings/verification#payouts`, …). `GET /api/user/allowance` (`?team=<uuid>` for a team's pool, `?as=self` for the
person's own in a team context) is the proposal allowance — weekly units, the anti-burst buffer, the
next drip and whether an application would be accepted (`ProposalAllowanceStatus`) — through
`WalletBackendService.getProposalAllowanceStatus` → `finance.get_proposal_allowance`; `403` for a
team the caller is not in, `no-store` because the read pays out the drip (Decision #154).

`POST /api/user/freelancer` is the "Become a Partner" unlock behind `/become-partner` (Decision
#150): `EnableFreelancerInputSchema` (`@projective/types/user` — one to ten `org.skills` slugs) →
`UserBackendService.enableFreelancer(readActor(ctx), input)` → `org.enable_freelancer_profile`
in the caller's JWT. `201` on a fresh unlock, `200` when it was already unlocked, `401` / `403`
(onboarding incomplete) / `422` (refused skills) / `503` otherwise; the body carries the person's
`handle`. A successful unlock re-issues the session on the same response (re-stamped `sb-*`
cookies, or `claimsStale: true` with the old cookies kept; Decision #193), and the client
hard-navigates to the person's profile on its About block (`/@handle#about`, Decision #439).
`/become-partner` itself reads the setup facts and the skills taxonomy server-side
(`UserBackendService.setup` / `starterSkills`) and hands them to `BecomePartnerWizard` as props.

## Proposed: asset delivery and protection (Decision #393)

**None of these exist yet.** They are here so the design's addresses are reviewed against this file
before a handler lands, and each row moves to its own section in the same change as its handler.
Phase 0 (Decision #488) moved `/files?source=purchases` and `/api/downloads/[entitlement]/[fileId]`
to their sections above, and minted `ent-`. Phase 6 (Decision #656) moved the token routes, the
registry and the licence gateway beside the download route.
Contracts: `architecture/asset-delivery.md` §11 and `architecture/anti-piracy.md` §11.

| Address | Kind | Purpose |
| :-- | :-- | :-- |
| `/catalogue/:slug?tab=edit&section=protection` | Page state | The seller's protection controls; `file`, `view` and `tile` keep a comparison linkable. |
| `/catalogue/protection` | Page | Leak alerts and takedown cases (`?status=`, `?match=lkm-…`). A static route, so it must be added ahead of the non-slug `303` on `/catalogue/:slug`. |
| `/teams/:teamHandle/catalogue/protection` | Page | The team counterpart. |
| `/api/media/public/[variantId]` | API | CDN origin for the public plane. |
| `/api/assets/link` | API | Resolves a raw storage link to a viewer or purchase page. Under `/api/` so it cannot collide with `[handle]`. |
| `/api/downloads/[entitlement]/[fileId]/status` | API | A rendering delivery's progress (phase 5). The file route itself is live (Decision #488, above). |
| `/api/reader/[entitlement]/[fileId]/*` | API | The encrypted in-app reader. |
| `/api/catalogue/files/*`, `/api/catalogue/protection/*` | API | Sale-original uploads and seller controls. `?team=` as elsewhere. |
| `/api/protection/*` | API | Matches, channels, takedowns, and `cron/[job]` on the bearer pattern. |

New slug prefixes (Decision #88): `lkm-` and `tkd-` (`ent-` is live, #488). Two live routes change:
`/api/media/proxy/[fileId]` refuses the new buckets, and `/api/files/object/[id]` is retired (a `308` to
the proxy since phase 1, Decision #SC9P1).

## Settings engine (Decision #151)

**The contextual modal's URL contract — `?settings=<section>` on any signed-in page.** Owned by ONE
host, `features/settings/islands/SettingsModalHost.island.tsx`, mounted in `UserShell`; pure helpers
in `features/settings/core/settings-url.ts` (`readSettingsParam`, `withSettingsParam` — every other
parameter and the hash survive, in order). Any surface opens it with
`openSettings(section, anchor?)` (`core/settings-bridge.ts`, the cancelable `pj:settings-open` event;
when no host claims it the bridge navigates to `/settings/:section` instead).

- **Arriving** with `?settings=x` opens section x; a malformed value is stripped. On `/settings/*` the
  parameter is a request for that section's PAGE, so the host navigates there.
- **Opening from a gear PUSHES** one history entry, so browser Back dismisses the modal; **moving
  between sections REPLACES** it; **closing** removes the parameter and nothing else (stepping back
  over the host's own entry, or replacing one it did not push). Every entry carries
  `fClientNav: false` and the page's own entry is re-stamped first — the `?tkv=` recipe (Decision #95),
  without which Back reloads the document.
- **Expand to full page** is `location.replace(/settings/:section#anchor)`; unsaved form drafts travel
  in `SessionKeys.SETTINGS_DRAFTS` and the page adopts them.
- **Every integration connection starts in Integrations** (Decision #440): a trigger anywhere calls
  `openSettings("integrations", "calendars" | "storage" | "conferencing")`. A consent started in the
  modal returns to the page underneath as `…&settings=integrations&connect=connected|failed`
  (`consentReturnPath`, `core/integrations-model.ts`), so the modal reopens there; the section reports
  the outcome and strips `connect`, and closing it leaves the page as it was.
- **The console swaps in place (Decision #699, the one exception to #52).** `/settings`,
  `/settings/:section` and `/settings/verification` each render two Partials, `settings-header`
  (the band) and `settings-body` (the page, `SettingsBody`). The lane, the band's breadcrumb, the
  hub's section cards and a hub search's best match navigate with `f-client-nav`, on the same
  addresses: a refresh, a shared link or no JavaScript gets the whole page from the same controller,
  which never branches on `?fresh-partial=true`. The lane stays mounted (its search and scroll
  survive) and follows the body through `pj:settings-nav` (`core/settings-nav.ts`); the lane's
  highlight and the band's trail already point at the destination from `pj:settings-nav-start`,
  which the swap host fires once the navigation runtime has taken the click (prevented it and pushed the address).
  `SettingsSwap` runs on the shared swap engine that every in-place surface uses (`startPartialSwap`,
  `apps/web/utils/partial-swap.ts`, Decision #704). The engine hands any address off the console,
  and every click while offline, back to the browser; it shows
  the section skeleton after 180 ms unless the answer has already arrived, and reloads the address
  when a swap fails or has not landed in 10 s. Back and Forward over swapped entries refetch the partials; any other entry reloads as
  before, and the modal's own entries keep `fClientNav: false`.

| Route | Method | Service → database |
| :-- | :-- | :-- |
| `/api/settings/[section]` | `GET` | `resolveSettingsSection` (`features/settings/core/settings-ssr.ts`) — the section's payload (`SettingsSectionEnvelope`, `@projective/types/settings`), composed from the services that own each section's data. `404` unknown section · `401` guest · `403` a restricted (13–17) account asking for `billing`, `verification` or `scheduling` (`refuseRestrictedSection`; IW-L5) · `no-store`. `error` names a PART that could not be read; the request itself still succeeds. |
| `/api/user/preferences` | `GET` · `PATCH` | `PATCH` takes `UserPreferencesUpdateSchema` (strict: display currency · locale · direction · theme · `contrast` · `font` · `cvd` · `motion` · `uiSettings`) → `SettingsBackendService.updatePreferences`, which splits it: the display half through `UserBackendService.updatePreferences`, the appearance half into the four `org.user_preferences` columns, the `uiSettings` half merged key by key into `ui_settings` (Decision #371; a protected or unknown shortcut id is a `422`). Answers `{ preferences, appearance, appearancePersisted, uiSettings, uiSettingsPersisted }` and, whenever the appearance, the keyboard settings or direction changed, **`Set-Cookie: pj.a11y=…`** (`utils/a11y-context.ts`) so the next response is server-rendered in the new overlays. A patch that touches a claim (`touchesTokenClaims`: locale · display currency · date format) re-issues the session on the same response (`claimsStale: true` when it could not; Decision #193). `GET` adds `{ appearance, appearanceLive }`. |
| `/api/user/emails` | `GET` · `POST` `{ email }` | `EmailsBackendService.list` → `org.get_my_emails` · `.add` → `org.add_user_email`, then the token through the SERVICE client `security.issue_email_verification` and `services/mail/verification-mailer.ts`. `POST` → `201 { emails, delivery }` (`sent` · `logged` · `unavailable`); 422 `errors.email`; 429 `details.retryAt` (5 sends per 15 min). The raw token never reaches a browser. |
| `/api/user/emails/[id]` | `DELETE` | `EmailsBackendService.remove` → `org.remove_user_email` (never the primary or the sign-in address) |
| `/api/user/emails/[id]/primary` | `POST` | `EmailsBackendService.setPrimary` → `org.set_primary_email` (verified addresses only) |
| `/api/user/emails/[id]/resend` | `POST` | `EmailsBackendService.resend` — a fresh token (earlier ones expire); 409 when already verified |
| `/api/user/emails/[id]/sign-in` | `POST` `{ password, captchaToken?, makePrimary? }` | `EmailsBackendService.makeSignIn` (Decision #451): `org.prepare_sign_in_change` → GoTrue password grant on the current address (`reauth` throttle) → admin `updateUserById` → `org.record_sign_in_change` → other sessions signed out → notice mailed to the old address; re-issues the session. 422 `password_incorrect` · 409 `sign_in_unverified` / `sign_in_already` / `account_closing` / `password_required` / `sign_in_unavailable` · 429 `sign_in_limit` (`retryAt`) |
| `/api/user/emails/verify` | `GET` `?token=` · `POST` `{ token }` | The mailed link. The `GET` spends nothing (PRD-C11): it shape-checks the token and **303→** `/settings/account?email-token=<token>#emails` (`?email=invalid` when malformed); the dashboard guard signs a visitor in and keeps the query. The Email addresses block takes the token off the address and asks for a press: Confirm sends `POST { token }` (JSON, origin-guarded) → `org.confirm_user_email` for the signed-in account → `{ ok, outcome }` (`EmailVerifyOutcome`), `422` without a token. `no-store`, `no-referrer`. Refusals carry `details.refusal` (an `EmailRefusal` code); a non-uuid `:id` is 404. |
| `/api/user/notifications` | `GET` · `PUT` | `NotificationCenterBackendService` over `comms.notification_prefs` / `notification_category_prefs` / `notification_types` in the caller's JWT. `PUT` = `NotificationCenterUpdateSchema` (partial; `resetChannels` sets a channel back to `null` on every category row so a master toggle is not outranked). 401 guest · 422 invalid / quiet hours incomplete · 503 not live. |
| `/api/settings/attention` | `GET` | `attentionFactsFor` — the attention FACTS (`SettingsAttentionFacts`) for the contextual modal's section marks (Decision #156). `401` guest · `no-store`. |
| `/api/user/handle` | `GET` · `POST` `{ handle }` | `AccountLifecycleBackendService.handlePolicy` → `org.get_handle_policy` · `.changeHandle` → `org.change_username` (two changes in three days, then a 90-day lock; a released handle is held 90 days). Answers `{ policy, previous }`; refusals carry `details.refusal` and a namespace refusal `errors.handle`. A change re-issues the session on the same response (the token carries the handle; `claimsStale: true` when it could not; Decision #193). |
| `/api/user/lifecycle` | `GET` · `POST` `{ scope, confirmation, explicit?, password?, captchaToken?, googleCredential? }` · `DELETE ?scope=` | `AccountLifecycleBackendService` → `org.get_account_lifecycle` · `org.schedule_freelancer_removal` / `org.schedule_account_deletion` (typed `CONFIRM`; 409 `details.blockers` while anything blocks) · `org.cancel_deletion_request`. An erasure by a person without an authenticator carries its proof (Decision #743): the door runs as the session that proof signs in (`erasure-reauth.ts`), `403 reauth_required` without one, `422 details.refusal` for a refused one. Answers `{ lifecycle }`; a `freelancer_profile` schedule or cancel re-issues the session (`isFreelancer` rides the token; `claimsStale: true` when it could not; Decision #193). |
| `/api/user/lifecycle/google` | `GET` | `AuthBackendService.beginGoogleOneTap` — `{ clientId, nonce }`: the Google sign-in an account that only signs in with Google confirms an erasure with (Decision #743). The raw nonce rides `pj_erasure_nonce` (`HttpOnly`, `Path=/api/user/lifecycle`), which the lifecycle `POST` spends. 401 for a guest, 404 while Google sign-in is off. |
| `/api/user/identities` | `GET` | `IdentitiesBackendService.list` — `{ identities, available, canDisconnect }` (GoTrue identities; providers on in this environment from GoTrue `/settings`). |
| `/api/user/identities/[id]` | `DELETE` | `IdentitiesBackendService.unlink` — 409 for the email identity and for the last way to sign in; answers the remaining list. |
| `/api/user/identities/link/[provider]` | `GET` | Starts a PKCE `linkIdentity` for the signed-in person, sets ONLY the code-verifier cookie, **303→** the provider; the shared `/api/auth/callback` completes it and returns to `/settings/account?connect=<provider>#connected-accounts` (a failure → `?connect=failed`, never the sign-in page). |
| `/api/user/cron/erasures` | `POST` (`?limit=`) | The scheduler's door to `AccountLifecycleBackendService.sweepDue` → `security.purge_due_account_deletions`, then `security.claim_erased_objects` and the Storage delete of the erased files' bytes (ERA1, #616); answers `ErasureSweepReport` `{ completed, files: { purged, failed } }`. Bearer `ACCOUNT_CRON_SECRET` (≥ 32 chars, constant-time); anything else **404**. |
| `/api/user/data-export` | `GET` · `POST` | A person's copy of their own data (Decision #450). `DataExportBackendService.state` → `org.get_data_export` · `.request` → `org.request_data_export`. Answers `{ dataExport }` (`DataExportState`: latest request, `nextRequestAt`, `signInFresh`, `accountClosing`). Refusals carry `details.refusal`: 403 `reauth_required` (no sign-in in the last 10 minutes) · 409 `already_pending` / `account_closing` · 429 `rate_limited` with `details.retryAt`. 401 guest · 503 not live. |
| `/api/user/data-export/download` | `GET` | `DataExportBackendService.download` — the caller's ready archive, **streamed** through the app as an attachment (`projective-data-<date>.zip`, the `delivery` header class; no signed URL, ASSET phase 1, Decision #SC9P1); signed out **303→** `/login?redirectTo=/settings/account`; nothing ready or storage unreachable **303→** `/settings/account?export=unavailable#data-export`. `no-store`, `no-referrer`. |
| `/api/user/cron/data-exports` | `POST` (`?limit=`, ≤ 25) | The scheduler's door to `DataExportBackendService.sweep` (job `account-data-exports`): builds claimed requests into ZIPs in the private `data_exports` bucket, then removes archives past their 7 days. Bearer `ACCOUNT_CRON_SECRET`; anything else **404**. |
| `/api/legal/cron/deeds` | `POST` (`?limit=`, ≤ 50) | The scheduler's door to `IpTransferDeedBackendService.sweep` (job `legal-issue-deeds`, LEGAL LG4, Decision #643): claims requested transfer records, hashes each delivered file's stored bytes, signs the record and issues it through `projects.issue_ip_transfer_deed`; without `LEGAL_DEED_SIGNING_KEY` it claims nothing and answers `skipped: "signing_key_missing"`. Bearer `LEGAL_CRON_SECRET`; anything else **404**. |
| `/api/legal/cron/audit-packs` | `POST` (`?limit=`, ≤ 20) | The scheduler's door to `AuditPackBackendService.sweep` (job `legal-audit-packs`, LEGAL LG5, Decision #646): builds each claimed audit pack into one signed ZIP and removes archives past their 7 days; without `LEGAL_DEED_SIGNING_KEY` it builds nothing and answers `skipped: "signing_key_missing"`. Bearer `LEGAL_CRON_SECRET`; anything else **404**. |
| `/api/legal/transfer-keys` | `GET` | The published keys of the transfer records (Decision #530 (c)): `{ algorithm: "Ed25519", canonicalization: "RFC 8785", keys: [{ keyId, publicKey, current, firstUsed, lastUsed }] }`, every key a record was signed with and the one in use now. Public halves only, open to anyone, `public, max-age=300`. |
| `/api/legal/verify` | `GET` (`?record=&sha256=`) | The public check as JSON (Decision #530 (e)): `{ valid: true, issuedAt }` or `{ valid: false }`, nothing else; a malformed question is `{ valid: false }` without a database read. Open to anyone, `no-store`. |
| `/api/messaging/settings` | `GET` (`?role=`) · `POST` `MessagingSettings` | `MessagingBackendService.settings` · `.saveSettings` → `live-settings-write.ts`, the exact inverse of the reader: `comms.notification_prefs`, the `messages` category's `in_app`, the `message.new` / `message.mention` in-app mutes, and a replace-set of `comms.auto_responses` over the rules shown. Answers the fresh read. 422 field errors · 401 guest. |

## Saved API (Decision #180)

Thin routes over `SavedBackendService` (`@server/services/saved/`), Zod-parsing with the
`@projective/types/org` saved schemas and answering the flat `serviceResponse` envelope. Live only, like
the profile and files services: 401 for a guest, 503 under `dev:mock` or without Supabase (the client
rolls its optimistic change back; the Dev Context Switcher's `saved` axis substitutes client-side). A
`ref` is the key the surface routes by: a slug (service · product · article · project), a handle
(profile), or an id (project_channel · conversation · message · file). This is the one save door: the
Explore results drawer's Save writes here too, and `/api/explore/bookmark` (`ExploreBookmarkService`,
a second door onto `org.user_bookmarks`) is **removed** (DS3, Decision #422).

| Route | Methods | Behaviour |
| :-- | :-- | :-- |
| `/api/nav/preview` | `GET` `?kind=messages\|projects\|catalogue\|teams\|businesses` | The rail's right-click preview (Decision #370) → `NavPreviewBackendService.preview`: the viewer's top 3 for that destination, saved/starred pinned first (newest pin first), then the destination's own ranking → `{ kind, items }` (`NavPreviewSchema`). Read only when a rail menu opens; 401 for a guest, 422 for an unknown `kind`. |
| `/api/saved` | `GET` `?tab=&collection=&cursor=&limit=` | `SavedListParamsSchema` → `.list`: the tab's kinds from every store, sorted (saves newest first, rows with no saved instant after, follows last), one page resolved for display → `{ items, nextCursor, collections }`, each collection with its `count` and up to four `covers` (the list boards, Decision #520). 422 bad param. |
| `/api/saved` | `POST` `{ type, ref, collectionId? }` | Save (idempotent) → `.toggle`, dispatched to the kind's store: `org.user_bookmarks` · `projects.user_preferences.is_starred` · `comms.set_dm_starred` · `comms.message_favorites` · `files.items.starred`. `collectionId` files a bookmark kind (`null` = unfiled; 422 on any other kind; 404 for a collection not the caller's) → `{ saved, collectionId }`. 404 for a ref the caller cannot see. |
| `/api/saved` | `DELETE` `?type=&ref=` | Un-save (idempotent) → `{ saved: false, collectionId: null }`. |
| `/api/saved/state` | `GET` `?keys=type:ref,…` | Which of up to 100 keys the caller has saved → `{ saved }` (the keys as asked). Kinds: service · product · article · profile · project — the cards and lanes whose own read carries no flag. 422 for another kind. |
| `/api/saved/collections` | `GET` · `POST` `{ name }` | The caller's collections → `{ collections }`; create one → `{ id, name }` (201; 409 when the name is taken). |
| `/api/saved/collections/[id]` | `PATCH` `{ name }` · `DELETE` | Rename one → `{ id, name }` (409 when the name is taken, 404 when not the caller's; Decision #520); delete one, its bookmarks stay saved, unfiled → `{ id }`. |
| `/api/saved/collections/[id]/basket` | `POST` `{ basketId? \| newBasketName?, owner? }` | `SavedListToBasketSchema` → `.listToBasket` (Decision #520): the list's digital products go into one basket — an existing one (`null` = the owner's default) or a new named one (`BasketBackendService.createList`) — one `addItem` each, so the basket's own refusals apply; every service is answered in `skipped` with its page and the step it needs (a brief, a time, a seat or a project) → `{ basketId, added, skipped }`. 404 for a list not the caller's. |
| `/api/messages/[id]/pin` | `POST` · `DELETE` | Pin / unpin a message for everyone in its room (a conversation's or a project room's) → `MessagingBackendService.setPinned` → `comms.message_pins` → `{ pinned }`. 404 for a message the caller cannot read. |
| `/api/messages/[id]/reactions` | `POST` · `DELETE` `{ emoji, conversationId \| projectId + channelId }` | Add / take back the caller's own reaction (COMMS MS5, Decision #595) → `MessagingBackendService.setReaction` → `comms.message_reactions` under the caller's JWT (its policies; `emoji` one of `REACTION_EMOJI`, else 422) → `{ emoji, reacted }`. Idempotent; the chat is named as an edit names it, so its polls wake. 404 for a message the caller cannot read; 503 on fixtures. |
| `/api/messages/[id]` | `PATCH` · `DELETE` | The author edits a message (`{ text, delta }`, within the room's edit window) or deletes it for everyone (PROJECTS CH1, Decision #562). The body names the chat as its send does: `{ conversationId }` or `{ projectId, channelId }` (`messageChatRef`) → `MessagingBackendService.editMessage` / `deleteMessage` → `comms.edit_message` / `comms.delete_message` → `{ change }`. 404 for a message the caller cannot read · 403 not its author · 409 past the window, deleted, a quote card or a frozen room · 422 an empty or malformed edit. |
