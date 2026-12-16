-- =============================================================================================
-- 00000004_enums_domains.sql — Consolidated ENUM types, part 2 (Category 0).
-- finance / comms / scheduling / integrations / analytics enums, gathered and deduplicated.
-- Sources: 20260723091000..094000 (finance kyc/method/deposit/payout/pot/vault/split/approval/
--          vault_action/fund_state/statement/chargeback), 20260724112000 (finance plan/billing/
--          subscription/entitlement enums); 20260724090000 (comms enums);
--          20260724100000/102000/103000 (scheduling enums); 20260724101000 (integrations enums);
--          20260724110000 (analytics.subject_kind).
-- =============================================================================================

-- #region finance
CREATE TYPE finance.kyc_status AS ENUM ('unverified', 'pending', 'verified', 'rejected', 'expired');

CREATE TYPE finance.method_role AS ENUM ('funding', 'payout', 'both');

-- `below_floor`: a floor top-up — runs each time the wallet's balance crosses below its business's
-- low-balance floor (`org.business_profiles.low_balance_floor_cents`) rather than on a calendar.
CREATE TYPE finance.deposit_interval AS ENUM ('weekly', 'monthly', 'below_floor');

CREATE TYPE finance.payout_mode AS ENUM ('manual', 'scheduled_weekly', 'scheduled_monthly', 'threshold');

-- `promotion` is a promoted flight's budget (Decision #770): opened and emptied by the promotion doors
-- only, never by save_wallet_pot or move_pot_funds.
CREATE TYPE finance.pot_purpose AS ENUM ('tax', 'savings', 'goal', 'general', 'promotion');

-- `approve_spend` decides a queued over-limit spend request. It exists as its own value because the
-- only alternative, `manage_members`, is the owner-level grant that implies every capability
-- (withdraw included): making an approver of somebody that way would let them empty the pool.
-- Vault capabilities are DERIVED from the workspace capabilities (org.fn_sync_vault_permissions).
CREATE TYPE finance.vault_capability AS ENUM (
    'view', 'add_funds', 'spend', 'distribute', 'withdraw', 'manage_members', 'manage_billing',
    'approve_spend'
);

CREATE TYPE finance.split_rule_type AS ENUM ('co_op', 'finders_fee', 'benevolent_dictator');

-- A spend request's lifecycle (finance.spend_approvals): `pending` until an approver decides it
-- (`approved` / `rejected`), it lapses (`expired`), or its requester takes it back (`withdrawn`,
-- finance.withdraw_spend_approval — BU2, Decision #246). Every state but `pending` is terminal.
CREATE TYPE finance.approval_status AS ENUM ('pending', 'approved', 'rejected', 'expired', 'withdrawn');

CREATE TYPE finance.vault_action AS ENUM ('add_funds', 'spend', 'distribute', 'withdraw', 'transfer');

CREATE TYPE finance.fund_state AS ENUM ('locked', 'pending', 'available', 'on_hold');

CREATE TYPE finance.statement_status AS ENUM ('draft', 'issued', 'final');

CREATE TYPE finance.chargeback_status AS ENUM ('opened', 'under_review', 'won', 'lost', 'refunded');

CREATE TYPE finance.plan_audience AS ENUM ('individual', 'team', 'business', 'enterprise');

CREATE TYPE finance.plan_tier AS ENUM ('free', 'pro', 'enterprise');

CREATE TYPE finance.billing_interval AS ENUM ('monthly', 'annual', 'custom');

CREATE TYPE finance.subscription_state AS ENUM
    ('trialing', 'active', 'past_due', 'paused', 'cancelled', 'expired');

CREATE TYPE finance.entitlement_kind AS ENUM ('limit', 'flag');

CREATE TYPE finance.entitlement_scaling AS ENUM ('none', 'standing_base', 'standing_bonus');

CREATE TYPE finance.entitlement_key AS ENUM (
    -- Footprint (buyer side)
    'active_public_projects',
    'private_drafts',
    -- Footprint (seller side)
    'published_listings',
    -- Footprint (stored bytes). Denominated in MEBIBYTES, never bytes: `plan_entitlements.limit_value`
    -- and every resolver that reads it (fn_effective_limit / fn_footprint_usage /
    -- fn_footprint_remaining) return `integer`, and 25 GB expressed in BYTES is 26,843,545,600 —
    -- an int4 overflow. MiB keeps the whole ladder (25 GiB … 500 GiB) inside 2,147,483,647.
    'storage_megabytes',
    -- Distribution
    'weekly_proposals',
    'proposal_buffer_per_10h',
    -- Ownership umbrella (how many entities a PERSON may spin up)
    'teams_owned',
    'businesses_owned',
    'teams_joined',
    'businesses_joined',
    -- Entity muscle (what an entity's OWN plan powers)
    'team_seats',
    'team_public_projects',
    'business_public_projects',
    'business_managers',
    'enterprise_seats',
    'enterprise_businesses',
    'departments',
    -- Capability flags
    -- Allocates the seller's one live labelled "Promoted" slot (marketplace.promote_listing, #454).
    'promoted_placement',
    'advanced_analytics',
    -- RETIRED (Decision #454, resolves #178 (a)): organic ranking is never for sale, so nothing reads
    -- this flag and no plan may be granted it. Kept, not dropped. The earned newcomer Discovery Boost
    -- is the `search.search_weights` coefficient of the same name, which no plan touches.
    'discovery_boost',
    'instant_payouts_included',
    'pooled_wallet_full',
    -- One flag per team split template (finance.split_rule_type), read by finance.save_split_rule as
    -- 'split_template_' || rule_type: which templates a plan unlocks lives in plan_entitlements rows.
    'split_template_co_op',
    'split_template_finders_fee',
    'split_template_benevolent_dictator',
    'intervaled_invoicing',
    'sso_enabled',
    'api_access',
    'audit_log_retention_days',
    'dedicated_support',
    'negotiated_platform_fee',
    -- A tool flag (Decision #252, ruling S4): ERP-format treasury exports, Agency's. Enforced like the
    -- split templates (PK402 → 402) by the door that exports; it never buys capacity or Standing.
    'custom_treasury_export'
);

-- The BASKET / checkout vocabulary (finance.baskets, finance.basket_items, finance.saved_cards).

-- `purchasable_item_kind` — the closed vocabulary of everything that may be added to a basket. It is
-- a real ENUM rather than a text CHECK because it is SHARED with the Zod SSOT
-- (@projective/types/finance) member-for-member and in this exact order: the database and the types
-- package are one vocabulary, not two that happen to agree today. Adding a kind is therefore a
-- deliberate migration, which is the point — a typo'd literal must not be storable.
--
-- The three axes it encodes: WHAT is bought (a product, a ticket, a whole project/service, a
-- session), WHO delivers it (a project the buyer owns vs a seller's catalogue service), and HOW it
-- is delivered (pipeline ticket · one-off · single task · session · set of sessions · cohort).
CREATE TYPE finance.purchasable_item_kind AS ENUM (
    'digital_product',
    'project_ticket',
    'one_off_project',
    'one_off_task',
    'service_ticket',
    'one_off_service',
    'single_service_task',
    'service_session',
    'set_session',
    'course_group_session',
    -- An extra revision round bought after a stage's free rounds are used (Decision #167). Its
    -- `basket_items.revision_id` names the `projects.stage_revision_requests` row it pays for.
    'paid_revision',
    -- A paid discovery call (Decision #343, ruling C1, Option C): `item_id` is the host's schedule,
    -- `scheduled_at` the slot. finance.place_wallet_order prices it at the rule the call starts in
    -- (scheduling.fn_resolved_slot_fee) and projects.fn_book_consultation holds it on the host's hidden
    -- Consultations engagement, settling exactly as a 1-1 sitting does.
    'discovery_call'
);

-- `card_brand` — the safe DISPLAY fragment Stripe returns for a saved instrument. It is a display
-- vocabulary, not a payment capability: nothing routes money by reading it.
--
-- ⚠️ Two axes are deliberately (and knowingly) collapsed here. Stripe returns the network in
-- `card.brand` and the wallet wrapper separately in `card.wallet.type` — `apple_pay`/`google_pay`
-- are wrappers around an underlying network card, not networks of their own. They are folded into
-- this single enum because that is how the surface presents a saved instrument to a buyer ("Apple
-- Pay" is what they recognise), at the cost of losing the underlying network when a wallet is used.
--
-- `vault` is the internal Projective Vault Card (platform-issued spend against a wallet balance,
-- never a Stripe network card); `unknown` is the mandatory fallback so an unrecognised brand
-- degrades to a neutral display fragment instead of failing the write.
CREATE TYPE finance.card_brand AS ENUM (
    'visa',
    'mastercard',
    'amex',
    'discover',
    'unionpay',
    'apple_pay',
    'google_pay',
    'vault',
    'unknown'
);
-- #endregion

-- #region comms
CREATE TYPE comms.notification_channel AS ENUM ('in_app', 'push', 'email', 'sms', 'webhook');

CREATE TYPE comms.notification_urgency AS ENUM ('critical', 'high', 'medium', 'low');

CREATE TYPE comms.notification_category AS ENUM (
    'money',      -- escrow, payouts, wallet, invoices, disputes over funds
    'work',       -- projects, stages, tickets, submissions, applications
    'messages',   -- DMs, channel messages, mentions, reactions
    'schedule',   -- sessions, bookings, reminders, reschedules
    'discovery',  -- marketplace, catalogue, reviews, follows, suggestions
    'account',    -- identity, verification, team/enterprise membership, permissions
    'system',     -- security, moderation, policy, maintenance
    'marketing'   -- opt-in only; never mandatory
);

CREATE TYPE comms.delivery_status AS ENUM (
    'pending', 'queued', 'sent', 'delivered', 'failed', 'suppressed', 'skipped'
);

CREATE TYPE comms.digest_frequency AS ENUM ('off', 'daily', 'weekly');

CREATE TYPE comms.device_platform AS ENUM ('web', 'ios', 'android');

CREATE TYPE comms.queue_status AS ENUM ('scheduled', 'processing', 'sent', 'cancelled', 'failed');
-- #endregion

-- #region scheduling
CREATE TYPE scheduling.owner_type AS ENUM ('user', 'freelancer', 'team', 'business', 'enterprise');

CREATE TYPE scheduling.availability_kind AS ENUM ('working_hours', 'call_window');

CREATE TYPE scheduling.event_kind AS ENUM (
    'deadline', 'milestone', 'sync', 'session', 'booking',
    'availability', 'busy', 'holiday', 'general'
);

CREATE TYPE scheduling.event_status AS ENUM (
    'confirmed', 'tentative', 'busy', 'available', 'cancelled'
);

CREATE TYPE scheduling.call_type AS ENUM ('courtesy', 'paid');

CREATE TYPE scheduling.call_status AS ENUM (
    'proposed', 'confirmed', 'declined', 'cancelled', 'completed', 'no_show', 'expired'
);

CREATE TYPE scheduling.call_party AS ENUM ('host', 'requester', 'both');

CREATE TYPE scheduling.call_action AS ENUM (
    'requested', 'confirmed', 'declined', 'rescheduled', 'cancelled',
    'completed', 'marked_no_show', 'expired', 'link_generated', 'reminder_sent'
);

-- `rule_effect` — mirrors @projective/types/scheduling RuleEffect: how a recurrence rule combines
-- with the others occurring on the same local date (plan §5.2, Decision #217).
CREATE TYPE scheduling.rule_effect AS ENUM ('add', 'replace', 'subtract');

-- `preset_scope` — a schedule's shared `library` preset, or a `service` fork owned by one blueprint.
CREATE TYPE scheduling.preset_scope AS ENUM ('library', 'service');
-- #endregion

-- #region integrations
-- The `integrations` schema is the platform's connector + plugin substrate. It models the two
-- axes the architecture is built on (SYSTEM_ARCHITECTURE.md §Integration & Plugin Platform):
--   * User CONNECTORS — a user's stored authorization to act at a third party (calendar, storage…).
--   * The PLUGIN ecosystem — third-party code injected into the app through governed extension points.
-- Platform AUTH (SSO/OAuth login) and INFRA (Stripe, Maps) are deliberately NOT modelled here:
-- auth is GoTrue's, infra is platform-owned server keys behind the service layer.

-- `provider_kind` — the fine-grained CAPABILITY axis: what a connection is authorized to DO. This
-- is the unit of consent (a user may grant calendar but not storage at the same vendor), so it is
-- what `user_connections.granted_kinds` records — never collapse two of these into one chip.
-- `calendar`/`conferencing` are the original two; the rest are additive.
CREATE TYPE integrations.provider_kind AS ENUM (
    'calendar', 'conferencing', 'freebusy', 'storage', 'docs',
    'contacts', 'code', 'issues', 'crm', 'messaging', 'identity', 'payments'
);

-- `provider_category` — the coarse FAMILY axis: how the catalogue groups a vendor in the UI. One
-- value per provider row (a vendor's category), distinct from the multi-valued capability array.
CREATE TYPE integrations.provider_category AS ENUM (
    'identity', 'payments', 'calendar', 'conferencing',
    'storage', 'productivity', 'developer', 'crm', 'communication', 'automation'
);

-- `auth_scheme` — how the platform obtains authorization at a provider. Drives the connect flow;
-- the actual client secret always lives in env, never in a table.
-- `aws_sigv4` is the S3-compatible object-store scheme: there is no OAuth dance and no bearer token
-- to store — the connection holds an access-key pair and every request is REQUEST-SIGNED, so the
-- connect flow, the refresh scheduler and the vault all behave differently from the OAuth family.
CREATE TYPE integrations.auth_scheme AS ENUM (
    'oauth2', 'oauth1', 'api_key', 'app_password', 'none', 'aws_sigv4'
);

-- `connection_status` — the connection STATE MACHINE. `pending` (consent started, not completed)
-- → `active` → `degraded` (token refresh failing but recoverable) → `expired` (recoverable by a
-- refresh) / `revoked` (terminal — needs a fresh consent) / `disconnected` (user removed) /
-- `error` (unexpected). `active`/`expired`/`revoked`/`error` are the original four.
CREATE TYPE integrations.connection_status AS ENUM (
    'pending', 'active', 'degraded', 'expired', 'revoked', 'disconnected', 'error'
);

-- `sync_direction` — `inbound` (busy time read from a primary calendar) is the default. `bidirectional`
-- adds a separate Projective calendar: two one-way flows with no echo to suppress (Decision #383, R3).
CREATE TYPE integrations.sync_direction AS ENUM ('inbound', 'outbound', 'bidirectional');

-- `webhook_status` — a provider push channel's lifecycle. `expiring` is the renewal trigger
-- (Google/Microsoft channels lapse on a schedule and must be re-registered before `expires_at`).
CREATE TYPE integrations.webhook_status AS ENUM ('active', 'expiring', 'expired', 'failed');

CREATE TYPE integrations.connection_action AS ENUM (
    'connected', 'reconnected', 'refreshed', 'refresh_failed', 'rewrapped', 'scope_changed',
    'sync_started', 'sync_completed', 'sync_failed',
    'webhook_registered', 'webhook_renewed', 'webhook_expired',
    'expired', 'revoked', 'error', 'synced'
);

-- The PLUGIN ecosystem vocabulary (all post-MVP; the schema is laid down now so the later build is
-- not a rewrite — SYSTEM_ARCHITECTURE.md §Plugin Ecosystem).

-- `plugin_status` — a plugin's marketplace lifecycle. Nothing is hard-deleted: `delisted` is the
-- archived terminal (root CLAUDE.md §5).
CREATE TYPE integrations.plugin_status AS ENUM (
    'draft', 'submitted', 'in_review', 'approved', 'published', 'suspended', 'delisted'
);

-- `plugin_version_status` — an individual version's review/publish state. `yanked` pulls a bad
-- version without delisting the plugin.
CREATE TYPE integrations.plugin_version_status AS ENUM (
    'draft', 'submitted', 'in_review', 'approved', 'published', 'deprecated', 'yanked'
);

-- `plugin_runtime` — the isolation/UI model a version uses. `iframe` = sandboxed cross-origin UI
-- (the zero-trust default, Figma/Shopify model); `declarative` = a Block-Kit-style host-rendered
-- descriptor (no third-party code in our origin); `headless` = no UI, server/automation only.
CREATE TYPE integrations.plugin_runtime AS ENUM ('iframe', 'declarative', 'headless');

-- `plugin_surface` — the KIND of extension point a plugin contributes to. Mirrors the app's own
-- slot-resolver pattern (channelHeaderFor/laneFor/…) so first-party slots and plugin slots share
-- one registry.
CREATE TYPE integrations.plugin_surface AS ENUM (
    'page_tab', 'panel', 'dashboard_widget', 'sidebar_item',
    'command', 'settings_section', 'automation_action'
);

-- `install_status` — a per-user/workspace installation's state.
CREATE TYPE integrations.install_status AS ENUM ('active', 'disabled', 'revoked');

-- `install_scope` — WHERE an installation runs and whose data it may touch. Mirrors the platform's
-- owner axis (personal vs team/business/enterprise vault).
CREATE TYPE integrations.install_scope AS ENUM ('user', 'team', 'business', 'enterprise');

-- `scope_risk` — drives how loudly the consent UI must surface a requested Plugin-API scope.
CREATE TYPE integrations.scope_risk AS ENUM ('low', 'medium', 'high');

-- `plugin_action` — the plugin install/consent/invocation audit vocabulary.
CREATE TYPE integrations.plugin_action AS ENUM (
    'installed', 'updated', 'enabled', 'disabled', 'uninstalled',
    'scope_granted', 'scope_revoked', 'version_pinned', 'invoked', 'api_call', 'error'
);
-- #endregion

-- #region analytics
CREATE TYPE analytics.subject_kind AS ENUM (
    'user', 'freelancer', 'business', 'team', 'enterprise',
    'project', 'stage', 'ticket', 'listing', 'platform'
);
-- #endregion

-- #region files
-- The rich, searchable file taxonomy. Values are the CANONICAL FileCategory literals from the Zod
-- SSOT (@projective/types/files, `FileCategory`) verbatim — PascalCase, not the usual snake_case —
-- so `files.items.category` stores exactly what `describeFile().category` returns, with no mapping
-- layer to drift. The extension→category MAP that produces these stays in the TS SSOT (the database
-- never classifies; the fat backend classifies on upload and writes the result here).
CREATE TYPE files.file_category AS ENUM (
    'Document', 'Presentation', 'Spreadsheet', 'Audio', 'Video', 'Image', 'Vector',
    'Medical', 'Scientific', 'Compression', 'Executable', 'Code', '3D', 'Database',
    'Data', 'Font', 'Security', 'System', 'Email', 'DiskImage', 'VMImage',
    'ContainerImage', 'CAD', 'GIS', 'Ebook', 'Config', 'Package', 'Other'
);

-- The asset-management vocabulary. Every enum below mirrors a Zod enum in @projective/types/files
-- MEMBER-FOR-MEMBER, in the same order — the DB and the SSOT are one vocabulary, not two that agree
-- today. Most live in `assets.ts` (`file_source`, `file_visibility`, `file_status`,
-- `link_scan_status`, `owner_kind`); `download_via` lives in `downloads.ts` beside the event shape
-- it describes, and `file_category` in `categories.ts` with its classifier.

-- `file_source` — WHERE the bytes live. `supabase` is the only source we store and therefore the
-- only one that consumes our quota; the five connector sources are MOUNTED (browsable and
-- attachable in place, counted against the provider's quota); `link` is a URL stored as a
-- first-class asset with no bytes at all. `onedrive` covers SharePoint libraries too — both are
-- Microsoft Graph drives (Decision #313).
CREATE TYPE files.file_source AS ENUM (
    'supabase', 'google_drive', 'dropbox', 'onedrive', 'frameio', 's3', 'link'
);

-- `file_visibility` — the privacy scope hierarchy, least to most reachable. `restricted` means
-- "readable by specific people": those it was shared with as a link in a message (Decision #401) and
-- those its owner granted it to (files.item_grants, Decision #402). Both switch on only while the file
-- is not `private`, so returning it to `private` pauses every link share and grant at once. `link` means "reachable by anyone holding the
-- opaque, server-minted share slug, and ONLY through the share route"; it is NOT a licence for any
-- signed-in user to enumerate the row (see files.fn_can_read, which deliberately does not honour
-- `link` — the slug is the credential, not the item id).
CREATE TYPE files.file_visibility AS ENUM ('private', 'restricted', 'link', 'public');

-- `file_status` — the upload/scan lifecycle. Replaces the free-text `files.items.status` column,
-- which had a DEFAULT but no domain, so a typo was storable. `scanning`/`quarantined` make the
-- virus-scan landing zone (the `quarantine` bucket) a first-class state rather than an inference
-- from `bucket_id`.
CREATE TYPE files.file_status AS ENUM (
    'pending_upload', 'scanning', 'uploaded', 'error', 'quarantined'
);

-- `link_scan_status` — the verdict of the link-safety pipeline. `unscannable` is deliberately
-- distinct from `suspicious`: "we could not reach it" is not "we found something", and collapsing
-- the two would either cry wolf on every transient timeout or wave through a host that refuses
-- inspection.
CREATE TYPE files.link_scan_status AS ENUM (
    'pending', 'safe', 'suspicious', 'blocked', 'unscannable'
);

-- `owner_kind` — which class of principal owns an asset. This is the axis storage quota is metered
-- against (files.storage_usage is keyed on it), so it deliberately does NOT include the
-- `freelancer` pseudo-owner that scheduling.owner_type carries: a freelancer's bytes are their
-- user's bytes, and a second key for the same human would double-count the quota.
CREATE TYPE files.owner_kind AS ENUM ('user', 'team', 'business', 'enterprise');

-- `download_via` — the route a download was served through, recorded on every
-- files.download_events row. `share` is the anonymous share-slug path (the only one an
-- unauthenticated actor can reach), which is why the two are never collapsed into one flag.
-- `purchase` is a bought product's file streamed to its holder through `/api/downloads/*`
-- (catalogue.fn_record_delivery): the row MONEY's refund rule reads as "downloaded" (ruling A8).
CREATE TYPE files.download_via AS ENUM ('hub', 'share', 'picker', 'preview', 'api', 'purchase');

-- `asset_purpose` — what an asset is FOR. `library` is a hub-native asset a person uploaded and can
-- pick again from the media picker. The other members are RENDITIONS: a copy the media pipeline cut
-- from a library asset for exactly one public surface (the profile photo, one showcase slot) —
-- cropped, re-encoded and written into a public bucket with its WebP tiers. A rendition is never
-- listed as a library asset: it is the answer to "what does the profile show", not a file anyone
-- chose to keep, and listing it would put a second copy of every avatar in the picker.
-- `contact` (Decision #276) is neither: a file attached to a /contact request, promoted by the upload
-- pipeline into the private `contact` bucket for operators and, like a rendition, never listed in its
-- uploader's library.
-- `public_copy` (T&S SN3, Decision #340 ruling T3 (a)) is the screened, re-encoded, metadata-stripped
-- copy a library picture made Public is served as. It sits beside its original in the same private
-- bucket, is reached only through the media proxy (files.fn_reads_public_copy), and is never listed.
CREATE TYPE files.asset_purpose AS ENUM ('library', 'avatar', 'showcase', 'contact', 'public_copy');

-- `variant_tier` — the derived WebP sizes the pipeline writes beside an image (or beside a video, as
-- its poster stills). Three tiers rather than a width list so a reader asks for a ROLE — a card
-- thumbnail, a hero, a full-screen view — and the pipeline decides the pixels per purpose.
CREATE TYPE files.variant_tier AS ENUM ('sm', 'md', 'lg');

-- `grantee_kind` — mirrors @projective/types/files GranteeKind (Decision #402). Who a file can be
-- granted to: one person, everyone active in a team or a business, or everyone with access to a
-- project.
CREATE TYPE files.grantee_kind AS ENUM ('user', 'team', 'business', 'project');

-- `grant_role` — mirrors @projective/types/files GrantRole (Decision #402). A `viewer` opens and
-- downloads the file; an `editor` may also change who it is granted to, never its tier.
CREATE TYPE files.grant_role AS ENUM ('viewer', 'editor');
-- #endregion

-- #region catalogue
-- `listing_kind` — what a seller listed. Two members only, and deliberately not an open text column:
-- the whole console (tab filter, editor field set, publish gate, pricing projection) branches on this
-- value, so a third spelling would silently render a listing that no branch handles.
CREATE TYPE catalogue.listing_kind AS ENUM ('product', 'service');

-- `listing_status` — the publication lifecycle, mirroring @projective/types/catalogue ListingStatus
-- exactly and in the same order.
--
-- `archived` is a VISIBILITY state of one listing, not a delete: root CLAUDE.md §5 says nothing is
-- hard-deleted (the one exception, a listing no buyer has engaged with, is `catalogue.delete_listing`,
-- Decision #221), and `paused` is deliberately distinct from it — paused means the seller intends
-- to return, archived means they do not. Collapsing them would lose the only signal that separates a
-- seasonal listing from an abandoned one.
CREATE TYPE catalogue.listing_status AS ENUM ('draft', 'published', 'paused', 'archived');

-- `product_format` — how a digital product is delivered to the buyer after purchase. Drives the
-- /view product template's spec ledger and the post-checkout fulfilment branch.
CREATE TYPE catalogue.product_format AS ENUM (
    'download', 'template', 'preset', 'font', 'course', 'ebook', 'source_code', 'bundle'
);

-- `product_licence` — the terms a digital product is sold under (Decision #217(i)). Mirrors
-- @projective/types/catalogue ListingLicence member for member. It was free text defaulting to
-- 'standard', which named no terms a buyer could read; the old 'standard' rows became 'personal'.
CREATE TYPE catalogue.product_licence AS ENUM ('personal', 'commercial', 'extended');

-- `entitlement_status` — whether a bought product's files may still be fetched (catalogue.entitlements,
-- ASSET_DELIVERY_ARCHITECTURE.md §10). `active` from the purchase on; `refunded` once its order line
-- is refunded (MONEY's refund doors write it); `revoked` when an operator withdraws access (a takedown,
-- a lost chargeback). A delivered file cannot be recalled, so the last two only close future access.
-- Mirrors @projective/types/catalogue EntitlementStatus.
CREATE TYPE catalogue.entitlement_status AS ENUM ('active', 'refunded', 'revoked');
-- #endregion

-- #region Cross-domain enums added with the catalogue / coordination / workspace tables
-- Each of these mirrors a Zod enum in `packages/types` MEMBER FOR MEMBER and in the same order. That
-- is the whole contract: the SSOT rule (root CLAUDE.md §1) is that a schema change lands with its
-- matching Zod schema, and an enum that drifts from its TypeScript twin fails at insert time on a
-- value the type-checker happily allowed.

-- `service_delivery_model` — the five ways a service is staffed and priced.
-- Mirrors @projective/types/explore ServiceType. The Zod members are title-cased display strings
-- ("Direct Deliverable"); these are snake_case because a database enum is an identifier, not a label,
-- and the display string is the presentation layer's job. The mapping is positional and total.
CREATE TYPE marketplace.service_delivery_model AS ENUM (
    'pipeline', 'one_off', 'direct_deliverable', 'session', 'group_session'
);

-- `conversation_kind` — mirrors @projective/types/messaging ConversationKind.
-- `service_inquiry` is deliberately distinct from `dm`: a first-contact enquiry from a listing has no
-- prior relationship and different notification and auto-response rules, so collapsing it into `dm`
-- would lose the only signal that says why the thread exists.
-- `entity_channel` (Decision #306) is a team's or business's named room (`# general`): its people are
-- the entity's active members, kept in step by triggers, so it never takes part in the personal inbox,
-- the DM shield, auto-replies or request routing — each of those reads a thread as a relationship
-- between people, and a channel is a relationship between a person and an entity.
CREATE TYPE comms.conversation_kind AS ENUM ('dm', 'group', 'service_inquiry', 'entity_channel');

-- `attachment_mode` — mirrors @projective/types/projects MessageAttachmentMode (Decision #401). How a
-- file rides a message. `copy` hands the message's readers the file for good, as every attachment
-- always has. `link` shares the sender's own file in place: its readers open it only while the file is
-- not `private`, so the owner can take it back.
CREATE TYPE comms.attachment_mode AS ENUM ('copy', 'link');

-- `ticket_priority` — mirrors @projective/types/projects TicketPriority.
-- Priority is ordering only and moves no money.
CREATE TYPE projects.ticket_priority AS ENUM ('low', 'normal', 'high', 'urgent');

-- `payout_status` — the in-flight lifecycle of a withdrawal.
-- It exists because `finance.transactions` records only COMPLETED movements: a pending payout has
-- nowhere to live, and a failed one moves no money and so leaves no trace at all. Without this table
-- and enum the buyer-visible "your payout failed" row could not be produced.
-- `reversed`: the transfer was sent and the platform later reversed ALL of it (`transfer.reversed`),
-- so the whole amount is back in the wallet; a partial reversal stays `paid` (Decision #202).
CREATE TYPE finance.payout_status AS ENUM ('pending', 'paid', 'failed', 'cancelled', 'reversed');

-- `inbound_payment_status` — the lifecycle of money ENTERING the platform from an external instrument
-- (finance.inbound_payments), the twin of `payout_status`. Mirrors @projective/types/finance
-- InboundPaymentStatus, member for member.
--
-- `canceled` is spelled the way the payment processor spells it (a PaymentIntent is `canceled`), not
-- the way `payout_status` spells its own `cancelled`: this vocabulary is written from processor events,
-- and a translation step between two spellings of one word is where a status silently fails to match.
-- `succeeded` is written by the signed webhook ONLY — a browser saying "payment confirmed" is a claim.
-- `settled_unapplied` is the same fact (the money arrived and is in the wallet's ledger) for a payment
-- whose purpose — the escrow lock or the checkout order — was refused after the credit (Decision #200).
CREATE TYPE finance.inbound_payment_status AS ENUM (
    'requires_payment', 'processing', 'succeeded', 'settled_unapplied', 'failed', 'canceled'
);

-- `order_status` — mirrors @projective/types/finance OrderStatus, member for member.
--
-- An order is written `confirmed` once it is paid, or `invoiced` when it is raised against a monthly
-- statement (finance.place_on_account_order): that money was never going to be charged now. The
-- rollup (finance.fn_roll_up_order_status, FBP DB19) writes the two ends from the order's lines,
-- which carry `confirmed`, `refunded` and `cancelled` themselves (Decision #337, ruling M8; Decision
-- #469): `cancelled` when every line was refunded in full before any delivery began, `refunded` when
-- every line is refunded or cancelled and at least one was refunded after. A partly refunded order
-- keeps its status. `processing` and `awaiting_payment` are RETIRED (ruling Q0.2 (e)): no writer sets
-- either, since an order is written only once it is paid, and the members stay because an enum value
-- is never dropped.
CREATE TYPE finance.order_status AS ENUM (
    'confirmed', 'processing', 'awaiting_payment', 'invoiced', 'refunded', 'cancelled'
);

-- `fulfilment_kind` — how one purchased line is delivered. Mirrors @projective/types/finance
-- FulfilmentKind. `pending` is a real member: a line whose delivery route is not yet decided is
-- distinct from one with nothing to deliver.
CREATE TYPE finance.fulfilment_kind AS ENUM ('download', 'engagement', 'session', 'pending');

-- `rsvp_response` — mirrors @projective/types/scheduling RsvpResponse.
-- `pending` is a real member, not the absence of a row: an invited attendee who has not answered is a
-- different thing from someone who was never invited, and the quorum denominator counts the former.
CREATE TYPE scheduling.rsvp_response AS ENUM ('accepted', 'rejected', 'tentative', 'pending');

-- `attendee_role` — mirrors @projective/types/scheduling AttendeeRole.
-- `optional` is separate from `participant` for the RSVP (an optional attendee's absence does not
-- block the meeting), never for the vote: the majority that decides a reschedule is counted over every
-- seat with an account except the host's, optional seats included (`eligibleVoterCount`,
-- `scheduling.fn_event_has_voters`; Decision #343, ruling C6 D5).
CREATE TYPE scheduling.attendee_role AS ENUM ('host', 'participant', 'optional');

-- `workspace_capability` — mirrors @projective/types/workspace WorkspaceCapability, in its declared
-- order, including its section grouping.
--
-- Modelled as a real enum rather than text because it is stored as an ARRAY on two member tables
-- (`granted_capabilities` / `revoked_capabilities`) and the effective permission set is computed as
-- `role ∪ granted − revoked`. A typo in a text[] would silently grant or fail to revoke authority,
-- which is the one class of bug in this domain that must not be storable.
CREATE TYPE org.workspace_capability AS ENUM (
    -- Membership
    'invite_members', 'remove_members', 'manage_roles',
    -- Presence & identity
    'edit_profile', 'manage_settings',
    -- Calendar (the entity schedule and its own private entries, Decision #725)
    'manage_calendar',
    -- Delivery (team)
    'bind_seat', 'manage_projects', 'publish_listings',
    -- Commerce (business)
    'purchase', 'hire',
    -- Money
    'contribute_funds', 'spend_funds', 'withdraw_funds', 'manage_finances', 'approve_spend',
    'manage_billing',
    -- Oversight
    'view_analytics', 'view_audit',
    -- Terminal
    'archive_entity'
);
-- #endregion
