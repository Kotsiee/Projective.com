-- Seed: security.platform_params + security.feature_flags (config/reference)
-- Consolidated from 0004, 0310, 20260723090000/092000/093000/094000,
-- 20260724094000, 20260724104000, 20260724111000, 20260724113000.
-- All INSERT ... ON CONFLICT DO NOTHING with disjoint keys.

-- from 0004
INSERT INTO security.platform_params (key, value, description) VALUES
    ('claim_ttl_minutes', '1440'::jsonb,
        'Minutes a claimed ticket may sit idle before auto-release to the backlog.'),
    ('prepaid_service_ttl_hours', '120'::jsonb,
        'Hours an unclaimed prepaid escrow on a productised service''s ticket (projects.projects.source_blueprint_id set) stays held before it is refunded to the payer''s wallet (finance.fn_sweep_expired_prepaid_escrows, Decision #428).'),
    ('prepaid_project_ttl_hours', '168'::jsonb,
        'Hours an unclaimed prepaid escrow on a client project''s ticket (no source_blueprint_id) stays held before it is refunded to the payer''s wallet (finance.fn_sweep_expired_prepaid_escrows, Decision #428).'),
    ('session_payout_hours', '24'::jsonb,
        'Negative-consent window (hours) after a session completes before payout auto-releases.'),
    ('seat_hold_minutes', '15'::jsonb,
        'Minutes a reserved cohort seat is held for its buyer while they pay (projects.reserve_seat, Decision #171).'),
    ('waitlist_invite_hold_hours', '48'::jsonb,
        'Hours a cohort waitlist invite holds its seat for the invited buyer; unused by then, the invite expires and the next person in the queue is invited (projects.fn_waitlist_dispatch, Decision #455).'),
    ('rolling_horizon_weeks', '4'::jsonb,
        'Weeks ahead a group session on rolling weekly templates keeps its chains open: every session-1 start within it is an enrolling cohort (projects.fn_open_template_cohorts, SC11).'),
    ('session_join_lead_minutes', '10'::jsonb,
        'Minutes before a sitting starts that its join link opens (projects.session_join_link).'),
    ('session_presence_minutes', '15'::jsonb,
        'The presence window: provider and attendee must join within this many minutes of the start for a sitting to count as successful (PRODUCT_SPEC §Session-Based B).'),
    ('session_cancel_notice_hours', '24'::jsonb,
        'An attendee who cancels a seat less than this many hours before the cohort''s first sitting forfeits it to the provider; earlier is a full refund (PRODUCT_SPEC §Session-Based C). A 1-1 sitting with its own escrow is judged against its own start (Decision #211).'),
    ('session_late_booking_grace_minutes', '60'::jsonb,
        'A sitting (1-1) or a seat (group, judged against its first sitting) booked less than session_cancel_notice_hours before it starts may still be cancelled for a full refund within this many minutes of its hold, while it has not started (projects.fn_escrow_cancel_terms; Decision #343, ruling C2 (b)).'),
    ('set_session_schedule_hours', '72'::jsonb,
        'Hours after a set-session block is paid for that the provider has to agree each remaining sitting''s time with the client before the provisional weekly time stands (projects.fn_book_session_slot, Decision #211). Capped at session_cancel_notice_hours before the provisional start.'),
    ('dispute_response_hours', '48'::jsonb,
        'Hours the respondent has to answer a dispute the attendance audit could not settle before it auto-escalates to an auditor (finance.sweep_disputes; PRODUCT_SPEC §Dispute Resolution 2, Decision #212).'),
    ('dispute_review_hours', '72'::jsonb,
        'The review SLA: hours an operator has to rule on a dispute once it is under review (finance.disputes.review_by). A target, never a ruling — a case past it stays held; the dispute sweep raises an ops alert and tells the operators, at most once a day per case (Decision #212(c)).'),
    ('dispute_dismiss_presence_pct', '80'::jsonb,
        'A no-show claim is dismissed by the attendance audit when the room''s logs show the provider and the claimant each present for at least this percentage of the sitting (PRODUCT_SPEC §Dispute Resolution 3, Decision #212).'),
    ('platform_fee_bp', '1200'::jsonb,
        'The seller''s stage commission in basis points at the first bracket: 12% (Model 1B-A, Decision #764; finance-model.md §1.1). The rate a surface quotes before it knows the client, and the fallback rate for a currency platform_fee_tiers does not list. Stripe processing fees are absorbed by the platform (Decision #531 (A)). An active finance.negotiated_rates row replaces the whole schedule for its payer (finance.fn_fee_terms).'),
    ('platform_fee_tiers',
        '{"GBP": [[100000, 1200], [400000, 1000], [null, 800]], "USD": [[130000, 1200], [520000, 1000], [null, 800]], "EUR": [[120000, 1200], [480000, 1000], [null, 800]], "CHF": [[110000, 1200], [440000, 1000], [null, 800]], "CAD": [[170000, 1200], [680000, 1000], [null, 800]], "AUD": [[190000, 1200], [760000, 1000], [null, 800]], "SGD": [[170000, 1200], [680000, 1000], [null, 800]], "JPY": [[190000, 1200], [760000, 1000], [null, 800]], "INR": [[11000000, 1200], [44000000, 1000], [null, 800]], "ZAR": [[2300000, 1200], [9200000, 1000], [null, 800]], "NGN": [[200000000, 1200], [800000000, 1000], [null, 800]], "AED": [[470000, 1200], [1880000, 1000], [null, 800]]}'::jsonb,
        'The seller''s stage commission per client (Model 1B-A, Decision #764; finance-model.md §1.1): marginal brackets of what this client has already released to this seller in the currency, each [upper bound in minor units, rate in basis points] with null for no bound. 12% to £1,000, 10% to £4,000, 8% above; every other currency is the same bound at the seeded reference rates to two significant figures. INR, NGN and AED are display-only currencies (settlement_currencies) and are listed for completeness. Read by finance.fn_fee_terms; PLATFORM_FEE_TIERS (@projective/types/finance) is pinned to it.'),
    ('min_platform_fee_minor',
        '{"default": 100, "GBP": 100, "USD": 130, "EUR": 120, "CHF": 110, "CAD": 170, "AUD": 190, "SGD": 170, "JPY": 190, "INR": 11000, "ZAR": 2300, "NGN": 200000, "AED": 470}'::jsonb,
        'The smallest commission taken on a released stage share or a product sale, per currency in its minor units: £1, never more than the amount itself (Model 1B-A, Decision #764; finance-model.md §1.1, §1.2). A negotiated rate replaces it along with the brackets.'),
    ('client_fee_bp', '350'::jsonb,
        'The client''s service fee in basis points of a stage''s price: 3.5%, held with the escrow on top of the price, earned as the escrow is released and returned pro rata with whatever is refunded (Model 1B-A, Decision #764; finance-model.md §1.1). Never charged on products, and included in every price a buyer is shown (DMCC Act 2024 s.230).'),
    ('client_fee_cap_minor',
        '{"default": 5000, "GBP": 5000, "USD": 6400, "EUR": 5900, "CHF": 5600, "CAD": 8700, "AUD": 9700, "SGD": 8500, "JPY": 9600, "INR": 530000, "ZAR": 120000, "NGN": 9900000, "AED": 23000}'::jsonb,
        'The most the client''s service fee can be on one escrow (one stage of one ticket, one sitting, one seat), per currency in its minor units: £50 (Model 1B-A, Decision #764; finance-model.md §1.1).'),
    ('min_stage_price_minor',
        '{"default": 500, "GBP": 500, "USD": 640, "EUR": 590, "CHF": 560, "CAD": 870, "AUD": 970, "SGD": 850, "JPY": 960, "INR": 53000, "ZAR": 12000, "NGN": 990000, "AED": 2300}'::jsonb,
        'The lowest price a stage, session or paid revision can be funded at, per currency in its minor units: £5 (Model 1B-A, Decision #764; finance-model.md §1.1). Read by finance.fn_min_stage_price_minor at every hold.'),
    ('min_card_payment_minor',
        '{"default": 2000, "GBP": 2000, "USD": 2500, "EUR": 2300, "CHF": 2200, "CAD": 3500, "AUD": 3900, "SGD": 3400, "JPY": 3800, "INR": 210000, "ZAR": 46000, "NGN": 4000000, "AED": 9300}'::jsonb,
        'The smallest card charge, per currency in its minor units: £20 (Model 1B-A, Decision #764; finance-model.md §1.4). A smaller purchase charges this much and the rest stays in the buyer''s wallet (finance.begin_card_payment).'),
    ('bank_first_minor',
        '{"GBP": 25000, "EUR": 29000}'::jsonb,
        'The payment from which Pay by Bank is offered first on an eligible checkout, per currency in its minor units: £250 (Model 1B-A, Decision #764; finance-model.md §1.4). No "default": Pay by Bank settles in GBP and EUR only, so no other currency offers it first.'),
    ('deadline_bonus_bp', '1000'::jsonb,
        'The deadline bonus in basis points of a ticket''s price in a stage: 10%, the starting dial (finance-model.md §13; Decision #337, ruling M7). Held with the escrow at funding (projects.fn_deadline_bonus_minor, floored), paid with the release when the approved submission was sent by its due date, else refunded to the payer fee-free. DEADLINE_BONUS_RATE (@projective/types/projects) is pinned to it.')
ON CONFLICT (key) DO NOTHING;

-- Public surfaces (Decision #274): one region per surface, each holding its OWN complete
-- `INSERT INTO security.platform_params (key, value, description) VALUES … ON CONFLICT (key) DO
-- NOTHING;` statement, so parallel work orders never edit another statement in this file.

-- #region [about_metrics] /about live-metrics thresholds (P4)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('public_metrics_min_n', '10'::jsonb,
        'Smallest underlying count at which a public live metric (/about, the landing page) is published (finance.public_metrics, Decision #277): below it the figure is withheld, never padded or estimated. Counted per metric: protected escrows, delivered stages, and delivered stages with a funding-to-approval interval. Missing or not a number >= 1, the default 10 applies.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [newsletter] The newsletter's sender and its provider copy (CD1 step 5, Decision #480)
-- Empty in every seed: each environment's Resend account has its own segment and topic ids and its
-- own verified `news.` domain, set by hand once they exist (providers spec §8.5 setup 1). None of
-- them is a secret. The sync stays off behind its flag until they are set.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('newsletter_mail_from', 'null'::jsonb,
        'Who newsletter mail is from, e.g. "Projective <news@news.example.com>" on the verified newsletter subdomain (providers spec §8.5 setup 1, Decision #480 (a)), so a complaint about it never lands on the transactional notify. subdomain. Read by the confirmation mailer; null, or not an address, falls back to MAIL_FROM with a warning.'),
    ('newsletter_provider_segment_id', 'null'::jsonb,
        'The Resend segment every send-eligible newsletter address is synced into (newsletter-provider-sync, Decision #480 Q1 A). Broadcasts are sent to this segment, always with one topic. null: the sync does nothing.'),
    ('newsletter_provider_topic_ids', '{"general": null, "changelog": null}'::jsonb,
        'The Resend topic id of each newsletter topic (NEWSLETTER_TOPICS). Create both topics with a default subscription of opt_out; the sync sets every contact''s topics explicitly. Any id missing: the sync does nothing.')
ON CONFLICT (key) DO NOTHING;

INSERT INTO security.feature_flags (key, enabled, payload)
VALUES ('newsletter.provider_sync', false, jsonb_build_object(
    'description', 'When enabled, newsletter-provider-sync (every 5 minutes) pushes each send-eligible newsletter address and its topics to the Resend segment in newsletter_provider_segment_id and deletes the contact of an address that left or is suppressed. Turn on per environment once RESEND_API_KEY, the segment and both topic ids are set.'
))
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [erasure_retention] Erasure windows and retention periods (IDENTITY ERA2, Decision #620; finance-model.md §17 ⚖️)
-- Decision #336, ruling I1: both erasure windows (I1 (b)) and every retention period are dials, never
-- constants. One shape for all of them, {"default": n, "by_country": {"XX": n}}: n is a whole number
-- >= 1 in the unit the key ends in, and an ISO 3166-1 alpha-2 key overrides the default for that
-- jurisdiction. security.fn_retention_period reads them (00001060 §7). The values are the owner's §17
-- table, pending counsel (⚖️): counsel confirms or changes them here, and no code holds a copy.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('erasure_freelancer_profile_days', '{"default": 90, "by_country": {}}'::jsonb,
        'Days a switch to client keeps the freelancer profile before its erasure runs, restorable until then (org.schedule_freelancer_removal; Decision #336, ruling I1 (b)). The person''s confirmed country (org.user_preferences.country) picks a by_country override. Missing or not a whole number >= 1: 30 days, and the request row records window_fallback.'),
    ('erasure_account_days', '{"default": 30, "by_country": {}}'::jsonb,
        'Days before an explicit erasure runs: an account deletion, or an explicit erasure of the freelancer data (org.schedule_account_deletion; org.schedule_freelancer_removal with p_explicit; ruling I1 (b), GDPR Art. 12(3)). Never longer than 30: a larger value, a missing one or one that is not a whole number >= 1 gives 30 days, and the request row records window_fallback.'),
    ('retention_ledger_years', '{"default": 7, "by_country": {"DE": 10, "FR": 10}}'::jsonb,
        'Years ledger, escrow, payout, invoice, order and fee rows are kept after the end of the financial year they fall in (finance-model.md §17, ⚖️ pending counsel). For the legal-hold purge (IDENTITY ERA4).'),
    ('retention_legal_hold_years', '{"default": 5, "by_country": {}}'::jsonb,
        'Years the legal-hold identity set (legal name, date of birth, country, Stripe and KYC references) is kept after the relationship ends, or the ledger period if longer (MLR 2017 reg. 40; finance-model.md §17, ⚖️). For the legal-hold purge (IDENTITY ERA4).'),
    ('retention_tax_reporting_years', '{"default": 6, "by_country": {"AT": 10, "BE": 10, "BG": 10, "CY": 10, "CZ": 10, "DE": 10, "DK": 10, "EE": 10, "ES": 10, "FI": 10, "FR": 10, "GR": 10, "HR": 10, "HU": 10, "IE": 10, "IT": 10, "LT": 10, "LU": 10, "LV": 10, "MT": 10, "NL": 10, "PL": 10, "PT": 10, "RO": 10, "SE": 10, "SI": 10, "SK": 10}}'::jsonb,
        'Years a seller''s platform tax-reporting data is kept: 6 (UK), 10 in the 27 EU member states (DAC7) (finance-model.md §17, ⚖️). For the legal-hold purge (IDENTITY ERA4).'),
    ('retention_dispute_years', '{"default": 6, "by_country": {}}'::jsonb,
        'Years a dispute record, its evidence and the messages attached to it are kept after the dispute closes (UK limitation period; finance-model.md §17, ⚖️). For the legal-hold purge (IDENTITY ERA4).'),
    ('retention_consent_years', '{"default": 6, "by_country": {}}'::jsonb,
        'Years consent and terms-acceptance records (org.legal_acceptances, the consent and lifecycle rows of security.audit_logs) are kept, counted from the end of the account (finance-model.md §17, ⚖️).'),
    ('retention_security_log_months', '{"default": 12, "by_country": {}}'::jsonb,
        'Months security and audit logs keep a person''s detail: past it, the daily security-log-retention job blanks ip and user_agent on security.audit_logs rows and actor_user_id and detail on scheduling.call_audit rows (both rows stay), and deletes auth.audit_log_entries, ops.log_entries, integrations.connection_audit and integrations.plugin_audit rows (security.fn_prune_security_logs; PRD-C41; finance-model.md §17, ⚖️). A log has no country, so only "default" is read. Missing or not a whole number >= 1: 12 months, and the run logs a warning (ops.log_entries scope security.retention).'),
    ('retention_search_query_log_days', '{"default": 90, "by_country": {}}'::jsonb,
        'Days a search.query_logs row is kept before the daily search-query-log-retention job deletes it (search.fn_prune_query_logs; finance-model.md §17, ⚖️ pending counsel). A query log has no country, so only "default" is read. Missing or not a whole number >= 1: the prune keeps 90 days and logs a warning (ops.log_entries scope search.retention).')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [ops_alerts] When a job, a webhook or the watcher counts as failing (OPS5)
-- Read by ops-watch-jobs' staleness and webhook passes and by the heartbeat (00001650). Operational
-- dials, not business rules; each falls back to the value here when missing or not a number >= 1.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('job_stale_factor', '3'::jsonb,
        'How many of its own cadences an enabled job may go without a success before ops.fn_report_stale_jobs writes scheduler:<job>:stale at error (once a day while it lasts). The cadence is the largest gap between two fire times in a day, never finer than ops-watch-jobs'' own. Missing or below 1: 3.'),
    ('webhook_failure_threshold', '5'::jsonb,
        'How many failed (5xx) deliveries of one provider''s webhook within 15 minutes make ops.fn_watch_webhooks write webhook:<provider>:failing at error (at most hourly); the same count of signature refusals writes webhook:<provider>:signature at warn (at most daily). Missing or below 1: 5.'),
    ('heartbeat_watch_minutes', '30'::jsonb,
        'GET /api/ops/health answers 503 unless ops-watch-jobs is enabled and succeeded within this many minutes (ops.fn_heartbeat). Missing or below 1: 30.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- from 20260723090000
INSERT INTO security.platform_params (key, value, description) VALUES
    ('base_currency', '"GBP"'::jsonb,
        'The platform''s internal base/accounting currency (ISO-4217) for system accounts, fees, and cross-currency FX bridging. Stored amounts stay in their origin currency; this is only the accounting/settlement base.')
ON CONFLICT (key) DO NOTHING;

-- Paying in one's own currency (Decision #435)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('fx_checkout_enabled', 'false'::jsonb,
        'Whether a buyer may pay in their own currency through a locked FX quote (finance.quote_fx_conversion, Decision #435 (C)). Off until counsel answers FINANCE_BUILD_PROMPTS §0.5 (d) and a live rate feed (DB17) exists; probes switch it on inside rolled-back transactions.'),
    ('fx_spread_bp', '{"default": 250}'::jsonb,
        'The disclosed conversion fee in basis points, 2.5%, paid by whoever converts and only when a conversion happens (Model 1B-A, Decision #764; Decision #337, ruling M5 (d); Decision #435 (C)): an object keyed by ISO code with a "default", shaped like min_withdrawal_minor, and a conversion charges the higher of its two currencies'' values. Taken on the mid-market principal and truncated (Decision #187).'),
    ('fx_quote_ttl_minutes', '30'::jsonb,
        'Minutes an FX quote stays usable for a new payment (finance.quote_fx_conversion). A card payment started on a quote is honoured after it expires.'),
    ('fx_rate_max_age_hours', '24'::jsonb,
        'The oldest rate observation a quote may use, in market hours (finance.fn_fx_market_hours: the weekend closure, Friday 22:00 to Sunday 22:00 UTC, does not count; Decision #577): an older rate refuses the quote (fx_rate_stale) rather than converting on it.'),
    ('settlement_currencies', '["GBP", "USD", "EUR", "CAD", "AUD", "JPY", "SGD", "CHF", "ZAR"]'::jsonb,
        'The currencies money settles in on the GB platform (Decision #423 (B)); AED, INR and NGN are display-only. A conversion is quoted only between two of these.'),
    ('dev_overrides_honoured', 'false'::jsonb,
        'Whether this database honours a Dev Context Switcher override that LOOSENS a gate (today x-pj-dev-fx-checkout: on, finance.fn_fx_checkout_enabled, Decision #436). False everywhere but a local database: only the development seed world (supabase/seeds/07_finance.sql) sets it, so a header a client sends to a deployed PostgREST loosens nothing. An override that can only make a gate stricter needs no such key.')
ON CONFLICT (key) DO NOTHING;

-- Tax at checkout (Decision #490, CK4). OFF until the owner and counsel rule (⚖️): nothing in the code
-- switches it on, and probes switch it on only inside rolled-back transactions.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('tax_collection_enabled', 'false'::jsonb,
        'Whether the platform calculates and collects tax at checkout through Stripe Tax (Decision #490): a calculation at the payment step, the tax added on top of the price, recorded on the order by finance.place_wallet_order and at Stripe as a tax transaction after commit, reversed on refund. Off until counsel confirms the obligation; while off every order is placed exactly as before.'),
    ('tax_collected_kinds', '["digital_product"]'::jsonb,
        'The finance.purchasable_item_kind values the platform collects tax on when tax_collection_enabled is on (Decision #490 (A)): digital products, where the platform is the supplier. Every other line says its seller is responsible for any tax on their work. Widening it needs counsel''s ruling, not a rebuild.')
ON CONFLICT (key) DO NOTHING;

-- The tax inside the platform's own fees (LEGAL LG8, Decisions #626, #649). OFF until counsel and an
-- accountant confirm the place of supply, the registrations and the reverse charge (⚖️, E2.23): nothing
-- in the code switches it on, and probes switch it on only inside rolled-back transactions. The tax code
-- is a legal classification, so it is seeded unset; while it is unset the job claims nothing.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('platform_fee_tax_enabled', 'false'::jsonb,
        'Whether the money doors request the tax inside the platform''s own fees (LEGAL LG8, Decision #626 (A), tax-inclusive): the seller''s stage commission and a product line''s commission stay the figures they are, and where tax is due the finance-fee-tax job records it inside them through Stripe Tax and moves it to tax_payable. Off until counsel and an accountant rule (E2.23). The client''s service fee is not requested here: its VAT treatment is the accountant''s open question (Decision #764).'),
    ('platform_fee_tax_code', 'null'::jsonb,
        'The Stripe product tax code the platform''s own fees are calculated under (a txcd_ code), chosen by the owner and an accountant; unset, the finance-fee-tax job claims nothing (LEGAL LG8).')
ON CONFLICT (key) DO NOTHING;

-- from 20260723092000
INSERT INTO security.platform_params (key, value, description) VALUES
    ('instant_payout_fee_bp', 'null'::jsonb,
        'Planned; unset until priced (Decision #337, ruling P3). The fee in basis points for an Instant Payout (bypassing the standard Stripe clearing window), finance-model.md §1.4. A 0 would read as free.'),
    ('income_smoother_fee_bp', '50'::jsonb,
        'Income Smoother micro-fee in basis points (~0.5%). finance-model.md §1.4.'),
    ('income_smoother_min_months', '3'::jsonb,
        'Minimum months of earnings history before Income Smoother enrolment is eligible. finance-model.md §Money-Movement Rules.'),
    ('income_smoother_min_volume_cents', '0'::jsonb,
        'Minimum lifetime earnings volume (minor units) for Income Smoother eligibility. Magnitude in finance-model.md; default 0 pending sign-off.'),
    ('tax_pot_default_bp', '0'::jsonb,
        'Default auto-set-aside percentage (basis points) suggested for a new tax pot. finance-model.md §Money-Movement Rules; default 0 (opt-in).')
ON CONFLICT (key) DO NOTHING;

-- from 20260723093000
INSERT INTO security.platform_params (key, value, description) VALUES
    ('vault_approval_threshold_cents', '{"default": 0}'::jsonb,
        'Wallet spend amount at or above which a second approver is required (in addition to per-member spending caps), per currency in that currency''s minor units, with a "default" for any currency not listed; 0 = none. A business wallet with no threshold of its own answers to it (finance.fn_business_threshold, through finance.fn_param_minor). Decision #337, ruling M5 (e); finance-model.md §14. Seeded: none in any currency.')
ON CONFLICT (key) DO NOTHING;

-- Business billing (PRODUCT_SPEC §Escrow, Wallets & Finance #4; finance-model.md §15; Decision #172)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('invoice_due_days', '14'::jsonb,
        'Days after issue a consolidated business invoice is due (finance.fn_generate_consolidated_invoice). finance-model.md §15.'),
    ('on_account_limit_cents',
        '{"GBP": 2500000, "USD": 3200000, "EUR": 2900000, "CHF": 2800000, "CAD": 4300000, "AUD": 4800000, "SGD": 4300000, "JPY": 4800000, "INR": 270000000, "ZAR": 58000000, "NGN": 5000000000, "AED": 12000000}'::jsonb,
        'Most a business may owe on account at once, per currency in that currency''s minor units (finance.place_on_account_order, through finance.fn_param_minor). GBP 25,000.00 is the product owner''s figure (2026-10-10); every other display currency is about £25,000 at the seeded reference rates, rounded to two significant figures, as dials pending product sign-off. No "default": a currency not listed cannot be bought on account (PF402 limit_not_configured). Decision #337, ruling M5 (e); finance-model.md §15.')
ON CONFLICT (key) DO NOTHING;

-- from 20260723094000
INSERT INTO security.platform_params (key, value, description) VALUES
    ('pending_release_days', '7'::jsonb,
        'Length (days) of the post-escrow-release safety window before funds become Available/withdrawable (finance-model.md §7 "Pending" state). Every release an automatic rule makes waits this long; a client''s own Approve may wait fewer days for a seller at a higher Standing rung (org.standing_levels.clearing_days), never more.')
ON CONFLICT (key) DO NOTHING;

-- Promoted placements (00001176, 00001178, 00001280; Decision #770). Every promotion is measured in qualified
-- clicks, whatever funds it. finance-model.md §16.10 is the same list with the reasoning. The three
-- `_enabled` switches are built and off: each opens on its own.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('promo_slots_per_rail', '1'::jsonb,
        'How many Promoted cards one results rail or grid may carry. Never more than one from the same seller. Decision #770; finance-model.md §16.10.'),
    ('promo_t1_min_similarity', '0.34'::jsonb,
        'A listing matches a search, at full price, when its similarity to it is at least this or its own words match it, and it passes every filter (tier `match`). Calibrated on seeded listings with voyage-4; tune it from /admin/promotions. Decision #770; finance-model.md §16.10.'),
    ('promo_t2_min_similarity', '0.30'::jsonb,
        'The least similarity a listing may be shown at beside a search it does not match, labelled "Related to your search" (tier `related`). A search whose best organic result is below this shows nothing promoted. Decision #770; finance-model.md §16.10.'),
    ('promo_t2_relative', '0.80'::jsonb,
        'A related listing must also reach this share of the best organic result''s similarity. Decision #770; finance-model.md §16.10.'),
    ('promo_t2_price_factor', '0.50'::jsonb,
        'What a click on a related search counts, and costs, as a share of one click. Decision #770; finance-model.md §16.10.'),
    ('promo_personal_enabled', 'false'::jsonb,
        'Explore Home''s Promoted slots, chosen from what a signed-in adult has looked at (tier `personal`), with an opt-out in Settings. Off until counsel has checked profiling and consent; while off, Home shows no promoted listing and a seller can only promote in search. Decision #770; finance-model.md §16.10.'),
    ('promo_personal_top_share', '0.10'::jsonb,
        'A personal slot takes only a listing in this top share of the viewer''s own nearest listings of its kind. Decision #770; finance-model.md §16.10.'),
    ('promo_cap_day', '2'::jsonb,
        'The most times one signed-in person is shown one promoted listing in 24 hours. Decision #770; finance-model.md §16.10.'),
    ('promo_cap_week', '5'::jsonb,
        'The most times one signed-in person is shown one promoted listing in 7 days. Decision #770; finance-model.md §16.10.'),
    ('promo_min_daily_views', '40'::jsonb,
        'How many slots a day a niche must offer each flight it runs. A flight waits in its niche''s queue until there is room. Decision #770; finance-model.md §16.10.'),
    ('promo_min_live_per_niche', '3'::jsonb,
        'How many flights a niche always runs, however little traffic it has. Decision #770; finance-model.md §16.10.'),
    ('promo_quality_floor', '0.40'::jsonb,
        'The least Reliability Index (org.entity_standing.reliability_efficiency, 0 to 1) a seller needs to promote or to keep showing. A newcomer stands at the platform''s 0.50. Decision #770; finance-model.md §16.10.'),
    ('promo_share_cap', '0.15'::jsonb,
        'Past this share of its niche''s clicks in a week, a flight takes only the slots no other flight wants. Decision #770; finance-model.md §16.10.'),
    ('promo_pace_ceiling', '1.5'::jsonb,
        'The most clicks a flight may take in a day, as a multiple of an even day''s share. Never below one. Decision #770; finance-model.md §16.10.'),
    ('promo_target_days', '7'::jsonb,
        'How many days a flight aims to deliver its clicks over: a flight behind that shows more often. Decision #770; finance-model.md §16.10.'),
    ('promo_included_clicks', '10'::jsonb,
        'How many qualified clicks a plan''s or an earned promotion delivers. Decision #770; finance-model.md §16.10.'),
    ('promo_included_room', '0.3333'::jsonb,
        'The share of a niche''s room kept for plan and earned flights while any are waiting. Decision #770; finance-model.md §16.10.'),
    ('promo_plan_interval_days', '7'::jsonb,
        'How long after one plan promotion starts the next may, once the first has delivered a click. Decision #770; finance-model.md §16.10.'),
    ('promo_flight_max_days', '28'::jsonb,
        'The longest a promotion runs if its clicks are not delivered sooner. Decision #770; finance-model.md §16.10.'),
    ('promo_cooldown_days', '7'::jsonb,
        'How long after a promotion that delivered clicks ends before the same listing may be promoted again. Decision #770; finance-model.md §16.10.'),
    ('promo_paid_enabled', 'false'::jsonb,
        'Whether a seller may buy clicks at the niche''s posted price. Off until orders pass about GBP 67,000 a month for three months. Decision #770; finance-model.md §16.10.'),
    ('promo_paid_max_clicks', '200'::jsonb,
        'The most clicks one paid promotion may buy. The fewest is promo_included_clicks. Decision #770; finance-model.md §16.10.'),
    ('promo_price_min_minor', '15'::jsonb,
        'The lowest posted price of a promoted click, in pence, and the price of a niche nobody has paid in yet. Decision #770; finance-model.md §16.10.'),
    ('promo_price_max_minor', '60'::jsonb,
        'The highest posted price of a promoted click, in pence. Decision #770; finance-model.md §16.10.'),
    ('promo_fraud_hold_hours', '48'::jsonb,
        'How long a paid click waits before it is charged, and how long the click-rate scan may still credit it. Decision #770; finance-model.md §16.10.'),
    ('promo_ctr_min_clicks', '8'::jsonb,
        'How many signed-in clicks in the fraud hold a flight needs before its click rate can pause it. Decision #770; finance-model.md §16.10.'),
    ('promo_ctr_limit', '0.25'::jsonb,
        'The click rate, clicks over views by signed-in people, above which a flight is paused and its uncharged clicks credited. Decision #770; finance-model.md §16.10.'),
    ('promo_review_hours', '24'::jsonb,
        'How long a flight paused for its click rate waits before it runs again by itself. Decision #770; finance-model.md §16.10.'),
    ('promo_sale_share_enabled', 'false'::jsonb,
        'Whether a product may run a promotion that costs nothing unless it sells. Off until paid promotion opens. Decision #770; finance-model.md §16.10.'),
    ('promo_sale_share_bp', '2000'::jsonb,
        'The whole commission, in basis points, on a product sale that a click on a pay-when-it-sells promotion led to, in place of the ordinary 8%. A plan''s or an earned promotion never raises a commission. Decision #770; finance-model.md §16.10.'),
    ('promo_attribution_days', '30'::jsonb,
        'How long after a promoted click a purchase of the same listing by the same person counts as its result. Decision #770; finance-model.md §16.10.'),
    ('promo_mute_click_days', '7'::jsonb,
        'How long a listing is not shown as promoted to a person who clicked it, and how long before another of their clicks can count. Decision #770; finance-model.md §16.10.'),
    ('promo_mute_purchase_days', '30'::jsonb,
        'How long a listing is not shown as promoted to a person who bought it. Decision #770; finance-model.md §16.10.'),
    ('promo_mute_hide_days', '90'::jsonb,
        'How long a listing is not shown as promoted to a person who pressed Hide this. Decision #770; finance-model.md §16.10.'),
    ('promo_view_retention_days', '90'::jsonb,
        'How long each shown and hidden card is kept before only the daily totals remain. Clicks are kept: they are what was charged. Decision #770; finance-model.md §16.10.')
ON CONFLICT (key) DO NOTHING;

-- The starter boost (Decision #772): who gets it and how its turns are dealt. Its size is the coefficient
-- search.search_weights 'starter_boost' (00005050), and search.fn_starter_boost_inputs (00001400) is the one
-- reader of these four.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('starter_boost_requires_verified', 'true'::jsonb,
        'Whether a newcomer needs a verified portfolio (identity checked, and starter_boost_min_pieces pieces on show) for the starter boost and its turns. False gives both to every newcomer who earns the Discovery Boost. Decision #772.'),
    ('starter_boost_min_pieces', '3'::jsonb,
        'How many public portfolio pieces with a picture a verified portfolio shows. Decision #772.'),
    ('starter_boost_fade_reviews', '5'::jsonb,
        'The starter boost shrinks by an equal step with each review and is gone at this many. Decision #772.'),
    ('discovery_turn_hours', '6'::jsonb,
        'How long one discovery turn lasts: each newcomer with the starter boost gets between none and twice of it, redrawn every turn, the same on average. 0 gives everyone the same all the time. Decision #772.')
ON CONFLICT (key) DO NOTHING;

-- Withdrawals (Decision #202). The minimum is per currency, in each currency's own minor units (JPY has
-- none), so one flat figure would be a floor of ₹50 in INR and ¥5,000 in JPY; each is roughly £50. There is no
-- withdrawal fee, and the last of a closing account's balance leaves whatever its size (Decision #764).
INSERT INTO security.platform_params (key, value, description) VALUES
    ('min_withdrawal_minor',
        '{"default": 5000, "GBP": 5000, "USD": 6500, "EUR": 6000, "CHF": 6000, "CAD": 9000, "AUD": 10000, "SGD": 9000, "JPY": 10000, "INR": 550000, "ZAR": 120000, "NGN": 10000000, "AED": 24000}'::jsonb,
        'Smallest withdrawal (finance.begin_payout), per currency in that currency''s minor units, with a "default" for any currency not listed: £50, and no fee on any withdrawal (Model 1B-A, Decision #764). An account whose closure is scheduled withdraws the whole of what is left below it (finance.fn_wallet_closing). finance-model.md §13.'),
    ('payout_stale_minutes', '15'::jsonb,
        'Minutes a withdrawal may sit pending (its transfer''s answer lost) before the stale-payout sweep reconciles it with Stripe (finance.fn_claim_stale_payouts); also the lease between two sweeps of one payout. finance-model.md §13.')
ON CONFLICT (key) DO NOTHING;

-- #region AML monitoring and the Safety Hold (Decision #529; #336 ruling I1 ⚖️, pending counsel)
-- The owner's starting dials. The churn amount is per currency like min_withdrawal_minor (each roughly
-- £1,000). ⚖️ The Safety Hold ships OFF: while `aml_safety_hold_enabled` is false nothing about money
-- changes and only the signals are recorded. No build turns it on; the owner does, per environment,
-- after counsel.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('aml_churn_min_minor',
        '{"default": 100000, "GBP": 100000, "USD": 100000, "EUR": 100000, "CHF": 100000, "CAD": 150000, "AUD": 200000, "SGD": 150000, "JPY": 200000, "INR": 10000000, "ZAR": 2000000, "NGN": 200000000, "AED": 450000}'::jsonb,
        'Rapid churn (finance.begin_payout, Decision #529): a withdrawal of at least this much, after at least this much settled card money came in inside aml_churn_window_hours, records a rapid_churn signal. Per currency in its minor units, shaped like min_withdrawal_minor. finance-model.md §13.1.'),
    ('aml_churn_window_hours', '72'::jsonb,
        'How far back the withdrawal door looks for the card money that makes a withdrawal rapid churn (Decision #529). finance-model.md §13.1.'),
    ('aml_new_account_days', '30'::jsonb,
        'An account younger than this many days is new: with the new_account trigger on, its withdrawals wait aml_safety_hold_hours after its last settled card payment (Decision #529). finance-model.md §13.1.'),
    ('aml_safety_hold_hours', '72'::jsonb,
        'How long the Safety Hold refuses a withdrawal after the event that started it (PRODUCT_SPEC §Identity, Taxes & Compliance 3; Decision #529). finance-model.md §13.1.'),
    ('aml_safety_hold_triggers', '["sign_in_change", "rapid_churn", "round_trip", "new_account"]'::jsonb,
        'Which events start a Safety Hold (Decision #529): sign_in_change (Decision #451 (c)), rapid_churn, round_trip and new_account. Read only while aml_safety_hold_enabled is true. finance-model.md §13.1.'),
    ('aml_safety_hold_enabled', 'false'::jsonb,
        '⚖️ The Safety Hold switch (Decision #529). Off: withdrawals are never held and only the signals are recorded. On: finance.begin_payout refuses a withdrawal until its hold ends. Ships off; the owner turns it on per environment after counsel.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- Stripe fiat rails (Decision #125)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('identity_sessions_per_day', '5'::jsonb,
        'How many Stripe Identity checks one freelancer may START in any 24 hours (finance.begin_identity_verification). Every check is billed by the processor, so the ceiling lives in the database rather than in a per-process limiter.')
ON CONFLICT (key) DO NOTHING;

-- The one switch for outbound notification delivery (Decision #344 (a)). Off in every seed: turn it on
-- per environment once Vault holds CRON_APP_URL and COMMS_DISPATCH_SECRET and at least one transport
-- is configured (providers spec §8.1). The dispatcher's address is Vault's CRON_APP_URL, so no URL
-- lives here.
INSERT INTO security.feature_flags (key, enabled, payload)
VALUES ('comms.dispatch_webhook', false, jsonb_build_object(
    'description', 'When enabled, a comms.notifications INSERT posts its id through pg_net to POST /api/comms/dispatch (Vault CRON_APP_URL, Bearer COMMS_DISPATCH_SECRET) for email, push and SMS, and comms-dispatch-sweep re-drives and retries; while off, no outbound delivery is claimed.'
))
ON CONFLICT (key) DO NOTHING;

-- The abandoned-basket nudge is Marketing (CK5, owner ruling A) and waits on counsel's word on its
-- consent basis, so it is off in every seed and every environment until counsel confirms. Probes
-- switch it on inside rolled-back transactions.
INSERT INTO security.feature_flags (key, enabled, payload)
VALUES ('comms.basket_nudge', false, jsonb_build_object(
    'description', 'When enabled, the daily comms-basket-nudges job (comms.fn_enqueue_basket_nudges) queues one basket.abandoned email for a personal default basket left idle past its lead time, to an adult who opted into Marketing email; while off, the finder queues nothing.'
))
ON CONFLICT (key) DO NOTHING;

-- from 20260724104000
INSERT INTO
    security.platform_params (key, value, description)
VALUES (
        'discovery_call_cancellation_window_hours',
        '24'::jsonb,
        'Hours before a confirmed discovery call inside which a cancellation is flagged is_late_cancel. A COURTESY call carries no financial consequence for a late cancel — it is a reliability signal only. Whether a PAID late cancel forfeits 50% (finance-model.md §4) or in full (PRODUCT_SPEC.md §Sessions) is the pre-existing logged conflict; PRODUCT_SPEC wins per the hierarchy and the outcome is recorded per-call, never hard-coded here.'
    ),
    (
        'discovery_call_default_buffer_minutes',
        '10'::jsonb,
        'Default dead time reserved after a discovery call when a provider has not set their own buffer. The burnout guard.'
    ),
    (
        'discovery_call_max_duration_minutes',
        '240'::jsonb,
        'Hard ceiling on any single discovery call, courtesy or paid.'
    ),
    (
        'discovery_call_reminder_lead_minutes',
        '60'::jsonb,
        'How far ahead of a confirmed call the reminder notification is dispatched.'
    ),
    (
        'discovery_call_proposal_ttl_hours',
        '72'::jsonb,
        'Hours a proposed (unanswered) discovery call stays live before it is swept to expired.'
    ),
    (
        'call_no_show_penalty_points',
        '2'::jsonb,
        'Standing points one presence-verified courtesy-call no-show costs the absent person (scheduling.fn_charge_call_no_show; Decision #343, ruling C6 D7; weight per Decision #419). finance-model.md §16.3.'
    ),
    (
        'call_no_show_penalty_days',
        '90'::jsonb,
        'Days a courtesy-call no-show penalty stays active before it lapses (Decision #419). finance-model.md §16.3.'
    ),
    (
        'call_no_show_pair_window_days',
        '30'::jsonb,
        'At most one courtesy-call no-show penalty per marker and marked person in this many days, which caps retaliation (Decision #343, ruling C6 D7).'
    ),
    (
        'session_review_hold_days',
        '7'::jsonb,
        'Days after a sitting with no attendance record ends before an unanswered review opens an operator case (Decision #383, ruling R6).'
    ),
    (
        'presence_retention_days',
        '395'::jsonb,
        'Days a room''s join and leave records are kept when no dispute touches them (Decision #383, ruling R8, pending counsel).'
    ),
    (
        'presence_unmatched_retention_days',
        '30'::jsonb,
        'Days a room record is kept for a participant with no Projective account behind them (finance-model.md §17).'
    ),
    (
        'room_mint_max_attempts',
        '5'::jsonb,
        'How many times a meeting room is tried at its provider before the host is told to connect again or add a link.'
    ) ON CONFLICT (key) DO NOTHING;

-- from 20260724111000
INSERT INTO security.platform_params (key, value, description) VALUES
    ('standing_recompute_interval_hours', '24'::jsonb,
        'How often the Standing sweep re-derives org.entity_standing from its metric inputs.'),
    ('standing_demotion_grace_days', '30'::jsonb,
        'Grace window before a score drop is allowed to demote a subject a rung (prevents rung flapping).')
ON CONFLICT (key) DO NOTHING;

-- The Reliability Index's weights, minimum history and baseline (PM-WP5b, Decision #597 (C), #609). Every
-- weight is a dial org.fn_recompute_standing reads; a term's points are its weight's share of the
-- weights' total, times 100 (#597 flag (c)), so raising one scales the others rather than lifting the
-- 100-point ceiling. The two efficiency terms start at 0, so no score moves until they are raised.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('standing_weight_completion', '25'::jsonb,
        'Standing weight of stage completion (org.fn_recompute_standing; points = weight / total of the standing_weight_* dials x 100).'),
    ('standing_weight_on_time', '35'::jsonb,
        'Standing weight of on-time delivery, graded by how late each delivery was (org.fn_lateness_credit, Decision #767), an efficiency term: below the minimum history it reads the platform median.'),
    ('standing_weight_reviews', '20'::jsonb,
        'Standing weight of the client review average (Decision #489).'),
    ('standing_weight_dispute_free', '15'::jsonb,
        'Standing weight of the dispute-free rate; 0 points until the subject''s first escrow.'),
    ('standing_lapsed_claim_weight', '0.25'::jsonb,
        'How much a claim that lapsed before any work started counts against completion, beside 1 for work dropped after it started (Decision #767).'),
    ('standing_recency_half_life_days', '180'::jsonb,
        'Days older than the provider''s latest delivery at which a past delivery, dropped job or lapsed claim counts half as much in on-time delivery and completion; 0 counts every one equally (Decision #767).'),
    ('standing_recency_floor', '0.25'::jsonb,
        'The least an old delivery ever counts beside the latest one, 0 to 1 (Decision #767).'),
    ('standing_weight_tenure', '5'::jsonb,
        'Standing weight of tenure, full at a year.'),
    ('standing_weight_estimate_accuracy', '0'::jsonb,
        'Standing weight of estimate accuracy (the claim estimate against the first sent submission), an efficiency term. 0 until the owner raises it (Decision #597 (C)).'),
    ('standing_weight_load_resilience', '0'::jsonb,
        'Standing weight of load resilience (hours per promised day across concurrent projects against one), an efficiency term. 0 until the owner raises it (Decision #597 (C)).'),
    ('standing_min_delivery_history', '5'::jsonb,
        'Delivered tickets a provider needs before the efficiency terms read their own figures; below it each reads the platform median (Decision #597 (C)).'),
    ('standing_efficiency_baseline', '0.5'::jsonb,
        'The efficiency terms'' baseline while no provider has the minimum history (Decision #597 (C)).'),
    ('delivery_forecast_sample', '20'::jsonb,
        'How many of a provider''s latest dated deliveries their pace and ratio are measured over, for the delivery date search predicts (Decision #769).'),
    ('delivery_undated_work_days', '5'::jsonb,
        'Days of work a held ticket with no due day counts as in that prediction (Decision #769).')
ON CONFLICT (key) DO NOTHING;

-- from 20260724113000
INSERT INTO security.platform_params (key, value, description) VALUES
    ('proposal_allowance_enforced', 'true'::jsonb,
        'While true, a proposal past the week''s total or the cycle''s limit is refused. False meters only and never blocks. On since Decision #772 (the limits: finance.plan_entitlements, weekly_proposals and proposal_buffer_per_10h).'),
    ('footprint_caps_enforced', 'false'::jsonb,
        'When false active-public-project caps are METERED but never block (fail-open). Same tuning discipline as proposal_allowance_enforced.'),
    ('proposal_buffer_window_hours', '10'::jsonb,
        'Length of one proposal cycle in hours: every one returns the plan''s proposal_buffer_per_10h (2 on Free, 5 on Pro). The pricing page says "every 10 hours" in words (packages/types/finance/pricing.ts): change it with this.'),
    ('proposal_buffer_hold_multiple', '1'::jsonb,
        'How many cycles'' worth of proposals the buffer holds. 1 = nothing is banked, so a cycle never gives more than its own limit (Decision #772).'),
    ('subscription_grace_days', '7'::jsonb,
        'Days a past_due subscription retains its paid entitlements before falling back to the free plan.')
ON CONFLICT (key) DO NOTHING;

-- files: the storage quota gate (00001160 files.fn_check_storage_quota).
--
-- ⚠️ SEEDED FALSE, DELIBERATELY, and FLIPPING IT IS A HUMAN DECISION — never a side effect of
-- running a migration. It belongs to the enforcement-switch family (`proposal_allowance_enforced`, on
-- since Decision #772, and `footprint_caps_enforced`, off) and follows the same discipline: while
-- false, an upload that would exceed the plan's `storage_megabytes` entitlement is allowed through
-- untouched. Turning it on starts REFUSING uploads on a live tenant, which is a visible product
-- behaviour change and needs the ladder tuned against real usage first.
--
-- It also carries the same known limit the other two do (Decision #58): once enforcement is on, the
-- RAISE aborts the transaction, which would roll back any denial telemetry written moments earlier
-- in the same statement — so a denial under active enforcement must be recorded by the APP layer
-- catching the `check_violation`, not by the trigger.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('storage_quota_enforced', 'false'::jsonb,
        'When false, storage quota is NOT enforced — files.fn_check_storage_quota returns without raising and every upload is allowed (fail-open). Flip to true only after the storage_megabytes ladder has been tuned against real usage; it is a deliberate human decision that starts refusing uploads.')
ON CONFLICT (key) DO NOTHING;

-- #region [files] Uploads that never finish (T&S SN2, SEC V6; CAS F15)
-- The hourly files-upload-sweep (00005060) marks a declared upload error once it has waited this long,
-- releasing its quota reservation and deleting its quarantine object; the init steps refuse a new
-- declaration while a person already has upload_pending_max_per_user of them waiting.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('upload_pending_max_hours', '24'::jsonb,
        'Hours a declared upload (pending_upload) may wait for its bytes and its complete step before the hourly files-upload-sweep marks it error and deletes its quarantine object (services/files/upload-sweep.ts; T&S SN2, V6). A positive whole number; anything else reads as 24.'),
    ('upload_scanning_max_minutes', '30'::jsonb,
        'Minutes an upload may stay scanning (claimed by its complete step) before the sweep treats the claim as dead and marks it error (T&S SN2, V6). A positive whole number; anything else reads as 30.'),
    ('upload_pending_max_per_user', '20'::jsonb,
        'The most uploads one person may have waiting to finish (pending_upload or scanning) across /files, the media picker and /contact; a new declaration past it answers 429 (services/files/declarations.ts; T&S SN2, V6). A positive whole number; anything else reads as 20.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [catalogue] The largest file sold as a product (ruling A7, Decisions #657, #659; ASSET §12)
-- A sale original's upload (purpose sale_original) is refused past this many MiB. It is read whenever
-- an upload is declared and finished, so an operator lowers it without a migration; it is never more
-- than 2147483645 bytes, the most the malware scan reads in full (saleOriginalMaxBytes). Files already
-- uploaded keep their verdicts.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('sale_original_max_mib', '2048'::jsonb,
        'The largest file a seller may upload to sell, in MiB (ruling A7, Decision #657; MARKETPLACE SC9 phase 2, Decision #659). Uploads past it are refused at declaration and on completion; the effective ceiling never passes 2147483645 bytes, the most the malware scan reads in full. A positive whole number; anything else reads as 2048.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [files] The malware rescan window (T&S SN1, SEC AV-3; Decision #621)
-- How far back the daily files-av-rescan job (00005060) reaches: an original whose last scan is
-- younger than this and was made under an older signature database is scanned again. Older files
-- keep their last verdict. A wider window rescans more bytes every day.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('av_rescan_days', '7'::jsonb,
        'Days back the daily malware rescan reaches: an original scanned within this window under an older ClamAV signature database is scanned again on the safety node (files-av-rescan, services/files/av-rescan.ts; T&S SN1, AV-3). A positive whole number; anything else reads as 7.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- finance: the developer wallet simulator gate (00001210 finance.simulate_wallet_transaction).
--
-- ⚠️ SEEDED FALSE, and unlike its three siblings above this one FAILS CLOSED: while it is false the
-- simulator raises `42501` on every call and no balance can move. Turning it on hands every
-- authenticated user a function that writes real finance.wallets balances and real
-- finance.transactions lines on the wallets they control. It exists to make the ledger debuggable,
-- not to be left on — it is a deliberate, reversible human decision requiring sign-off, never a
-- side effect of running a migration, and it should be false in any environment holding real money.
--
-- Simulated movements are always identifiable after the fact (`transactions.reason` =
-- 'simulated_<type>', `ref_table` = 'simulation', plus a finance.ledger_audit row per wallet), so
-- an environment where it was switched on can be audited rather than merely suspected.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('finance_simulation_enabled', 'false'::jsonb,
        'When false (the default), finance.simulate_wallet_transaction refuses every call. When true it lets an authenticated caller move REAL balances between wallets they control, for ledger debugging. Fail-closed; flipping it is a human decision and must stay false wherever real money is held.')
ON CONFLICT (key) DO NOTHING;

-- finance: the business plan gates (00001220 finance.fn_assert_business_entitlement, Decision #230 (e)).
--
-- Seeded TRUE (Decision #472; SBP S4): `/pricing` sells Business Pro (Stripe Billing Checkout), so a
-- Pro-gated control can always be unlocked. An environment that sells no plan (payments off) sets it
-- false, or its Pro-gated controls would ask for a plan nobody can buy (root CLAUDE.md §3.11). While true, monthly
-- invoicing (`intervaled_invoicing`), a spending ceiling or an approval threshold
-- (`pooled_wallet_full`) and managers past the plan's (`business_managers`) are refused PK402 without
-- Business Pro; while false, nothing is refused. A missing row reads as true. The split templates
-- are not behind this switch: `finance.save_split_rule` always enforces them.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('business_plan_gates_enforced', 'true'::jsonb,
        'When true, a business without Business Pro is refused PK402 for monthly invoicing (intervaled_invoicing), spending ceilings or an approval threshold (pooled_wallet_full) and managers past its plan (business_managers); a missing row reads as true (Decision #230 (e)). Seeded true since /pricing sells the plan (Decision #472; SBP S4); set false only where no plan can be bought.')
ON CONFLICT (key) DO NOTHING;


-- from the service-booking pass (Add to Projects / the 30-day draft sweep)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('service_draft_idle_days', '30'::jsonb,
        'Days of inactivity before an un-funded instantiated pipeline draft is soft-archived by projects.fn_archive_stale_service_drafts. Mirrored by DRAFT_IDLE_DAYS in @projective/types/services, which the interface reads to tell the buyer when their draft expires — the two must agree.')
ON CONFLICT (key) DO NOTHING;

-- #region Requests to sell (MARKETPLACE SC7, Decision #493 ⚖️)
-- A client's grant to sell work made on their project waits for counsel's licence wording, so the switch
-- stays off: a request can be made and declined, and a shared-ownership stage lists without a grant, but
-- no grant is recorded (catalogue.decide_sale_request refuses 55000). Never switched on by a build. The
-- royalty a maker may propose is capped at 50 % of the seller's net by the table's CHECK; the param may
-- only lower it.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('sale_grants_enabled', 'false'::jsonb,
        'When true, a client may grant a request to sell work made on their project (catalogue.decide_sale_request). Off until counsel has written the licence a grant creates (Decision #493 ⚖️); the owner switches it on per environment.'),
    ('sale_royalty_max_bp', '5000'::jsonb,
        'The highest royalty, in basis points of the seller''s net after the commission, a maker may propose to a client in a request to sell (catalogue.request_sale; 0–5000, Decision #493 (A)).')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region Copyright notices (MARKETPLACE SC8, Decision #496 ⚖️)
-- A rights-holder's public notice form waits for counsel's notice regime (the fields a valid notice
-- needs, the counter-notice, the repeat-infringer rule, the designated agent), so the switch stays off:
-- /legal/notice answers 404 and ops.file_copyright_notice refuses 55000. An operator's takedown on a
-- signed-in person's intellectual_property report, and the seller's counter-notice, work either way.
-- Never switched on by a build: the owner turns it on per environment once counsel has signed off.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('copyright_notices_enabled', 'false'::jsonb,
        'When true, a rights-holder may file a copyright notice about a listing without an account (/legal/notice, ops.file_copyright_notice). Off until counsel has written the notice regime (Decision #496 ⚖️); the owner switches it on per environment.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region Product delivery (Decision #488, ruling A8 ⚖️)
-- The refund rule's consequence of a delivery, held OFF until counsel approves the A8 words. While
-- off, a delivered product line is refunded exactly as an undelivered one; the facts it would read
-- (catalogue.entitlements.first_delivered_at and delivery_terms_accepted_at) are recorded either way.
-- Never switched on by a build: the owner turns it on per environment once counsel has signed off.
INSERT INTO security.feature_flags (key, enabled, payload)
VALUES ('finance.delivered_refund_refusal', false, jsonb_build_object(
    'description', 'When enabled, a buyer-started refund of a digital product line is refused once its entitlement records a completed delivery (catalogue.entitlements.first_delivered_at) that the buyer accepted before Pay (delivery_terms_accepted_at); a non-delivery or defective-file dispute is unaffected. MONEY DB21''s refund door reads it. Off until counsel approves ruling A8 (Decision #488).'
))
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [projects] The ghosting auto-approve (PM-GH1; Decision #337 ruling P3 D-9 (a), #599)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('submission_auto_approve_days', '14'::jsonb,
        'Days after a submission was sent for review (projects.stage_submissions.sent_at) before projects.fn_auto_approve_stale_submissions approves it, when the client has neither approved it nor asked for changes and nothing disputes its escrow (Decision #599). Mirrored in TS as SUBMISSION_AUTO_APPROVE_DAYS under a contract test; missing or not a number, 14 applies.'),
    ('submission_reminder_days', '[7, 13]'::jsonb,
        'Days after a submission was sent on which whoever can approve it is reminded that it is approved automatically (submission.awaiting_review, queued at send and cancelled when it leaves review; Decision #599). Mirrored in TS as SUBMISSION_REMINDER_DAYS; missing or not an array, [7, 13] applies.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [projects] The Fair Exit contest window (PM-WP4a; Decision #338 ruling P1, Decision #594)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('fair_exit_contest_hours', '48'::jsonb,
        'Hours each escrow a Fair Exit ends stays held before it settles at its tier (projects.fair_exit_windows), inside which its payee may contest the tier (projects.contest_fair_exit opens a ticket dispute); the dispute cooling-off (Decision #594). Read by projects.fn_fair_exit_contest_hours; missing or not a number, 48 applies, and never under 1.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [messages] How long a message's author may edit it (PROJECTS CH1)
INSERT INTO security.platform_params (key, value, description) VALUES
    ('message_edit_window_minutes', '15'::jsonb,
        'Minutes after sending in which the author may edit a room message or a DM, any number of times (comms.edit_message, PROJECTS CH1). Deleting for everyone has no window. Mirrored in TS as MESSAGE_EDIT_WINDOW_MINUTES under a parity test; missing or not a number, 15 applies.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [messages] How many messages one sender may send in a minute (T&S P2d, SEC G6)
-- The database's own throttle on comms.project_messages and comms.dm_messages, counted across both:
-- a client's 61st message inside any 60 seconds is refused PR429 (comms.tg_limit_send_rate). Twice the
-- send door's own per-process limit (MESSAGE_SEND_RULE, 30), so the door answers first on one
-- process, and this holds however many processes or direct PostgREST writes there are (#508 (h)).
INSERT INTO security.platform_params (key, value, description) VALUES
    ('message_rate_per_minute', '60'::jsonb,
        'Messages one sender may send in any 60 seconds, room messages and DMs counted together; the next is refused PR429 (comms.tg_limit_send_rate, T&S P2d, SEC G6). Only a signed-in client''s own send is held to it (server writes, seeds and auto-replies never are), and every message the sender sent in the window counts. Missing, not a whole number or under 1, 60 applies.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [messages] How long a conversation stays protected beyond an engagement (T&S P2b)
-- Decision #340 ruling T1 and #622 (B), (C): a conversation between people who were not connected
-- when it opened, or reopened from a marketplace surface, is protected for the marketplace window;
-- one whose application, invitation or engagement ended without the work going ahead stays
-- protected for the cooling-off. Two dials, so one sentence explains both.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('protected_marketplace_window_days', '30'::jsonb,
        'Days a conversation between people who were not connected when it opened (or that a Contact on a listing, a hiring request or a quote reopened between them) stays protected, closing early at their first escrow funding (comms.fn_dm_window_open, T&S P2b, Decision #622 (C)). Also how old both follows must be for a mutual follow to count as connected. Missing, not a whole number or under 1, 30 applies.'),
    ('protected_cooling_off_days', '30'::jsonb,
        'Days the conversation between the parties of an application or invitation declined, withdrawn or expired, or of a cancelled project, stays protected after it ended (projects.fn_cooling_off_projects, projects.fn_dm_engagement_protected, T&S P2b, Decision #622 (B)). Missing, not a whole number or under 1, 30 applies.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [invitations] Mailing an invitation to an address with no account (PROJECTS NO1, MK-61 ⚖️)
-- One transactional email per email invitation, or per address a buyer sends their seat link to (MK-61,
-- Decision #752), to an address no verified account holds, naming who sent it and carrying its own link.
-- On by the owner's ruling in place of counsel's (PJ-17, Decision #753), because every such mail says
-- why it came and carries a signed stop link and a wrong-recipient report. Off stops both without a
-- deploy: projects.invite_by_email then queues nothing, projects.mail_cohort_seat_link refuses
-- `mail_off`, and projects.claim_invitation_mail and projects.claim_seat_link_mail hand nothing out.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('project_invite_mail_enabled', 'true'::jsonb,
        'When true, an email invitation to an address no verified account holds is mailed once, with its /invite/<token> link (projects.invite_by_email queues it, projects.claim_invitation_mail sends it; PROJECTS NO1). On by the owner''s ruling in place of counsel''s (PJ-17, Decision #753): every such mail says why it came and carries a signed Stop these emails link and a Not meant for you report (projects.act_on_invitation_mail, comms.invite_mail_opt_outs). A buyer''s seat link goes out under the same switch, with the same two links (projects.mail_cohort_seat_link, projects.act_on_seat_link_mail; MK-61, Decision #752). Off stops the mail without a deploy; what waits stays queued.')
ON CONFLICT (key) DO NOTHING;
-- #endregion


-- #region [org] The adult-proxy model for contributors aged 13 to 17 (IDENTITY MIN2; Decision #336, ruling I4 ⚖️)
-- OFF in every seed and every environment until counsel signs the model off: while it is off the
-- database refuses every minor as a member of a team, business or enterprise. Probes switch it on
-- inside rolled-back transactions.
INSERT INTO security.feature_flags (key, enabled, payload)
VALUES ('org.minor_workspace_proxy', false, jsonb_build_object(
    'description', 'When enabled, a person aged 13 to 17 may hold a member''s seat on a business whose adult owner holds a verified vault (org.trg_workspace_member_adult), with no money right (org.fn_member_capabilities) and view-only vault access; a team''s and an enterprise''s seat stay refused (Decision #611 (A)). Off until counsel approves the proxy model (Decision #336, ruling I4).'
))
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [moderation] Content-report penalties (T&S R4, Decision #625)
-- What an actioned report costs its author, per reason, in Standing points off the 0-100 score (rungs at
-- 55 / 70 / 82 / 92), and the days before it lapses; days null never lapses. The reviewer may change
-- both, up to moderation_penalty_max. Read only by security.fn_issue_content_penalty.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('moderation_penalty_defaults', '{
        "contact_leakage": {"severity": 10, "days": 180},
        "evasion_fragmentation": {"severity": 10, "days": 180},
        "harassment": {"severity": 20, "days": 365},
        "hate": {"severity": 25, "days": 365},
        "sexual_content": {"severity": 15, "days": 180},
        "child_safety": {"severity": 50, "days": null},
        "violence": {"severity": 20, "days": 365},
        "illegal_content": {"severity": 30, "days": 365},
        "spam_or_scam": {"severity": 10, "days": 180},
        "impersonation": {"severity": 15, "days": 180},
        "intellectual_property": {"severity": 10, "days": 180},
        "other": {"severity": 5, "days": 90}
    }'::jsonb,
        'The Standing penalty an actioned report writes on its author, per report reason: {reason: {severity, days}}. Severity is points off the 0-100 Reliability Index; days is how long it stays active, null for never. A reviewer who leaves either empty gets these (security.fn_issue_content_penalty; T&S R4, Decision #625).'),
    ('moderation_image_thresholds', '{
        "FEMALE_GENITALIA_EXPOSED": 0.45, "MALE_GENITALIA_EXPOSED": 0.45, "ANUS_EXPOSED": 0.45,
        "FEMALE_BREAST_EXPOSED": 0.60, "BUTTOCKS_EXPOSED": 0.60,
        "EMAIL_ADDRESS": 0.60, "PHONE_NUMBER": 0.60, "URL": 0.60, "CREDIT_CARD": 0.60, "IBAN_CODE": 0.60
    }'::jsonb,
        'The publication gate''s thresholds, sent with every /screen/image and /screen/video request (T&S SN3, EPI §6.3, Decision #345 (e)): a NudeNet exposed label or an OCR contact entity scored at or over its number flags a picture bound for a public surface. Upper-snake names to numbers from 0 to 1; a name the node does not know fails every screen closed (its 400, the app''s 503). Missing or malformed: the node''s own env defaults, the same table. PJ_PAYMENT_HANDLE joins when the app sends its recognisers (T&S SN6).'),
    ('moderation_hosted_thresholds', '{
        "image": {"physical_violence": 0.85, "firearm_threat": 0.85, "nazi": 0.75, "confederate": 0.80,
                  "supremacist": 0.75, "terrorist": 0.75},
        "text": {"discriminatory": 0.75, "toxic": 0.85, "violent": 0.85},
        "textLanguages": ["en"]
    }'::jsonb,
        'The hosted classifier''s thresholds (Sightengine; T&S SN4, EPI §6.3, Decision #340 ruling T2 (b), (c)): image is per class of its violence and offensive-2.0 models, scored on every picture the safety node passed for a public surface; text is per class of its general text model, scored on public copy; textLanguages is sent as its lang. A class at or over its number refuses the publication or the write (422). A class left out is ignored (a combat sport, a temple''s swastika, a raised finger). Missing: these defaults (@projective/types/ops DEFAULT_MODERATION_HOSTED_THRESHOLDS); malformed: every hosted screen fails closed (503).'),
    ('moderation_tier3_review_threshold', '0.65'::jsonb,
        'Tier 3''s review threshold (T&S SN6, EPI §6.2): a message, or a sender''s fragmentation window, whose leakage (the highest Presidio score times its category weight) is at or over this is filed as an automated finding for a reviewer. From 0 to 1; missing or malformed: 0.65. A phone number with no context word scores 0.4 and stays under it; Tier 2 masks the plain ones.'),
    ('moderation_tier3_category_weights', '{
        "EMAIL_ADDRESS": 1.0, "PHONE_NUMBER": 1.0, "URL": 0.5, "CREDIT_CARD": 1.0, "IBAN_CODE": 1.0,
        "CRYPTO": 1.0, "PJ_OBFUSCATED_EMAIL": 1.0, "PJ_SPELLED_NUMBER": 1.0, "PJ_PHONE_DIGITS": 1.0,
        "PJ_PAYMENT_HANDLE": 1.0, "PJ_SOCIAL_HANDLE": 1.0, "PJ_CRYPTO_WALLET": 1.0
    }'::jsonb,
        'Tier 3''s weight per Presidio entity (T&S SN6, EPI §6.2): leakage = the highest score times its weight. An entity left out counts 0; a weight is from 0 to 1. A bare URL weighs half: Tier 2 refuses the contact hosts, and a portfolio link is not leakage. Missing or malformed: these.'),
    ('moderation_fragment_window', '{"minutes": 5, "max_messages": 8}'::jsonb,
        'Tier 3''s fragmentation window (T&S SN6, Decision #340 ruling T2.2): a sender''s protected messages into the same room or conversation in the last minutes (1–60), at most max_messages (2–50), joined and scored together, so a number split across messages is seen whole. Missing or malformed: 5 minutes, 8 messages.'),
    ('moderation_penalty_max', '{"severity": 50, "days": 730}'::jsonb,
        'The most a reviewer may set on one content penalty: severity points and days before it lapses (security.fn_issue_content_penalty refuses more with 22023). Missing: 50 and 730. Only a reason''s default may never lapse (T&S R4, Decision #625).')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region Discovery Score (Decisions #670, #675)
-- The score a freelancer or team needs, beside the marketplace eligibility gate, to appear on
-- Explore's curated people rails (search.discovery_readiness.rail_eligible): 50, the Emerging floor —
-- Phase 1's 40 and ten growth points (Decision #675, re-ruled 2026-12-03). finance-model.md §16.7.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('discovery_rail_min_score', '50'::jsonb,
        'The Discovery Score (0-100) a freelancer or team needs, with the marketplace eligibility gate, to appear on Explore''s curated people rails: 50 is the Emerging floor, Phase 1''s 40 and ten growth points. It never moves ranking (Decisions #670, #675).')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [security] How long withdrawals wait after a two-step reset (IDENTITY MFA3, Decision #612 (B))
-- An operator who turns a person's two-step verification off (security.record_mfa_reset) starts this
-- hold: finance.fn_safety_hold holds every withdrawal of theirs until it ends, whatever
-- aml_safety_hold_enabled says, so an account taken over through a false reset request cannot be
-- emptied at once.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('mfa_reset_hold_hours', '72'::jsonb,
        'Hours a person''s withdrawals wait after an operator resets their two-step verification (the user.mfa_reset audit row; Decision #612 (B)). An account-takeover guard read by finance.fn_safety_hold outside the AML switch. A whole number, 0 turns it off; missing or malformed: 72.')
ON CONFLICT (key) DO NOTHING;
-- #endregion

-- #region [security] How fresh a two-step code must be for a sensitive action (IDENTITY MFA2, Decision #729)
-- The six actions of ruling I3 and #451 (a withdrawal, a payout-account change, an ownership
-- transfer, a co-owner grant, an erasure, a change of sign-in address) need a code from an
-- authenticator given within this many minutes: the route reads the token's amr against it, and
-- security.fn_assert_step_up (00001001) does the same inside the door.
INSERT INTO security.platform_params (key, value, description) VALUES
    ('step_up_window_minutes', '10'::jsonb,
        'How many minutes (a whole number, 1–60) a two-step code stays fresh for the six sensitive actions: a withdrawal, a payout-account change, an ownership transfer, a co-owner grant, an erasure and a change of sign-in address. The route guard and security.fn_assert_step_up both read it against the token''s amr totp time. Missing or malformed: 10 (Decision #729).')
ON CONFLICT (key) DO NOTHING;
-- #endregion
