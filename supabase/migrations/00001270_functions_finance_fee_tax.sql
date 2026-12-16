-- =============================================================================================
-- 00001270_functions_finance_fee_tax.sql — the tax inside the platform's own fees (LEGAL_COMPLIANCE
-- LG8, Decisions #490 (a), #626, #649; finance-model.md §9).
--
-- The fees are tax-inclusive (#626 (A)): the stage commission and a product line's commission
-- stay the figures they are, and where Projective must charge tax on one, the tax sits inside it. The
-- client's service fee (Decision #764) requests no tax here: its VAT treatment waits for the accountant.
-- The
-- money doors that earn a fee call finance.fn_request_fee_tax once (a no-op while
-- `platform_fee_tax_enabled` is off, which it is everywhere); the `finance-fee-tax` job claims each
-- request (finance.claim_fee_taxes), asks Stripe Tax for the tax inside the fee for its customer at
-- their billing address, and writes it (finance.record_fee_tax), moving that much of the fee from
-- `fee_revenue` to `tax_payable` in the journal. The doors that give a fee back call
-- finance.fn_reverse_fee_tax, which moves the charge's tax back pro rata. No payout, balance or
-- escrow figure changes, on or off. ⚖️ The switch stays off until counsel and an accountant confirm
-- the place of supply, the registrations and the reverse charge (E2.23), and the product tax code
-- (`platform_fee_tax_code`, seeded unset) is the owner's and the accountant's to choose.
-- =============================================================================================

-- #region 1. The switch, the code and the customer
-- `security.platform_params.platform_fee_tax_enabled`, seeded off. Missing reads as off.
CREATE OR REPLACE FUNCTION finance.fn_fee_tax_on()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((SELECT p.value = 'true'::jsonb FROM security.platform_params p
                      WHERE p.key = 'platform_fee_tax_enabled'), false);
$$;

-- `platform_fee_tax_code`: the Stripe product tax code the platform's fees are calculated under, or
-- NULL while nobody has chosen one (seeded unset: a legal classification, never guessed).
CREATE OR REPLACE FUNCTION finance.fn_fee_tax_code()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT (SELECT CASE WHEN pg_catalog.jsonb_typeof(p.value) = 'string' AND (p.value #>> '{}') ~ '^txcd_[0-9]{8}$'
                        THEN p.value #>> '{}' END
              FROM security.platform_params p WHERE p.key = 'platform_fee_tax_code');
$$;

-- Where a fee's customer is, for Stripe Tax: their own billing record (finance.buyer_details), a
-- business identity first (it carries the VAT ID a reverse charge needs), then a personal one; for a
-- team, the team's own record, else its owner's. Failing every record, the profile's country alone.
-- `{country: null}` when nothing names one: the fee is then `unlocated`, never guessed.
CREATE OR REPLACE FUNCTION finance.fn_fee_tax_customer(p_kind text, p_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH person AS (
        SELECT CASE WHEN p_kind = 'team' THEN (SELECT t.owner_user_id FROM org.teams t WHERE t.id = p_id)
                    ELSE p_id END AS user_id
    ), billing AS (
        SELECT b.* FROM finance.buyer_details b, person
         WHERE (b.owner_type IN ('user', 'freelancer') AND b.owner_id = person.user_id)
            OR (p_kind = 'team' AND b.owner_type = 'team' AND b.owner_id = p_id)
         ORDER BY (b.owner_type = 'team') DESC,
                  (b.context_kind = 'business'
                   AND NULLIF(pg_catalog.btrim(COALESCE(b.business_address_country, '')), '') IS NOT NULL) DESC,
                  b.updated_at DESC, b.id
         LIMIT 1
    )
    SELECT COALESCE(
        (SELECT CASE WHEN b.context_kind = 'business'
                     THEN pg_catalog.jsonb_build_object(
                              'country', b.business_address_country, 'state', b.business_address_state,
                              'city', b.business_address_city, 'postcode', b.business_address_postcode,
                              'line1', b.business_address_line_1, 'taxId', b.business_tax_id)
                     ELSE pg_catalog.jsonb_build_object(
                              'country', b.personal_address_country, 'state', b.personal_address_state,
                              'city', b.personal_address_city, 'postcode', b.personal_address_postcode,
                              'line1', b.personal_address_line_1, 'taxId', NULL) END
           FROM billing b),
        (SELECT pg_catalog.jsonb_build_object('country', u.country, 'state', NULL, 'city', NULL,
                                              'postcode', NULL, 'line1', NULL, 'taxId', NULL)
           FROM org.users_public u, person WHERE u.user_id = person.user_id),
        pg_catalog.jsonb_build_object('country', NULL));
$$;
-- #endregion

-- #region 2. The money doors' two hooks
-- Request the tax inside a fee just earned: one charge per escrow or product line, for its customer
-- (the payee: `freelancer` or `person` is a person, `team` a team; or the product's seller). A no-op
-- while the switch is off, for a fee of 0, and for a source that already has its charge.
CREATE OR REPLACE FUNCTION finance.fn_request_fee_tax(
    p_source text, p_id uuid, p_fee bigint, p_currency text, p_customer_kind text, p_customer_id uuid
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NOT finance.fn_fee_tax_on() OR COALESCE(p_fee, 0) <= 0 OR p_id IS NULL OR p_customer_id IS NULL THEN
        RETURN;
    END IF;
    INSERT INTO finance.fee_taxes (kind, source, escrow_id, order_line_id, promotion_charge_id, customer_kind, customer_id,
                                   currency, fee_minor)
    VALUES ('charge', p_source,
            CASE WHEN p_source = 'escrow' THEN p_id END,
            CASE WHEN p_source = 'order_line' THEN p_id END,
            CASE WHEN p_source = 'promotion' THEN p_id END,
            CASE WHEN p_customer_kind = 'team' THEN 'team' ELSE 'person' END,
            p_customer_id, pg_catalog.upper(p_currency), p_fee)
    ON CONFLICT DO NOTHING;
END;
$$;

-- Settle one reversal of a charge that is no longer `requested`: the charge's tax pro rata to the fee
-- given back (the last reversal takes exactly what is left, so the parts never drift from the whole),
-- moved back from `tax_payable` to `fee_revenue`. A charge on which no tax was due gives back none.
CREATE OR REPLACE FUNCTION finance.fn_settle_fee_tax_reversal(p_reversal uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_rev finance.fee_taxes;
    v_charge finance.fee_taxes;
    v_fee_done bigint;
    v_tax_done bigint;
    v_tax bigint;
BEGIN
    SELECT * INTO v_rev FROM finance.fee_taxes WHERE id = p_reversal AND kind = 'reversal' FOR UPDATE;
    IF NOT FOUND OR v_rev.state <> 'requested' THEN
        RETURN;
    END IF;
    SELECT * INTO v_charge FROM finance.fee_taxes WHERE id = v_rev.charge_id;
    IF v_charge.state = 'requested' THEN
        RETURN;
    END IF;
    IF v_charge.state <> 'recorded' THEN
        UPDATE finance.fee_taxes SET state = v_charge.state, recorded_at = pg_catalog.now(),
               jurisdiction = v_charge.jurisdiction, rate_percent = v_charge.rate_percent
         WHERE id = v_rev.id;
        RETURN;
    END IF;
    SELECT COALESCE(pg_catalog.sum(r.fee_minor), 0), COALESCE(pg_catalog.sum(r.tax_minor), 0)
      INTO v_fee_done, v_tax_done
      FROM finance.fee_taxes r
     WHERE r.charge_id = v_charge.id AND r.kind = 'reversal' AND r.id <> v_rev.id AND r.state <> 'requested';
    v_tax := CASE WHEN v_fee_done + v_rev.fee_minor >= v_charge.fee_minor
                  THEN v_charge.tax_minor - v_tax_done
                  ELSE LEAST((v_charge.tax_minor * v_rev.fee_minor) / v_charge.fee_minor, v_charge.tax_minor - v_tax_done) END;
    v_tax := GREATEST(v_tax, 0);
    UPDATE finance.fee_taxes
       SET state = CASE WHEN v_tax > 0 THEN 'recorded' ELSE 'not_due' END, tax_minor = v_tax,
           recorded_at = pg_catalog.now(), rate_percent = v_charge.rate_percent,
           jurisdiction = v_charge.jurisdiction, reverse_charge = v_charge.reverse_charge,
           tax_code = v_charge.tax_code, calculation_ref = v_charge.calculation_ref,
           customer_country = v_charge.customer_country, customer_tax_id = v_charge.customer_tax_id
     WHERE id = v_rev.id;
    IF v_tax > 0 THEN
        PERFORM finance.fn_journal_move('fee_taxes', v_rev.id, v_rev.currency, 'tax_payable', 'fee_revenue', v_tax);
    END IF;
END;
$$;

-- A door gave back `p_fee_back` of a fee: write a reversal of its charge (capped at what is not yet
-- given back) and settle it now, or once the charge is recorded. A no-op where the fee has no charge
-- (it was earned while the switch was off), whatever the switch says now.
CREATE OR REPLACE FUNCTION finance.fn_reverse_fee_tax(p_source text, p_id uuid, p_fee_back bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_charge finance.fee_taxes;
    v_given bigint;
    v_back bigint;
    v_id uuid;
BEGIN
    IF COALESCE(p_fee_back, 0) <= 0 OR p_id IS NULL THEN
        RETURN;
    END IF;
    SELECT * INTO v_charge FROM finance.fee_taxes t
     WHERE t.kind = 'charge'
       AND ((p_source = 'escrow' AND t.escrow_id = p_id) OR (p_source = 'order_line' AND t.order_line_id = p_id))
     FOR UPDATE;
    IF NOT FOUND THEN
        RETURN;
    END IF;
    SELECT COALESCE(pg_catalog.sum(r.fee_minor), 0) INTO v_given
      FROM finance.fee_taxes r WHERE r.charge_id = v_charge.id AND r.kind = 'reversal';
    v_back := LEAST(p_fee_back, v_charge.fee_minor - v_given);
    IF v_back <= 0 THEN
        RETURN;
    END IF;
    INSERT INTO finance.fee_taxes (kind, charge_id, source, escrow_id, order_line_id, customer_kind, customer_id,
                                   currency, fee_minor)
    VALUES ('reversal', v_charge.id, v_charge.source, v_charge.escrow_id, v_charge.order_line_id,
            v_charge.customer_kind, v_charge.customer_id, v_charge.currency, v_back)
    RETURNING id INTO v_id;
    PERFORM finance.fn_settle_fee_tax_reversal(v_id);
END;
$$;
-- #endregion

-- #region 3. The job's doors (service role)
-- Claim up to p_limit charges due, oldest first, each leased for 15 minutes, with its customer's
-- location and the tax code. Nothing while no tax code is set: `{tax_code: null, claims: []}`.
CREATE OR REPLACE FUNCTION finance.claim_fee_taxes(p_limit integer DEFAULT 20)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_code text := finance.fn_fee_tax_code();
    v_out jsonb := '[]'::jsonb;
    r record;
BEGIN
    IF v_code IS NULL THEN
        RETURN pg_catalog.jsonb_build_object('tax_code', NULL, 'claims', v_out);
    END IF;
    FOR r IN
        SELECT t.* FROM finance.fee_taxes t
         WHERE t.kind = 'charge' AND t.state = 'requested' AND t.next_attempt_at <= pg_catalog.now()
         ORDER BY t.requested_at, t.id
         LIMIT GREATEST(LEAST(COALESCE(p_limit, 20), 100), 1)
         FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE finance.fee_taxes
           SET attempts = attempts + 1, next_attempt_at = pg_catalog.now() + interval '15 minutes'
         WHERE id = r.id;
        v_out := v_out || pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
            'id', r.id, 'fee_minor', r.fee_minor, 'currency', r.currency,
            'customer_kind', r.customer_kind, 'customer_id', r.customer_id,
            'customer', finance.fn_fee_tax_customer(r.customer_kind, r.customer_id),
            'attempt', r.attempts + 1));
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('tax_code', v_code, 'claims', v_out);
END;
$$;

-- Write what Stripe Tax answered for a claimed charge: the tax inside the fee (0 ≤ tax ≤ fee), its
-- rate and jurisdiction, a reverse charge, the calculation, and where the customer was located. Moves
-- the tax from `fee_revenue` to `tax_payable`, then settles any reversal that waited for it. Answers
-- `{state}`; a charge no longer `requested` is left as it is (`{state, replayed: true}`).
CREATE OR REPLACE FUNCTION finance.record_fee_tax(
    p_id uuid, p_tax_minor bigint, p_rate_percent numeric, p_jurisdiction text, p_reverse_charge boolean,
    p_calculation_ref text, p_country text, p_tax_id text, p_tax_code text
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row finance.fee_taxes;
    v_state text;
    r record;
BEGIN
    SELECT * INTO v_row FROM finance.fee_taxes WHERE id = p_id AND kind = 'charge' FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'fee_tax_unknown' USING ERRCODE = '22023';
    END IF;
    IF v_row.state <> 'requested' THEN
        RETURN pg_catalog.jsonb_build_object('state', v_row.state, 'replayed', true);
    END IF;
    IF p_tax_minor IS NULL OR p_tax_minor < 0 OR p_tax_minor > v_row.fee_minor THEN
        RAISE EXCEPTION 'fee_tax_invalid' USING ERRCODE = '22023';
    END IF;
    v_state := CASE WHEN p_tax_minor > 0 THEN 'recorded' ELSE 'not_due' END;
    UPDATE finance.fee_taxes
       SET state = v_state, tax_minor = p_tax_minor, rate_percent = p_rate_percent,
           jurisdiction = NULLIF(pg_catalog.left(COALESCE(p_jurisdiction, ''), 160), ''),
           reverse_charge = COALESCE(p_reverse_charge, false), calculation_ref = p_calculation_ref,
           customer_country = pg_catalog.upper(NULLIF(p_country, '')), customer_tax_id = NULLIF(p_tax_id, ''),
           tax_code = p_tax_code, recorded_at = pg_catalog.now(), last_error = NULL
     WHERE id = p_id;
    IF p_tax_minor > 0 THEN
        PERFORM finance.fn_journal_move('fee_taxes', p_id, v_row.currency,
            CASE WHEN v_row.source = 'promotion' THEN 'promotion_revenue' ELSE 'fee_revenue' END, 'tax_payable', p_tax_minor);
    END IF;
    FOR r IN SELECT x.id FROM finance.fee_taxes x
              WHERE x.charge_id = p_id AND x.kind = 'reversal' AND x.state = 'requested'
              ORDER BY x.requested_at, x.id
    LOOP
        PERFORM finance.fn_settle_fee_tax_reversal(r.id);
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('state', v_state);
END;
$$;

-- A claimed charge whose customer has no billing country: nothing can be calculated, so it is
-- `unlocated` with no tax, and any reversal waiting for it too.
CREATE OR REPLACE FUNCTION finance.mark_fee_tax_unlocated(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    r record;
BEGIN
    UPDATE finance.fee_taxes SET state = 'unlocated', recorded_at = pg_catalog.now(), last_error = NULL
     WHERE id = p_id AND kind = 'charge' AND state = 'requested';
    IF NOT FOUND THEN
        RETURN pg_catalog.jsonb_build_object('state', (SELECT t.state FROM finance.fee_taxes t WHERE t.id = p_id),
                                             'replayed', true);
    END IF;
    FOR r IN SELECT x.id FROM finance.fee_taxes x
              WHERE x.charge_id = p_id AND x.kind = 'reversal' AND x.state = 'requested'
    LOOP
        PERFORM finance.fn_settle_fee_tax_reversal(r.id);
    END LOOP;
    RETURN pg_catalog.jsonb_build_object('state', 'unlocated');
END;
$$;

-- A failed attempt (Stripe refused or did not answer): keep the error and back off, 5 minutes doubling
-- per attempt, at most 12 hours. The charge stays `requested`.
CREATE OR REPLACE FUNCTION finance.fail_fee_tax(p_id uuid, p_error text)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE finance.fee_taxes
       SET last_error = pg_catalog.left(COALESCE(p_error, 'failed'), 500),
           next_attempt_at = pg_catalog.now()
               + LEAST(interval '5 minutes' * pg_catalog.power(2, GREATEST(attempts - 1, 0)), interval '12 hours')
     WHERE id = p_id AND kind = 'charge' AND state = 'requested';
$$;
-- #endregion

-- #region 4. The fee statement
-- One wallet owner's fees for one month (UTC), each with the tax inside it: `p_owner_type` a wallet
-- owner type (`user` or `freelancer` for a person, `team`), `p_month` any day of the month. For the
-- owner themself, a member who may see the team's finances, or an operator (finance.fn_owner_visible),
-- else 42501. Each row: when, what (the ticket or the product line), the fee (a reversal negative),
-- the tax inside it, the rest, its rate, jurisdiction and state; totals per currency; and whether the
-- switch is on.
CREATE OR REPLACE FUNCTION finance.get_fee_statement(p_owner_type text, p_owner_id uuid, p_month date)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_kind text := CASE WHEN p_owner_type = 'team' THEN 'team' WHEN p_owner_type IN ('user', 'freelancer') THEN 'person' END;
    v_from timestamptz := pg_catalog.date_trunc('month', COALESCE(p_month, pg_catalog.now()::date)::timestamp) AT TIME ZONE 'UTC';
    v_to timestamptz;
    v_rows jsonb;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
    END IF;
    IF v_kind IS NULL OR NOT finance.fn_owner_visible(p_owner_type, p_owner_id) THEN
        RAISE EXCEPTION 'not_visible' USING ERRCODE = '42501';
    END IF;
    v_to := v_from + interval '1 month';
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', t.id,
               'kind', t.kind,
               'at', COALESCE(t.recorded_at, t.requested_at),
               'what', COALESCE(
                   (SELECT tk.title FROM finance.escrows e JOIN projects.tickets tk ON tk.id = e.ticket_id WHERE e.id = t.escrow_id),
                   (SELECT s.name FROM finance.escrows e JOIN projects.project_stages s ON s.id = e.project_stage_id WHERE e.id = t.escrow_id),
                   (SELECT l.title FROM finance.order_lines l WHERE l.id = t.order_line_id),
                   (SELECT l.title FROM finance.promotion_charges pc
                      JOIN marketplace.promoted_placements pp ON pp.id = pc.placement_id
                      JOIN catalogue.listings l ON l.kind::text = pp.entity_type
                       AND COALESCE(l.service_blueprint_id, l.product_id) = pp.entity_id
                     WHERE pc.id = t.promotion_charge_id)),
               'source', t.source,
               'currency', t.currency,
               'fee_minor', CASE WHEN t.kind = 'reversal' THEN -t.fee_minor ELSE t.fee_minor END,
               'tax_minor', CASE WHEN t.kind = 'reversal' THEN -t.tax_minor ELSE t.tax_minor END,
               'rate_percent', t.rate_percent,
               'jurisdiction', t.jurisdiction,
               'reverse_charge', t.reverse_charge,
               'state', t.state)
               ORDER BY COALESCE(t.recorded_at, t.requested_at), (t.kind = 'reversal'), t.requested_at, t.id), '[]'::jsonb)
      INTO v_rows
      FROM finance.fee_taxes t
     WHERE t.customer_kind = v_kind AND t.customer_id = p_owner_id
       AND COALESCE(t.recorded_at, t.requested_at) >= v_from AND COALESCE(t.recorded_at, t.requested_at) < v_to;
    RETURN pg_catalog.jsonb_build_object(
        'owner_type', p_owner_type,
        'owner_id', p_owner_id,
        'month', pg_catalog.to_char(v_from AT TIME ZONE 'UTC', 'YYYY-MM'),
        'enabled', finance.fn_fee_tax_on(),
        'rows', v_rows,
        'totals', COALESCE((
            SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
                       'currency', x.currency, 'fee_minor', x.fee, 'tax_minor', x.tax, 'net_minor', x.fee - x.tax)
                       ORDER BY x.currency)
              FROM (SELECT (e ->> 'currency') AS currency,
                           pg_catalog.sum((e ->> 'fee_minor')::bigint)::bigint AS fee,
                           pg_catalog.sum((e ->> 'tax_minor')::bigint)::bigint AS tax
                      FROM pg_catalog.jsonb_array_elements(v_rows) e GROUP BY 1) x), '[]'::jsonb));
END;
$$;
-- #endregion
