/**
 * env-manifest — every environment variable name Projective knows, as pure data.
 *
 * This is the one list the server's reader (`core/env.ts`), the Supabase CLI's `env()` references in
 * `supabase/config.toml`, the operator tooling under `scripts/` and `.env.example` are measured
 * against (CFG1, PRD-H4/H5). `env-contract.contract.test.ts` fails when env.ts or config.toml reads
 * a name this list does not hold, or stops reading one it holds, and when SYSTEM_ARCHITECTURE's
 * Environment Variable Contract or `.env.example` misses a name here or holds one that is not.
 * `npm run deploy:check` (`scripts/deploy-check.ts`, OPS6, PRD-G8) reads its required list from
 * here and keeps no list of its own.
 *
 * It holds names and facts about names, never a value. Nothing here reads the environment.
 */

// #region Shape
/** Who reads the variable. */
export type EnvReader =
	/** The app, through `core/env.ts`, the one place runtime code reads the environment. */
	| "app"
	/** The Supabase CLI, through an `env(NAME)` in `supabase/config.toml`. The app never reads it. */
	| "supabase-cli"
	/** An `npm run` script, a test harness or the operator's own tooling. Never the running app. */
	| "tooling";

/**
 * What the value is. A `secret` is `XXXX-XXXX` in `.env.example`; a `gate` is a boolean parsed as
 * `(value ?? "false").toLowerCase() === "true"` and is `false` there; a `url` is an absolute URL;
 * `config` is anything else, public keys included.
 */
export type EnvKind = "secret" | "gate" | "url" | "config";

/** An environment a release runs in. `development` is a local checkout. */
export type EnvTarget = "development" | "staging" | "production";

/** The two hosted targets. */
export const HOSTED_TARGETS = ["staging", "production"] as const satisfies readonly EnvTarget[];

/** A hosted target, as `deploy:check --target` takes it. */
export type HostedTarget = typeof HOSTED_TARGETS[number];

/**
 * Where a value may live beyond what `requiredIn` says.
 *
 * - `development`: a local override (a mock's base URL, a test harness setting). A hosted app env
 *   that holds it is refused by `deploy:check`.
 * - `operator`: an operator's credential for tooling (a personal access token, a database URL). It
 *   belongs in the operator's own env file, never in the environment a host receives.
 */
export type EnvConfine = "development" | "operator";

/** One environment variable. */
export interface EnvEntry {
	/** The exact variable name. */
	name: string;
	reader: EnvReader;
	kind: EnvKind;
	/** `live` once code reads it; `planned` while the work order in {@link EnvEntry.plannedBy} builds it. */
	status: "live" | "planned";
	/** The work order that makes a `planned` key live, e.g. `"COMMS NT4"`. Set exactly when planned. */
	plannedBy?: string;
	/** The targets where a missing or placeholder value is an error. Empty: optional everywhere. */
	requiredIn: readonly EnvTarget[];
	/** See {@link EnvConfine}. Absent: no restriction. */
	confine?: EnvConfine;
}
// #endregion

// #region Builders
const ALL: readonly EnvTarget[] = ["development", "staging", "production"];
const HOSTED: readonly EnvTarget[] = HOSTED_TARGETS;
const PRODUCTION: readonly EnvTarget[] = ["production"];
const DEVELOPMENT: readonly EnvTarget[] = ["development"];
const NONE: readonly EnvTarget[] = [];

function app(name: string, kind: EnvKind, requiredIn: readonly EnvTarget[] = NONE): EnvEntry {
	return { name, reader: "app", kind, status: "live", requiredIn };
}

function cli(name: string, kind: EnvKind, requiredIn: readonly EnvTarget[] = NONE): EnvEntry {
	return { name, reader: "supabase-cli", kind, status: "live", requiredIn };
}

function tool(name: string, kind: EnvKind, confine?: EnvConfine): EnvEntry {
	return {
		name,
		reader: "tooling",
		kind,
		status: "live",
		requiredIn: NONE,
		...(confine ? { confine } : {}),
	};
}

function planned(
	name: string,
	reader: EnvReader,
	kind: EnvKind,
	plannedBy: string,
	requiredIn: readonly EnvTarget[] = NONE,
	confine?: EnvConfine,
): EnvEntry {
	return {
		name,
		reader,
		kind,
		status: "planned",
		plannedBy,
		requiredIn,
		...(confine ? { confine } : {}),
	};
}

/** Every `*_BACKEND_LIVE` gate `core/env.ts` reads. Each hosted target sets each one deliberately. */
const BACKEND_GATES = [
	"AUTH_BACKEND_LIVE",
	"EXPLORE_BACKEND_LIVE",
	"NEWSLETTER_BACKEND_LIVE",
	"EDITORIAL_BACKEND_LIVE",
	"COMMUNITY_BACKEND_LIVE",
	"CONTACT_BACKEND_LIVE",
	"PROJECTS_BACKEND_LIVE",
	"MESSAGING_BACKEND_LIVE",
	"CATALOGUE_BACKEND_LIVE",
	"LOGGING_BACKEND_LIVE",
	"FINANCE_BACKEND_LIVE",
	"FILES_BACKEND_LIVE",
	"INTEGRATIONS_BACKEND_LIVE",
] as const;

/** The scheduler bearers: each is also a Vault secret of the same name (`ops.scheduled_jobs.secret_name`). */
const CRON_BEARERS = [
	"FINANCE_CRON_SECRET",
	"ACCOUNT_CRON_SECRET",
	"SCHEDULING_CRON_SECRET",
	"CONTACT_CRON_SECRET",
	"INTEGRATIONS_CRON_SECRET",
	"SEARCH_CRON_SECRET",
	"OPS_CRON_SECRET",
	"FILES_CRON_SECRET",
	"COMMS_DISPATCH_SECRET",
	"LEGAL_CRON_SECRET",
	"MODERATION_CRON_SECRET",
] as const;

/** The test harness variables under `apps/web/tests/e2e/`. */
const E2E_VARIABLES = [
	"E2E_AREAS",
	"E2E_ARTIFACTS",
	"E2E_BASE_URL",
	"E2E_CHROMIUM",
	"E2E_CONTACT_BASE_URL",
	"E2E_DB_CONTAINER",
	"E2E_DOCKER",
	"E2E_IDENTIFIER",
	"E2E_LANDING_URL",
	"E2E_PASSWORD",
	"E2E_PATIENCE_MS",
	"E2E_PAYPAL_PATH",
	"E2E_PUBLIC_BASE_URL",
	"E2E_PUBLIC_BUDGET_BASE_URL",
	"E2E_PUBLIC_ONLY",
	"E2E_PUBLIC_VARIANTS",
	"E2E_SHOTS",
	"E2E_SITE_ORIGIN",
	"E2E_STRIPE_PAYPAL",
] as const;
// #endregion

// #region The manifest
/**
 * Every known variable. `requiredIn` for the hosted targets is the release contract
 * `deploy:check` enforces; the owner reviews it with each release (architecture/deployment-runbook.md).
 */
export const ENV_MANIFEST: readonly EnvEntry[] = [
	// Application
	app("DENO_ENV", "config", HOSTED),
	app("APP_URL", "url", HOSTED),
	app("PORT", "config"),
	app("SHARED_STORE_URL", "secret"),

	// Supabase
	app("SUPABASE_URL", "url", ALL),
	app("SUPABASE_PUBLIC_URL", "url"),
	app("SUPABASE_ANON_KEY", "config", ALL),
	app("SUPABASE_SERVICE_ROLE_KEY", "secret", ALL),
	app("SUPABASE_JWT_SECRET", "secret"),

	// Data source switches
	app("USE_MOCKS", "gate"),
	...BACKEND_GATES.map((name) => app(name, "gate", HOSTED)),
	app("EMBEDDINGS_ENABLED", "gate", HOSTED),
	app("AUTH_SSO_ENABLED", "gate", HOSTED),

	// Search
	app("VOYAGE_API_KEY", "secret"),
	{ ...app("VOYAGE_API_BASE", "url"), confine: "development" },

	// Stripe
	app("STRIPE_SECRET_KEY", "secret", HOSTED),
	app("STRIPE_WEBHOOK_SECRET", "secret", HOSTED),
	app("STRIPE_THIN_WEBHOOK_SECRET", "secret", HOSTED),
	app("STRIPE_CONNECT_WEBHOOK_SECRET", "secret", HOSTED),
	app("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "config", HOSTED),
	{ ...app("STRIPE_API_BASE", "url"), confine: "development" },
	// The onboarding walk's mock completions (Decision #691): a boolean env.ts honours only under
	// DENO_ENV=development. A development override rather than a release gate, so it is `config`
	// (liveAppGates() and deploy/release-gates.json leave it out), and a hosted env holding it is refused.
	{ ...app("STRIPE_MOCK_MODE", "config"), confine: "development" },
	app("STRIPE_PAYMENT_METHOD_DOMAINS", "config"),
	app("STRIPE_APPLE_PAY_DOMAIN_ASSOCIATION", "config"),

	// The daily FX feed (Decision #471; Open Exchange Rates, Decision #573): read by configuredFxFeed
	// (services/finance/fx-feed.ts); unset, each finance-fx-hourly run logs feed_not_configured.
	// Required in production (#573 (c), owner ruling), so no release there runs on seed rates.
	app("FX_FEED_URL", "url", PRODUCTION),
	app("FX_FEED_API_KEY", "secret", PRODUCTION),

	// The scheduler's bearers
	...CRON_BEARERS.map((name) => app(name, "secret", HOSTED)),

	// The transfer records' signing key (LEGAL LG4, Decision #530 (c)): read by parseSigningKey
	// (services/legal/transfer-record-signing.ts); unset, the legal-issue-deeds job issues nothing and
	// reports signing_key_missing, and the legal-audit-packs job builds no pack (LG5). The owner generates
	// it; required in production.
	app("LEGAL_DEED_SIGNING_KEY", "secret", PRODUCTION),

	// The purchased-code licence key (MARKETPLACE SC9 phase 6, Decision #656): read by the package
	// registry and the licence gateway; unset, both answer 503 and a kit fails open. Kept apart from the
	// deed key so each rotates alone. Optional until the owner rules it into a release contract.
	app("LICENCE_SIGNING_KEY", "secret"),

	// The erasure tombstones' off-database copy (IDENTITY ERA4, Decisions #610 (B), #631): read by
	// tombstoneBucketConfig (services/user/erasure-tombstone-bucket.ts); unset, the erasure sweep sends
	// nothing and reports the tombstones pending. Optional until the owner rules (#631 flag (f)).
	app("ERASURE_TOMBSTONE_BUCKET_URL", "url"),
	app("ERASURE_TOMBSTONE_REGION", "config"),
	app("ERASURE_TOMBSTONE_ACCESS_KEY_ID", "secret"),
	app("ERASURE_TOMBSTONE_SECRET_ACCESS_KEY", "secret"),

	// Alerts (MR4, Decision #461)
	app("OPS_ALERT_WEBHOOK_URL", "url", PRODUCTION),
	app("OPS_ALERT_EMAIL", "config", PRODUCTION),
	// The heartbeat's bearer (OPS5): an outside monitor presents it to GET /api/ops/health, which is
	// what reports a dead scheduler. Not a Vault secret.
	app("OPS_HEALTH_TOKEN", "secret", PRODUCTION),

	// Files, links and the token vault
	app("LINK_SAFETY_API_KEY", "secret"),
	// The upload malware scan on the safety node (T&S SN1, Decision #621): each hosted target declares
	// the gate (deploy/release-gates.json); off in production refuses every promote with a 503.
	app("MALWARE_SCAN_LIVE", "gate", HOSTED),
	// The known-image hash match (T&S H1, Decision #731; ruling T5 ⚖️): every picture, both zones,
	// before the promote. Stays off pending counsel; only the `none` matcher is wired.
	app("HASH_MATCH_LIVE", "gate", HOSTED),
	// The publication gate on the same node (T&S SN3, EPI §6.3): off in production refuses every
	// publication to a public surface with a 503.
	app("MODERATION_BACKEND_LIVE", "gate", HOSTED),
	app("SAFETY_NODE_URL", "url"),
	app("SAFETY_NODE_TOKEN", "secret"),
	// The hosted classifier, Sightengine (T&S SN4, Decision #340 ruling T2 (b), (c)): violence and hate
	// symbols in public pictures, hate, abuse and threats in public text. Off in production refuses
	// every publication and public-copy write with a 503; it stays off until a human signs
	// Sightengine's data-processing terms (SN4's 🧑 2).
	app("HOSTED_MODERATION_LIVE", "gate", HOSTED),
	app("SIGHTENGINE_API_USER", "config"),
	app("SIGHTENGINE_API_SECRET", "secret"),
	app("ENCRYPTION_KEY", "secret", HOSTED),
	// The token vault's previous key, set only while a rotation's re-seal sweep runs (CFG2, PRD-H2).
	app("ENCRYPTION_KEY_PREVIOUS", "secret"),
	app("S3_ACCESS_KEY_ID", "secret"),
	app("S3_SECRET_ACCESS_KEY", "secret"),
	app("S3_PLATFORM_ACCOUNT_ID", "config"),

	// Integrations (connection OAuth)
	app("GOOGLE_INTEGRATION_CLIENT_ID", "config"),
	app("GOOGLE_INTEGRATION_CLIENT_SECRET", "secret"),
	app("MICROSOFT_INTEGRATION_CLIENT_ID", "config"),
	app("MICROSOFT_INTEGRATION_CLIENT_SECRET", "secret"),
	app("MICROSOFT_INTEGRATION_TENANT", "config"),
	app("ZOOM_CLIENT_ID", "config"),
	app("ZOOM_CLIENT_SECRET", "secret"),
	app("ZOOM_WEBHOOK_SECRET", "secret"),
	app("TWITCH_CLIENT_ID", "config"),
	app("TWITCH_CLIENT_SECRET", "secret"),
	app("DROPBOX_CLIENT_ID", "config"),
	app("DROPBOX_CLIENT_SECRET", "secret"),
	app("FRAMEIO_CLIENT_ID", "config"),
	app("FRAMEIO_CLIENT_SECRET", "secret"),

	// Mail and push
	app("RESEND_API_KEY", "secret", HOSTED),
	app("MAIL_FROM", "config", HOSTED),
	app("MAIL_FROM_INVITES", "config"),
	app("RESEND_WEBHOOK_SECRET", "secret", HOSTED),
	app("VAPID_PUBLIC_KEY", "config"),
	app("VAPID_PRIVATE_KEY", "secret"),
	app("VAPID_SUBJECT", "config"),

	// Bot mitigation (Decision #447)
	app("TURNSTILE_SITE_KEY", "config", ALL),
	app("TURNSTILE_SECRET_KEY", "secret", ALL),

	// Google One Tap (Decision #665): the public web client id; unset, no prompt renders.
	app("GOOGLE_ONE_TAP_CLIENT_ID", "config"),

	// Read only by the Supabase CLI (supabase/config.toml)
	cli("SUPABASE_AUTH_CAPTCHA_SECRET", "secret", DEVELOPMENT),
	cli("SUPABASE_AUTH_SMTP_PASS", "secret"),
	cli("SUPABASE_AUTH_SMTP_ADMIN_EMAIL", "config"),
	cli("SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN", "secret"),
	cli("SUPABASE_AUTH_EXTERNAL_APPLE_SECRET", "secret"),
	cli("GOOGLE_CLIENT_ID", "config"),
	cli("GOOGLE_CLIENT_SECRET", "secret"),
	cli("OPENAI_API_KEY", "secret"),
	cli("S3_HOST", "url"),
	cli("S3_REGION", "config"),
	cli("S3_ACCESS_KEY", "secret"),
	cli("S3_SECRET_KEY", "secret"),

	// Operator tooling
	tool("SUPABASE_PROJECT_REF", "config", "operator"),
	tool("SUPABASE_ACCESS_TOKEN", "secret", "operator"),
	tool("STRIPE_PREFLIGHT_KEY", "secret"),
	tool("CRON_APP_URL", "url"),
	tool("CRON_VAULT_DB_URL", "secret", "operator"),
	tool("CRON_VAULT_DB_CA", "config", "operator"),

	// Local tooling and test harnesses
	tool("PROBES_DB_CONTAINER", "config", "development"),
	tool("SMOKE_DB_CONTAINER", "config", "development"),
	tool("STRIPE_MOCK_URL", "url", "development"),
	tool("SHARED_STORE_TEST_URL", "url", "development"),
	...E2E_VARIABLES.map((name) => tool(name, "config", "development")),

	// Planned: each flips to live in the change that builds it
	// SMS through Twilio (COMMS NT5), which also retires SUPABASE_AUTH_SMS_TWILIO_AUTH_TOKEN.
	planned("TWILIO_ACCOUNT_SID", "app", "config", "COMMS NT5"),
	planned("TWILIO_AUTH_TOKEN", "app", "secret", "COMMS NT5"),
	planned("TWILIO_MESSAGING_SERVICE_SID", "app", "config", "COMMS NT5"),
	// The header App Platform's edge sets with the client's address (OPS8). The name OPS8's prompt
	// suggests; OPS8 renames this entry if it settles on another.
	planned("CLIENT_ADDRESS_HEADER", "app", "config", "OPS8", HOSTED),
	// The delivery smoke's target, exported in the operator's own shell (COMMS CD2).
	planned("DELIVERY_SMOKE_ORIGIN", "tooling", "url", "COMMS CD2", NONE, "operator"),
	planned("DELIVERY_SMOKE_SUPABASE_URL", "tooling", "url", "COMMS CD2", NONE, "operator"),
	planned("DELIVERY_SMOKE_SERVICE_ROLE_KEY", "tooling", "secret", "COMMS CD2", NONE, "operator"),
	planned("DELIVERY_SMOKE_INBOX", "tooling", "config", "COMMS CD2", NONE, "operator"),
	planned("DELIVERY_SMOKE_PHONE", "tooling", "config", "COMMS CD2", NONE, "operator"),
	planned("DELIVERY_SMOKE_DISPATCH_SECRET", "tooling", "secret", "COMMS CD2", NONE, "operator"),
];
// #endregion

// #region Queries
/** The entry for `name`, or `undefined` when the manifest does not know it. */
export function manifestEntry(name: string): EnvEntry | undefined {
	return ENV_MANIFEST.find((entry) => entry.name === name);
}

/**
 * The names a release on `target` must set to a real value: live entries whose `requiredIn` names
 * the target. A planned key is never required until its work order makes it live.
 */
export function requiredIn(target: EnvTarget): string[] {
	return ENV_MANIFEST
		.filter((entry) => entry.status === "live" && entry.requiredIn.includes(target))
		.map((entry) => entry.name);
}

/** The no-database switch's name (`env.ts` reads it). Never on when hosted. */
export const MOCK_SWITCHES = ["USE_MOCKS"] as const;

/**
 * The live feature gates the app reads, without the {@link MOCK_SWITCHES}: what a release declares
 * per hosted target (`deploy/release-gates.json`).
 */
export function liveAppGates(): string[] {
	const mock: readonly string[] = MOCK_SWITCHES;
	return ENV_MANIFEST
		.filter((entry) =>
			entry.status === "live" && entry.reader === "app" && entry.kind === "gate" &&
			!mock.includes(entry.name)
		)
		.map((entry) => entry.name);
}

/**
 * Whether `name` is a scheduler bearer: a `*_CRON_SECRET`, or `COMMS_DISPATCH_SECRET`, which the
 * dispatch trigger presents the same way. Each must be at least 32 characters (`core/bearer.ts`).
 */
export function isSchedulerBearer(name: string): boolean {
	return /_CRON_SECRET$/.test(name) || name === "COMMS_DISPATCH_SECRET";
}
// #endregion
