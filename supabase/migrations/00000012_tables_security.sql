-- =============================================================================================
-- 00000012_tables_security.sql — security schema tables (Category 0). Source: 0004_security_tables.sql.
-- Folded ALTER:
--   * security.session_context += active_enterprise_id (FK org.enterprises) (20260715120000)
-- =============================================================================================

CREATE TABLE security.feature_flags (
  key text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT feature_flags_pkey PRIMARY KEY (key)
);

CREATE TABLE security.audit_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  action text NOT NULL,
  entity_table text NOT NULL,
  entity_id uuid NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip inet,
  user_agent text,
  request_id uuid,
  actor_profile_id uuid,
  actor_team_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT audit_logs_pkey PRIMARY KEY (id),
  CONSTRAINT audit_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id)
);

-- IW-M6's two dead tables, a refresh-token store and a Turnstile log, are dropped (Decision #336, ruling
-- Q0.2 (b); IDENTITY HK1): nothing ever read or wrote them. GoTrue keeps its own refresh tokens, and
-- Turnstile is verified with no stored row (Decision #447); a store it adopts later lands with its code.

CREATE TABLE security.session_context (
    user_id uuid NOT NULL,
    active_profile_type public.profile_type,
    active_profile_id uuid,
    active_team_id uuid,
    updated_at timestamp
    with
        time zone NOT NULL DEFAULT now(),
        -- Folded (20260715120000): the active enterprise (buyer-only) context slot.
        active_enterprise_id uuid REFERENCES org.enterprises (id) ON DELETE SET NULL,
        CONSTRAINT session_context_pkey PRIMARY KEY (user_id),
        -- One acting context at a time: personal (every slot NULL), a profile, a team or an
        -- enterprise. A profile slot is the (type, id) pair, set or cleared together.
        CONSTRAINT ck_session_context_one_slot CHECK (
            num_nonnulls (active_profile_id, active_team_id, active_enterprise_id) <= 1
            AND (active_profile_type IS NULL) = (active_profile_id IS NULL)
        ),
        CONSTRAINT session_context_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users (id),
        CONSTRAINT session_context_user_id_fkey1 FOREIGN KEY (user_id) REFERENCES org.users_public (user_id)
);

CREATE TABLE security.platform_params (
    key text PRIMARY KEY,
    value jsonb NOT NULL DEFAULT '{}'::jsonb,
    description text,
    updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE TABLE security.penalties (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_type text NOT NULL CHECK (subject_type IN ('freelancer', 'business', 'user', 'team')),
    subject_id uuid NOT NULL,
    penalty_type text NOT NULL CHECK (penalty_type IN ('discovery_rank', 'trust_score', 'monetary_fee', 'suspension')),
    -- What earned it. `content_report` and `pii_violation` (the two leakage reasons) are written only by
    -- security.fn_issue_content_penalty, and their source_id is the actioned ops.reports row (T&S R4).
    source_type text NOT NULL CHECK (source_type IN ('workload_report', 'dispute', 'no_show', 'pii_violation', 'manual', 'content_report')),
    source_id uuid,
    severity numeric(6,2) NOT NULL DEFAULT 0,
    amount_cents bigint,
    currency text CHECK (currency ~ '^[A-Z]{3}$'),
    reason text,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'reversed')),
    issued_by uuid REFERENCES auth.users (id),
    issued_at timestamp with time zone NOT NULL DEFAULT now(),
    expires_at timestamp with time zone,
    reversed_at timestamp with time zone
);

-- #region [erasure_hold] The legal-hold vault and the erasure tombstone (IDENTITY ERA4, Decision #631)
-- Decision #336, ruling I1 (a): an erasure keeps one minimal, encrypted identity record per person who
-- has retained money or KYC records, linked to those rows, readable by the service role only, and
-- purged once every retention class it serves has run out. The identity set itself (legal name, date
-- of birth, country, the Stripe and KYC references) is a Supabase Vault secret, encrypted at rest; this
-- row holds only its id, the jurisdiction and the dates the classes run from, never a computed purge
-- date, so a changed dial applies at the next purge (security.fn_legal_hold_due_at). One hold per
-- person; the FK is RESTRICT, since the banned tombstone identity stays.
CREATE TABLE security.legal_hold_identities (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    subject_id uuid NOT NULL,
    vault_secret_id uuid NOT NULL,
    -- ISO 3166-1 alpha-2, the key every retention dial's by_country override is read with; NULL reads
    -- the defaults.
    jurisdiction char(2),
    -- When the relationship ended: the erasure. The legal-hold, tax-reporting classes run from it.
    relationship_ended_at timestamptz NOT NULL,
    -- The end of the financial year of the person's last ledger row (a calendar year, ⚖️); NULL when
    -- they have none. The ledger class runs from it.
    ledger_year_ended_at timestamptz,
    -- When the last dispute over their money closed; NULL when there was none. The dispute class.
    dispute_closed_at timestamptz,
    -- They sold on the platform, so the seller tax-reporting class (DAC7) applies.
    is_seller boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT legal_hold_identities_pkey PRIMARY KEY (id),
    CONSTRAINT legal_hold_identities_subject_key UNIQUE (subject_id),
    CONSTRAINT legal_hold_identities_subject_fkey FOREIGN KEY (subject_id) REFERENCES auth.users (id) ON DELETE RESTRICT,
    CONSTRAINT ck_legal_hold_jurisdiction CHECK (jurisdiction IS NULL OR jurisdiction ~ '^[A-Z]{2}$')
);

-- The erasure tombstone (ruling I1, ⚖️): one row per completed erasure, the subject's id, its scope and
-- when it ran, and nothing else, so it holds no personal data. A PITR restore rolls this table back with
-- every other, so the runbook exports it before a restore and the erasure sweep copies each row to an
-- external write-only bucket (Decision #610 (B)); security.replay_erasures re-applies the rows after a
-- restore. No FK: the log must outlive anything it names.
CREATE TABLE security.erasure_log (
    subject_id uuid NOT NULL,
    scope text NOT NULL,
    erased_at timestamptz NOT NULL,
    CONSTRAINT erasure_log_pkey PRIMARY KEY (subject_id, scope, erased_at),
    CONSTRAINT ck_erasure_log_scope CHECK (scope IN ('freelancer_profile', 'account'))
);

-- Which tombstones the external bucket has confirmed (#610 flag (a)): a confirmation beside the log, so
-- the log itself keeps its three columns. The sweep re-sends every tombstone with no row here.
CREATE TABLE security.erasure_log_exports (
    subject_id uuid NOT NULL,
    scope text NOT NULL,
    erased_at timestamptz NOT NULL,
    exported_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT erasure_log_exports_pkey PRIMARY KEY (subject_id, scope, erased_at),
    CONSTRAINT erasure_log_exports_log_fkey FOREIGN KEY (subject_id, scope, erased_at)
        REFERENCES security.erasure_log (subject_id, scope, erased_at) ON DELETE RESTRICT
);
-- #endregion
