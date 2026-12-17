-- =============================================================================================
-- 00000011_tables_org.sql — org schema tables (Category 0), in final folded form.
-- Base: 0003_org_tables.sql, 0314_enterprises.sql, 20260724111000_standing_reputation.sql.
-- Folded ALTERs:
--   * org.users_public       += is_operator                              (20260709120000)
--   * org.business_profiles  += status (+CHECK), kyb_status/kyb_verified_at/kyb_provider_ref;
--                              billing_email DROP NOT NULL                 (20260709120000 / 091000)
--   * org.teams              += status (+CHECK)                           (20260709120000)
--   * org.user_preferences   += preferred_display_currency, layout_direction (20260723090000)
--   * org.freelancer_profiles+= kyc_status/kyc_tier/kyc_verified_at/payout_ready/
--                              identity_provider_ref (091000)
-- =============================================================================================

CREATE TABLE org.skills (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    slug text NOT NULL UNIQUE,
    label text NOT NULL,
    CONSTRAINT skills_pkey PRIMARY KEY (id)
);

CREATE TABLE org.users_public (
    user_id uuid NOT NULL,
    username text NOT NULL UNIQUE,
    first_name text,
    last_name text,
    avatar_file_id uuid REFERENCES files.items(id) ON DELETE SET NULL,
    banner_file_id uuid REFERENCES files.items(id) ON DELETE SET NULL,
    headline text NOT NULL DEFAULT ''::text,
    -- The city half of the profile location line, which the meta rail renders as "{city}, {country}".
    -- Nullable rather than NOT NULL DEFAULT '': a profile that has never stated a city must stay
    -- distinguishable from one that deliberately cleared it, and the rail then degrades to the
    -- country alone instead of drawing an empty leading segment. address_city exists only on
    -- business_profiles and enterprises, so the individual/freelancer kind had no city at all.
    city text,
    country text,
    timezone text,
    languages text[] NOT NULL DEFAULT '{}'::text[],
    dob date NOT NULL,
    visibility text NOT NULL DEFAULT 'public'::text,
    bio jsonb NOT NULL DEFAULT '{}'::jsonb,
    interests text[] NOT NULL DEFAULT '{}'::text[], -- Added for algorithm discovery
    rating_average numeric(3,2) DEFAULT 0.0,
    rating_count integer DEFAULT 0,
    active_project_count integer DEFAULT 0,
    total_project_count integer DEFAULT 0,
    service_count integer DEFAULT 0,
    product_count integer DEFAULT 0,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    is_freelancer boolean NOT NULL DEFAULT false,
    has_business boolean NOT NULL DEFAULT false,
    has_team boolean NOT NULL DEFAULT false,
    -- Folded (20260709120000): Client / Operator Mode flag gating the Businesses nav space.
    is_operator boolean NOT NULL DEFAULT false,
    CONSTRAINT users_public_pkey PRIMARY KEY (user_id),
    CONSTRAINT users_public_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
    -- The plausibility floor (Decision #190). `1900-01-01` is also the value account erasure writes
    -- (org.fn_erase_account), so it must stay inside the range. "Not in the future" and the minimum
    -- age depend on today's date, which a CHECK must not read, so org.trg_users_public_dob_guard holds
    -- them (00001010 · 00001810).
    CONSTRAINT users_public_dob_check CHECK (dob >= DATE '1900-01-01'),
    -- The profile's reach, and a closed vocabulary because three readers branch on it: the public
    -- directory view (org.profiles_index lists `public`, resolves `unlisted` by handle, omits the
    -- rest), the profile read (org.get_profile_view answers `private` to its owner alone) and the
    -- owner's settings control. Free text here let a typo silently hide a profile from everyone.
    CONSTRAINT users_public_visibility_check CHECK (visibility IN ('public', 'unlisted', 'private'))
);

-- A person's addresses. `verified_at` is load-bearing — a verified address unlocks the project and
-- workspace invitations sent to it (projects.project_invitations SELECT, org.fn_is_invitee,
-- projects.invite_by_email) — so the table is READ-ONLY to a client (2026-10-06). Every write is a
-- definer: provisioning files the sign-in address, public.handle_email_confirmed mirrors GoTrue's
-- confirmation, and a secondary address is added unverified by org.add_user_email and verified only
-- by org.confirm_user_email redeeming a mailed token (00001050). One row per address per person and
-- one primary per person are unique indexes (00004001); org.trg_user_emails_guard refuses a client
-- write to the trusted columns should a grant ever come back.
CREATE TABLE org.user_emails (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    email text NOT NULL,
    is_primary boolean NOT NULL DEFAULT false,
    verified_at timestamp
    with
        time zone,
        created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        CONSTRAINT user_emails_pkey PRIMARY KEY (id),
        CONSTRAINT user_emails_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id),
        CONSTRAINT user_emails_user_id_fkey1 FOREIGN KEY (user_id) REFERENCES org.users_public (user_id)
);

-- Single-use proof that a person holds the inbox of one of their org.user_emails rows. DEFINER-ONLY:
-- RLS is on with no policy and no client grant, so no client role reads or writes a row. The raw
-- token is never stored — security.issue_email_verification mints it, stores only its SHA-256 (hex)
-- and hands the raw value to the mailer once; org.confirm_user_email hashes what the link carries
-- and looks that up. A token is consumed (never deleted) when redeemed, and a reissue expires the
-- ones before it.
CREATE TABLE org.email_verification_tokens (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    email_id uuid NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamptz NOT NULL,
    consumed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT email_verification_tokens_pkey PRIMARY KEY (id),
    CONSTRAINT email_verification_tokens_token_hash_key UNIQUE (token_hash),
    CONSTRAINT email_verification_tokens_token_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    CONSTRAINT email_verification_tokens_email_id_fkey FOREIGN KEY (email_id) REFERENCES org.user_emails (id) ON DELETE CASCADE,
    CONSTRAINT email_verification_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE CASCADE
);

-- Every change of a person's @handle. Definer-written by org.change_username (00001060); the history
-- is both the change-policy clock (two changes in three days, then a 90-day lock) and the hold that
-- keeps a released handle from being claimed by anyone else for 90 days.
CREATE TABLE org.handle_changes (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    old_handle text NOT NULL,
    new_handle text NOT NULL,
    changed_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT handle_changes_pkey PRIMARY KEY (id),
    CONSTRAINT handle_changes_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT handle_changes_distinct_check CHECK (lower(old_handle) <> lower(new_handle))
);

-- A scheduled removal: a freelancer profile given up (scope `freelancer_profile`, 90 days) or the
-- whole account (scope `account`, 30 days). Lifecycle `scheduled → cancelled | completed`; nothing
-- is deleted — a completed request is the record that the erasure ran. `metadata` holds what the
-- scheduling paused (listing ids, the prior visibility) so a cancel restores exactly that.
CREATE TABLE org.deletion_requests (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    scope text NOT NULL,
    status text NOT NULL DEFAULT 'scheduled',
    requested_at timestamptz NOT NULL DEFAULT now(),
    scheduled_for timestamptz NOT NULL,
    cancelled_at timestamptz,
    completed_at timestamptz,
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    CONSTRAINT deletion_requests_pkey PRIMARY KEY (id),
    CONSTRAINT deletion_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT deletion_requests_scope_check CHECK (scope IN ('freelancer_profile', 'account')),
    CONSTRAINT deletion_requests_status_check CHECK (status IN ('scheduled', 'cancelled', 'completed')),
    CONSTRAINT deletion_requests_window_check CHECK (scheduled_for > requested_at),
    CONSTRAINT deletion_requests_terminal_check CHECK (
        (status = 'scheduled' AND cancelled_at IS NULL AND completed_at IS NULL)
        OR (status = 'cancelled' AND cancelled_at IS NOT NULL AND completed_at IS NULL)
        OR (status = 'completed' AND completed_at IS NOT NULL AND cancelled_at IS NULL)
    ),
    CONSTRAINT deletion_requests_metadata_check CHECK (jsonb_typeof(metadata) = 'object')
);

-- A request for a copy of the person's own data (Decision #450). Lifecycle `pending → building →
-- ready → expired`, or `failed` (a build attempt that ran out of retries, or an erasure that overtook
-- it); nothing is deleted — an expired request keeps its row after the job removes the archive.
-- `storage_path` names the ZIP in the private `data_exports` bucket; a download link is minted per
-- read and never stored. Written only by the 00001061 definers; the person reads their own rows.
CREATE TABLE org.data_export_requests (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    requested_at timestamptz NOT NULL DEFAULT now(),
    started_at timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    ready_at timestamptz,
    expires_at timestamptz,
    expired_at timestamptz,
    failed_at timestamptz,
    failure_reason text,
    storage_path text,
    byte_size bigint,
    manifest_version integer,
    CONSTRAINT data_export_requests_pkey PRIMARY KEY (id),
    CONSTRAINT data_export_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT data_export_requests_status_check CHECK (status IN ('pending', 'building', 'ready', 'expired', 'failed')),
    CONSTRAINT data_export_requests_reason_check CHECK (
        failure_reason IS NULL OR failure_reason IN ('build_failed', 'too_large', 'account_erased')
    ),
    CONSTRAINT data_export_requests_attempts_check CHECK (attempts >= 0),
    CONSTRAINT data_export_requests_size_check CHECK (byte_size IS NULL OR byte_size >= 0),
    CONSTRAINT data_export_requests_state_check CHECK (
        (status = 'pending' AND ready_at IS NULL AND expired_at IS NULL AND failed_at IS NULL AND storage_path IS NULL)
        OR (status = 'building' AND started_at IS NOT NULL AND ready_at IS NULL AND expired_at IS NULL AND failed_at IS NULL)
        OR (status = 'ready' AND ready_at IS NOT NULL AND expires_at >= ready_at AND storage_path IS NOT NULL
            AND byte_size IS NOT NULL AND manifest_version IS NOT NULL AND expired_at IS NULL AND failed_at IS NULL)
        OR (status = 'expired' AND ready_at IS NOT NULL AND expired_at IS NOT NULL AND failed_at IS NULL)
        OR (status = 'failed' AND failed_at IS NOT NULL AND failure_reason IS NOT NULL AND ready_at IS NULL AND expired_at IS NULL)
    )
);

CREATE TABLE org.user_preferences (
    user_id uuid NOT NULL,
    theme text DEFAULT 'system',
    locale text DEFAULT 'en-GB',
    ui_settings jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- Folded (20260723090000): presentational display-conversion target + document layout direction.
    -- The DEFAULT seeds a new row with the platform base ('GBP'); NULL remains meaningful and means
    -- "follow the origin currency" (an explicitly cleared preference), so the two are not the same
    -- state. Presentational ONLY: nothing here converts a stored ledger amount.
    preferred_display_currency char(3) DEFAULT 'GBP' CHECK (
        preferred_display_currency IS NULL
        OR preferred_display_currency ~ '^[A-Z]{3}$'
    ),
    layout_direction org.layout_direction NOT NULL DEFAULT 'auto',
    -- Appearance overlays (Settings engine, 2026-10-06; Zod SSOT packages/types/org/preferences.ts).
    -- `standard` / `sans` / `none` mean NO overlay, not "force the default": the reader's OS media
    -- queries (prefers-contrast, prefers-reduced-motion, prefers-color-scheme for `theme = 'system'`)
    -- still apply. This row is the durable cross-device copy; the `pj.a11y` cookie is its per-device
    -- mirror, and that cookie is what server rendering reads so the overlays paint in the first byte.
    contrast text NOT NULL DEFAULT 'standard',
    font text NOT NULL DEFAULT 'sans',
    cvd text NOT NULL DEFAULT 'none',
    motion text NOT NULL DEFAULT 'standard',
    -- NULL follows the locale's own date order; a value is an explicit override that survives a
    -- language change (Settings → Language & region).
    date_format text,
    -- The country the person confirmed at sign-up (ISO 3166-1 alpha-2), the one an entity they create
    -- takes its currency from (org.fn_currency_for_country; Decision #337, ruling M5 (b)). The browser
    -- only suggests it. NULL is "never confirmed", which maps to the platform base. Changing it later
    -- re-prices nothing that already exists.
    country char(2) CHECK (country IS NULL OR country ~ '^[A-Z]{2}$'),
    -- Whether promoted listings on Explore Home may follow what the person has looked at (Decision #770).
    -- Off shows none there; a promoted result beside a search follows the search, never the person. It
    -- changes nothing until promo_personal_enabled is on, and nothing is ever promoted to a 13-17 account.
    personalised_promotions boolean NOT NULL DEFAULT true,
    CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id),
    CONSTRAINT user_preferences_date_format_check CHECK (date_format IS NULL OR date_format IN ('dmy', 'mdy', 'ymd')),
    CONSTRAINT user_preferences_theme_check CHECK (theme IN ('system', 'light', 'dark')),
    CONSTRAINT user_preferences_contrast_check CHECK (contrast IN ('standard', 'high')),
    CONSTRAINT user_preferences_font_check CHECK (font IN ('sans', 'dyslexic')),
    CONSTRAINT user_preferences_cvd_check CHECK (cvd IN ('none', 'protan', 'deutan', 'tritan')),
    CONSTRAINT user_preferences_motion_check CHECK (motion IN ('standard', 'reduced')),
    CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE CASCADE
);

-- The formatting locales the platform offers (Settings → Language & region): reference data seeded in
-- 00005050 and mirrored by SUPPORTED_LOCALES in @projective/types/org. Sign-up seeding keeps a
-- browser locale only when it is listed here (org.fn_supported_locale, Decision #207).
CREATE TABLE org.supported_locales (
    tag text NOT NULL,
    CONSTRAINT supported_locales_pkey PRIMARY KEY (tag),
    CONSTRAINT supported_locales_tag_check CHECK (tag ~ '^[a-z]{2,3}-[A-Z]{2}$')
);

-- A person's status (Decision #701, amending #676 (A); Decision #718): one of five — available ·
-- busy · tentative · focus · not_working. `auto_from_calendar` (on by default) says the status follows
-- the working hours and calendar, reading Available when neither says anything; a status picked by
-- hand stands over it until `availability_until`, or, picked with no clear time, turns the sync off
-- and stands until changed. No row is the default: synced, shown. NOT the seller's discovery
-- `org.freelancer_profiles.availability_status` (available · limited · unavailable · hidden), which
-- search reads to rank and hide; the two share a word and nothing else. Read only through
-- org.fn_profile_presence, which withholds the whole status from other people while
-- `show_availability_status` is false, and written only through org.set_my_presence (00001042).
CREATE TABLE org.user_presence (
    user_id uuid NOT NULL,
    availability_status text NOT NULL DEFAULT 'available',
    -- A short line shown under the status ("Back after lunch"), plain text.
    availability_note text,
    -- When a hand-set status (and its note) lapses: back to the calendar while synced, else to
    -- Available. NULL keeps it until changed.
    availability_until timestamptz,
    -- Whether the status follows the working hours and calendar (Decision #718).
    auto_from_calendar boolean NOT NULL DEFAULT true,
    show_availability_status boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_presence_pkey PRIMARY KEY (user_id),
    CONSTRAINT user_presence_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE CASCADE,
    CONSTRAINT ck_user_presence_status CHECK (
        availability_status IN ('available', 'busy', 'tentative', 'focus', 'not_working')
    ),
    CONSTRAINT ck_user_presence_note CHECK (
        availability_note IS NULL OR char_length(availability_note) BETWEEN 1 AND 80
    )
);

CREATE TABLE org.freelancer_profiles (
    user_id uuid NOT NULL,
    skills text[] NOT NULL DEFAULT '{}'::text[],
    availability_status text DEFAULT 'available',

    available_since timestamp with time zone NOT NULL DEFAULT now(),
    rating_average numeric(3,2) DEFAULT 0.0,
    rating_count integer DEFAULT 0,

    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    -- Folded (20260723091000): freelancer KYC + payout-readiness cache.
    kyc_status finance.kyc_status NOT NULL DEFAULT 'unverified',
    -- The same 1-3 ladder as finance.verification_cases.tier (1 Basic · 2 Verified · 3 Business);
    -- the Stripe Identity webhook raises it to 2 (Decision #125).
    kyc_tier smallint CHECK (kyc_tier IS NULL OR kyc_tier BETWEEN 1 AND 3),
    kyc_verified_at timestamptz,
    -- The second half of the earning gate (finance.fn_freelancer_payout_ready): true exactly while the
    -- person holds a VERIFIED payout account — kept in step by finance.sync_payout_account.
    payout_ready boolean NOT NULL DEFAULT false,
    identity_provider_ref text,   -- Stripe Identity session id (placeholder; no PII)
    -- The seller's HIRE intake (Decision #108): what a client answers when adding this freelancer to
    -- a project from the profile, as opposed to buying a listing. Same document shape and the same
    -- SSOT validator as `marketplace.service_blueprints.intake_fields`; `ProfileView.hireIntake` is
    -- the projection. Answers land on `projects.project_invitations.answers`.
    hire_intake jsonb NOT NULL DEFAULT '[]'::jsonb,

    CONSTRAINT freelancer_profiles_pkey PRIMARY KEY (user_id),
    CONSTRAINT ck_freelancer_profiles_hire_intake_shape CHECK (
        jsonb_typeof(hire_intake) = 'array' AND jsonb_array_length(hire_intake) <= 12
    ),
    CONSTRAINT freelancer_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
);

CREATE TABLE org.business_profiles (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL UNIQUE,
    legal_name text,
    logo_file_id uuid REFERENCES files.items(id) ON DELETE SET NULL,
    banner_file_id uuid REFERENCES files.items(id) ON DELETE SET NULL,
    country text,
    -- Folded (20260709120000): billing_email NOT NULL was dropped (draft-first low-friction creation).
    billing_email text,
    plan text NOT NULL DEFAULT 'free'::text,
    headline text NOT NULL DEFAULT ''::text,
    bio jsonb NOT NULL DEFAULT '{}'::jsonb,
    languages text[] NOT NULL DEFAULT '{}'::text[],
    timezone text,
    -- Its owner's country's currency, set by org.create_workspace (ruling M5 (b)); no default.
    default_currency text NOT NULL CHECK (default_currency ~ '^[A-Z]{3}$'),
    tax_id text,
    address_line_1 text,
    address_city text,
    address_zip text,
    rating_average numeric(3,2) DEFAULT 0.0,
    rating_count integer DEFAULT 0,
    system_penalty_score numeric(6,2) NOT NULL DEFAULT 0,
    invoicing_mode text NOT NULL DEFAULT 'per_transaction'::text CHECK (invoicing_mode IN ('per_transaction', 'intervaled_monthly')),
    billing_day smallint CHECK (billing_day BETWEEN 1 AND 28),
    -- What happens when one of this business's project tickets enters Needs funding (PRODUCT_SPEC
    -- §Escrow, Wallets & Finance #4 "Auto-funding"): nothing (`off`), the ticket is added to the
    -- business's basket (`add_to_basket`), or it joins the auto-fund queue that every credit to the
    -- business wallet retries (`from_wallet`). A project may override it (`projects.auto_fund_override`).
    auto_fund_mode text NOT NULL DEFAULT 'off'
        CHECK (auto_fund_mode IN ('off', 'add_to_basket', 'from_wallet')),
    -- The balance floor of the wallet in `default_currency`, in its minor units; NULL is no floor.
    -- A debit that takes the balance from at-or-above it to below it warns (`wallet.low_balance`).
    low_balance_floor_cents bigint CHECK (low_balance_floor_cents IS NULL OR low_balance_floor_cents > 0),
    active_project_count integer DEFAULT 0,
    total_project_count integer DEFAULT 0,
    service_count integer DEFAULT 0,
    product_count integer DEFAULT 0,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    -- Folded (20260709120000): draft lifecycle status.
    status text NOT NULL DEFAULT 'draft',
    -- Folded (20260723091000): Business KYB cache (required to operate the pooled Business Wallet).
    kyb_status finance.kyc_status NOT NULL DEFAULT 'unverified',
    kyb_verified_at timestamptz,
    kyb_provider_ref text,         -- Stripe Connect account id (placeholder; no PII)
    -- Whether the public directory lists it (Decision #230 (h)), on a team's values: `public` is listed,
    -- `unlisted` is reachable by its handle but not listed, `invite_only` is not in the directory at
    -- all. Only an `active` business is ever in the directory, whatever this says.
    visibility text NOT NULL DEFAULT 'invite_only'::text,

    CONSTRAINT business_pkey PRIMARY KEY (id),
    CONSTRAINT business_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users(id),
    CONSTRAINT business_profiles_status_check CHECK (status IN ('draft', 'active', 'archived')),
    CONSTRAINT business_profiles_visibility_check CHECK (visibility IN ('public', 'unlisted', 'invite_only'))
);

CREATE TABLE org.teams (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    owner_user_id uuid NOT NULL,
    name text NOT NULL,
    slug text NOT NULL UNIQUE,
    avatar_file_id uuid REFERENCES files.items(id) ON DELETE SET NULL,
    banner_file_id uuid REFERENCES files.items(id) ON DELETE SET NULL,
    headline text DEFAULT ''::text,
    bio jsonb NOT NULL DEFAULT '{}'::jsonb,
    visibility text NOT NULL DEFAULT 'invite_only'::text,
    subscription_tier text NOT NULL DEFAULT 'free'::text,
    -- No `member_limit` column: a team's seat cap is the `team_seats` entitlement of its plan
    -- (finance.fn_effective_limit), and a second stored answer (5 against the free plan's 4) is how
    -- the two drifted apart.
    payout_model text NOT NULL DEFAULT 'manager_discretion'::text,
    default_payout_settings jsonb DEFAULT '{}'::jsonb,
    treasury_wallet_id uuid,

    available_since timestamp with time zone NOT NULL DEFAULT now(),
    rating_average numeric(3,2) DEFAULT 0.0,
    rating_count integer DEFAULT 0,
    active_project_count integer DEFAULT 0,
    total_project_count integer DEFAULT 0,
    service_count integer DEFAULT 0,
    product_count integer DEFAULT 0,

    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    -- Folded (20260709120000): draft lifecycle status.
    status text NOT NULL DEFAULT 'draft',
    -- A team is a seller too (Decision #61), so it carries the same hire intake as a freelancer
    -- profile; see `org.freelancer_profiles.hire_intake`.
    hire_intake jsonb NOT NULL DEFAULT '[]'::jsonb,

    CONSTRAINT teams_pkey PRIMARY KEY (id),
    CONSTRAINT ck_teams_hire_intake_shape CHECK (
        jsonb_typeof(hire_intake) = 'array' AND jsonb_array_length(hire_intake) <= 12
    ),
    CONSTRAINT teams_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users(id),
    CONSTRAINT teams_status_check CHECK (status IN ('draft', 'active', 'archived')),
    -- The business_profiles vocabulary (org.update_workspace refuses anything else); a raw write can
    -- no longer store a value the directory and the console cannot read.
    CONSTRAINT teams_visibility_check CHECK (visibility IN ('public', 'unlisted', 'invite_only'))
);

-- A role an entity grants its members — layers 1 and 2 of the permission engine
-- (@projective/types/workspace members.ts). The twin on the seller side is org.team_roles; the two
-- are column-for-column the same shape so one roles editor and one SQL twin serve both.
--
-- A PRESET row (`preset` set) is a read-only bundle whose capabilities are NOT stored: they are
-- org.fn_preset_capabilities(preset, kind), the SQL twin of PRESET_GRANTS, so a stale row can never
-- drift from the definition. A CUSTOM row (`preset` NULL) stores its own capability list and names
-- the preset it RANKS as (`base_preset`), which is what "may this person manage that one" compares.
-- A custom role can never rank as owner: ownership moves only by transfer.
CREATE TABLE org.business_roles (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    business_id uuid NOT NULL,
    name text NOT NULL,
    -- One-line remit rendered under the role name in the matrix, the role picker and the invite
    -- preview. NOT NULL DEFAULT '' rather than nullable because every consumer renders it
    -- unconditionally: an unwritten summary is the empty string, never a null to branch on.
    summary text NOT NULL DEFAULT '',
    preset text,
    base_preset text NOT NULL DEFAULT 'member',
    capabilities org.workspace_capability[] NOT NULL DEFAULT '{}',
    -- Nothing is hard-deleted (root CLAUDE.md §5): a retired custom role is archived, and refused as
    -- the target of any new membership or invitation.
    archived_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT business_roles_pkey PRIMARY KEY (id),
    CONSTRAINT business_roles_business_id_fkey FOREIGN KEY (business_id) REFERENCES org.business_profiles(id) ON DELETE CASCADE,
    -- Target of the composite FKs from business_members and org_invitations: a role can only be held
    -- in, or offered by, the business it belongs to.
    CONSTRAINT uq_business_role_in_business UNIQUE (id, business_id),
    -- A business roster has no `lead` (that is seller-side seat-binding authority).
    CONSTRAINT ck_business_role_preset CHECK (preset IS NULL OR preset IN ('owner', 'admin', 'member')),
    CONSTRAINT ck_business_role_base CHECK (base_preset IN ('owner', 'admin', 'member')),
    CONSTRAINT ck_business_role_shape CHECK (
        (preset IS NOT NULL AND base_preset = preset AND capabilities = '{}' AND archived_at IS NULL)
        OR (preset IS NULL AND base_preset <> 'owner')
    )
);

CREATE TABLE org.business_members (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    business_id uuid NOT NULL,
    user_id uuid NOT NULL,
    -- The role row the member holds (a preset or a custom role of THIS business — the composite FK
    -- below makes another business's role unrepresentable).
    role_id uuid NOT NULL,
    -- The PRESET the member ranks as: the role row's `base_preset`, kept in step by
    -- org.fn_member_role_sync so every SQL predicate that reads `role` (is_team_lead, the access-token
    -- hook) agrees with the role the member actually holds.
    role text NOT NULL DEFAULT 'member'::text,
    -- `active` or `left`. A departure is a status, never a DELETE (root CLAUDE.md §5); an invitation
    -- is a row in org.org_invitations, not a member state.
    status text NOT NULL DEFAULT 'active'::text,
    invited_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    left_at timestamptz,
    -- Layer 3 of the three-layer permission model (preset role -> custom role -> per-member
    -- override). The effective set is `role union granted minus revoked`, so the two arrays are
    -- stored SEPARATELY rather than as one materialised result: the roster renders the PROVENANCE of
    -- an override ("+ granted" / "- revoked"), which a flattened set cannot reconstruct, and a later
    -- edit to the role must keep flowing through to members who never overrode anything themselves.
    granted_capabilities org.workspace_capability[] NOT NULL DEFAULT '{}',
    revoked_capabilities org.workspace_capability[] NOT NULL DEFAULT '{}',
    -- Short job title shown under the name on the roster card, the member table and the org-chart
    -- node. Per MEMBERSHIP, not per user: the same person is "Design lead" in one workspace and
    -- "Reviewer" in another, so it cannot live on org.users_public.
    title text,
    -- The org-chart edge. Self-referencing, NULL for a root. ON DELETE SET NULL so removing a
    -- manager re-roots their reports rather than cascading a whole subtree out of the workspace.
    -- Points at the MEMBERSHIP, not the user, so an edge cannot outlive the reporting party's seat.
    -- A FK cannot forbid a cycle; detecting one stays the application's job.
    reports_to uuid,
    joined_at timestamp with time zone NOT NULL DEFAULT now(),
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT business_memberships_pkey PRIMARY KEY (id),
    CONSTRAINT business_memberships_business_id_fkey FOREIGN KEY (business_id) REFERENCES org.business_profiles(id),
    CONSTRAINT business_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
    CONSTRAINT business_memberships_role_fkey FOREIGN KEY (role_id, business_id)
        REFERENCES org.business_roles (id, business_id) ON DELETE RESTRICT,
    CONSTRAINT ck_business_member_role CHECK (role IN ('owner', 'admin', 'member')),
    CONSTRAINT ck_business_member_status CHECK (status IN ('active', 'left')),
    CONSTRAINT ck_business_member_left CHECK ((status = 'left') = (left_at IS NOT NULL)),
    CONSTRAINT business_memberships_reports_to_fkey FOREIGN KEY (reports_to) REFERENCES org.business_members(id) ON DELETE SET NULL,
    CONSTRAINT business_memberships_unique_user_per_business UNIQUE (business_id, user_id)
);

-- The seller-side twin of org.business_roles — see there for the preset/custom shape. A team offers
-- the extra `lead` preset (the authority to bind the team to a seat).
CREATE TABLE org.team_roles (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	team_id uuid NOT NULL REFERENCES org.teams (id) ON DELETE CASCADE,
	name text NOT NULL,
	-- One-line remit rendered under the role name in the matrix, the role picker and the invite
	-- preview. NOT NULL DEFAULT '' rather than nullable because every consumer renders it
	-- unconditionally: an unwritten summary is the empty string, never a null to branch on.
	summary text NOT NULL DEFAULT '',
	preset text,
	base_preset text NOT NULL DEFAULT 'member',
	capabilities org.workspace_capability[] NOT NULL DEFAULT '{}',
	archived_at timestamptz,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	updated_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT team_roles_pkey PRIMARY KEY (id),
	CONSTRAINT uq_team_role_in_team UNIQUE (id, team_id),
	CONSTRAINT ck_team_role_preset CHECK (preset IS NULL OR preset IN ('owner', 'admin', 'lead', 'member')),
	CONSTRAINT ck_team_role_base CHECK (base_preset IN ('owner', 'admin', 'lead', 'member')),
	CONSTRAINT ck_team_role_shape CHECK (
		(preset IS NOT NULL AND base_preset = preset AND capabilities = '{}' AND archived_at IS NULL)
		OR (preset IS NULL AND base_preset <> 'owner')
	)
);

CREATE TABLE org.team_members (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    team_id uuid NOT NULL,
    user_id uuid NOT NULL,
    -- The role row held (see org.business_members for the role_id / role pair). A member's payout
    -- share is NOT here: it is finance.contribution_agreements.percent_bp, the one place the money
    -- functions read it (a `default_split_share` column used to hold a second copy).
    role_id uuid NOT NULL,
    role text NOT NULL DEFAULT 'member'::text,
    status text NOT NULL DEFAULT 'active'::text,
    invited_by uuid,
    left_at timestamptz,
    -- Layer 3 of the three-layer permission model. See the identical pair on org.business_members
    -- for why granted and revoked are kept apart instead of being flattened into one set; the
    -- capability vocabulary is shared across both kinds so the matrix, the union that resolves an
    -- effective set, and the server guard are each written once rather than per kind.
    granted_capabilities org.workspace_capability[] NOT NULL DEFAULT '{}',
    revoked_capabilities org.workspace_capability[] NOT NULL DEFAULT '{}',
    -- Short job title shown under the name on the roster card, the member table and the org-chart
    -- node. Per MEMBERSHIP, not per user: the same person holds a different title in each workspace.
    title text,
    -- The org-chart edge. Self-referencing, NULL for a root. ON DELETE SET NULL so removing a
    -- manager re-roots their reports rather than cascading a whole subtree out of the team. Points
    -- at the MEMBERSHIP, so an edge cannot outlive the reporting party's seat.
    reports_to uuid,
    joined_at timestamp with time zone NOT NULL DEFAULT now(),
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT team_memberships_pkey PRIMARY KEY (id),
    CONSTRAINT team_memberships_team_id_fkey FOREIGN KEY (team_id) REFERENCES org.teams(id),
    CONSTRAINT team_memberships_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
    CONSTRAINT team_memberships_inviter_fkey FOREIGN KEY (invited_by) REFERENCES auth.users(id),
    CONSTRAINT team_memberships_reports_to_fkey FOREIGN KEY (reports_to) REFERENCES org.team_members(id) ON DELETE SET NULL,
    CONSTRAINT team_memberships_role_fkey FOREIGN KEY (role_id, team_id)
        REFERENCES org.team_roles (id, team_id) ON DELETE RESTRICT,
    CONSTRAINT ck_team_member_role CHECK (role IN ('owner', 'admin', 'lead', 'member')),
    CONSTRAINT ck_team_member_status CHECK (status IN ('active', 'left')),
    CONSTRAINT ck_team_member_left CHECK ((status = 'left') = (left_at IS NOT NULL)),
    CONSTRAINT team_memberships_unique_user_per_team UNIQUE (team_id, user_id)
);

CREATE TABLE org.portfolios (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    cover_url text,
    attachment_id uuid,
    is_public boolean NOT NULL DEFAULT true,
    -- The piece's cover still as an asset reference, read through files.fn_public_media_ref. Since
    -- Decision #688 a piece is made of org.portfolio_media items and the cover is an OPTIONAL
    -- override of its tile (the first item otherwise); a piece written before that has only this, and
    -- the read draws it as the piece's one item. `cover_url` predates the asset layer and is kept for
    -- rows written before it; a piece with no item and no cover is not drawable and the read leaves it
    -- out rather than painting an empty tile.
    cover_file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    -- The two captions a tile carries besides its title. Both optional: undisclosed work names no
    -- client, and a piece need not be filed under a category to be shown.
    client_name text,
    category text,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
    -- When the owner took the piece off their profile (org.archive_portfolio_piece). Nothing is
    -- hard-deleted: an archived piece leaves every read and its cover rendition is retired.
    archived_at timestamp with time zone,
        CONSTRAINT portfolios_pkey PRIMARY KEY (id),
        CONSTRAINT portfolios_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.freelancer_profiles (user_id) ON DELETE CASCADE
);

-- The media a portfolio piece is made of (Decision #688): one to five items in order, each a public
-- rendition the pipeline cut for it — a screened WebP still, a remuxed and screened video, or a glTF
-- binary whose embedded textures were screened as pictures. Position 1 is the piece's tile unless
-- `org.portfolios.cover_file_id` overrides it with a still. A piece written before this table has no
-- rows, and the read draws its cover as its one item. Written only by org.save_portfolio_piece; an
-- item dropped from a piece has its rendition retired (soft-deleted) and its row removed, the same
-- rule an emptied showcase slot follows.
CREATE TABLE org.portfolio_media (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    portfolio_id uuid NOT NULL,
    position smallint NOT NULL,
    kind text NOT NULL,
    file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    -- An optional line under the item in the inspector. NULL when the owner wrote none.
    caption text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT portfolio_media_pkey PRIMARY KEY (id),
    CONSTRAINT portfolio_media_portfolio_fkey FOREIGN KEY (portfolio_id) REFERENCES org.portfolios (id) ON DELETE CASCADE,
    CONSTRAINT portfolio_media_position_check CHECK (position BETWEEN 1 AND 5),
    CONSTRAINT portfolio_media_kind_check CHECK (kind IN ('image', 'video', 'model')),
    CONSTRAINT portfolio_media_caption_check CHECK (caption IS NULL OR char_length(caption) BETWEEN 1 AND 200),
    CONSTRAINT portfolio_media_slot_unique UNIQUE (portfolio_id, position)
);

CREATE TABLE org.profile_links (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    profile_type text NOT NULL,
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    url text NOT NULL,
    is_public boolean NOT NULL DEFAULT true,
    created_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        CONSTRAINT profile_links_pkey PRIMARY KEY (id)
);

CREATE TABLE org.user_skills (
    user_id uuid NOT NULL,
    skill_id uuid NOT NULL,
    proficiency smallint,
    CONSTRAINT user_skills_pkey PRIMARY KEY (user_id, skill_id),
    CONSTRAINT user_skills_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id),
    CONSTRAINT user_skills_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES org.skills (id)
);

-- A user's named saved collection (Decision #180). A bookmark sits in at most one; an unfiled
-- bookmark has a NULL collection_id. Deleting a collection unfiles its bookmarks, never deletes them.
CREATE TABLE org.user_bookmark_collections (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_bookmark_collections_name_unique UNIQUE (user_id, name),
    -- The target of user_bookmarks' composite FK, which keeps a bookmark out of someone else's collection.
    CONSTRAINT user_bookmark_collections_owner_unique UNIQUE (id, user_id)
);

CREATE TABLE org.user_bookmarks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    entity_type org.bookmark_entity_type NOT NULL,
    entity_id uuid NOT NULL,
    collection_id uuid,
    created_at timestamp
    with
        time zone DEFAULT now(),
        CONSTRAINT unique_user_bookmark UNIQUE (
            user_id,
            entity_type,
            entity_id
        ),
        CONSTRAINT user_bookmarks_collection_fkey FOREIGN KEY (collection_id, user_id)
            REFERENCES org.user_bookmark_collections (id, user_id) ON DELETE SET NULL (collection_id)
);

-- A signed-in person's own discovery history: the anchor of their "Because you viewed" rail and,
-- aggregated past a floor of three people, the Trending rail (search.trending_entities). ONE row per
-- person per entity — a repeat view moves `viewed_at` and counts `view_count` — so the table grows
-- with what a person has opened, never with how often. Polymorphic like org.user_bookmarks (a bare
-- `entity_id`, no FK) and in the same vocabulary, widened by the three things a person can open but
-- not bookmark: a product, an article and a buyer's profile. A CHECK rather than widening
-- org.bookmark_entity_type, which would make those bookmarkable too. Read-own; the only writer is the
-- search.record_view definer (00001400), which stamps both times itself.
CREATE TABLE org.recent_views (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    entity_type text NOT NULL,
    entity_id uuid NOT NULL,
    view_count integer NOT NULL DEFAULT 1,
    first_viewed_at timestamptz NOT NULL DEFAULT now(),
    viewed_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT recent_views_entity_type_check CHECK (
        entity_type IN (
            'project', 'service_blueprint', 'freelancer', 'business', 'team',
            'product', 'article', 'user'
        )
    ),
    CONSTRAINT recent_views_view_count_check CHECK (view_count >= 1),
    CONSTRAINT recent_views_order_check CHECK (viewed_at >= first_viewed_at),
    CONSTRAINT uq_recent_views UNIQUE (user_id, entity_type, entity_id)
);

-- #region Profile directories (Decision #694)
-- The institutions an Experience row can MATCH: a school, an employer, a certificate's issuer and the
-- certifications it awards, plus the words the Add dialogs suggest (qualifications, fields of study,
-- role titles). A match is a logo and a known name, NEVER a verification: picking "Google" from a list
-- proves nothing about having worked there, so no match sets a verified flag
-- (`org.certifications.verified` stays the platform's own check), and no table here is named
-- "verified". Public reference data: every role reads it, and only the seed and the service role write
-- it -- a directory any signed-in user could add to would let anyone mint a "known" institution, so an
-- owner's own school or employer stays text on their row.
--
-- Logos: `logo_path` is the institution's icon, fetched once from its own website by the server and
-- re-hosted in `public_assets` (`directory-logo.ts`, the link-favicon pattern), so a profile visitor's
-- browser never calls a third party. NULL with `logo_checked_at` set = tried, none usable; both NULL =
-- never tried.

-- Hipo's university-domains-list (MIT), seeded whole in 00005081 and refreshed by
-- `scripts/directory-universities.ts`. Keyed on (name, alpha_two_code) rather than a domain:
-- the source lists several domains for some institutions and lets campuses share one.
CREATE TABLE org.directory_universities (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    name text NOT NULL,
    country text,
    alpha_two_code text,
    state_province text,
    -- Every web domain the institution uses, lowercase; the first is its primary one and the logo's key.
    domains text[] NOT NULL,
    web_page text,
    logo_path text,
    logo_checked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT directory_universities_pkey PRIMARY KEY (id),
    CONSTRAINT directory_universities_name_country_key UNIQUE (name, alpha_two_code),
    CONSTRAINT directory_universities_domains_check CHECK (cardinality(domains) >= 1)
);

-- Employers and clients a role is commonly held at. A Projective business is matched from
-- org.business_profiles itself (experience_entries.business_id), never copied in here.
CREATE TABLE org.directory_organizations (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    name text NOT NULL,
    domain text,
    web_page text,
    industry text,
    logo_path text,
    logo_checked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT directory_organizations_pkey PRIMARY KEY (id),
    CONSTRAINT directory_organizations_name_key UNIQUE (name),
    CONSTRAINT directory_organizations_domain_key UNIQUE (domain)
);

-- The bodies that award certifications. `category` groups the suggestions; it is not a rating.
CREATE TABLE org.directory_cert_issuers (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    name text NOT NULL,
    domain text NOT NULL,
    web_page text,
    category text NOT NULL,
    logo_path text,
    logo_checked_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT directory_cert_issuers_pkey PRIMARY KEY (id),
    CONSTRAINT directory_cert_issuers_name_key UNIQUE (name),
    CONSTRAINT directory_cert_issuers_domain_key UNIQUE (domain),
    CONSTRAINT directory_cert_issuers_category_check CHECK (
        category IN ('platform', 'cloud_dev', 'design', 'course_provider', 'university')
    )
);

-- The certifications an issuer awards, as the issuer names them.
CREATE TABLE org.certification_catalog (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    issuer_id uuid NOT NULL REFERENCES org.directory_cert_issuers (id) ON DELETE CASCADE,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT certification_catalog_pkey PRIMARY KEY (id),
    CONSTRAINT certification_catalog_issuer_name_key UNIQUE (issuer_id, name)
);

-- The words the dialogs suggest for a qualification, a field of study and a role title. Suggestions
-- only: the row stores the text, so a word outside this list is as valid as one inside it.
CREATE TABLE org.directory_terms (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    kind text NOT NULL,
    label text NOT NULL,
    -- Other spellings the search also matches ("Bachelor of Science" finds "BSc").
    aliases text[] NOT NULL DEFAULT '{}',
    -- Lower = offered first among equally good matches; ties fall back to the label.
    sort_rank smallint NOT NULL DEFAULT 100,
    CONSTRAINT directory_terms_pkey PRIMARY KEY (id),
    CONSTRAINT directory_terms_kind_label_key UNIQUE (kind, label),
    CONSTRAINT directory_terms_kind_check CHECK (kind IN ('qualification', 'field_of_study', 'role_title'))
);
-- #endregion

-- #region Profile detail (structured tab entries + the public follow graph)
CREATE TABLE org.education_entries (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    -- The school as the owner wrote it -- the one source of the name a visitor reads.
    school text NOT NULL,
    -- The directory row `school` matched (Decision #694): its logo, never a verification. The save
    -- keeps it only while `school` equals that row's name, so the text and the match cannot disagree;
    -- a school typed by hand has none.
    university_id uuid REFERENCES org.directory_universities (id) ON DELETE SET NULL,
    credential text NOT NULL,
    field text NOT NULL,
    -- Years are text, not date or integer. A credential is stated as "2019", occasionally as a term
    -- or a range the holder writes themselves, and a date column would force a day the profile never
    -- asks for and never renders -- a fabricated precision the reader would trust.
    start_year text NOT NULL,
    -- The month beside each year (Decision #695, as a role's in #692): "Sep 2018 – Jun 2021". Its
    -- own optional column, so a year-only entry (every seeded row, and any written before months)
    -- stays exactly as written. NULL = the year alone; the CHECKs keep each month 1–12 and forbid an
    -- end month with no end year.
    start_month smallint,
    -- NULL = still studying; the entry renders with no end rather than a placeholder.
    end_year text,
    end_month smallint,
    logo_file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    -- Author-controlled ordering. Sorting by start_year alone cannot separate two credentials that
    -- began in the same year, and the list is a narrative the owner arranges, not a chronology.
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT education_entries_pkey PRIMARY KEY (id),
    CONSTRAINT education_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT education_entries_start_month_check CHECK (start_month IS NULL OR start_month BETWEEN 1 AND 12),
    CONSTRAINT education_entries_end_month_check CHECK (end_month IS NULL OR end_month BETWEEN 1 AND 12),
    CONSTRAINT education_entries_end_month_year_check CHECK (end_month IS NULL OR end_year IS NOT NULL)
);

CREATE TABLE org.experience_entries (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    -- The employer as the owner wrote it -- the one source of the name a visitor reads. Most past
    -- employers are not Projective entities, so the text is never derived from a link.
    org_name text NOT NULL,
    -- What `org_name` matched (Decision #694): a directory employer OR a public Projective business,
    -- never both. A match lends its logo and is never a verification of the role. The save keeps it
    -- only while `org_name` equals the matched row's name, so a link and the text cannot disagree --
    -- the reason this column was once left out -- and an employer typed by hand has neither.
    organization_id uuid REFERENCES org.directory_organizations (id) ON DELETE SET NULL,
    business_id uuid REFERENCES org.business_profiles (id) ON DELETE SET NULL,
    role text NOT NULL,
    start_year text NOT NULL,
    -- A role, unlike a credential, is read by the month ("Mar 2019 – Present"): a tenure of eight
    -- months and one of twenty look alike as "2019 – 2020". The month is its own optional column
    -- beside the text year rather than a date, so a year-only role (every seeded row, and any owner
    -- who states only the year) stays exactly as written and nothing invents a day. NULL = the year
    -- alone. The CHECKs below keep each month 1–12 and forbid an end month with no end year.
    start_month smallint,
    end_year text,
    end_month smallint,
    -- Renders "Present". Kept as an explicit flag rather than inferred from end_year IS NULL because
    -- a role can be ongoing while the owner still records an end year for a fixed-term contract; the
    -- CHECK below makes the one incoherent combination -- current AND ended -- unrepresentable.
    is_current boolean NOT NULL DEFAULT false,
    -- NOT NULL DEFAULT '' rather than nullable: the card always renders this line, so an unwritten
    -- summary is the empty string and no consumer has to branch on a null.
    summary text NOT NULL DEFAULT '',
    logo_file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT experience_entries_pkey PRIMARY KEY (id),
    CONSTRAINT experience_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT experience_entries_current_check CHECK (NOT is_current OR end_year IS NULL),
    CONSTRAINT experience_entries_start_month_check CHECK (start_month IS NULL OR start_month BETWEEN 1 AND 12),
    CONSTRAINT experience_entries_end_month_check CHECK (end_month IS NULL OR end_month BETWEEN 1 AND 12),
    CONSTRAINT experience_entries_end_month_year_check CHECK (end_month IS NULL OR end_year IS NOT NULL),
    CONSTRAINT experience_entries_one_match_check CHECK (organization_id IS NULL OR business_id IS NULL)
);

CREATE TABLE org.user_languages (
    user_id uuid NOT NULL,
    -- Short language code (EN, FR) -- the compact chip label. The full display name is derived from
    -- the code by the application, so it is deliberately NOT stored: two spellings of "French" that
    -- disagree is a worse failure than a lookup.
    code text NOT NULL,
    -- The proficiency ramp, which is the whole reason this table exists: org.users_public.languages
    -- is a text[] of codes and an array cannot pair a code with a level. The array is left in place
    -- because the search weighting engine and the profile views already read it as a match set.
    -- A CHECK rather than an enum: no language-level type exists yet and creating one belongs to the
    -- enums file, which this migration does not own.
    level text NOT NULL,
    CONSTRAINT user_languages_pkey PRIMARY KEY (user_id, code),
    CONSTRAINT user_languages_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT user_languages_level_check CHECK (
        level IN ('native', 'fluent', 'professional', 'conversational', 'basic')
    )
);

CREATE TABLE org.profile_follows (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    follower_user_id uuid NOT NULL,
    -- Polymorphic by entity kind, so no FK is possible on the target -- the same reason
    -- org.user_bookmarks carries a bare entity_id. Note the vocabulary is 'user', NOT the profile
    -- kinds 'client'/'freelancer': an individual is ONE row in org.users_public whichever way their
    -- profile renders, and a per-kind discriminator would let the same person be followed twice and
    -- counted twice. This is not org.user_bookmarks: a bookmark is a private saved item whose enum
    -- cannot express a client or an enterprise, whereas a follow is a public, counted edge.
    target_entity_type text NOT NULL,
    target_entity_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT profile_follows_pkey PRIMARY KEY (id),
    CONSTRAINT profile_follows_follower_fkey FOREIGN KEY (follower_user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT profile_follows_target_type_check CHECK (
        target_entity_type IN ('user', 'team', 'business', 'enterprise')
    ),
    -- A user id can never collide with a team/business/enterprise id, so this only ever blocks the
    -- one bad state it is aimed at: following yourself, which would inflate your own follower count.
    CONSTRAINT profile_follows_no_self_follow_check CHECK (target_entity_id <> follower_user_id),
    -- Following is idempotent: the control is a toggle, so a repeat press must not add an edge.
    CONSTRAINT profile_follows_unique UNIQUE (
        follower_user_id,
        target_entity_type,
        target_entity_id
    )
);

-- One person's block on another (Decision #749, PJ-78). A block works both ways whoever made it:
-- org.is_blocked asks for a live row in either direction, and every door it guards refuses through
-- org.fn_refuse_if_blocked (00001043). Written only by org.block_person / org.unblock_person: no
-- client write policy (00002010) and no client write grant (00002520); the blocker alone reads their
-- own rows, so nobody can find out who blocked them. Lifting a block stamps `lifted_at` rather than
-- deleting the row (nothing is erased), and a later block is a new row, so one pair keeps its history;
-- the partial unique index (00004001) allows one LIVE block per (blocker, blocked). Erasing either
-- person removes their rows (org.fn_erase_account_data, 00001060).
CREATE TABLE org.person_blocks (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    blocker_user_id uuid NOT NULL,
    blocked_user_id uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- When the blocker unblocked; NULL while the block stands.
    lifted_at timestamptz,
    CONSTRAINT person_blocks_pkey PRIMARY KEY (id),
    CONSTRAINT person_blocks_blocker_fkey FOREIGN KEY (blocker_user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT person_blocks_blocked_fkey FOREIGN KEY (blocked_user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT person_blocks_not_self_check CHECK (blocker_user_id <> blocked_user_id),
    CONSTRAINT person_blocks_lifted_check CHECK (lifted_at IS NULL OR lifted_at >= created_at)
);

-- A professional certification on an individual's Experience section. `verified` is a PLATFORM
-- claim — the credential was checked against its issuer — and is the only reason the row may carry
-- the trust crest. It is never client-writable: org.save_profile preserves it on an unchanged row
-- and CLEARS it the moment the name or issuer is edited, because a verification describes the
-- credential that was checked, not whatever the row says now.
CREATE TABLE org.certifications (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    name text NOT NULL,
    issuer text NOT NULL,
    -- What `issuer` and `name` matched (Decision #694): a directory issuer, and a certification it
    -- awards. Each is kept only while its text equals the matched row's name (and the certification
    -- belongs to the matched issuer); a match lends a logo and is NOT `verified` below.
    issuer_id uuid REFERENCES org.directory_cert_issuers (id) ON DELETE SET NULL,
    catalog_id uuid REFERENCES org.certification_catalog (id) ON DELETE SET NULL,
    -- Text for the same reason education/experience years are text: a credential is stated as a
    -- year, and a date column would invent a day the profile never renders.
    issued_year text NOT NULL,
    -- The month beside each year (Decision #695): "Mar 2022 – Mar 2025". NULL = the year alone; the
    -- CHECKs keep each month 1–12 and forbid an expiry month with no expiry year.
    issued_month smallint,
    expires_year text,
    expires_month smallint,
    -- The issuer's public verification page, when one exists. https-only: it renders as a link on a
    -- public profile, and a `javascript:` or plaintext URL there is a trap for every visitor.
    credential_url text,
    -- The identifier the issuer printed on the certificate, shown beside the credential link.
    credential_id text,
    -- The owner's own copy of the certificate (a PDF or a picture in their private library), uploaded
    -- as proof (Decision #694 (D)). Never read by a visitor: a certificate often carries a legal name,
    -- a date of birth and a candidate number, so only the owner -- and a future platform check -- sees
    -- it. The save accepts only a file the owner holds.
    proof_file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    verified boolean NOT NULL DEFAULT false,
    verified_at timestamptz,
    logo_file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    sort_order integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT certifications_pkey PRIMARY KEY (id),
    CONSTRAINT certifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE CASCADE,
    CONSTRAINT certifications_verified_at_check CHECK (NOT verified OR verified_at IS NOT NULL),
    CONSTRAINT certifications_url_check CHECK (
        credential_url IS NULL OR credential_url ~* '^https://[^\s]+$'
    ),
    CONSTRAINT certifications_credential_id_check CHECK (
        credential_id IS NULL OR char_length(credential_id) BETWEEN 1 AND 120
    ),
    CONSTRAINT certifications_issued_month_check CHECK (issued_month IS NULL OR issued_month BETWEEN 1 AND 12),
    CONSTRAINT certifications_expires_month_check CHECK (expires_month IS NULL OR expires_month BETWEEN 1 AND 12),
    CONSTRAINT certifications_expires_month_year_check CHECK (expires_month IS NULL OR expires_year IS NOT NULL)
);
-- #endregion

-- #region Profile presentation — the showcase grid and the owner's privacy switches
-- The polymorphic owner vocabulary below ('user' · 'team' · 'business' · 'enterprise') is the
-- org.profile_follows one, for the same reason: an individual is ONE row in org.users_public however
-- their profile renders, and a per-kind discriminator would let one person own two showcases. There
-- is no FK on (owner_type, owner_id) — a polymorphic target cannot carry one — so every WRITE goes
-- through a definer RPC (org.save_showcase / org.save_profile) that checks the owner exists and that
-- the caller manages it. Neither table has a client write policy.

-- One row per filled showcase slot. Six slots, and slot 1 is special: it is the PRIMARY still — the
-- thumbnail every explore card, search result and public listing of this profile leads with — so it
-- must be an image (a card cannot lead with a video). That rule needs the file's MIME type, which a
-- CHECK cannot read, so org.save_showcase enforces it.
--
-- `file_id` points at a SHOWCASE RENDITION (files.items.purpose = 'showcase'), never at the
-- library asset it was cut from: the rendition is the public, cropped copy with its WebP tiers, and
-- the library original stays private. ON DELETE CASCADE because a slot with no media is not a slot.
CREATE TABLE org.profile_showcase_items (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    owner_type text NOT NULL,
    owner_id uuid NOT NULL,
    position smallint NOT NULL,
    file_id uuid NOT NULL REFERENCES files.items (id) ON DELETE CASCADE,
    -- The slide's alternative text. NOT NULL DEFAULT '' so the reader never branches on a null;
    -- the read falls back to "{name} — work" for an empty string rather than rendering alt="".
    alt text NOT NULL DEFAULT '',
    created_by uuid NOT NULL REFERENCES auth.users (id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT profile_showcase_items_pkey PRIMARY KEY (id),
    CONSTRAINT profile_showcase_items_owner_type_check CHECK (
        owner_type IN ('user', 'team', 'business', 'enterprise')
    ),
    CONSTRAINT profile_showcase_items_position_check CHECK (position BETWEEN 1 AND 6),
    CONSTRAINT profile_showcase_items_alt_check CHECK (char_length(alt) <= 200),
    CONSTRAINT profile_showcase_items_slot_unique UNIQUE (owner_type, owner_id, position)
);

-- The owner's presentation switches. One row per profile, created on first save; an ABSENT row
-- reads as the column defaults, so a profile nobody has configured behaves exactly like one whose
-- owner accepted every default. Each column is read by exactly one surface, and a switch with no
-- reader is not allowed here (root CLAUDE.md §3 gate 11 — a control that renders must do something).
CREATE TABLE org.profile_settings (
    owner_type text NOT NULL,
    owner_id uuid NOT NULL,
    -- Visitors may open the profile photo full size. OFF by default: a larger copy of someone's face
    -- is theirs to offer, not the platform's to assume.
    allow_avatar_expand boolean NOT NULL DEFAULT false,
    -- The "City, Country" line in the context bar.
    show_location boolean NOT NULL DEFAULT true,
    -- The live local clock beside the availability badge.
    show_local_time boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT profile_settings_pkey PRIMARY KEY (owner_type, owner_id),
    CONSTRAINT profile_settings_owner_type_check CHECK (
        owner_type IN ('user', 'team', 'business', 'enterprise')
    )
);
-- #endregion

CREATE TABLE org.org_invitations (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	inviter_user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
	-- An invitation is addressed EITHER to an email (a stranger) or to an existing platform
	-- identity (the common case, since the invitee usually already has a handle). target_email is
	-- therefore nullable: keeping it NOT NULL would have forced a by-handle invitation to invent
	-- an address it does not know. target_handle is kept alongside target_user_id so the queue can
	-- still render who was invited after the account is gone, and so an invitation may be issued
	-- against a handle before it is resolved. org_invitations_target_identity_check below makes an
	-- invitation addressed to nobody unrepresentable.
	target_email text,
	target_handle text,
	target_user_id uuid REFERENCES auth.users (id) ON DELETE CASCADE,
	team_id uuid REFERENCES org.teams (id) ON DELETE CASCADE,
	business_id uuid REFERENCES org.business_profiles (id) ON DELETE CASCADE,
	-- The role offered, as a real foreign key into the inviting entity's own role table. One column
	-- per kind because a single uuid could not be proven to belong to the entity that offers it (the
	-- old loosely-coupled `role_id` could point at another entity's role).
	team_role_id uuid,
	business_role_id uuid,
	token text NOT NULL UNIQUE,
	-- Free-text message from the sender, shown on the invite-queue row. Nullable because most
	-- invitations carry none, and an empty string would read on the row as an emptied note.
	note text,
	-- pending → accepted | declined (the invitee) | revoked (the inviting side). Expiry is DERIVED
	-- from `expires_at`, never stored as a status, so a lapsed row stays resendable.
	status text NOT NULL DEFAULT 'pending'::text,
	-- When the invitation stops being acceptable. NULL means it does not expire. Lapsed rows are
	-- never deleted -- the queue keeps rendering them so they can be resent.
	expires_at timestamptz,
	responded_at timestamptz,
	revoked_at timestamptz,
	revoked_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
	created_at timestamp with time zone NOT NULL DEFAULT now(),
	CONSTRAINT org_invitations_pkey PRIMARY KEY (id),
	CONSTRAINT org_invitations_team_role_fkey FOREIGN KEY (team_role_id, team_id)
		REFERENCES org.team_roles (id, team_id) ON DELETE RESTRICT,
	CONSTRAINT org_invitations_business_role_fkey FOREIGN KEY (business_role_id, business_id)
		REFERENCES org.business_roles (id, business_id) ON DELETE RESTRICT,
	CONSTRAINT ck_org_invitation_role CHECK (
		(team_id IS NOT NULL) = (team_role_id IS NOT NULL)
		AND (business_id IS NOT NULL) = (business_role_id IS NOT NULL)
	),
	CONSTRAINT ck_org_invitation_status CHECK (status IN ('pending', 'accepted', 'declined', 'revoked')),
	CONSTRAINT ck_org_invitation_lifecycle CHECK (
		(status = 'pending' AND responded_at IS NULL AND revoked_at IS NULL)
		OR (status IN ('accepted', 'declined') AND responded_at IS NOT NULL AND revoked_at IS NULL)
		OR (status = 'revoked' AND revoked_at IS NOT NULL AND responded_at IS NULL)
	),
	CONSTRAINT check_invitation_target CHECK (
		(team_id IS NOT NULL AND business_id IS NULL) OR
		(team_id IS NULL AND business_id IS NOT NULL)
	),
	CONSTRAINT org_invitations_target_identity_check CHECK (
		target_email IS NOT NULL OR target_handle IS NOT NULL OR target_user_id IS NOT NULL
	)
);

-- #region Invite links & join requests (Decision #318)
-- A team's or business's ask-to-join link. Holding it lets a signed-in person ASK to join at the role
-- it names — org.redeem_workspace_invite_link files an org_join_requests row — and nothing more: no
-- seat or capability moves until an invite_members holder approves the request. At most ONE active
-- link per entity (uq_org_invite_links_active, 00004001); a reset revokes it and mints a new token in
-- one transaction. Lifecycle active → revoked (terminal); nothing is deleted. No client policy: every
-- read and write is a definer door (00001020 §12b).
CREATE TABLE org.org_invite_links (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	team_id uuid REFERENCES org.teams (id) ON DELETE CASCADE,
	business_id uuid REFERENCES org.business_profiles (id) ON DELETE CASCADE,
	-- The role a request through this link asks for, as a real FK into the entity's own role table.
	team_role_id uuid,
	business_role_id uuid,
	-- The capability to ask: `w-` + 18 random bytes as unpadded base64url. The prefix keeps it apart
	-- from a stage link's bare 24 characters on the shared /invite/:token landing route.
	token text NOT NULL UNIQUE,
	status text NOT NULL DEFAULT 'active'::text,
	created_by uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
	created_at timestamptz NOT NULL DEFAULT now(),
	revoked_at timestamptz,
	revoked_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
	CONSTRAINT org_invite_links_pkey PRIMARY KEY (id),
	CONSTRAINT org_invite_links_team_role_fkey FOREIGN KEY (team_role_id, team_id)
		REFERENCES org.team_roles (id, team_id) ON DELETE RESTRICT,
	CONSTRAINT org_invite_links_business_role_fkey FOREIGN KEY (business_role_id, business_id)
		REFERENCES org.business_roles (id, business_id) ON DELETE RESTRICT,
	CONSTRAINT ck_org_invite_links_entity CHECK (
		(team_id IS NOT NULL AND business_id IS NULL) OR (team_id IS NULL AND business_id IS NOT NULL)
	),
	CONSTRAINT ck_org_invite_links_role CHECK (
		(team_id IS NOT NULL) = (team_role_id IS NOT NULL)
		AND (business_id IS NOT NULL) = (business_role_id IS NOT NULL)
	),
	CONSTRAINT ck_org_invite_links_status CHECK (status IN ('active', 'revoked')),
	CONSTRAINT ck_org_invite_links_revoked CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
	CONSTRAINT ck_org_invite_links_token CHECK (token ~ '^w-[A-Za-z0-9_-]{24}$')
);

-- A request to join a team or business, filed through its invite link. pending → accepted (an
-- invite_members holder seated them — org.respond_to_join_request) | declined (they turned it down)
-- | withdrawn (the requester took it back). All three are terminal. A pending request holds NO seat
-- and no manager seat: asking is free, and the approval checks both caps. At most one pending
-- request per entity per person (uq_org_join_requests_pending, 00004001).
CREATE TABLE org.org_join_requests (
	id uuid NOT NULL DEFAULT gen_random_uuid(),
	team_id uuid REFERENCES org.teams (id) ON DELETE CASCADE,
	business_id uuid REFERENCES org.business_profiles (id) ON DELETE CASCADE,
	requester_user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
	-- The link the request arrived through. Provenance only; a revoked link leaves its requests standing.
	invite_link_id uuid REFERENCES org.org_invite_links (id) ON DELETE SET NULL,
	-- The role the link offered when they asked — the approval's default, never a promise.
	team_role_id uuid,
	business_role_id uuid,
	-- Their optional note to the admins, plain text.
	message text,
	status text NOT NULL DEFAULT 'pending'::text,
	responded_at timestamptz,
	responded_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT org_join_requests_pkey PRIMARY KEY (id),
	CONSTRAINT org_join_requests_team_role_fkey FOREIGN KEY (team_role_id, team_id)
		REFERENCES org.team_roles (id, team_id) ON DELETE RESTRICT,
	CONSTRAINT org_join_requests_business_role_fkey FOREIGN KEY (business_role_id, business_id)
		REFERENCES org.business_roles (id, business_id) ON DELETE RESTRICT,
	CONSTRAINT ck_org_join_requests_entity CHECK (
		(team_id IS NOT NULL AND business_id IS NULL) OR (team_id IS NULL AND business_id IS NOT NULL)
	),
	CONSTRAINT ck_org_join_requests_role CHECK (
		(team_id IS NOT NULL) = (team_role_id IS NOT NULL)
		AND (business_id IS NOT NULL) = (business_role_id IS NOT NULL)
	),
	CONSTRAINT ck_org_join_requests_message CHECK (message IS NULL OR char_length(message) <= 400),
	CONSTRAINT ck_org_join_requests_status CHECK (status IN ('pending', 'accepted', 'declined', 'withdrawn')),
	CONSTRAINT ck_org_join_requests_lifecycle CHECK (
		(status = 'pending' AND responded_at IS NULL)
		OR (status <> 'pending' AND responded_at IS NOT NULL)
	)
);
-- #endregion

-- #region Enterprises (0314_enterprises.sql) — the client/buyer-only entity
CREATE TABLE org.enterprises (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    owner_user_id uuid NOT NULL,
    legal_name text NOT NULL,
    trading_name text,
    handle text NOT NULL UNIQUE,
    registration_number text, -- CRN / EIN / VAT / Tax ID
    corporate_email text NOT NULL,
    corporate_phone text,
    website text, -- corporate website / domain
    address_line_1 text,
    address_city text,
    address_postcode text,
    address_country text,
    employee_scale org.employee_scale,
    primary_industry text, -- industry slug from the onboarding set
    industry_other text, -- free-text sector when primary_industry = 'other'
    departments text[] NOT NULL DEFAULT '{}'::text[],
    purpose text[] NOT NULL DEFAULT '{}'::text[],
    status org.enterprise_status NOT NULL DEFAULT 'draft',
    verification_level org.enterprise_verification_level NOT NULL DEFAULT 'unverified',
    logo_file_id uuid REFERENCES files.items (id) ON DELETE SET NULL,
    billing_email text,
    -- Its registered country's currency, set by public.create_enterprise (ruling M5 (b)); no default.
    default_currency text NOT NULL CHECK (default_currency ~ '^[A-Z]{3}$'),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT enterprises_pkey PRIMARY KEY (id),
    CONSTRAINT enterprises_owner_fkey FOREIGN KEY (owner_user_id) REFERENCES auth.users (id),
    -- Mirror the @projective/types refinement: 'other' requires a free-text specifier.
    CONSTRAINT enterprises_industry_other_ck CHECK (
        primary_industry IS DISTINCT FROM 'other'
        OR (
            industry_other IS NOT NULL
            AND btrim(industry_other) <> ''
        )
    )
);

CREATE TABLE org.enterprise_members (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    enterprise_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role org.enterprise_role NOT NULL DEFAULT 'member',
    status text NOT NULL DEFAULT 'active',
    -- Which departments this member sits in. An array rather than a child table because a member
    -- belongs to a handful of departments at most and every read wants all of them at once; and
    -- because the department CATALOGUE is itself org.enterprises.departments text[], so a child
    -- table would give the assignment a stronger shape than the thing it points at. Multi-valued by
    -- product rule: a member in N departments renders under EACH of them in the grouped Members view
    -- and carries a multi-department badge, and DepartmentEntry.memberCount counts them in each.
    -- Values are names drawn from that parent array; PostgreSQL cannot FK an array element, so
    -- referential agreement is the application's job.
    departments text[] NOT NULL DEFAULT '{}'::text[],
    invited_by uuid,
    joined_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT enterprise_members_pkey PRIMARY KEY (id),
    CONSTRAINT enterprise_members_org_fkey FOREIGN KEY (enterprise_id) REFERENCES org.enterprises (id) ON DELETE CASCADE,
    -- RESTRICT, not CASCADE (IW-M10; Decision #410 (c)): deleting a GoTrue identity that holds a seat is
    -- refused rather than silently erasing the seat. A seat ends as `left`, never by a delete.
    CONSTRAINT enterprise_members_user_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id) ON DELETE RESTRICT,
    CONSTRAINT enterprise_members_inviter_fkey FOREIGN KEY (invited_by) REFERENCES auth.users (id) ON DELETE SET NULL,
    CONSTRAINT enterprise_members_unique UNIQUE (enterprise_id, user_id),
    -- The seat vocabulary team_members and business_members use (IW-M10): a seat is `active` or, once
    -- its holder departs, `left`. Every reader matches `status = 'active'`, so a free-text value was a
    -- seat that silently counted for nothing.
    CONSTRAINT ck_enterprise_member_status CHECK (status IN ('active', 'left'))
);
-- #endregion

-- #region Legal acceptance (Decision #446)
-- The versions of the documents a person accepts: the three sign-up records, and the two a first commit
-- asks for (LG3: the IP Transfer Deed at a paid claim, the Escrow Terms at a funding). Reference data
-- seeded in 00005050 and mirrored by LEGAL_VERSIONS in @projective/types/legal (a unit test holds them
-- equal). A material sign-up version asks everyone who accepted an older one to accept again
-- (org.fn_needs_reacceptance); any other relies on the Terms' continued-use clause. A commit document
-- is asked for again at every new version.
CREATE TABLE org.legal_document_versions (
    slug text NOT NULL,
    version text NOT NULL,
    effective_date date NOT NULL,
    material boolean NOT NULL DEFAULT false,
    CONSTRAINT legal_document_versions_pkey PRIMARY KEY (slug, version),
    CONSTRAINT legal_document_versions_slug_check CHECK (slug IN ('terms', 'acceptable-use', 'privacy', 'ip-transfer-deed', 'escrow-terms')),
    CONSTRAINT legal_document_versions_version_check CHECK (version ~ '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$')
);

-- Which version of each document a person accepted (Terms, Acceptable Use, the IP Transfer Deed, the
-- Escrow Terms) or was shown (Privacy), on which surface, and for an enterprise owner the enterprise they
-- accepted for. Written only inside the door that creates the profile, by public.accept_current_terms,
-- or by org.fn_require_legal_acceptance inside a claim or funding door (LG3); append-only
-- (org.trg_legal_acceptances_append_only). Contract evidence, retained for the life of the account
-- plus 6 years (finance-model.md §17), so a person's row is never cascaded away. No IP address and
-- no user agent (data minimisation).
CREATE TABLE org.legal_acceptances (
    id uuid NOT NULL DEFAULT gen_random_uuid (),
    user_id uuid NOT NULL,
    document_slug text NOT NULL,
    version text NOT NULL,
    kind org.legal_acceptance_kind NOT NULL,
    surface org.legal_acceptance_surface NOT NULL,
    enterprise_id uuid,
    accepted_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT legal_acceptances_pkey PRIMARY KEY (id),
    CONSTRAINT legal_acceptances_user_id_fkey FOREIGN KEY (user_id) REFERENCES org.users_public (user_id) ON DELETE RESTRICT,
    CONSTRAINT legal_acceptances_version_fkey FOREIGN KEY (document_slug, version) REFERENCES org.legal_document_versions (slug, version) ON DELETE RESTRICT,
    CONSTRAINT legal_acceptances_enterprise_id_fkey FOREIGN KEY (enterprise_id) REFERENCES org.enterprises (id) ON DELETE RESTRICT,
    CONSTRAINT legal_acceptances_kind_check CHECK ((document_slug = 'privacy') = (kind = 'shown')),
    CONSTRAINT legal_acceptances_enterprise_check CHECK ((surface = 'join_enterprise') = (enterprise_id IS NOT NULL))
);
-- #endregion

-- #region Earned Standing ladder (20260724111000_standing_reputation.sql)
CREATE TABLE org.standing_levels (
    level smallint PRIMARY KEY CHECK (level BETWEEN 1 AND 5),
    code text NOT NULL UNIQUE,
    label text NOT NULL,
    min_score numeric(5, 2) NOT NULL CHECK (min_score BETWEEN 0 AND 100),
    -- Volume floor: a flawless single engagement must not vault a subject to the top of the ladder.
    min_completed_stages integer NOT NULL DEFAULT 0 CHECK (min_completed_stages >= 0),
    -- Earned footprint: the published-listing allowance a FREE subject enjoys at this rung.
    listing_base integer NOT NULL DEFAULT 10 CHECK (listing_base >= 0),
    -- Earned distribution: extra weekly proposals on top of the plan's base allowance.
    proposal_bonus integer NOT NULL DEFAULT 0 CHECK (proposal_bonus >= 0),
    -- Discovery ranking multiplier in basis points (10000 = 1.0x). Feeds the search weighting engine.
    discovery_weight_bp integer NOT NULL DEFAULT 10000 CHECK (discovery_weight_bp >= 0),
    -- Days a stage the client themself approved clears in before it can be withdrawn (Model 1B-A,
    -- Decision #764; finance-model.md §7). Read only for a client's own Approve, capped at
    -- `pending_release_days`; every automatic release keeps the platform window
    -- (finance.fn_clearing_days).
    clearing_days smallint NOT NULL DEFAULT 7 CHECK (clearing_days BETWEEN 0 AND 60),
    -- Promoted placements the rung earns each calendar quarter, labelled Promoted like any other and
    -- never moving an organic result (marketplace.promote_listing, finance-model.md §16.10).
    earned_placements smallint NOT NULL DEFAULT 0 CHECK (earned_placements BETWEEN 0 AND 50),
    description text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE org.entity_standing (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    subject_type org.standing_subject NOT NULL,
    subject_id uuid NOT NULL,
    level smallint NOT NULL DEFAULT 1 REFERENCES org.standing_levels (level),
    score numeric(5, 2) NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100),
    -- Inputs (all 0..1 rates unless noted)
    stages_completed integer NOT NULL DEFAULT 0 CHECK (stages_completed >= 0),
    -- Delivered ÷ (delivered + dropped + lapsed claims), older work counting for less
    -- (org.fn_recency_weight, Decision #767).
    completion_rate numeric(5, 4) NOT NULL DEFAULT 0 CHECK (completion_rate BETWEEN 0 AND 1),
    -- The plain share sent by the end of the due day: what a profile shows.
    on_time_rate numeric(5, 4) NOT NULL DEFAULT 0 CHECK (on_time_rate BETWEEN 0 AND 1),
    -- The same deliveries graded by how late each was (org.fn_lateness_credit), older ones counting for
    -- less (org.fn_recency_weight, Decision #767): what the Reliability Index scores. 1 when none was late.
    on_time_score numeric(5, 4) NOT NULL DEFAULT 0 CHECK (on_time_score BETWEEN 0 AND 1),
    -- Dual-track reviews (PRODUCT_SPEC.md §Reciprocal Reviews): what clients say, and what peers say.
    client_rating_avg numeric(3, 2) NOT NULL DEFAULT 0 CHECK (client_rating_avg BETWEEN 0 AND 5),
    peer_rating_avg numeric(3, 2) NOT NULL DEFAULT 0 CHECK (peer_rating_avg BETWEEN 0 AND 5),
    dispute_rate numeric(5, 4) NOT NULL DEFAULT 0 CHECK (dispute_rate BETWEEN 0 AND 1),
    tenure_days integer NOT NULL DEFAULT 0 CHECK (tenure_days >= 0),
    -- Active penalty severity subtracted at recompute (security.penalties aggregate).
    penalty_severity numeric(6, 2) NOT NULL DEFAULT 0,
    -- The efficiency terms of the Reliability Index (Decision #338, ruling P4; #597 (B), (C)), written by
    -- org.fn_refresh_delivery_inputs from the subject's delivery record. `delivery_samples` counts the
    -- stages of tickets they delivered (Decision #767): below the minimum history
    -- (`standing_min_delivery_history`, 5) every efficiency term, deadline adherence included, reads the
    -- platform median instead of the subject's own figure. `on_time_samples` is the deliveries that had a
    -- deadline plus the work overdue now, the on-time figures' denominator (a delivery with no deadline
    -- counts neither way). The two new measures are NULL until a delivery
    -- carries their evidence: an estimate given at claim, or work delivered both alone and alongside
    -- another project.
    delivery_samples integer NOT NULL DEFAULT 0 CHECK (delivery_samples >= 0),
    on_time_samples integer NOT NULL DEFAULT 0 CHECK (on_time_samples >= 0),
    estimate_accuracy numeric(5, 4) CHECK (estimate_accuracy BETWEEN 0 AND 1),
    load_resilience numeric(5, 4) CHECK (load_resilience BETWEEN 0 AND 1),
    -- What search predicts a delivery date from (Decision #769), written by
    -- org.fn_refresh_delivery_inputs and never a limit on how much work anyone takes. `busy_until` is when
    -- the work they hold and have not sent should be finished, at their own pace; NULL with nothing in
    -- hand. It is an instant, not a number of days, so it stays right while the work goes to plan.
    -- `delivery_pace` is the promised days they deliver in one day of work: above 1 for somebody who
    -- carries jobs side by side on time. `delivery_ratio` is how long a job takes them beside what they
    -- promised. Pace and ratio stay 1 until the minimum history (`standing_min_delivery_history`) of dated
    -- deliveries exists.
    busy_until timestamptz,
    delivery_pace numeric(6, 3) NOT NULL DEFAULT 1 CHECK (delivery_pace > 0),
    delivery_ratio numeric(6, 3) NOT NULL DEFAULT 1 CHECK (delivery_ratio > 0),
    -- The efficiency composite search ranks on (`reliability_efficiency`, COMMS SR4, Decision #587): the
    -- three efficiency terms (on-time, estimate accuracy, load resilience), each at its own figure or at
    -- the baseline, weighted by their Standing dials. Written by org.fn_recompute_standing; 0.5, the
    -- empty platform's baseline, until the subject's first recompute.
    reliability_efficiency numeric(5, 4) NOT NULL DEFAULT 0.5 CHECK (reliability_efficiency BETWEEN 0 AND 1),
    -- When org.fn_refresh_delivery_inputs last read the subject's delivery record; NULL until it has.
    delivery_refreshed_at timestamptz,
    -- Per-component contribution, for the "why am I this rung" profile surface.
    components jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- The earned trust signals (org.fn_refresh_active_adornments): at most one slug per dimension, the
    -- highest tier the record qualifies for. Ranking and the public cap of three are applied by the
    -- profile read (`rankAdornments`, @projective/types/org), not stored.
    active_adornments text[] NOT NULL DEFAULT '{}'::text[],
    -- The strongest verification authority behind a PERSON (org.fn_verification_stamp), kept in step by
    -- trg_freelancer_profiles_verification_stamp. `corporate_verified` belongs to a business profile,
    -- which has no Standing row: org.get_profile_view derives it there from the business's own KYB.
    verification_stamp text NOT NULL DEFAULT 'none',
    level_changed_at timestamptz,
    computed_at timestamptz NOT NULL DEFAULT now(),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_entity_standing UNIQUE (subject_type, subject_id),
    CONSTRAINT ck_entity_standing_verification_stamp CHECK (
        verification_stamp IN ('none', 'id_verified', 'vault_verified', 'corporate_verified')
    ),
    CONSTRAINT ck_entity_standing_active_adornments CHECK (
        active_adornments <@ ARRAY[
            'quick_replies', 'fast_replies', 'instant_dispatch',
            'on_schedule', 'rapid_turnaround', 'same_day_delivery',
            'first_pass_approved', 'dispute_free', 'flawless_execution',
            'repeat_favorite', 'high_retention', 'retained_partner',
            'rated_4_8', 'top_reviews', '100_percent_recommended',
            'create_specialist', 'squad_verified', 'architect_tier'
        ]::text[]
    )
);

CREATE TABLE org.standing_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    subject_type org.standing_subject NOT NULL,
    subject_id uuid NOT NULL,
    event_type text NOT NULL CHECK (event_type IN ('recomputed', 'promoted', 'demoted', 'penalty_applied', 'manual_review')),
    from_level smallint,
    to_level smallint,
    score numeric(5, 2),
    components jsonb NOT NULL DEFAULT '{}'::jsonb,
    note text,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- The subjects whose delivery record changed since their Standing was last refreshed (Decision #609).
-- A ticket's settlement only marks its payee and its team here, so no money door runs Standing math
-- (Decision #489, narrowing #58 (e)); the org-refresh-standing job drains it every 15 minutes through
-- org.fn_refresh_marked_standing. Append-only and never unique, so a mark never waits on a sweep: the
-- sweep deletes exactly the rows it read. Definer-only.
CREATE TABLE org.standing_refresh_queue (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    subject_type org.standing_subject NOT NULL,
    subject_id uuid NOT NULL,
    marked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE org.create_mastery (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    subject_type org.standing_subject NOT NULL,
    subject_id uuid NOT NULL,
    category org.create_category NOT NULL,
    stages_completed integer NOT NULL DEFAULT 0 CHECK (stages_completed >= 0),
    -- Tickets delivered on those stages: what the share and the level are read from, so a stage that
    -- carried twenty tickets counts for more than one that carried a single one (Decision #769).
    tickets_delivered integer NOT NULL DEFAULT 0 CHECK (tickets_delivered >= 0),
    on_time_rate numeric(5, 4) NOT NULL DEFAULT 0 CHECK (on_time_rate BETWEEN 0 AND 1),
    share_bp integer NOT NULL DEFAULT 0 CHECK (share_bp BETWEEN 0 AND 10000),
    mastery_level smallint NOT NULL DEFAULT 0 CHECK (mastery_level BETWEEN 0 AND 5),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_create_mastery UNIQUE (subject_type, subject_id, category)
);

CREATE TABLE org.achievements (
    code text PRIMARY KEY,
    label text NOT NULL,
    description text NOT NULL,
    tier org.achievement_tier NOT NULL DEFAULT 'milestone',
    category org.create_category,                  -- NULL = not CREATE-specific
    -- Client-visible on the public profile? A reward a client would not respect must not be shown.
    is_public boolean NOT NULL DEFAULT true,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE org.entity_achievements (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    subject_type org.standing_subject NOT NULL,
    subject_id uuid NOT NULL,
    achievement_code text NOT NULL REFERENCES org.achievements (code) ON DELETE CASCADE,
    awarded_at timestamptz NOT NULL DEFAULT now(),
    source_ref uuid,                               -- the escrow / review / stage that triggered it
    CONSTRAINT uq_entity_achievement UNIQUE (subject_type, subject_id, achievement_code)
);

CREATE TABLE org.quality_streaks (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid (),
    subject_type org.standing_subject NOT NULL,
    subject_id uuid NOT NULL,
    kind org.streak_kind NOT NULL,
    current_count integer NOT NULL DEFAULT 0 CHECK (current_count >= 0),
    best_count integer NOT NULL DEFAULT 0 CHECK (best_count >= 0),
    last_event_at timestamptz,
    broken_at timestamptz,
    CONSTRAINT uq_quality_streak UNIQUE (subject_type, subject_id, kind)
);
-- #endregion
