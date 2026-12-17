-- Seed: finance billing plans, entitlement matrix, standing commission tiers
-- (from 20260724112000). Plans MUST precede plan_entitlements (resolved by plan code);
-- standing_commission_tiers FKs org.standing_levels(level) (seeded in 00005020).

-- Prices are the owner's list of 2026-10-30 (Decision #252, ruling S2; finance-model.md §1.3, §16.1).
-- A seat-priced plan names its included seats and the monthly price of each further seat; its seat
-- entitlement below is unlimited, so the seats are billed, never capped.
INSERT INTO finance.plans
    (code, label, audience, tier, price_cents, currency, billing_interval, is_custom_priced, per_seat_cents, included_seats, is_default, sort_order, pricing_note) VALUES
    ('individual_free', 'Free',            'individual',   'free',       0, 'GBP', 'monthly', false, NULL, NULL, true,  10,
        'The universal baseline every account holds. A freelancer is a superset of a client, so this plan carries the full BUYER baseline too — there is no separate client plan.'),
    ('individual_pro',  'Pro',             'individual',   'pro',     1299, 'GBP', 'monthly', false, NULL, NULL, false, 20,
        '£12.99/mo or £99/yr. Accelerates footprint + distribution. Never accelerates reputation.'),
    ('team_free',       'Team',            'team',         'free',       0, 'GBP', 'monthly', false, NULL, NULL, true,  30,
        'Attached to a team, not a person. 3 seats and a 15/wk proposal pool the team shares. A team must hold >= 2 members to send proposals.'),
    ('team_pro',        'Pro Team',        'team',         'pro',     2900, 'GBP', 'monthly', false,  350,   10, false, 40,
        '£29/mo or £280/yr per team: 10 seats included, then £3.50 a seat a month.'),
    ('team_agency',     'Agency',          'team',         'enterprise', 8900, 'GBP', 'monthly', false, 600, 15, false, 45,
        '£89/mo: 15 seats included, then £6.00 a seat a month; annual by custom contract. Footprint and tools only — never capacity, Standing or an unlimited proposal pool (Decision #252).'),
    ('business_free',   'Business',        'business',     'free',       0, 'GBP', 'monthly', false, NULL, NULL, true,  50,
        'Attached to a business. Pooled wallet in basic mode.'),
    ('business_pro',    'Business Pro',    'business',     'pro',     3900, 'GBP', 'monthly', false,  400,   10, false, 60,
        '£39/mo or £380/yr per business: 10 managers included, then £4.00 a manager a month.'),
    ('enterprise',    'Enterprise',    'enterprise', 'enterprise', 8900, 'GBP', 'monthly', false,  600,   15, false, 70,
        '£89/mo: 15 seats included, then £6.00 a seat a month; annual by custom contract (Agency''s figures, Decision #252, ruling S2). Its contract may agree a rate through finance.negotiated_rates, never a plan perk.'),
    ('enterprise_free','Enterprise (draft)', 'enterprise', 'free', 0, 'GBP', 'monthly', false, NULL, NULL, true, 65,
        'Free-to-draft. An enterprise may be created and configured at no cost; going active and adding seats requires the Enterprise subscription — the same draft-first pattern used everywhere else.')
ON CONFLICT (code) DO NOTHING;

-- One price per plan × interval (SBP S2). The monthly row mirrors plans.price_cents, the catalogue's
-- headline, for every priced plan (a free plan's 0 is a real price); probe agency_plan.sql holds the
-- two equal. Annual rows exist only where the owner ruled one; Agency and Enterprise are annual by
-- custom contract, so they have none. No row, or a NULL price, means the interval is not offered.
INSERT INTO finance.plan_prices (plan_id, billing_interval, price_cents, currency)
SELECT p.id, 'monthly', p.price_cents, p.currency
FROM finance.plans p
WHERE p.price_cents IS NOT NULL
ON CONFLICT (plan_id, billing_interval) WHERE is_active DO NOTHING;

INSERT INTO finance.plan_prices (plan_id, billing_interval, price_cents, currency)
SELECT p.id, 'annual', v.price, 'GBP'
FROM finance.plans p
JOIN (VALUES ('individual_pro', 9900), ('team_pro', 28000), ('business_pro', 38000)) AS v(code, price)
  ON v.code = p.code
ON CONFLICT (plan_id, billing_interval) WHERE is_active DO NOTHING;

-- Individual Free — the universal baseline (buyer + seller).
INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('private_drafts',            'limit', NULL::integer, true,  false, 'none',          10000, 'Unlimited private drafting — you are never charged to think.'),
    ('active_public_projects',    'limit', 3,             false, false, 'none',          10000, 'Concurrent LIVE public postings as a client.'),
    ('published_listings',        'limit', NULL,          false, false, 'standing_base', 10000, 'Earned footprint: 10 at L1, scaling to 50 at L5 (org.standing_levels.listing_base).'),
    ('weekly_proposals',          'limit', 15,            false, false, 'standing_bonus',10000, 'Base 15/wk + the rung bonus (Decision #772). Anti-spam ceiling, not a paywall.'),
    ('proposal_buffer_per_10h',   'limit', 2,             false, false, 'none',          10000, 'The most that can be sent in one cycle: 2 every 10 hours, within the weekly allowance (Decision #772). The cycle''s length is proposal_buffer_window_hours.'),
    ('teams_owned',               'limit', 3,             false, false, 'none',          10000, NULL),
    ('businesses_owned',          'limit', 1,             false, false, 'none',          10000, NULL),
    ('teams_joined',              'limit', NULL,          true,  false, 'none',          10000, 'Uncapped by owner directive — joining is viral; capping it would hurt growth.'),
    ('businesses_joined',         'limit', NULL,          true,  false, 'none',          10000, 'Uncapped, same reasoning.'),
    ('promoted_placement',        'flag',  NULL,          false, false, 'none',          10000, NULL),
    ('advanced_analytics',        'flag',  NULL,          false, false, 'none',          10000, 'Basic analytics remain free.'),
    ('discovery_boost',           'flag',  NULL,          false, false, 'none',          10000, 'RETIRED (Decision #454): never read. The availability/new-talent Discovery Boost is EARNED, not sold, on every plan.'),
    ('instant_payouts_included',  'flag',  NULL,          false, false, 'none',          10000, 'Available pay-per-use on Free.'),
    ('storage_megabytes',         'limit', 25600,         false, false, 'none',          10000, '25 GiB of stored assets. MEBIBYTES, never bytes: limit_value is integer and 25 GB in bytes (26,843,545,600) overflows int4.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'individual_free'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

-- Individual Pro — £12.99/mo. Raises the ceiling; never removes it.
INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('private_drafts',            'limit', NULL::integer, true,  false, 'none',          10000, NULL),
    ('active_public_projects',    'limit', 15,            false, false, 'none',          10000, NULL),
    ('published_listings',        'limit', NULL,          false, false, 'standing_base', 20000, 'DOUBLE the rung base — Pro accelerates what you earned, it does not replace it.'),
    ('weekly_proposals',          'limit', 45,            false, false, 'standing_bonus',10000, 'Base 45/wk + the rung bonus (Decision #772). Still a ceiling.'),
    ('proposal_buffer_per_10h',   'limit', 5,             false, false, 'none',          10000, '5 every 10 hours, within the weekly allowance (Decision #772).'),
    ('teams_owned',               'limit', 6,             false, false, 'none',          10000, 'Owning more entities does NOT power them — each entity pays for its own muscle.'),
    ('businesses_owned',          'limit', 3,             false, false, 'none',          10000, NULL),
    ('teams_joined',              'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('businesses_joined',         'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('promoted_placement',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('advanced_analytics',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('discovery_boost',           'flag',  NULL,          false, false, 'none',          10000, 'RETIRED (Decision #454): organic ranking is never for sale; nothing reads this flag. Pro''s paid visibility is promoted_placement.'),
    ('instant_payouts_included',  'flag',  NULL,          false, true,  'none',          10000, 'Instant payout fee magnitude remains TBD platform-wide (Decision #55).'),
    ('storage_megabytes',         'limit', 153600,        false, false, 'none',          10000, '150 GiB — 6x the free tier. Storage is a footprint lever, so Pro raises the ceiling rather than removing it.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'individual_pro'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

-- Team Free / Pro Team — attached to the TEAM, not to its owner.
INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('team_seats',                'limit', 3,             false, false, 'none',          10000, '3 seats, a cap (Decision #252, ruling S2). A team needs >= 2 members before it may send proposals.'),
    ('team_public_projects',      'limit', 2,             false, false, 'none',          10000, NULL),
    ('published_listings',        'limit', NULL,          false, false, 'standing_base', 10000, NULL),
    ('weekly_proposals',          'limit', 15,            false, false, 'standing_bonus',10000, 'A 15/wk pool the team shares (Decision #772): a team''s application spends the team''s allowance, never a member''s (ruling S2).'),
    ('proposal_buffer_per_10h',   'limit', 2,             false, false, 'none',          10000, '2 every 10 hours for the whole team (Decision #772).'),
    ('split_template_co_op',      'flag',  NULL,          false, true,  'none',          10000, 'Co-op (equal, with an optional vault cut) is free.'),
    ('split_template_finders_fee','flag',  NULL,          false, false, 'none',          10000, 'Finder''s fee is a Pro Team template (Decision #226 (d)).'),
    ('split_template_benevolent_dictator','flag', NULL,   false, false, 'none',          10000, 'Benevolent dictator is a Pro Team template (Decision #226 (d)).'),
    ('advanced_analytics',        'flag',  NULL,          false, false, 'none',          10000, NULL),
    ('promoted_placement',        'flag',  NULL,          false, false, 'none',          10000, NULL),
    ('storage_megabytes',         'limit', 25600,         false, false, 'none',          10000, 'The team vault gets its own 25 GiB — it is metered against the TEAM, not against its owner''s personal library.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'team_free'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('team_seats',                'limit', NULL::integer, true,  false, 'none',          10000, 'Never capped: 10 seats come with the plan, each further seat bills £3.50 a month (finance.plans.included_seats / per_seat_cents; ruling S2).'),
    ('team_public_projects',      'limit', 15,            false, false, 'none',          10000, NULL),
    ('published_listings',        'limit', NULL,          false, false, 'standing_base', 20000, NULL),
    ('weekly_proposals',          'limit', 45,            false, false, 'standing_bonus',10000, 'A dedicated 45/wk team pool, separate from members'' personal allowances (Decision #772).'),
    ('proposal_buffer_per_10h',   'limit', 5,             false, false, 'none',          10000, '5 every 10 hours for the whole team (Decision #772).'),
    ('split_template_co_op',      'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('split_template_finders_fee','flag',  NULL,          false, true,  'none',          10000, NULL),
    ('split_template_benevolent_dictator','flag', NULL,   false, true,  'none',          10000, NULL),
    ('advanced_analytics',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('promoted_placement',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('storage_megabytes',         'limit', 512000,        false, false, 'none',          10000, '500 GiB of shared team assets.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'team_pro'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

-- Agency — £89/mo, 15 seats included, then £6.00 a seat (Decision #252, rulings S1–S4 and the
-- 2026-11-27 storage ruling). Every Pro Team entitlement, raised where the owner ruled. It buys
-- footprint and tools only: no discovery_boost row (ranking is never bought, Decision #178 (a)), a
-- proposal pool that is finite and never seat-scaled, and nothing that touches Standing.
-- API access and the account manager are Planned (PRODUCT_SPEC §7 "Agency scale"), so neither is
-- seeded; a negotiated rate is a contract (finance.negotiated_rates), never a plan flag.
INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('team_seats',                'limit', NULL::integer, true,  false, 'none',          10000, 'Never capped: 15 seats come with the plan, each further seat bills £6.00 a month (finance.plans.included_seats / per_seat_cents).'),
    ('team_public_projects',      'limit', NULL,          true,  false, 'none',          10000, 'Unlimited concurrent public projects — footprint, which a plan may sell (ruling S2).'),
    ('published_listings',        'limit', NULL,          false, false, 'standing_base', 20000, NULL),
    ('weekly_proposals',          'limit', 300,           false, false, 'standing_bonus',10000, 'A dedicated 300/wk pool + the rung bonus: FINITE and never scaled by seats, or the largest roster would crowd every shortlist (ruling S3; SUBSCRIPTIONS_AUDIT §2.2).'),
    ('proposal_buffer_per_10h',   'limit', 18,            false, false, 'none',          10000, '18 returned every 10 hours (ruling S3).'),
    ('split_template_co_op',      'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('split_template_finders_fee','flag',  NULL,          false, true,  'none',          10000, NULL),
    ('split_template_benevolent_dictator','flag', NULL,   false, true,  'none',          10000, NULL),
    ('advanced_analytics',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('promoted_placement',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('custom_treasury_export',    'flag',  NULL,          false, true,  'none',          10000, 'ERP-format treasury exports, a tool (ruling S4): refused PK402 → 402 without it, like a split template.'),
    ('audit_log_retention_days',  'limit', 730,           false, false, 'none',          10000, NULL),
    ('storage_megabytes',         'limit', 2048000,       false, false, 'none',          10000, '2 000 GiB, 4x Pro Team, FINITE (ruled 2026-11-27): an agency''s shared production archive. Refused past the cap, never billed.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'team_agency'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

-- Business Free / Business Pro — attached to the BUSINESS. KYB (L3) still gates the pooled wallet.
INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('business_public_projects',  'limit', 3,             false, false, 'none',          10000, NULL),
    ('business_managers',         'limit', 2,             false, false, 'none',          10000, 'Admins and members who hold manage_projects; pending invitations count. Observers are not managers.'),
    ('private_drafts',            'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('pooled_wallet_full',        'flag',  NULL,          false, false, 'none',          10000, 'Basic pooled wallet only. KYB verification remains a SEPARATE gate — never sold.'),
    ('intervaled_invoicing',      'flag',  NULL,          false, false, 'none',          10000, NULL),
    ('departments',               'limit', 0,             false, false, 'none',          10000, NULL),
    ('advanced_analytics',        'flag',  NULL,          false, false, 'none',          10000, NULL),
    ('storage_megabytes',         'limit', 25600,         false, false, 'none',          10000, 'The business pool gets its own 25 GiB, metered against the BUSINESS.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'business_free'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('business_public_projects',  'limit', 25,            false, false, 'none',          10000, NULL),
    ('business_managers',         'limit', NULL::integer, true,  false, 'none',          10000, 'Never capped: 10 managers come with the plan, each further manager bills £4.00 a month (finance.plans.included_seats / per_seat_cents; ruling S2).'),
    ('private_drafts',            'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('pooled_wallet_full',        'flag',  NULL,          false, true,  'none',          10000, 'Full pooled wallet + spending caps. Still requires KYB.'),
    ('intervaled_invoicing',      'flag',  NULL,          false, true,  'none',          10000, 'Monthly consolidated invoicing (finance-model.md §Invoicing).'),
    ('departments',               'limit', 5,             false, false, 'none',          10000, 'Light departmental scoping; full isolation is the Enterprise tier.'),
    ('advanced_analytics',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('promoted_placement',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('storage_megabytes',         'limit', 512000,        false, false, 'none',          10000, '500 GiB — matches Pro Team; a buyer accumulates briefs and deliverables at a comparable rate.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'business_pro'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

-- Enterprise (draft, free) — create and configure at no cost.
INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('enterprise_seats',        'limit', 3,             false, false, 'none',          10000, 'Enough to configure and evaluate; going active needs the paid tier.'),
    ('enterprise_businesses',   'limit', 1,             false, false, 'none',          10000, NULL),
    ('departments',               'limit', 2,             false, false, 'none',          10000, NULL),
    ('private_drafts',            'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('active_public_projects',    'limit', 1,             false, false, 'none',          10000, NULL),
    ('storage_megabytes',         'limit', 25600,         false, false, 'none',          10000, 'Draft-tier storage: enough to configure and evaluate. The paid Enterprise plan holds 2 000 GiB.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'enterprise_free'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

-- Enterprise (paid) — £89/mo, 15 seats included, then £6.00 a seat: Agency's figures (ruling S2).
INSERT INTO finance.plan_entitlements (plan_id, entitlement_key, kind, limit_value, is_unlimited, flag_value, scaling, multiplier_bp, note)
SELECT p.id, v.k::finance.entitlement_key, v.kind::finance.entitlement_kind, v.lim, v.unl, v.flg, v.scal::finance.entitlement_scaling, v.mult, v.note
FROM finance.plans p, (VALUES
    ('enterprise_seats',        'limit', NULL::integer, true,  false, 'none',          10000, 'Never capped: 15 seats come with the plan, each further seat bills £6.00 a month (finance.plans.included_seats / per_seat_cents; ruling S2).'),
    ('enterprise_businesses',   'limit', NULL,          true,  false, 'none',          10000, 'Unlimited businesses nested under the enterprise.'),
    ('departments',               'limit', NULL,          true,  false, 'none',          10000, 'Full departmental isolation — Marketing sees only marketing pipelines.'),
    ('business_public_projects',  'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('business_managers',         'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('private_drafts',            'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('active_public_projects',    'limit', NULL,          true,  false, 'none',          10000, NULL),
    ('pooled_wallet_full',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('intervaled_invoicing',      'flag',  NULL,          false, true,  'none',          10000, 'Consolidated statement across every department.'),
    ('advanced_analytics',        'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('sso_enabled',               'flag',  NULL,          false, true,  'none',          10000, 'SAML/OIDC domain discovery (PRODUCT_SPEC.md §Enterprise SSO).'),
    ('api_access',                'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('audit_log_retention_days',  'limit', 730,           false, false, 'none',          10000, NULL),
    ('dedicated_support',         'flag',  NULL,          false, true,  'none',          10000, NULL),
    ('negotiated_platform_fee',   'flag',  NULL,          false, true,  'none',          10000, 'The ONE place the stage commission may flex — via finance.negotiated_rates, admin-approved.'),
    ('storage_megabytes',         'limit', 2048000,       false, false, 'none',          10000, '2 000 GiB, FINITE (Decision #252, ruled 2026-11-27): Agency''s figure, since two plans with one price keep one footprint. Unlimited bytes at a fixed price was the ladder''s only uncapped cost.')
) AS v(k, kind, lim, unl, flg, scal, mult, note)
WHERE p.code = 'enterprise'
ON CONFLICT (plan_id, entitlement_key) DO NOTHING;

-- One marketplace commission for everybody: 8% (Model 1B-A, Decision #764). Standing no longer moves
-- it, so a rung is earned on quality alone; the column and its rows stay (the Additive Rule) and every
-- reader keeps resolving the rate through finance.fn_effective_commission_bp.
INSERT INTO finance.standing_commission_tiers (level, marketplace_commission_bp, platform_fee_bp, note) VALUES
    (1, 800, NULL, '8%, the one marketplace commission (finance-model.md §1.2).'),
    (2, 800, NULL, '8%. Standing does not change the commission (Decision #764).'),
    (3, 800, NULL, '8%. Standing does not change the commission (Decision #764).'),
    (4, 800, NULL, '8%. Standing does not change the commission (Decision #764).'),
    (5, 800, NULL, '8%. Standing does not change the commission (Decision #764).')
ON CONFLICT (level) DO NOTHING;
