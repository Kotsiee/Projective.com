# Backend services: asset management (`/files`)

Two services and two gates.

Part of [`SYSTEM_ARCHITECTURE.md`](../SYSTEM_ARCHITECTURE.md). Section names never change, so cite `SYSTEM_ARCHITECTURE.md §<section>`.

## Asset Management (`/files`) — two services, two gates

The asset hub is **two** thin/fat slices that share one screen, deliberately kept apart because they
have different trust models.

| Half | Client (thin) | Routes (thin) | Service (fat) | Gate |
| :-- | :-- | :-- | :-- | :-- |
| The hub | `FilesService` | `/api/files/*` (20) | `services/files/FilesBackendService.ts` | **`FILES_BACKEND_LIVE`** |
| The connectors | `IntegrationsService` | `/api/integrations/*` (13) | `services/integrations/IntegrationsBackendService.ts` | **`INTEGRATIONS_BACKEND_LIVE`** |

Both default **off** (`isFilesBackendLive()` / `isIntegrationsBackendLive()` in `core/supabase.ts`).
Neither answers from fixtures any more: the mock corpora went in the 2026-09-23 mock removal, and
Decision #313 rules that the connectors never return to one — `packages/backend/mocks/registry.ts`
records what each gate governs today. Cross-boundary shapes are the Zod SSOT at
**`@projective/types/files`** (`assets` · `folders` · `listing` · `upload` · `dedup` · `sharing` ·
`downloads` · `quota` · `storage` · `categories` · `kinds` · `sim`) and
**`@projective/types/integrations`**. Surfaces: `/files` + `/files/[...path]` (dashboard) and the
reusable Asset Picker; feature code in `apps/web/features/files/`.

**One method per method, one route per method.** Each `FilesService` method corresponds to exactly one
fat method **under the same name** (`list` · `tree` · `item` · `quota` · `dedupCheck` · `uploadInit` ·
`uploadComplete` · `attachLink` · `createFolder` · `rename` · `move` · `remove` · `setVisibility` ·
`createShare` · `revokeShare` · `resolveShare` · `downloadGuard` · `recordDownload` · `history` ·
`inspect`), so a reader crossing the boundary never translates. Islands import the client service, never
`@server/services/*` — that import edge is what keeps the credential-touching half out of the browser
bundle.

### Why the gates are separate, and must stay separate

`FILES_BACKEND_LIVE` going live means the platform touches **its own storage under the caller's RLS**.
`INTEGRATIONS_BACKEND_LIVE` going live means the platform makes **outbound calls to a third party
carrying somebody else's stored credential**. A single flag would make "turn on the file hub" silently
mean "start acting at Google Drive on behalf of every connected user" — so the two are independent, and
`INTEGRATIONS_BACKEND_LIVE` additionally gates the token vault: with it off, `seal()` **refuses**
rather than returning a reversible encoding, because a stub that base64s a token and calls it sealed
writes a row indistinguishable from a real one that would survive the gate flip as plaintext.

### Three invariants the fat service exists to hold

- **`canManage` and `downloadedByViewer` are server-derived on every row.** `canManage` is an
  *authority* decision (a mounted channel attachment is read-only in the hub by product rule, not by
  ownership arithmetic) — a client computing it would be deciding its own permissions.
  `downloadedByViewer` cannot come from `localStorage` at all: that store is per-browser, gets wiped,
  and is wrong the moment the same person opens the asset on their phone.
- **The owner of a write comes from the session, never the payload.** Every mutation takes a
  `FilesActor` the route derived from `ctx.state.userContext`; a payload `ownerType`/`ownerId` is a
  **request** to act as that principal, which `authoriseOwner()` (`services/files/acting-principal.ts`)
  either evidences or refuses. This is **identity, not capability** — it decides who is calling, never
  whether their persona or plan permits the operation, because a server-side capability bounce would
  make every Dev Context Switcher axis inert (the switcher is a client seam the server cannot see,
  §8 Decision #53(b)). Dev axes travel as separate validated `sim*` query params (`FilesSim`).
- **Quota is metered always, enforced only when the param says so.** The service warns; refusal waits
  on `security.platform_params.storage_quota_enforced` (seeded `false`). When it does refuse, the
  `entitlement.denied` analytics event is emitted by the **app layer**, not by the trigger — a `RAISE`
  inside Postgres rolls back the analytics row written moments earlier (§8 Decision #58).

### The file inspector and the streaming proxy (Decision #161)

A stored file opens in a new tab at **`/inspect/[fileSlug]`** (its `fil-` slug, Decision #563) — a shell-free page (route group
`(standalone)`, no `_layout`) whose controller is `features/inspector/routes/InspectScreen.tsx`. Two
server doors feed it, and they keep the two halves of the rule above apart:

- **What the page knows — `FilesBackendService.inspect(id, { share }, actor)`** (`anyone`-wrapped;
  `services/files/live-inspect.ts`, the pure projection `toInspectAsset` in `inspect-dto.ts`). It
  mirrors `objectFor`'s three read branches (share slug → `fn_resolve_share` + a service read; signed
  in → the user's client under RLS; anonymous → the anon client), admits only `source = 'supabase'`,
  `status = 'uploaded'`, not deleted, and returns one `InspectAsset` (`@projective/types/files`
  `inspect.ts`), validated with `InspectAssetSchema` before it leaves (a mismatch is a `503`). Every
  refusal is `404`. The canvas is chosen by the pure `resolveViewer(name, mime)` — extension first,
  stored type second — and a file whose original no browser draws (HEIC, TIFF, PSD) shows its `lg`
  WebP rendition, or the unsupported fallback without one. `access` (owner · member · share · public),
  `canManage`, `shareUrl` (the newest live item link, managers only) and `downloadCount` (managers
  only) are server-derived; the owner's handle, name and avatar come from `org.profiles_index` (the
  public profile door), so an owner with a private profile shows as `null`. **Every address on the
  DTO is a same-origin proxy or page route** — `AssetItem.url` / `thumbnailUrl`, which can be raw
  storage URLs, are never carried over. The page handler (`core/inspector-ssr.ts`, server-only) calls
  it directly, without an HTTP hop; the preview modal reads the same DTO through the thin
  `GET /api/files/inspect?id=&share=` (`FilesService.inspect`, `null` on a `404`; Decision #162).
- **The bytes — `MediaBackendService.streamAsset(actor, fileId, request)`**, behind
  `GET|HEAD /api/media/proxy/[fileId]` (a one-line delegate to `services/media/stream.ts`
  `streamAssetFor`; transport `core/storage-stream.ts` `fetchStoredObject`). Gate:
  `objectFor` (`live-objects.ts`); the response is STREAMED from storage's internal origin, never a
  redirect to a signed URL (none is minted since ASSET phase 1, Decision #SC9P1), so the page never sees a storage host, bucket,
  path or signed URL. Range / conditional requests pass through (206 · 304 · 416), headers are built
  from an allowlist with a never-`text/html` type policy and a sandbox CSP on anything not
  inline-safe, a share read is `no-store`, and a read never counts a download. A top-level
  navigation to the proxy ("Open image in new tab") is a `303` to the file's `/inspect/fil-…` unless
  `?raw=1` / `?download=1` (`features/inspector/core/proxy-navigation.ts`). Full contract:
  `documentation/database/files/Storage.md` §The upload pipeline. It sits under `/api/media/*` because
  the media services own byte delivery (`ROUTING.md` §Profile and media API). Since Decision #162 it
  is also the address every stored asset's preview and grid thumbnail carries (below); the redirect
  route stays only for its remaining consumers.

The page's canvases are islands that `fetch` the proxy (or point `<img>` / `<video>` / `<audio>` at
it) and load their engines — `three`, `pdfjs-dist` (legacy build), `highlight.js`, `dompurify`,
`docx-preview`, plus the existing `marked` — only by a memoised dynamic `import()` inside an effect,
never at module scope (Fresh's server snapshot evaluates every island module). Their decoder and
font trees (pdf.js wasm / cmaps / standard fonts / ICC profiles, three's Draco and Basis
transcoders) are served same-origin under **`/vendor/<lib>/<version>/…`** by the `vendorAssets()`
plugin in `vite.config.ts` (streamed from `node_modules` in dev, emitted into the client build for
`serve`); the paths come from `features/inspector/core/vendor-paths.ts`, versioned because Fresh marks
client-build files immutable. Engines only, never their CSS — every surface is reskinned with tokens
(Decision #161(E)). Fresh's Deno resolver ignores a package's `browser` field, so the client build
resolves `jszip` (docx-preview's dependency) to its self-contained browser bundle through the
`browserEntries()` plugin in `vite.config.ts`; bundled from its CommonJS `lib/`, the converted module
throws on load and the `.docx` canvas fails in production only.

### Asset addresses and the preview modal (Decision #162)

**Every stored asset's address is the proxy.** `AssetItem` carries `assetId` — the `files.items`
uuid — beside `id`, which on a project, channel or conversation row is the
`comms.message_attachments` link id (one file posted twice is two rows) and on a hub row equals
`assetId`; `MessageAttachment` carries `assetId`, `mimeType` and `blurhash`. The producers build
every stored, uploaded file's addresses as `url = mediaProxyHref(assetId)` and, for an image,
`thumbnailUrl = mediaProxyHref(assetId, { tier: "sm" })` — `asset-row.ts` `assetAddress` (the hub,
public buckets included), `projects/live-files.ts`, `messaging/live-workspace.ts` — and a chat tile
as `mediaProxyHref(assetId, { tier: "md" })` (`projects/message-attachments.ts`). Project and
conversation rows read the stored upload metadata too (`withMediaFacts`: width, height, BlurHash).
Fixtures, web links and connector files keep their own URLs. The browser never sees a storage
host, bucket, path or signed URL in a listing; since ASSET phase 1 (#SC9P1) the library
picker (`media-pick.ts`, `media/library.ts`) and the share-folder listing (`live-library.ts`) read
through the proxy too, and `/api/files/object/[id]` is a `308` to it. The client resolver is
`apps/web/features/files/core/asset-media.ts` (`assetMediaSrc` · `assetMediaSrcset` ·
`assetPlaceholder`), a pure module that falls back to the row's own URL when there is no stored
uuid. Cost, flagged: each thumbnail is a proxied read holding a request worker and counting against
the per-identity 1,200-a-minute window (Decision #162 flag (c), #161 flag (g)).

**The preview modal embeds the inspector; it does not reimplement it.** `AttachmentPreviewModal`
(`features/projects/components/preview/`) fetches the asset's `InspectAsset` through
`FilesService.inspect` (a page-lifetime signal cache keyed by asset id) and mounts the inspector's
viewer through `useInspectorHost(asset, { signedIn, embedded: true })` (`features/inspector/hooks/`)
and the `components/embed/` components. `createInspectorShell(asset, options)` takes
`InspectorShellOptions { urlSync, print, embedded }` (all defaulted for `/inspect`, so that page is
unchanged); embedded means no `#L` hash reads or writes, no print dialog or print listeners, and
key listeners scoped to the `data-ins-key-scope` element rather than `document`. The registry maps
`model` to a handoff card in embedded mode (`embedModelHandoff`) on a page whose CSP has no
`'wasm-unsafe-eval'` or `blob:` connect (#161(D)). `/files` sends the `inspector` profile, so 3D
renders in place there (#396); `pageAllowsEngines()` asks the page's own policy rather than taking a
prop that could disagree with the header. A row with no stored bytes renders the legacy `FilePreview`.

**Where a file came from.**
`MessagingBackendService.attachmentSource(assetId, actor, { conversationId })` →
`services/messaging/live-attachment-source.ts` (`fetchAttachmentSources`) reads `comms.message_attachments` by `attachment_id` (index `idx_message_attachments_attachment`)
under the caller's JWT — RLS `view_attachments_if_member` (`comms.can_read_message`) decides what
comes back — then the DM or project message (deleted ones excluded), the senders and, for a
project message, the project and stage slugs for the link. It returns `AttachmentSource[]`
(`@projective/types/projects`), newest first: `/messages/<thread>?m=<id>` for a DM,
`/projects/<prj-…>/<stg-…>/chat?m=<id>` for a stage room, `…/discussion/chat?m=<id>` for the
project-wide room, and the room uuid for a private room with no other address (Decision #162 flag
(h)). The excerpt is the stored body — already masked at write time — collapsed and cut at a word
to 280 characters. A guest, or any failure, gets `[]`; mock mode answers from the fixture
conversations. Served by `GET|HEAD /api/messaging/attachment-source` through the messaging read
cache (ETag); the client is `MessagingService.attachmentSource`.

### Who has access — grants and the Access tab (Decision #402)

`files.item_grants` names who else may open one stored file: a person, a team, a business or a
project, as a `viewer` or an `editor`. `files.fn_can_read` counts a live grant only while the file is
not `private` — the same terms as a #401 link share — and it is the one arm an entity's or a project's
file shares with a personal one, so a grant can widen a file beyond its library. An entity file's
`member_access` decides whether every active member reads it (off leaves the creator, the entity's
owners and admins, and the grantees); the `workspace` storage read withholds such a file's bytes with
`files.fn_storage_object_withheld`. A project's file always stays open to the project.

The rules sit in three definers, because who may grant to which workspace is not a row check:
`files.get_item_access` (the read; grants for the owner and editors, message shares for the owner),
`files.set_item_access` (one transaction for the tier, the member switch and the whole grant list; an
editor may change the grants only, a new grant needs the granter in the workspace or project), and
`files.list_access_targets` (the caller's teams, businesses and projects). The fat side is
`FilesBackendService.access` · `setAccess` · `accessTargets` (`services/files/live-access.ts`, pure
projection and refusal mapping in `access-dto.ts`); the routes are `GET|POST /api/files/access` and
`GET /api/files/access-targets`; the SSOT is `@projective/types/files` `access.ts`. The inspector's
Access tab is a dumb draft over `FilesService.access` / `setAccess`: Save sends only what changed, and
the saved reach is mirrored into `features/inspector/core/access-live.ts` so the bar's Share and the
Details row stay true after a save.

### The connector adapter interface

`StorageAdapter` (`services/integrations/adapters/StorageAdapter.ts`) is the seam that stops a
connected Drive from becoming a second file model. Every implementation is a **real client of its
provider's API, never a fixture corpus** (Decision #313, owner ruling 2026-10-21): it receives one
connection's unsealed credential for one request and speaks only to that provider's fixed origin.
`adapters/mod.ts` → `createStorageAdapter(ctx)` is the one door that constructs one, and it refuses
(`unavailable`) while `INTEGRATIONS_BACKEND_LIVE` is off. Google Drive is the one reachable today
(Decision #394): it alone has a seeded `auth_config` and is enabled. `browse` and `browseLocation` run
under the caller's own storage-granted connection with a token claimed for the one call, and a
provider's refusal comes back in words by its adapter code. `importAsset` still refuses in words.

| Source | Client | Paging cursor | Download | Thumbnail |
| :-- | :-- | :-- | :-- | :-- |
| `google_drive` | Drive v3 (`supportsAllDrives`) | `nextPageToken` | `webContentLink` / PDF export | `thumbnailLink`, proxied |
| `dropbox` | API v2 RPC | `list_folder` cursor | `get_temporary_link` (4 h) | none (bytes only) |
| `onedrive` | Microsoft Graph v1.0 | `@odata.nextLink` **path** | `@microsoft.graph.downloadUrl` | `…/thumbnails` `medium` |
| `frameio` | Frame.io **V4** (Adobe IMS) | `after` | `media_links.original` | `media_links.thumbnail` |
| `s3` | ListObjectsV2 + SigV4 | `NextContinuationToken` | pre-signed `GET` (15 min) | none |

```ts
interface StorageAdapter {
  readonly slug: string;                 // integrations.providers.slug
  readonly source: AssetSource;          // the source a produced row carries
  list(path: DrivePath, cursor: string | null, limit: number): Promise<StorageListing>;
  metadata(id: string): Promise<AssetItem | null>;
  folder?(id: string): Promise<{ id: string; name: string } | null>; // a breadcrumb's name
  downloadUrl(id: string): Promise<string | null>;
  thumbnailUrl(id: string): Promise<string | null>;
  thumbnail?(id: string): Promise<StorageThumbnail | null>; // the picture's bytes, read server-side
}
interface StorageThumbnail {
  bytes: Uint8Array<ArrayBuffer>;
  contentType: "image/png" | "image/jpeg" | "image/gif" | "image/webp"; // sniffed, never declared
}
type StorageCredential =
  | { scheme: "bearer"; accessToken: string }
  | { scheme: "aws_sigv4"; accessKeyId: string; secretAccessKey: string; sessionToken: string | null };
interface StorageAdapterContext {
  connection: UserConnection;
  credential: StorageCredential | null;
  net?: Partial<StorageNet>;             // fetch · resolve · now — injectable for tests only
}
```

A failed call is a `StorageAdapterError` whose `code` is the refusal vocabulary (`unauthorized` ·
`forbidden` · `not_found` · `rate_limited` · `misconfigured` · `unavailable` · `provider_error`); its
message names the provider and status and never carries a URL, header or body. Each provider's
per-connection `config` is parsed against its own Zod schema in `@projective/types/integrations`
(`GoogleDrive…` · `Dropbox…` · `OneDrive…` · `FrameIo…` · `S3ConnectionConfigSchema`).

Seven decisions in that shape carry weight:

1. **It returns `AssetItem` / `AssetFolder`, never a provider row.** The picker, the grid, the table
   and the preview modal are then *literally the same components* for a mounted Drive file and a
   hub-native upload. A connector-shaped return type would need a second card family within a week.
2. **Paging is the provider's.** `cursor` is their opaque continuation token echoed back **verbatim**;
   a connector that pages by token cannot be resumed from an id we invented, and normalising one into
   the other loses rows silently at the boundary.
3. **A location is addressed two ways because the families genuinely differ.** Object stores (Drive,
   Dropbox, OneDrive, Frame.io) have folder objects with ids; key-prefix stores (S3) have no folder
   objects at all, only a delimiter convention. `DrivePath { folderId, path }` carries both rather than
   inventing ids or discarding the prefix.
4. **`downloadUrl` / `thumbnailUrl` are async and per-call.** Caching one on the asset row would
   persist a credential-bearing URL into a projection the client reads, and a signed URL that outlives
   its purpose is a leaked capability. A card's picture therefore never carries the provider's link
   (Decision #401): a row the provider can picture (Drive's `hasThumbnail`) carries the same-origin
   `driveThumbnailHref` (`/api/files/drive-thumbnail?connectionId=&id=&v=`), and
   `IntegrationsBackendService.thumbnail` reads it under the caller's own connection through the
   adapter's `thumbnail`, which `readThumbnail` (`adapter-support.ts`) fetches from that provider's own
   picture hosts only (every redirect hop re-checked and sent without the credential), within 8 s and a
   2 MiB stream-enforced cap, keeping only bytes that sniff as PNG, JPEG, GIF or WebP. So no reader's
   browser contacts the provider, the no-hotlinking rule `link-favicon.ts` keeps. Only Google Drive
   implements it (`lhN.googleusercontent.com`, `docs.google.com`, `drive.google.com`, asked at `=s512`);
   the others keep `thumbnail` absent and their rows keep their tile until their hosts are confirmed.
5. **The credential is a typed union, not a token string.** S3 signs every request with a key pair
   (or an STS session from an assumed role) and has no bearer token to hold; an adapter handed the
   wrong scheme refuses at construction. Which of the two an S3 connection uses is decided by where
   the bucket lives (Decision #314):
   - **An AWS bucket (no `endpoint`) is reached only by cross-account role assumption.**
     `config.roleArn` names an IAM role in the customer's account. Its trust policy names Projective's
     AWS account with the condition `sts:ExternalId = projective-{user_connection_id}`
     (`s3ExternalIdOf`). That id is derived and immutable and never typed by the customer, which
     guards against the confused deputy.
   - **The platform principal (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`) has no bucket access of
     its own.** It signs one STS `AssumeRole` call (regional `sts.{region}.amazonaws.com`,
     `DurationSeconds=3600`, `RoleSessionName=projective-{connection id}`). Every bucket request is
     then signed with the temporary credentials returned.
   - **The connection is made on a form, not a consent screen** (Settings → Integrations → Cloud
     storage, PROJECTS FL2). `POST /api/integrations/s3/open` opens the caller's row `pending` through
     `integrations.fn_open_s3_connection` (under the caller's JWT), so the form can show its ExternalId
     and `S3_PLATFORM_ACCOUNT_ID` before any bucket exists. `POST /api/integrations/s3/save` lists the
     bucket once with what was typed, seals an S3-compatible key pair (`access_token` + `api_secret`),
     and stores the row through `integrations.fn_store_s3_connection` (service role, only that user's
     own pending S3 row). `withStorage` then reads an S3-compatible pair from the vault per call; an
     AWS row holds no secret.
   - **Sessions are cached in-process per connection and role.** A cached session is reused only
     while at least 60 s remain for a request, and 16 min for a pre-signed download, so a 15-minute
     URL never outlives its session. Concurrent callers share one call, and a failure is never
     cached.
   - **A stored key pair on an AWS connection is refused (`misconfigured`), never used**, so a
     customer's long-lived AWS secret never enters the vault.
   - **An S3-compatible endpoint (R2, MinIO, B2, Wasabi) signs with the key pair sealed in
     `integrations.connection_secrets` and names no role.** None of those services has STS. The
     schema refines `roleArn` to be present exactly when `endpoint` is absent.
   - **Failures:** a role that does not trust Projective is `misconfigured`; a refused or absent
     platform principal is `unavailable`, and S3-compatible connections keep working.
6. **A cursor is never a URL the server will follow.** Graph pages by a full `@odata.nextLink`; echoed
   back from a client, a URL would let a forged cursor carry the person's bearer token to any host. The
   OneDrive cursor is the link's PATH, followed only against Graph's fixed origin and only into a drive
   path. Every other cursor is an opaque token sent as a parameter. A token longer than the browse
   contract's 600 characters is refused, never cut.
7. **A custom S3 endpoint is a server-side fetch to a host a person chose, so it is pinned**
   (Decision #314, closing #313 (d)). It must be `https:` and not a local name or a private literal.
   Before every request its hostname is resolved, and the request is refused if any answer is
   private. The request then goes over a connection opened to the checked address:
   `StorageNet.pinned`, backed by `link-fetch.ts`'s `pinnedRequest`, the same `node:tls` socket
   opened to the checked address that the link scanner uses (`exchange()`). On that socket:
   - TLS is verified against the hostname.
   - Redirects are returned, never followed.
   - Chunked bodies are decoded.
   - One 15 s deadline covers the whole request.
   - The body is capped at `PINNED_RESPONSE_MAX_BYTES` (4 MiB); a larger answer is refused, not cut.

   An IP-literal endpoint connects to that literal. AWS's own hostnames use ordinary `fetch`.
   Their `region` (partitions aws / aws-cn / aws-us-gov) and `bucket` are validated as names, so
   a config cannot rewrite the host. Before #314 a bucket such as `evil.example#` would have sent
   a signed request, session token included, to `evil.example`. Redirects are never followed for
   any provider.

Mounted rows are **read-only in the hub, always** (`canManage: false`) and **never consume our quota**
— the provider meters them. Both are enforced where the row is drawn, not only promised: every
connector row an adapter returns carries `canManage: false`, and the registry projections
(`services/files/asset-row.ts` `toAssetItem` / `toAssetFolder`, `projects/live-files.ts`,
`messaging/live-workspace.ts`) refuse it for any `isMountedSource` row whoever owns it; quota counts
`source = 'supabase'` only (`files.fn_recompute_usage`, `fn_check_storage_quota`). Since
Decision #314 the write side holds the same line: `moveAssets` / `setVisibility`
(`services/files/live-library-writes.ts`) act only on `MANAGED_SOURCES` rows, `removeAssets` takes a
mount only to stamp it deleted (the one column #314 (B) leaves its adder, surfaced as the server-derived
`canUnmount`, Decision #568 (c); the library's owners and admins take another member's mount out
through the definer `files.unmount_items`, ruling 2, never in an archived library; nothing reaches
the provider and `files.claim_purge` never claims it),
and the database
guards refuse a client's rename, move, re-share or re-owning of a mounted item or folder, any
client-inserted mount, any client row filed under a mounted folder, and any client hard delete
(`files.fn_guard_pipeline_columns`, `files.fn_guard_folder_columns`, `files.fn_guard_hard_delete`),
so a mount is written by the connector service as the service role. The hub UI withholds every write
affordance on such a row by absence (Decision #311). The hub shows a connected drive so a person can
find and attach what they already have, not so it becomes a second write path into someone else's
system of record, where a rename here would silently rename a file their whole team depends on.
A connector location is addressed by the provider's opaque `folderId`, one per level
(`/files/drives/{connectionId}/{folderId…}`, `driveAddressOf`), never by splitting a prefix into
`/files/*` segments: each segment is percent-encoded independently (`ROUTING.md`), and a prefix holding
`/` would read back as a different tree. Such a location answers as a read-only `hub` page
(`services/files/live-locations.ts`), so the body renders it with the components it already has.
Its search is the provider's (`StorageAdapter.list`'s `ListFilter`, Drive's `name contains`), so the
provider's paging runs over the matches, and the tree reads every page of a folder's subfolders
(`everyFolder`, ten pages at most). Adding a drive file to the library ("Add to Library",
`POST /api/integrations/import`) mounts a REFERENCE: the server reads the object's facts from the
provider and `mountAsset` (`services/files/live-library-writes.ts`) writes the row as the service role
after the caller's session has proved the library and the folder, one row per object per connection
(`items_external_unique`). The hub asks for the folder (`AddToLibraryDialog`, the root then every
library folder, `folder-inspector.addTargetsOf`) whenever the library has one (Decision #568 (b)),
and the library lists the mount in that folder (`live-library.ts` `loadLibrary`), read-only, an item of
no stored bytes in the folder rollups.

A team's or business's drive mounts two read-only places beside its library (Decision #723):
Project files and Shared with {entity}, addressed `?path=mnt-projects[/mnt-<prj-slug>]` and
`?path=mnt-shared` (`entityMountOf`). `listWorkspace` hands them to `listEntityMount`
(`services/files/live-library.ts`; pure shaping in `services/files/entity-mounts.ts`). Only the two
LISTS are definers, because RLS hides exactly what they need: `files.list_entity_projects` (a team's
stage seats are invisible to its members) and `files.list_shared_with_entity` (a grant row is visible
only to its owner and its named grantee), each gated on an active seat. Every file is then read under
the caller's own session, so a mount never shows a file its viewer could not open, never copies one,
and never charges the entity's allowance.

### Link ingest is the most dangerous path, and it is gated shut

Attaching a link means **the server fetches a URL a stranger chose** — an SSRF primitive by
construction. `services/files/link-scan.ts` keeps the outbound fetch behind `FILES_BACKEND_LIVE`;
until then it answers offline (the Safe Browsing test host is `blocked`, a suspicious shape is
`suspicious`, anything else `unscannable`, "link checks are off in this environment", with a title
from its path) and touches no network. **No check, no `safe` (Decision #624, LK1):** live, a page
that answers is `safe` only when Web Risk answered `clean`; with no `LINK_SAFETY_API_KEY`, a timeout
or an error it is `unscannable` ("We couldn't check this site's reputation"), titled from its URL,
and its pictures are never fetched. Every link that is not `safe` opens through `/exit`. A stored
`unscannable` verdict in `/files` is rescanned in the background by the next read once it is 30
minutes old (`link-rescan.ts`, the service role, compare-and-set; a constant until a SQL lane makes it
the `link_rescan_minutes` dial). Production with no key prints one boot warning, and a key Web Risk
refuses (401 / 403) is logged once, by its status alone. The live path
(Decision #128) is split so each requirement is auditable: `link-guards.ts`
parses IPv4/IPv6 itself (mapped, NAT64, 6to4 and Teredo forms included) and refuses loopback,
link-local (including `169.254.169.254`), private, CGNAT, unique-local, multicast, reserved and
unspecified ranges, IP literals, credentials in the URL, lookalike hosts and non-standard ports;
`link-fetch.ts` allows `https:` only, **resolves DNS first and refuses the whole host if ANY answer is
forbidden** (rebinding), then **connects to the pinned, checked address itself** (`node:tls` to the
address with the hostname as SNI and certificate identity, so both still name the host) and
speaks a minimal HTTP/1.1 (`Connection: close`, `Accept-Encoding: identity`, chunked decoding) with
**no** ambient credential; it re-validates **every** redirect hop (max 2), enforces a hard 5 s
deadline by closing the socket, and a **stream-enforced** 512 KiB cap (`Content-Length` is
attacker-supplied and a chunked response has none); `link-reputation.ts` asks Google Web Risk
(`uris:search`, with `LINK_SAFETY_API_KEY` in the `x-goog-api-key` header, never in the URL);
`link-favicon.ts` **re-hosts the favicon** into `public_assets` (the same guarded fetch, an image
sniff, 64 KiB) rather than hotlinking it, because a hotlinked favicon sends every viewer's IP to a
host the link's author chose. The icon is asked of Google's favicon service first, for its 128px
answer, by our server and naming only the domain, and of the page's own icon after; the page's
`og:image` is re-hosted the same way (2 MiB, `link_image_url`, Decision #396). An `unscannable` link gets Google's icon alone, never the page's own icon or image, and a flagged link none (Decision #682 (a)). Verdicts are cached per URL (safe 1 h, flagged 24 h but never past
the listing's `expireTime`, unscannable 10 min) and concurrent scans of one URL share one promise.
The verdict axis keeps `unscannable` distinct from `suspicious`: *"we could not reach it"* is not
*"we found something"*.
Pinned by `link-scan.test.ts` (guards, rebinding, redirects, caps, deadline, favicon).

**The client never writes the verdict (Decision #314).** `attachLink` inserts the link under the
caller's session as `pending`, with no scan time, favicon, title or description. The **service role**
then writes the scan's verdict and what it read from the page onto that still-`pending` row.
`files.fn_guard_pipeline_columns` refuses a client INSERT of any other shape and a client UPDATE of any
of those columns, so a direct PostgREST call cannot assert `safe`. Until the verdict is `safe`, every
open of a stored link goes through the `/exit` interstitial: `externalLinkHref`
(`@projective/types/links`), applied on every files surface by `linkHref(file)`
(`features/projects/components/preview/preview-model.ts`). That covers the hub, the asset picker,
the public share page, the preview modal's "Open link" and the channel grids' new-tab. A row the
server write never reached reads `pending` and stays behind `/exit`, which rescans on a signed-in
visit.

### The token vault

`services/integrations/token-vault.ts` implements **envelope encryption** for
`integrations.connection_secrets`, keyed on the **`ENCRYPTION_KEY`** env, not a KMS (Decision #343,
ruling C4 (c), which resolves Decision #59; the columns are Decision #335 (b)). Each write of a row
mints a fresh 256-bit data key (DEK), wraps it under the key-encryption key (KEK) with AES-256-GCM and
its own nonce, and seals each token under the DEK with its own 96-bit nonce and the AAD
`<connection_id>|<kind>|<key_id>`, so a ciphertext moved to another row or column fails its tag.
`key_id` is `env:` + the first 8 hex of sha256(key), and a failed tag fails loudly. The DEK is zeroed
after use and never logged.

**The key ring (OPERATIONS CFG2, PRD-H2; Decision #754).** Two env names make the ring.
`ENCRYPTION_KEY` is the active key and the only one `seal()` uses. `ENCRYPTION_KEY_PREVIOUS` is
optional: while a rotation runs, `unseal()` accepts it by `key_id`. A row under any other key refuses
to open. At most two keys are live, so a third rotation waits until the census shows no row under the
previous key. While `INTEGRATIONS_BACKEND_LIVE` is on, in production too, the server refuses to boot
with a missing, placeholder or short active key, a malformed previous key, a previous key equal to the
active one, or two keys whose `key_id`s collide. No refusal quotes a key.

**A rotation is a re-seal, never a re-wrap.** Each token's AAD holds the `key_id`, so a data key
re-wrapped under a new key would leave ciphertexts that fail their tag. `reseal()` opens every kind a
row holds through the ring and seals them again under the active key, with a fresh DEK and fresh
nonces. The AAD format does not change, and a test pins it. Every refresh already re-seals its row
under the active key. The job `integrations-rewrap-secrets` (hourly :56,
`VaultRotationBackendService.rewrapDue`) re-seals the rest: S3 key pairs, which never refresh, and rows
no refresh reached. With every row on the active key it claims nothing.

**The race a re-seal must not win.** A refresh claims its connection under `refresh_claimed_at`, a
5-minute lease. It spends the refresh token at the provider, then commits only over the cipher it read.
A re-seal in between would change that cipher: the refresh's commit would discard the new tokens, and a
provider that rotates refresh tokens would then answer `invalid_grant`. So the sweep takes the same
lease. `fn_claim_secrets_for_rewrap` skips a row a refresh holds and leases each row it returns, so a
refresh skips that row in turn. `fn_commit_rewrap` lands only while its own lease stands and the row
still holds the `key_id` and wrapped data key the sweep read; otherwise it answers false and writes
nothing. A landed re-seal keeps the row's expiries, stamps `rotated_at`, clears the lease and writes one
`rewrapped` audit line. A row that will not open (a third key, a failed tag) is logged to
`ops.log_entries` (scope `integrations.vault`, the connection id only). Its lease is released and it
goes to the back of the queue, so it never blocks the rest and is never retried in a loop.
`supabase/probes/vault_rewrap.sql` proves the doors and the race.

**The census.** `integrations.fn_vault_key_census()` counts the rows per `key_id` in
`connection_secrets` and in `erased_grants`, the erasure outbox, which holds envelopes too. Every
answer from the job carries it, and it is the runbook's check.

Service-role only — `connection_secrets` has RLS on, **no policy, no view, no `authenticated` grant**,
so column safety is structural rather than a policy someone could loosen. Clients read
`integrations.v_my_connections`, which physically cannot project a token column.

#### Rotating the key: the runbook

Rotate on a staff change and on a suspected compromise, and at least once a year. That cadence is an
architect default (Decision #754); the owner may set another. A rotation is env changes and deploys
only: no code and no migration.

**Routine rotation.**

1. Generate key B with `openssl rand -hex 32`, into the host's secret manager, never into a committed
   file. Environments never share a key.
2. Set `ENCRYPTION_KEY=B` and `ENCRYPTION_KEY_PREVIOUS=A` in the app env, and deploy. The boot check
   refuses a pair that is malformed, equal or colliding. From this deploy every write and every refresh
   seals under B, and rows under A still open.
3. Let `integrations-rewrap-secrets` run (hourly :56, 100 rows a run), or run it now with
   `deno task cron:run integrations-rewrap-secrets`. Each answer prints `claimed`, `rewrapped`,
   `skipped`, `unopenable` and `failed`, and the `census`. Repeat until the census shows only B's
   `key_id`, in both tables. The sweep passes over a row a refresh holds, and that refresh seals it
   under B itself. An `erased_grants` row under A leaves when the erasure sweep revokes its grant, or
   after five failed attempts.
4. If `unopenable` is not 0, read `ops.log_entries` (scope `integrations.vault`) for the connection
   ids. Such a row was under neither key before this rotation began, so it was stranded already: it
   waits for its owner to reconnect, and it does not hold up step 5. A `failed` row met a database
   error, and the next run takes it again.
5. When the census shows no row under A, remove `ENCRYPTION_KEY_PREVIOUS` and deploy. Never remove A
   while a row is still under it: that row would be stranded.

A re-seal touches `connection_secrets.updated_at`, which the refresh job's 30-day keep-alive reads. So a
rotation moves each re-sealed row's next keep-alive refresh up to 30 days later, once. Google's idle
lapse is about six months.

**On a suspected compromise.**

1. Do the routine rotation now, running step 3 by hand rather than waiting for the hour.
2. Then treat every provider token as exposed. Backups and point-in-time recovery still hold ciphertext
   that key A opens, so a re-seal is not enough.
3. Force a refresh of every refresh-token connection, so each provider issues new tokens. Two gaps are
   open here (Decision #754). No door forces a refresh of every connection today: the refresh job takes
   a connection only when its access token is about to end on one used in the last 7 days, or when its
   row is 30 days old. And a refresh retires the old refresh token only where the provider rotates it
   (Microsoft and Zoom do, §3.3; Google does not), so only a revoke is certain everywhere.
4. Ask the owners of api-secret connections (S3) to rotate their key pairs at the provider.
5. Record it as an incident.

**The drill (CFG2, 2026-12-11).** On a throwaway database, with a private PostgREST and throwaway keys,
never `.env.local`: 250 rows under A (240 OAuth connections with refresh tokens and 10 S3 key pairs).
B went live with A as previous while a refresh held three rows. Three runs of the job's route at
`limit=100` re-sealed the other 247 rows in 15.3 s (about 62 ms a row). The refresh committed its own
B-sealed tokens over the rows the sweep had passed, and a fourth run claimed nothing. With A removed,
all 500 sealed values opened under B alone and matched what was stored. There were 247 `rewrapped`
lines, no lease left behind and no unopenable row. The whole drill took 102 s, and no key, token or
plaintext reached any output. At 100 rows an hour, n rows take ⌈n/100⌉ runs; a by-hand run may pass
`?limit=` up to 500.

### Database

The schema is documented in [`documentation/database/files/`](../../database/files) — `Tables.md`,
`Policies.md`, `Functions.md`, `Storage.md`. Migrations: `00000010` (tables), `00000030` (the one
permitted trailing FK, to `integrations.user_connections`), `00001160` (seven functions), `00001880`
(triggers), `00002001` + `00002011` (RLS + policies), `00002017` (the `workspace` bucket's
`storage.objects` policies), `00004011` (indexes), `00005040` (buckets). Quota rides the existing
entitlement resolver via the `storage_megabytes` key — no parallel billing path.
