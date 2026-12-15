/**
 * env.ts — the single, typed reader for the server-side environment contract.
 *
 * Only the FAT service layer (this package) and Fresh route/middleware code read the environment;
 * islands never do. Values are read lazily (`Deno.env.get` on Deno, `process.env` on Node.js) so
 * importing this module has no side effects and never throws at load — a misconfigured environment
 * degrades a feature to its stub path rather than crashing the whole app (see
 * {@link AuthBackendService}).
 *
 * Env-name contract (root CLAUDE.md §8 row 11, reconciled): the canonical names from the documented
 * Environment Variable Contract (`SYSTEM_ARCHITECTURE.md`) are the single source of truth —
 * `DENO_ENV` / `APP_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `GOOGLE_CLIENT_SECRET`. The former
 * `.env.development` aliases (`APP_ENV` / `URL` / `SB_SERVICE_ROLE_KEY` / `GOOGLE_SECRET`) were
 * renamed to match, and `VITE_USE_MOCKS` went with CFG1 (nothing set it), so this reader reads each
 * canonical name directly.
 *
 * One fallback remains, and it is a default rather than an alias: `SUPABASE_PUBLIC_URL`, the origin a
 * browser reaches, falls back to `SUPABASE_URL`, the origin the server reaches. They are distinct
 * facts that are equal on most deployments, so one value serves both until a deployment needs them
 * apart ({@link ServerEnv.supabasePublicUrl}).
 *
 * Every name read here has an entry in `core/env-manifest.ts`, and runtime code reads the environment
 * nowhere else: `env-contract.contract.test.ts` holds both, and holds SYSTEM_ARCHITECTURE's
 * Environment Variable Contract and `.env.example` to the same manifest.
 */

import { readFile } from "node:fs/promises";
import process from "node:process";
import { parse } from "@std/dotenv";
import { isSchedulerBearer, manifestEntry } from "./env-manifest.ts";

/**
 * Read the first environment variable that is set among `names`, else `undefined`. On Deno it asks
 * `Deno.env` (until RT11); where there is no `Deno` global, on Node.js, it reads `process.env`.
 */
function firstEnv(...names: string[]): string | undefined {
	for (const name of names) {
		try {
			const value = typeof Deno === "undefined" ? process.env[name] : Deno.env.get(name);
			if (value) return value;
		} catch {
			// --allow-env not granted (e.g. a restricted context) — treat as unset.
			return undefined;
		}
	}
	return undefined;
}

// #region [Env files]
/** The env files a server entry loads at boot, in order: the first file to set a name wins. */
export const ENV_FILES: readonly string[] = [".env.local", ".env"];

/**
 * Load each env file in `paths` (relative to the working directory) into the process environment,
 * setting only the names the process does not already hold. The host's variables therefore win, then
 * `.env.local`, then `.env`. This is `@std/dotenv`'s `load({ envPath, export: true })`, which Fresh's
 * `main.ts` still calls, kept on either runtime for the `own` entry (Decision #756, RT11): its own
 * `parse` reads each file, a missing file sets nothing, and any other read error is thrown. Its
 * loaders call `Deno.*`, so the file is read through `node:fs`.
 *
 * Not `process.loadEnvFile`: on Deno 2.9.6 it overwrites a variable the process already holds (a
 * `.env` would beat `dev:mock`'s `USE_MOCKS=true`), and Node's parser expands no `${VAR}`, which
 * `parse` does. One trap is left in `parse`: an expansion naming a variable the file does not hold
 * reads `Deno.env`, so on Node it throws at boot. No env file uses an expansion.
 */
export async function exportEnvFiles(paths: readonly string[] = ENV_FILES): Promise<void> {
	for (const path of paths) {
		let text: string;
		try {
			text = await readFile(path, "utf8");
		} catch (error) {
			if ((error as { code?: unknown }).code === "ENOENT") continue;
			throw error;
		}
		for (const [name, value] of Object.entries(parse(text))) {
			if (process.env[name] !== undefined) continue;
			process.env[name] = value;
		}
	}
}
// #endregion

/** The resolved server environment. Read via {@link serverEnv}. */
export interface ServerEnv {
	/**
	 * `development` | `production`, from `DENO_ENV` — drives log verbosity and safety rails. **Unset
	 * means `production`** (IW-M1 / K10): every development-only switch (dev cookies, stub token
	 * trust, simulations) must be asked for by name, so a deploy that forgets the variable fails
	 * closed rather than open. The dev tasks set `DENO_ENV=development` themselves.
	 */
	appEnv: string;
	/** Public base URL of the app (for building absolute links in emails, OAuth callbacks). */
	appUrl: string;
	/** Supabase project URL. */
	supabaseUrl: string | undefined;
	/**
	 * The Supabase origin a BROWSER reaches — the host every public storage URL is built on.
	 *
	 * Usually identical to {@link supabaseUrl} and defaulted to it, but a distinct fact: the server may
	 * reach the project over an address the browser cannot use (a container hostname, an internal
	 * load balancer), and on a local stack `127.0.0.1` and `localhost` are not interchangeable for
	 * every browser and web filter. A URL built on the server's address would render as a broken image
	 * for exactly the reader who can least diagnose why. Read from `SUPABASE_PUBLIC_URL`.
	 */
	supabasePublicUrl: string | undefined;
	/** Supabase anon (publishable) key — RLS-scoped, used with a user's JWT. */
	supabaseAnonKey: string | undefined;
	/** Supabase service-role key — bypasses RLS; server-only, never sent to the client. */
	supabaseServiceRoleKey: string | undefined;
	/**
	 * The project's legacy HS256 JWT secret, from `SUPABASE_JWT_SECRET` — server-only. Verifies an
	 * access token signed `HS256`; a project on asymmetric signing keys verifies against its JWKS and
	 * needs none (`core/access-token.ts`). The `XXXX-XXXX` placeholder counts as absent.
	 */
	supabaseJwtSecret: string | undefined;
	/**
	 * The MASTER mock switch, and the only flag that can override every other gate. It means **no
	 * database**.
	 *
	 * `true`: no request reaches Supabase. Every `*_BACKEND_LIVE` predicate reads false, so a gated
	 * domain takes its fixture road whatever its own flag says, and every client factory
	 * (`core/supabase.ts`) throws `MocksForcedError`, so a domain with no fixture road (one the
	 * registry marks always-live, or the ungated parts of a gated one) answers its own 503 "isn't
	 * available in this environment". `mocks/registry.ts` lists which domain does which. `false`, the
	 * default, changes nothing: each domain follows its own gate.
	 *
	 * The direction is deliberate and one-way. It can only ever turn a database read OFF, never on.
	 * A switch that could force a domain live would let one variable enable a half-wired mutation
	 * against a real project, which is the exact failure the per-domain gates exist to prevent — so
	 * this composes with them by AND, never by OR.
	 *
	 * Read from `USE_MOCKS`. The name carries no prefix because it is resolved SERVER-side: islands
	 * never read the environment (root CLAUDE.md §2), and the fixture-vs-database decision is made in
	 * the fat service layer, so a client-exposed `VITE_`/`NEXT_PUBLIC_` variable would advertise a
	 * choice the browser does not make.
	 */
	useMocks: boolean;
	/**
	 * Master switch for LIVE auth-backend behaviour. Defaults **off**: the fat services run their
	 * safe stub paths until the real Supabase/GoTrue calls are implemented and verified, then flip
	 * this to `true` per environment. Prevents half-wired queries from firing against a real project.
	 */
	authBackendLive: boolean;
	/**
	 * Master switch for LIVE discovery-backend behaviour. Defaults **off**: {@link ExploreBackendService}
	 * answers from in-memory fixtures until the Supabase discovery tables + search embeddings are
	 * implemented and verified, then flip per environment.
	 */
	exploreBackendLive: boolean;
	/**
	 * Master switch for LIVE newsletter-backend behaviour. Defaults **off**: {@link NewsletterBackendService}
	 * validates opt-ins and answers the subscribe plan without writing; on, it calls
	 * `community.subscribe_newsletter` with the service role (Decision #274). The email-provider sync
	 * is still to come, so a live subscription is stored but not yet sent anything.
	 */
	newsletterBackendLive: boolean;
	/**
	 * Master switch for LIVE editorial-backend behaviour, from `EDITORIAL_BACKEND_LIVE` (Decision #274).
	 * Defaults **off**: the help centre, the changelog and Projective's articles answer from their
	 * Zod-validated content sources (`services/editorial/content/*`) through the same row parse and
	 * mapping the live read uses; on, they read the `editorial.*` tables through the anon client. Read
	 * it through `isEditorialBackendLive()` (`core/supabase.ts`).
	 */
	editorialBackendLive: boolean;
	/**
	 * Master switch for LIVE community-backend behaviour, from `COMMUNITY_BACKEND_LIVE` (Decision #274).
	 * Defaults **off**: the help centre's helpfulness votes and the feedback board answer from fixtures
	 * and write nothing; on, they read and write `community.*` through its definer doors. A write
	 * surface open to signed-out visitors, so like the catalogue gate it protects a half-wired mutation
	 * from firing against a real project. The newsletter keeps its own `NEWSLETTER_BACKEND_LIVE`.
	 */
	communityBackendLive: boolean;
	/**
	 * Master switch for LIVE `/contact` intake, from `CONTACT_BACKEND_LIVE` (Decision #276). Defaults
	 * **off**: in development the intake validates, rate-limits and answers a receipt without storing
	 * anything (attachments are checked against their declaration, not uploaded); in production it
	 * refuses with a 503 rather than acknowledge a message nobody will read. On, requests are written
	 * through `ops.submit_contact_request` and attachments go through the quarantine pipeline into the
	 * `contact` bucket.
	 */
	contactBackendLive: boolean;
	/**
	 * Master switch for LIVE projects-backend behaviour. Defaults **off**: {@link ProjectBackendService}
	 * answers the `/projects` feed from in-memory fixtures until the RLS-scoped `projects.*` + `org.*`
	 * membership reads are implemented and verified, then flip per environment.
	 */
	projectsBackendLive: boolean;
	/**
	 * Master switch for LIVE messaging-backend behaviour. Defaults **off**: {@link MessagingBackendService}
	 * answers the `/messages` inbox (conversations · settings) from deterministic fixtures until the
	 * RLS-scoped `messages.*` tables (unified with project channels by `chatId`) are implemented and
	 * verified, then flip per environment.
	 */
	messagingBackendLive: boolean;
	/**
	 * Master switch for LIVE catalogue-backend behaviour. Defaults **off**: {@link CatalogueBackendService}
	 * answers the seller `/catalogue` reads from deterministic fixtures and mutates an in-module session
	 * store (create/update/publish) until the RLS-scoped `catalogue.*` tables + mutation policies land,
	 * then flip per environment. This is the first WRITE surface, so the gate protects a half-wired
	 * mutation from firing against a real project.
	 */
	catalogueBackendLive: boolean;
	/**
	 * Master switch for LIVE logging-backend behaviour. Defaults **off**: {@link LogBackendService}
	 * acknowledges the production `error`/`warn`, web-vitals and server-error ingest with a console
	 * echo; on, it inserts into `ops.log_entries`. Orthogonal to `DENO_ENV` — this gates
	 * *persistence*, `appEnv` gates *verbosity*.
	 */
	loggingBackendLive: boolean;
	/**
	 * Master switch for LIVE finance-backend behaviour. Defaults **off**: {@link WalletBackendService}
	 * answers the `/wallet` reads from deterministic fixtures and mutates an in-module session store
	 * (top-up / withdraw / transfer / distribute / …) until the RLS-scoped `finance.*` tables + money
	 * functions are wired, then flip per environment. Like the catalogue write gate, this protects a
	 * half-wired money mutation from firing against a real project — the reason it defaults off even
	 * where other backends are live.
	 */
	financeBackendLive: boolean;
	/**
	 * Master switch for LIVE files-backend behaviour. Defaults **off**: {@link FilesBackendService}
	 * answers the `/files` asset hub from deterministic fixtures and mutates an in-module session store
	 * (upload · rename · move · delete · share · visibility) until the RLS-scoped `files.items` /
	 * `files.folders` / `files.share_links` / `files.download_events` tables and the Supabase Storage
	 * signed-URL handshake are wired, then flip per environment.
	 *
	 * Like the catalogue and finance gates it defaults off because the surface writes — and it writes
	 * two things a half-wired mutation must never touch by accident: **stored bytes** (a signed upload
	 * ticket authorises a real object write) and **reach** (a share link is a bearer capability that
	 * cannot be un-forwarded once it leaks).
	 */
	filesBackendLive: boolean;
	/**
	 * Master switch for LIVE integrations-backend behaviour. Defaults **off**:
	 * {@link IntegrationsBackendService} refuses consents, the vault seals nothing and no provider is
	 * called. On, the OAuth consent handshake, the `ENCRYPTION_KEY`-enveloped
	 * `integrations.connection_secrets` vault, token refresh and channel renewal run; the boot then
	 * refuses a missing or malformed key (`assertVaultKeyAllowed`, `token-vault.ts`).
	 *
	 * Separate from {@link filesBackendLive} on purpose: the two surfaces share a screen but not a trust
	 * model. A live files backend touches only the platform's own storage under the caller's RLS, while
	 * a live integrations backend acts at a THIRD party with a stored credential — so a single flag
	 * would make enabling the hub silently enable outbound calls carrying someone else's token.
	 */
	integrationsBackendLive: boolean;
	/**
	 * Whether discovery ranks with voyage-4 vectors (Decision #179), from `EMBEDDINGS_ENABLED`.
	 * Defaults **off**: search and the "Similar" rails keep their heuristic order and nothing calls
	 * Voyage. In development the Dev Context Switcher's `pj.dev.embeddings` cookie may override it per
	 * request; production never reads the cookie. Read it through `isEmbeddingsLive`
	 * (`core/supabase.ts`), which also requires the key, Supabase and no `USE_MOCKS`.
	 */
	embeddingsEnabled: boolean;
	/**
	 * The Voyage AI key, from `VOYAGE_API_KEY`. Server-only: it is sent only as the `Authorization`
	 * header of `POST {host}/v1/embeddings` and is never logged, echoed in an error or sent to a client.
	 * It is a Voyage platform key (`pa-…`); the `XXXX-XXXX` placeholder and any key of another shape
	 * count as absent (EPI §3.2; Decision #412 flag (d), ruled 2026-11-19). Every call goes to
	 * `https://api.voyageai.com` (Decision #340, ruling T5), unless {@link voyageApiBase} points the
	 * client at a mock.
	 */
	voyageApiKey: string | undefined;
	/**
	 * Optional embeddings host for a mock, from `VOYAGE_API_BASE`. Absent: Voyage AI
	 * (`services/search/voyage-client.ts`).
	 */
	voyageApiBase: string | undefined;
	/**
	 * The Stripe secret — or, preferably, RESTRICTED — API key (`sk_…` / `rk_…`), from
	 * `STRIPE_SECRET_KEY`. Server-only: it can move money, so it is never logged, never echoed in an
	 * error and never reaches an island.
	 *
	 * Read raw here and VALIDATED in `core/stripe.ts`, which treats anything that is not shaped like a
	 * real key — the `.env.example` placeholder `XXXX-XXXX` included — as absent. A placeholder that
	 * counted as configured would turn "payments are not connected here" into a stream of
	 * authentication failures at Stripe.
	 */
	stripeSecretKey: string | undefined;
	/**
	 * The signing secret of the Stripe webhook endpoint (`whsec_…`), from `STRIPE_WEBHOOK_SECRET`.
	 * Without it no inbound event can be verified, so none is processed.
	 */
	stripeWebhookSecret: string | undefined;
	/**
	 * The Stripe publishable key (`pk_…`), from the documented contract name
	 * `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (§8 row 11: canonical names only, no aliases).
	 *
	 * Publishable by design — it identifies the account to Stripe.js and can move nothing — but it still
	 * reaches the browser only through a server response (islands never read the environment, root
	 * CLAUDE.md §2), paired with the client secret of the object it is meant to confirm.
	 */
	stripePublishableKey: string | undefined;
	/**
	 * DEVELOPMENT-ONLY override of the Stripe API origin, from `STRIPE_API_BASE` — e.g.
	 * `http://localhost:12111` for `stripe-mock`, which answers every v1 endpoint and validates each
	 * request against Stripe's OpenAPI spec, so the full payment flow runs locally without an account.
	 *
	 * Honoured only for a TEST-mode key outside `DENO_ENV=production` (`core/stripe.ts`): a live key
	 * pointed at a mock would record charges that never happened.
	 */
	stripeApiBase: string | undefined;
	/**
	 * DEVELOPMENT-ONLY switch, from `STRIPE_MOCK_MODE=true`: `/settings/verification` offers its mock
	 * completions (`POST /api/finance/verify/force` — identity verified, payout account ready) even
	 * though a usable Stripe test key is configured, for walking onboarding end to end without Stripe's
	 * hosted forms (Decision #691). Without it the mocks are offered only when no usable key exists.
	 * Read only under `DENO_ENV=development`; inert everywhere else.
	 */
	stripeMockMode: boolean;
	/**
	 * The signing secret of the SECOND Stripe endpoint, `POST {APP_URL}/api/finance/webhooks/stripe-v2`,
	 * from `STRIPE_THIN_WEBHOOK_SECRET` (`whsec_…`). Accounts v2 publishes its events as THIN events on
	 * an event destination of their own — Stripe will not put them on the snapshot endpoint — so they
	 * carry their own secret. Absent: the v2 endpoint answers 503 and v1 `account.updated` + the
	 * onboarding return URL remain the only status sync.
	 */
	stripeThinWebhookSecret: string | undefined;
	/**
	 * The signing secret of the platform's CONNECT event destination, from
	 * `STRIPE_CONNECT_WEBHOOK_SECRET` (`whsec_…`). Events that happen ON a connected account — its
	 * `payout.paid` / `payout.failed` and its `account.updated` — are delivered to a Connect
	 * destination with its own secret; it may point at the same `/api/finance/webhooks/stripe` URL,
	 * which verifies against either secret (Decision #202). Absent: those events are refused as unsigned.
	 */
	stripeConnectWebhookSecret: string | undefined;
	/**
	 * The hostnames `deno task stripe:domains` registers as Stripe payment method domains, from
	 * `STRIPE_PAYMENT_METHOD_DOMAINS` (comma-separated: production, `www`, staging). Every host that
	 * shows the Express Checkout Element must be registered for Apple Pay, Google Pay, Link and PayPal
	 * to appear on it. Absent: the host of `APP_URL`. Not a secret; read by the script only.
	 */
	stripePaymentMethodDomains: string | undefined;
	/**
	 * The body of Apple Pay's domain association file, from `STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION`,
	 * served verbatim at `/.well-known/apple-developer-merchantid-domain-association`. Stripe's
	 * current registration verifies Apple Pay without one; set it only when a domain's Apple Pay status
	 * at Stripe asks for the file. Not a secret. Absent or the `XXXX-XXXX` placeholder: the path is 404.
	 */
	stripeApplePayDomainAssociation: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/finance/cron/deposits` and
	 * `POST /api/finance/cron/payouts`, from `FINANCE_CRON_SECRET`. The routes charge saved cards and
	 * send transfers, so they answer 404 (not 401) to anything else — including every request while this
	 * is unset or shorter than 32 characters.
	 */
	financeCronSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/user/cron/erasures`, from
	 * `ACCOUNT_CRON_SECRET`. The route runs the account and freelancer-profile erasures that have come
	 * due, so like the deposits route it answers 404 to anything else — including every request while
	 * this is unset or shorter than 32 characters.
	 */
	accountCronSecret: string | undefined;
	/**
	 * The erasure tombstones' off-database copy (IDENTITY ERA4, Decisions #610 (B), #631): an
	 * S3-compatible bucket OUTSIDE the Supabase project, so a PITR restore cannot roll it back. The
	 * erasure sweep PUTs one PII-free object per completed erasure (subject id, scope, time) with a
	 * credential that may only put objects. `ERASURE_TOMBSTONE_BUCKET_URL` is the path-style bucket
	 * address (`https://<endpoint>/<bucket>`); `ERASURE_TOMBSTONE_REGION` defaults to `auto`. Unset, the
	 * sweep copies nothing and reports the tombstones it holds back for the next run.
	 */
	erasureTombstoneBucketUrl: string | undefined;
	/** The tombstone bucket's region, from `ERASURE_TOMBSTONE_REGION` (`auto` when unset). */
	erasureTombstoneRegion: string | undefined;
	/** The tombstone bucket's put-only access key id, from `ERASURE_TOMBSTONE_ACCESS_KEY_ID`. */
	erasureTombstoneAccessKeyId: string | undefined;
	/** The tombstone bucket's put-only secret, from `ERASURE_TOMBSTONE_SECRET_ACCESS_KEY`. */
	erasureTombstoneSecretAccessKey: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/scheduling/cron/horizon`, from
	 * `SCHEDULING_CRON_SECRET`. The route recompiles availability presets running short of their
	 * occurrence horizon, and like the other cron routes answers 404 to anything else — including every
	 * request while this is unset or shorter than 32 characters.
	 */
	schedulingCronSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/contact/cron/attachments`, from
	 * `CONTACT_CRON_SECRET` (Decision #276). The route deletes `/contact` attachments nobody sent, and
	 * like the other cron routes answers 404 to anything else — including every request while this is
	 * unset or shorter than 32 characters.
	 */
	contactCronSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/integrations/cron/refresh` and
	 * `POST /api/integrations/cron/channels`, from `INTEGRATIONS_CRON_SECRET`. The routes act at third
	 * parties with stored credentials, and like the other cron routes answer 404 to anything else —
	 * including every request while this is unset or shorter than 32 characters.
	 */
	integrationsCronSecret: string | undefined;
	/**
	 * The bearer token the notification dispatcher's two doors check, from `COMMS_DISPATCH_SECRET`
	 * (Decision #344 (a); #339 ruling N3 (c)): `POST /api/comms/dispatch`, which the
	 * `comms.notifications` trigger posts to through pg_net, and `POST /api/comms/cron/dispatch`, the
	 * `comms-dispatch-sweep` job; the digest sender's `POST /api/comms/cron/digests` (`comms-digest-send`,
	 * PROJECTS NO2) checks it too. Vault holds the same value under the same name. Like the cron routes
	 * they answer 404 to anything else, including every request while this is unset, the `XXXX-XXXX`
	 * placeholder or shorter than 32 characters; the dispatcher counts as not running until it is set.
	 */
	commsDispatchSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/ops/cron/alerts`, the `ops-deliver-alerts`
	 * job (MR4, Decision #461), and to `POST /api/files/cron/purge`, the `files-soft-delete-purge` job
	 * (PROJECTS FL1, Decision #564), from `OPS_CRON_SECRET`. Vault holds the same value under the same name.
	 * Like the other cron routes it answers 404 to anything else, including every request while this is
	 * unset, the `XXXX-XXXX` placeholder or shorter than 32 characters.
	 */
	opsCronSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/search/cron/embeddings`, the
	 * `search-embeddings-backfill` job (COMMS SR2, CAS S14), from `SEARCH_CRON_SECRET`. Vault holds the
	 * same value under the same name. Like the other cron routes it answers 404 to anything else,
	 * including every request while this is unset, the `XXXX-XXXX` placeholder or shorter than 32
	 * characters.
	 */
	searchCronSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/legal/cron/deeds`, the `legal-issue-deeds`
	 * job (LEGAL LG4, Decision #643), and to `POST /api/legal/cron/audit-packs`, the `legal-audit-packs`
	 * job (LEGAL LG5, Decision #646), from `LEGAL_CRON_SECRET`. Vault
	 * holds the same value under the same name. Like the other cron routes it answers 404 to anything
	 * else, including every request while this is unset, the `XXXX-XXXX` placeholder or shorter than 32
	 * characters.
	 */
	legalCronSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/ops/cron/moderation`, the `moderation-drain`
	 * job (T&S SN6, EPI §6.2), from `MODERATION_CRON_SECRET`. Vault holds the same value under the same
	 * name. Like the other cron routes it answers 404 to anything else, including every request while
	 * this is unset, the `XXXX-XXXX` placeholder or shorter than 32 characters.
	 */
	moderationCronSecret: string | undefined;
	/**
	 * The platform's Ed25519 private key that signs every transfer record (LEGAL LG4, Decision #530 (c)),
	 * from `LEGAL_DEED_SIGNING_KEY`: base64 PKCS#8, a PEM `PRIVATE KEY` block or the 32-byte seed. The
	 * owner generates it and keeps it in each environment's secrets; no agent sees it. Unset, the issue
	 * job claims nothing and reports `signing_key_missing`. Server-only.
	 */
	legalDeedSigningKey: string | undefined;
	/**
	 * The platform's Ed25519 private key for purchased code (MARKETPLACE SC9 phase 6, Decision #656), from
	 * `LICENCE_SIGNING_KEY`: base64 PKCS#8, a PEM `PRIVATE KEY` block or the 32-byte seed. It signs each
	 * registry package's `LICENCE.projective.json` and every licence-gateway verdict, and is kept apart
	 * from the deed key so each can rotate alone. The owner generates it and keeps it in each
	 * environment's secrets. Unset or the placeholder, the registry and the gateway answer 503, and a
	 * kit fails open. Rotating it changes every package's bytes (a lockfile's integrity then needs a
	 * fresh install). Server-only.
	 */
	licenceSigningKey: string | undefined;
	/**
	 * Where money and job alerts are posted, from `OPS_ALERT_WEBHOOK_URL` (Decision #461 (A)): an
	 * incoming-webhook URL that takes Slack-compatible JSON (`{ text }`). Server-only; an `https://` URL
	 * or the webhook channel stays off. The receiver sees figures, short ids and a link to
	 * `/admin/ledger`, never a name, an email or a bank detail (#461 flag (d)).
	 */
	opsAlertWebhookUrl: string | undefined;
	/**
	 * Who receives the alert digest, from `OPS_ALERT_EMAIL` (Decision #461 (A)): one address, sent
	 * through the Resend transport (`services/mail/transport.ts`). Unset, or no transport, keeps the
	 * email channel off; its alerts wait pending until it is set.
	 */
	opsAlertEmail: string | undefined;
	/**
	 * The bearer token an outside monitor presents to `GET /api/ops/health` (OPS5), from
	 * `OPS_HEALTH_TOKEN`. Not a Vault secret: nothing in the database reads it. The route answers 404 to
	 * anything else, including every request while this is unset, the `XXXX-XXXX` placeholder or
	 * shorter than 32 characters; required in production (the heartbeat is what reports a dead
	 * scheduler), optional elsewhere.
	 */
	opsHealthToken: string | undefined;
	/**
	 * The Google Web Risk API key a link's reputation is checked against (Decision #340, ruling T5),
	 * from `LINK_SAFETY_API_KEY`. Server-only, sent only in the `x-goog-api-key` header. The
	 * `XXXX-XXXX` placeholder counts as absent (`files/link-reputation.ts`), and an absent key skips
	 * the reputation check rather than failing it.
	 */
	linkSafetyApiKey: string | undefined;
	/**
	 * Whether every upload is scanned for malware on the safety node before it leaves quarantine
	 * (T&S SN1, EPI §6.4), from `MALWARE_SCAN_LIVE`. Defaults **off**. On, with a usable
	 * {@link safetyNodeUrl} and {@link safetyNodeToken}, the scan runs and fails closed: a node that
	 * does not answer leaves the upload `pending_upload` behind a 503. Off, or without a usable node,
	 * production refuses the promote the same way (Decision #621 (A)) and development skips the scan
	 * with one log line. Read through `core/safety-node.ts`.
	 */
	malwareScanLive: boolean;
	/**
	 * Whether every picture uploaded, in both zones, is hash-matched against known illegal imagery
	 * before it leaves quarantine (T&S H1, Decision #731; Decision #340, ruling T5 ⚖️), from
	 * `HASH_MATCH_LIVE`. Defaults **off**, and stays off: counsel names the provider, the reporting
	 * body and the preservation rules first, and only the `none` matcher is wired. Off, the matcher is
	 * never called and no picture or hash leaves the platform. Read through
	 * `services/files/known-image-match.ts`.
	 */
	hashMatchLive: boolean;
	/**
	 * Whether every picture bound for a public surface is screened on the safety node first (T&S SN3,
	 * EPI §6.3): NudeNet and OCR before an avatar, showcase, catalogue, group photo or Public library
	 * copy is written, from `MODERATION_BACKEND_LIVE`. Defaults **off**. On, with a usable
	 * {@link safetyNodeUrl} and {@link safetyNodeToken}, the gate runs and fails closed: a node that does
	 * not answer refuses the publication with a 503. Off, or without a usable node, production refuses
	 * every publication the same way (nothing reaches the Glass Front unscreened) and development
	 * publishes unscreened with one log line. Read through `services/media/publication-gate.ts`. It also
	 * switches on Tier 3 (T&S SN6, `services/moderation/ModerationBackendService.ts`): off, the drain
	 * scores nothing and queued messages wait while Tier 2 holds.
	 */
	moderationBackendLive: boolean;
	/**
	 * The safety node's origin (`Projective-Safety`, Decision #345), from `SAFETY_NODE_URL`: the private
	 * link's `https://…:8443` when hosted, `http://127.0.0.1:8443` locally. Not an `http(s)` URL, or the
	 * `XXXX-XXXX` placeholder, counts as absent.
	 */
	safetyNodeUrl: string | undefined;
	/**
	 * The bearer every request to the safety node carries, from `SAFETY_NODE_TOKEN` (the node's own
	 * `SAFETY_NODE_TOKEN`). Server-only, sent only as `Authorization: Bearer`. Shorter than 32
	 * characters, whitespace inside or the placeholder counts as absent.
	 */
	safetyNodeToken: string | undefined;
	/**
	 * Whether the hosted classifier screens what reaches the Glass Front (T&S SN4, EPI §3.4, §6.3;
	 * Decision #340, ruling T2 (b), (c)): Sightengine's violence and hate-symbol models on every picture
	 * bound for a public surface, after the safety node's NudeNet and OCR, and its text model on public
	 * copy (a headline, a bio, listing, product, article and service copy, a project's brief), from
	 * `HOSTED_MODERATION_LIVE`. Defaults **off**, and stays off until a human has signed Sightengine's
	 * data-processing terms and set its retention and no-training options (SN4's 🧑 2). On, with usable
	 * {@link sightengineApiUser} and {@link sightengineApiSecret}, the screen runs and fails closed.
	 * Off, or without usable credentials, production refuses every such publication and public-copy
	 * write with a 503 and development lets it through with one log line. Read through
	 * `services/moderation/sightengine.ts`.
	 */
	hostedModerationLive: boolean;
	/**
	 * Sightengine's API user, from `SIGHTENGINE_API_USER`: the account's numeric id, sent as the
	 * `api_user` form field. Not digits, or the `XXXX-XXXX` placeholder, counts as absent.
	 */
	sightengineApiUser: string | undefined;
	/**
	 * Sightengine's API secret, from `SIGHTENGINE_API_SECRET`, sent only as the `api_secret` form field
	 * of a request to `api.sightengine.com`. Server-only. Shorter than 16 characters, anything but
	 * letters, digits, `_` and `-`, or the placeholder, counts as absent.
	 */
	sightengineApiSecret: string | undefined;
	/**
	 * The bearer token the scheduler presents to `POST /api/files/cron/av-rescan`, the `files-av-rescan`
	 * job (T&S SN1, AV-3), and to `POST /api/files/cron/upload-sweep`, the `files-upload-sweep` job
	 * (T&S SN2, V6), from `FILES_CRON_SECRET`. Vault holds the same value under the same name.
	 * Like the other cron routes it answers 404 to anything else, including every request while this is
	 * unset, the `XXXX-XXXX` placeholder or shorter than 32 characters.
	 */
	filesCronSecret: string | undefined;
	/**
	 * The Secret Token of the Zoom app's Event Subscription, from `ZOOM_WEBHOOK_SECRET` (Decision #171).
	 * Server-only. It signs every `POST {APP_URL}/api/integrations/webhooks/zoom` delivery
	 * (`x-zm-signature`) and answers Zoom's endpoint validation challenge; while it is unset or the
	 * `XXXX-XXXX` placeholder, the route refuses every delivery rather than trusting an unsigned one.
	 */
	zoomWebhookSecret: string | undefined;
	/**
	 * The token vault's key-encryption key, from `ENCRYPTION_KEY`: 32 bytes as 64 hex characters
	 * (Decision #343, ruling C4 (c)). Server-only, and read at call time so a changed key takes effect
	 * on the next seal. The ring's active key: every seal uses it. A row sealed under a key outside the
	 * ring refuses to open (`token-vault.ts`).
	 */
	encryptionKey: string | undefined;
	/**
	 * The token vault's previous key, from `ENCRYPTION_KEY_PREVIOUS` (OPERATIONS CFG2, PRD-H2): set only
	 * during a rotation, so a row sealed under the old key still opens while the `integrations-rewrap-
	 * secrets` job re-seals it under {@link ServerEnv.encryptionKey}. Optional everywhere; unset or the
	 * `XXXX-XXXX` placeholder means no previous key. While `INTEGRATIONS_BACKEND_LIVE` is on the server
	 * refuses to boot with one that is malformed, equal to the active key, or whose `key_id` collides
	 * with it. Removed once the census shows every row on the active key (SYSTEM_ARCHITECTURE.md §The
	 * token vault).
	 */
	encryptionKeyPrevious: string | undefined;
	/**
	 * The OAuth client of a Google connection, from `GOOGLE_INTEGRATION_CLIENT_ID` /
	 * `GOOGLE_INTEGRATION_CLIENT_SECRET`. Never the sign-in client: sign-in and connections share
	 * neither a client nor a token store. `google_drive` consents through the same pair.
	 */
	googleIntegrationClientId: string | undefined;
	/** The secret half of {@link ServerEnv.googleIntegrationClientId}. */
	googleIntegrationClientSecret: string | undefined;
	/**
	 * The Entra app of an Outlook connection, from `MICROSOFT_INTEGRATION_CLIENT_ID` /
	 * `MICROSOFT_INTEGRATION_CLIENT_SECRET`. Teams rooms and `onedrive` consent through the same pair.
	 */
	microsoftIntegrationClientId: string | undefined;
	/** The secret half of {@link ServerEnv.microsoftIntegrationClientId}. */
	microsoftIntegrationClientSecret: string | undefined;
	/**
	 * The Entra tenant in the Microsoft identity URLs, from `MICROSOFT_INTEGRATION_TENANT`. `common`, the
	 * default, takes work, school and personal accounts.
	 */
	microsoftIntegrationTenant: string;
	/** The Zoom app's OAuth client, from `ZOOM_CLIENT_ID` / `ZOOM_CLIENT_SECRET`. */
	zoomClientId: string | undefined;
	/** The secret half of {@link ServerEnv.zoomClientId}. */
	zoomClientSecret: string | undefined;
	/**
	 * Twitch app credentials, from `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`. Optional: with them a
	 * pasted Twitch room is accepted while live OR scheduled (Helix); without them, only while live
	 * (Decision #700, `live-stream-check.ts`). Never a user grant: an app token for public reads.
	 */
	twitchClientId: string | undefined;
	/** The secret half of {@link ServerEnv.twitchClientId}. */
	twitchClientSecret: string | undefined;
	/** The Dropbox app's OAuth client, from `DROPBOX_CLIENT_ID` / `DROPBOX_CLIENT_SECRET`. */
	dropboxClientId: string | undefined;
	/** The secret half of {@link ServerEnv.dropboxClientId}. */
	dropboxClientSecret: string | undefined;
	/** The Adobe IMS credential of Frame.io, from `FRAMEIO_CLIENT_ID` / `FRAMEIO_CLIENT_SECRET`. */
	frameioClientId: string | undefined;
	/** The secret half of {@link ServerEnv.frameioClientId}. */
	frameioClientSecret: string | undefined;
	/**
	 * The platform's own AWS principal, from `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (Decision #314).
	 * Server-only. It reaches no bucket itself: it only calls STS `AssumeRole` on the IAM role an AWS
	 * `s3` connection names, with that connection's external id. The `XXXX-XXXX` placeholder counts as
	 * absent, and absent leaves AWS buckets unreachable while S3-compatible endpoints keep working.
	 */
	s3AccessKeyId: string | undefined;
	/** The secret half of {@link ServerEnv.s3AccessKeyId}, from `S3_SECRET_ACCESS_KEY`. */
	s3SecretAccessKey: string | undefined;
	/**
	 * Projective's own 12-digit AWS account id, from `S3_PLATFORM_ACCOUNT_ID`: the principal an AWS
	 * `s3` connection's role trust policy names, shown on the S3 credential form (Decision #314 (d)).
	 * Not a secret. Absent, or anything but twelve digits, and the form says AWS buckets are off here.
	 */
	s3PlatformAccountId: string | undefined;
	/**
	 * The Resend API key (`re_…`), from `RESEND_API_KEY` (providers spec §8.5). Server-only: it is sent
	 * only as the `Authorization` header of a send. The `XXXX-XXXX` placeholder counts as absent, and
	 * absent leaves mail `logged` in development and `unavailable` in production (`services/mail/transport.ts`).
	 */
	resendApiKey: string | undefined;
	/** Who mail is from, `Projective <no-reply@notify.<domain>>`, from `MAIL_FROM`. */
	mailFrom: string | undefined;
	/**
	 * Who mail to somebody with no account is from, on its own subdomain (Decision #391 (n)):
	 * `Projective <invites@invites.<domain>>`, from `MAIL_FROM_INVITES`. Unset, the placeholder or not
	 * an address, that mail is from `MAIL_FROM` (`services/mail/transport.ts` `inviteTransport`).
	 */
	mailFromInvites: string | undefined;
	/**
	 * The signing secret of the Resend webhook endpoint (`whsec_…`, Svix), from `RESEND_WEBHOOK_SECRET`
	 * (COMMS NT3; providers spec §8.5 setup 6). Server-only. It signs every
	 * `POST {APP_URL}/api/comms/webhooks/resend` delivery; while it is unset, the `XXXX-XXXX`
	 * placeholder or not `whsec_…`, the route refuses every delivery rather than trust an unsigned one.
	 */
	resendWebhookSecret: string | undefined;
	/**
	 * The Web Push VAPID keypair (COMMS NT4; providers spec §8.2), from `VAPID_PUBLIC_KEY` (the raw
	 * 65-byte P-256 public key, base64url: served to the browser by `GET /api/notifications/push/config`)
	 * and `VAPID_PRIVATE_KEY` (its 32-byte private scalar, base64url: server-only, it signs every push).
	 * Push is configured only while both are well formed and `VAPID_SUBJECT` is set; the `XXXX-XXXX`
	 * placeholder counts as absent, and then no push transport registers and nothing is offered.
	 */
	vapidPublicKey: string | undefined;
	vapidPrivateKey: string | undefined;
	/** The VAPID `sub` claim: `mailto:` an operator mailbox, or an https URL, from `VAPID_SUBJECT`. */
	vapidSubject: string | undefined;
	/**
	 * Whether the Enterprise SSO entry exists (Decision #336, ruling S7 (b); IDENTITY SSO1), from
	 * `AUTH_SSO_ENABLED`. Defaults **off**: `/login` and the sign-in dialog render no SSO panel and
	 * `POST /api/auth/sso` answers 404, because no identity provider can answer a domain yet. In
	 * development the Dev Context Switcher's `pj.dev.sso` cookie may override it per request;
	 * production never reads the cookie. Read it through `isSsoEnabled` (`core/sso-gate.ts`).
	 */
	authSsoEnabled: boolean;
	/**
	 * The Cloudflare Turnstile site key (public), from `TURNSTILE_SITE_KEY` (Decision #447). It reaches
	 * the widget only through a page handler or `GET /api/auth/captcha`. Absent: no widget renders.
	 * Read through `resolveTurnstileKeys` (`core/turnstile.ts`), which drops the placeholder and, outside
	 * development, Cloudflare's test keys.
	 */
	turnstileSiteKey: string | undefined;
	/**
	 * The Turnstile secret, from `TURNSTILE_SECRET_KEY`. Server-only: sent only to Cloudflare's
	 * siteverify, for `/join`, the one write GoTrue's own check cannot see. GoTrue reads the same value
	 * as `SUPABASE_AUTH_CAPTCHA_SECRET` through `supabase/config.toml`, never through this reader.
	 */
	turnstileSecretKey: string | undefined;
	/**
	 * The Google One Tap client id (public), from `GOOGLE_ONE_TAP_CLIENT_ID`. The web OAuth client whose
	 * ID tokens GoTrue's Google provider accepts (the `[auth.external.google]` client, or one listed
	 * among its client ids) with the app's origin among its Authorized JavaScript origins. It reaches
	 * the browser only through the `/login` and `/join` page handlers. Read through
	 * `resolveOneTapClientId` (`services/auth/one-tap.ts`), which drops the placeholder and any value
	 * not shaped like a Google client id: absent, no One Tap prompt renders.
	 */
	googleOneTapClientId: string | undefined;
	/**
	 * The daily FX feed's endpoint, from `FX_FEED_URL` (Decision #471; Open Exchange Rates'
	 * `https://openexchangerates.org/api/latest.json`, Decision #573). Read by `configuredFxFeed`
	 * (`services/finance/fx-feed.ts`): unset, the placeholder or not `https`, and no feed runs.
	 */
	fxFeedUrl: string | undefined;
	/**
	 * The FX feed vendor's key (the Open Exchange Rates App ID), from `FX_FEED_API_KEY`. Server-only:
	 * sent only as the `Authorization` header of the feed's request, never in a URL or a log. The
	 * `XXXX-XXXX` placeholder counts as absent, and then each `finance-fx-hourly` run logs
	 * `feed_not_configured`.
	 */
	fxFeedApiKey: string | undefined;
	// #region The shared cache tier (Decision #757)
	/**
	 * The shared cache tier's Valkey server, from `SHARED_STORE_URL` (`rediss://user:pass@host:port`
	 * hosted: DigitalOcean Managed Caching on the app's VPC). Server-only; it carries a password, so it
	 * is never logged. Read through `openSharedStore` (`core/kv.ts`): unset, the `XXXX-XXXX`
	 * placeholder or not a `redis:` / `rediss:` URL, and the tier is Deno KV where it opens, nothing
	 * otherwise on Deno, and the in-process store on Node (`core/shared-store.ts`).
	 */
	sharedStoreUrl: string | undefined;
	// #endregion
}

/**
 * {@link ServerEnv.supabasePublicUrl} on its own: `SUPABASE_PUBLIC_URL`, else `SUPABASE_URL`.
 *
 * For a per-row path that needs only this one fact. Every public image URL is built on it
 * (`core/storage-url.ts`), and the catalogue builds thousands per load; resolving the whole contract
 * for each one was most of that load's CPU (O·Q12).
 */
export function supabasePublicUrlEnv(): string | undefined {
	return firstEnv("SUPABASE_PUBLIC_URL", "SUPABASE_URL");
}

// #region [Single-fact readers]
/**
 * {@link ServerEnv.appEnv} on its own: `DENO_ENV`, else `production`. Unset means production, so a
 * deploy that forgets the variable fails closed (`apps/web/utils/app-env.ts` normalises the case).
 */
export function denoEnv(): string {
	return firstEnv("DENO_ENV") ?? "production";
}

/**
 * `APP_URL` as configured, with **no default**. {@link ServerEnv.appUrl} defaults to
 * `http://localhost:<PORT>` for building links; a guard that trusts the configured origin must not
 * inherit that default, or an unset `APP_URL` would trust a localhost origin the deployment never
 * named. The CSRF guards (`apps/web/utils/csrf.ts`) read this one.
 */
export function appUrlEnv(): string | undefined {
	return firstEnv("APP_URL");
}

/**
 * The scheduler bearer named by a job-registry row (`ops.scheduled_jobs.secret_name`), for
 * `deno task cron:run`. The name comes from data, so only a live app entry the manifest marks as a
 * scheduler bearer is read; any other name reads as unset, the same refusal as a missing key. The
 * route the job calls checks the same key through {@link serverEnv}.
 */
export function schedulerBearerEnv(secretName: string): string | undefined {
	const entry = manifestEntry(secretName);
	if (entry?.reader !== "app" || entry?.status !== "live" || !isSchedulerBearer(secretName)) {
		return undefined;
	}
	return firstEnv(secretName);
}
// #endregion

/** Resolve the current server environment from the canonical Environment Variable Contract names. */
export function serverEnv(): ServerEnv {
	return {
		appEnv: denoEnv(),
		appUrl: appUrlEnv() ?? `http://localhost:${firstEnv("PORT") ?? "3000"}`,
		supabaseUrl: firstEnv("SUPABASE_URL"),
		supabasePublicUrl: supabasePublicUrlEnv(),
		supabaseAnonKey: firstEnv("SUPABASE_ANON_KEY"),
		supabaseServiceRoleKey: firstEnv("SUPABASE_SERVICE_ROLE_KEY"),
		supabaseJwtSecret: firstEnv("SUPABASE_JWT_SECRET"),
		useMocks: (firstEnv("USE_MOCKS") ?? "false").toLowerCase() === "true",
		authBackendLive: (firstEnv("AUTH_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		exploreBackendLive: (firstEnv("EXPLORE_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		newsletterBackendLive: (firstEnv("NEWSLETTER_BACKEND_LIVE") ?? "false").toLowerCase() ===
			"true",
		editorialBackendLive: (firstEnv("EDITORIAL_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		communityBackendLive: (firstEnv("COMMUNITY_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		contactBackendLive: (firstEnv("CONTACT_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		projectsBackendLive: (firstEnv("PROJECTS_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		messagingBackendLive: (firstEnv("MESSAGING_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		catalogueBackendLive: (firstEnv("CATALOGUE_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		loggingBackendLive: (firstEnv("LOGGING_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		financeBackendLive: (firstEnv("FINANCE_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		filesBackendLive: (firstEnv("FILES_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		integrationsBackendLive: (firstEnv("INTEGRATIONS_BACKEND_LIVE") ?? "false").toLowerCase() ===
			"true",
		embeddingsEnabled: (firstEnv("EMBEDDINGS_ENABLED") ?? "false").toLowerCase() === "true",
		voyageApiKey: firstEnv("VOYAGE_API_KEY"),
		voyageApiBase: firstEnv("VOYAGE_API_BASE"),
		stripeSecretKey: firstEnv("STRIPE_SECRET_KEY"),
		stripeWebhookSecret: firstEnv("STRIPE_WEBHOOK_SECRET"),
		stripePublishableKey: firstEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"),
		stripeApiBase: firstEnv("STRIPE_API_BASE"),
		stripeMockMode: (firstEnv("STRIPE_MOCK_MODE") ?? "false").toLowerCase() === "true",
		stripeThinWebhookSecret: firstEnv("STRIPE_THIN_WEBHOOK_SECRET"),
		stripeConnectWebhookSecret: firstEnv("STRIPE_CONNECT_WEBHOOK_SECRET"),
		stripePaymentMethodDomains: firstEnv("STRIPE_PAYMENT_METHOD_DOMAINS"),
		stripeApplePayDomainAssociation: firstEnv("STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION"),
		financeCronSecret: firstEnv("FINANCE_CRON_SECRET"),
		accountCronSecret: firstEnv("ACCOUNT_CRON_SECRET"),
		erasureTombstoneBucketUrl: firstEnv("ERASURE_TOMBSTONE_BUCKET_URL"),
		erasureTombstoneRegion: firstEnv("ERASURE_TOMBSTONE_REGION"),
		erasureTombstoneAccessKeyId: firstEnv("ERASURE_TOMBSTONE_ACCESS_KEY_ID"),
		erasureTombstoneSecretAccessKey: firstEnv("ERASURE_TOMBSTONE_SECRET_ACCESS_KEY"),
		schedulingCronSecret: firstEnv("SCHEDULING_CRON_SECRET"),
		contactCronSecret: firstEnv("CONTACT_CRON_SECRET"),
		integrationsCronSecret: firstEnv("INTEGRATIONS_CRON_SECRET"),
		commsDispatchSecret: firstEnv("COMMS_DISPATCH_SECRET"),
		opsCronSecret: firstEnv("OPS_CRON_SECRET"),
		searchCronSecret: firstEnv("SEARCH_CRON_SECRET"),
		legalCronSecret: firstEnv("LEGAL_CRON_SECRET"),
		moderationCronSecret: firstEnv("MODERATION_CRON_SECRET"),
		legalDeedSigningKey: firstEnv("LEGAL_DEED_SIGNING_KEY"),
		licenceSigningKey: firstEnv("LICENCE_SIGNING_KEY"),
		opsAlertWebhookUrl: firstEnv("OPS_ALERT_WEBHOOK_URL"),
		opsAlertEmail: firstEnv("OPS_ALERT_EMAIL"),
		opsHealthToken: firstEnv("OPS_HEALTH_TOKEN"),
		linkSafetyApiKey: firstEnv("LINK_SAFETY_API_KEY"),
		malwareScanLive: (firstEnv("MALWARE_SCAN_LIVE") ?? "false").toLowerCase() === "true",
		hashMatchLive: (firstEnv("HASH_MATCH_LIVE") ?? "false").toLowerCase() === "true",
		moderationBackendLive:
			(firstEnv("MODERATION_BACKEND_LIVE") ?? "false").toLowerCase() === "true",
		safetyNodeUrl: firstEnv("SAFETY_NODE_URL"),
		safetyNodeToken: firstEnv("SAFETY_NODE_TOKEN"),
		hostedModerationLive: (firstEnv("HOSTED_MODERATION_LIVE") ?? "false").toLowerCase() === "true",
		sightengineApiUser: firstEnv("SIGHTENGINE_API_USER"),
		sightengineApiSecret: firstEnv("SIGHTENGINE_API_SECRET"),
		filesCronSecret: firstEnv("FILES_CRON_SECRET"),
		zoomWebhookSecret: firstEnv("ZOOM_WEBHOOK_SECRET"),
		encryptionKey: firstEnv("ENCRYPTION_KEY"),
		encryptionKeyPrevious: firstEnv("ENCRYPTION_KEY_PREVIOUS"),
		googleIntegrationClientId: firstEnv("GOOGLE_INTEGRATION_CLIENT_ID"),
		googleIntegrationClientSecret: firstEnv("GOOGLE_INTEGRATION_CLIENT_SECRET"),
		microsoftIntegrationClientId: firstEnv("MICROSOFT_INTEGRATION_CLIENT_ID"),
		microsoftIntegrationClientSecret: firstEnv("MICROSOFT_INTEGRATION_CLIENT_SECRET"),
		microsoftIntegrationTenant: firstEnv("MICROSOFT_INTEGRATION_TENANT") ?? "common",
		zoomClientId: firstEnv("ZOOM_CLIENT_ID"),
		zoomClientSecret: firstEnv("ZOOM_CLIENT_SECRET"),
		twitchClientId: firstEnv("TWITCH_CLIENT_ID"),
		twitchClientSecret: firstEnv("TWITCH_CLIENT_SECRET"),
		dropboxClientId: firstEnv("DROPBOX_CLIENT_ID"),
		dropboxClientSecret: firstEnv("DROPBOX_CLIENT_SECRET"),
		frameioClientId: firstEnv("FRAMEIO_CLIENT_ID"),
		frameioClientSecret: firstEnv("FRAMEIO_CLIENT_SECRET"),
		s3AccessKeyId: firstEnv("S3_ACCESS_KEY_ID"),
		s3SecretAccessKey: firstEnv("S3_SECRET_ACCESS_KEY"),
		s3PlatformAccountId: firstEnv("S3_PLATFORM_ACCOUNT_ID"),
		resendApiKey: firstEnv("RESEND_API_KEY"),
		mailFrom: firstEnv("MAIL_FROM"),
		mailFromInvites: firstEnv("MAIL_FROM_INVITES"),
		resendWebhookSecret: firstEnv("RESEND_WEBHOOK_SECRET"),
		vapidPublicKey: firstEnv("VAPID_PUBLIC_KEY"),
		vapidPrivateKey: firstEnv("VAPID_PRIVATE_KEY"),
		vapidSubject: firstEnv("VAPID_SUBJECT"),
		authSsoEnabled: (firstEnv("AUTH_SSO_ENABLED") ?? "false").toLowerCase() === "true",
		turnstileSiteKey: firstEnv("TURNSTILE_SITE_KEY"),
		turnstileSecretKey: firstEnv("TURNSTILE_SECRET_KEY"),
		googleOneTapClientId: firstEnv("GOOGLE_ONE_TAP_CLIENT_ID"),
		fxFeedUrl: firstEnv("FX_FEED_URL"),
		fxFeedApiKey: firstEnv("FX_FEED_API_KEY"),
		sharedStoreUrl: firstEnv("SHARED_STORE_URL"),
	};
}
