-- =============================================================================================
-- 00001170_functions_catalogue.sql — the seller console's write doors (Category 1).
--
-- A listing is TWO rows that must agree: the `catalogue.listings` row the console edits and the
-- subject it points at — a `catalogue.products` row or a `marketplace.service_blueprints` row — which
-- is what the checkout charges (`finance.place_wallet_order` re-prices a product from
-- `products.price_cents`) and what the booking and discovery paths read their delivery terms from.
-- Written as separate PostgREST requests, a save that failed halfway would leave the card and the
-- charge disagreeing about the price. So each operation is ONE function, and therefore one
-- transaction: create, save and publish either happen to both rows or to neither.
--
-- The bodies here are SECURITY INVOKER: written as the caller, the catalogue and marketplace
-- policies (00002018, 00002020) say who may write what — the seller, in their own name, a team row
-- only as an active member. The four write doors that carry public copy are the exception (T&S SN4;
-- Decisions #621 (C), #650 (A)): catalogue.create_listing, save_listing, duplicate_listing and
-- request_sale are definers the catalogue service calls as `service_role`, after it has screened the
-- text, with the seller it acts for. Each runs its INVOKER body (fn_*) as its definer, so the RLS those
-- bodies leaned on no longer applies to them: they check the seller and the team themselves, and no
-- client role holds EXECUTE on a door or a body, nor INSERT or UPDATE on the copy (00002510, 00002520).
-- The sales read is a definer for its own reason: it must see order lines the seller's own policies do
-- not reach (they belong to the buyers).
--
-- Every UPDATE of a subject checks its row count. Under RLS an UPDATE the caller may not make does
-- not raise, it simply matches nothing — and a save that quietly updated the listing but not its
-- product is exactly the drift these functions exist to prevent.
-- =============================================================================================

-- #region Create
-- A new DRAFT: the subject first (its `svc-`/`prd-` slug is minted by `security.fn_slug_guard`), then
-- the listing that points at it. Nothing is priced and nothing is published — the draft is the start
-- of the edit, and the publish gate (below) is what a listing must pass to go live.
-- The door (T&S SN4; Decisions #621 (C), #650 (A)): the catalogue service screens the title, then calls this as
-- `service_role` with the seller it acts for. No client role executes it or the body (00002510).
CREATE OR REPLACE FUNCTION catalogue.create_listing(
    p_actor uuid,
    p_kind text,
    p_title text,
    p_delivery_model text DEFAULT NULL,
    p_team uuid DEFAULT NULL,
    p_currency text DEFAULT NULL,
    p_create_category text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor, true);
    v_out jsonb;
BEGIN
    v_out := catalogue.fn_create_listing (p_kind, p_title, p_delivery_model, p_team, p_currency, p_create_category);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body. INVOKER, run as the door's definer: every rule the INSERT policies held is checked inline
-- (the seller is the caller, a team listing only by a member holding publish_listings, Decision #500 (A), a draft). Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_create_listing(
    p_kind text,
    p_title text,
    p_delivery_model text DEFAULT NULL,
    p_team uuid DEFAULT NULL,
    p_currency text DEFAULT NULL,
    p_create_category text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = catalogue, marketplace, org, public, pg_temp
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_title text := pg_catalog.btrim(COALESCE(p_title, ''));
    v_subject uuid;
    v_slug text;
    v_listing uuid;
    v_currency text := pg_catalog.upper(COALESCE(NULLIF(pg_catalog.btrim(p_currency), ''), org.fn_entity_currency(p_team)));
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to create a listing' USING ERRCODE = '42501';
    END IF;
    IF v_currency !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'A currency is a three-letter ISO code' USING ERRCODE = '22023', DETAIL = 'currency';
    END IF;
    IF v_title = '' OR pg_catalog.length(v_title) > 200 THEN
        RAISE EXCEPTION 'Name your listing (up to 200 characters)' USING ERRCODE = '22023';
    END IF;
    -- A team's listing answers to the team's publish_listings (Decision #500 (A)): only a member holding
    -- it lists for the team, so nobody makes a team listing they could not then edit.
    IF p_team IS NOT NULL AND NOT org.fn_member_can('team', p_team, 'publish_listings'::org.workspace_capability) THEN
        RAISE EXCEPTION 'Only a team member who can publish listings can list for this team' USING ERRCODE = '42501';
    END IF;

    IF p_kind = 'service' THEN
        IF p_delivery_model IS NULL THEN
            RAISE EXCEPTION 'Pick a delivery model' USING ERRCODE = '22023';
        END IF;
        -- A service is delivered by a freelancer (`service_blueprints.freelancer_profile_id`); a buyer
        -- account has no seller profile to deliver it from.
        IF NOT EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = v_uid) THEN
            RAISE EXCEPTION 'Only a freelancer can sell a service' USING ERRCODE = '42501';
        END IF;
        INSERT INTO marketplace.service_blueprints (
            owner_type, owner_team_id, freelancer_profile_id, title, delivery_model, price_cents, currency, is_published
        )
        VALUES (
            CASE WHEN p_team IS NULL THEN 'freelancer' ELSE 'team' END, p_team, v_uid, v_title,
            p_delivery_model::marketplace.service_delivery_model, 0, v_currency, false
        )
        RETURNING id, slug INTO v_subject, v_slug;

        INSERT INTO catalogue.listings (owner_user_id, owner_team_id, kind, status, service_blueprint_id, title, currency, create_category)
        VALUES (v_uid, p_team, 'service', 'draft', v_subject, v_title, v_currency, NULLIF(p_create_category, '')::org.create_category)
        RETURNING id INTO v_listing;
    ELSIF p_kind = 'product' THEN
        INSERT INTO catalogue.products (owner_user_id, owner_team_id, title, price_cents, currency)
        VALUES (v_uid, p_team, v_title, 0, v_currency)
        RETURNING id, slug INTO v_subject, v_slug;

        INSERT INTO catalogue.listings (owner_user_id, owner_team_id, kind, status, product_id, title, delivery_label, currency, create_category)
        VALUES (v_uid, p_team, 'product', 'draft', v_subject, v_title, 'Instant download', v_currency, NULLIF(p_create_category, '')::org.create_category)
        RETURNING id INTO v_listing;
    ELSE
        RAISE EXCEPTION 'A listing is a product or a service' USING ERRCODE = '22023';
    END IF;

    RETURN pg_catalog.jsonb_build_object('listing_id', v_listing, 'slug', v_slug);
END;
$$;

COMMENT ON FUNCTION catalogue.fn_create_listing(text, text, text, uuid, text, text) IS
'The body of catalogue.create_listing (the service-role door, T&S SN4): create a DRAFT listing and its subject (a product, or a service blueprint for a freelancer) in one
transaction, as the acting user, in p_currency (default: its owner''s currency, org.fn_entity_currency; only a currency Projective settles in, org.trg_settlement_currency) and, optionally, a CREATE category. Returns
{ listing_id, slug } — the slug is the listing''s console and public address. Refusals: 42501 not
signed in / not a freelancer / not a team member holding publish_listings (Decision #500 (A)) · 22023 bad title, kind, delivery model or
currency · 22P02 unknown CREATE category.';
-- #endregion

-- #region Shape helpers
-- The form archetype a listing edits as (Decision #217(a)), mirroring `formArchetypeOf` in
-- `@projective/types/catalogue/archetype.ts`: a Direct Deliverable edits as a One-Off and a Group
-- Session as a cohort. The enum is never forked; this is a view of it.
CREATE OR REPLACE FUNCTION catalogue.fn_form_archetype(
    p_kind catalogue.listing_kind,
    p_model marketplace.service_delivery_model
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_kind = 'product'::catalogue.listing_kind THEN 'product'
        WHEN p_model = 'pipeline'::marketplace.service_delivery_model THEN 'pipeline'
        WHEN p_model = 'session'::marketplace.service_delivery_model THEN 'session'
        WHEN p_model = 'group_session'::marketplace.service_delivery_model THEN 'cohort'
        ELSE 'one_off'
    END
$$;

-- Is a stage's own tier price absent, JSON null, or a whole non-negative number of minor units?
CREATE OR REPLACE FUNCTION catalogue.fn_tier_price_ok(p_price jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
    IF p_price IS NULL OR pg_catalog.jsonb_typeof(p_price) = 'null' THEN RETURN true; END IF;
    IF pg_catalog.jsonb_typeof(p_price) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
    RETURN (p_price #>> '{}')::numeric >= 0
        AND (p_price #>> '{}')::numeric = pg_catalog.trunc((p_price #>> '{}')::numeric);
END;
$$;

-- Is one `stage_template` element readable by every consumer? The Zod SSOT (`MilestoneSchema`) owns
-- the full shape; this refuses only what `instantiate_service_blueprint` and the /view showcase could
-- not interpret. Sequential IFs rather than one OR chain, because PL/pgSQL does not promise to
-- evaluate an OR left to right and a cast on the wrong JSON type would raise instead of returning false.
CREATE OR REPLACE FUNCTION catalogue.fn_stage_shape_ok(p_stage jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
    IF pg_catalog.jsonb_typeof(p_stage) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF pg_catalog.jsonb_typeof(p_stage -> 'name') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF pg_catalog.char_length(pg_catalog.btrim(p_stage ->> 'name')) NOT BETWEEN 1 AND 80 THEN RETURN false; END IF;
    IF p_stage ? 'deliverables' THEN
        IF pg_catalog.jsonb_typeof(p_stage -> 'deliverables') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
        IF pg_catalog.jsonb_array_length(p_stage -> 'deliverables') > 12 THEN RETURN false; END IF;
    END IF;
    IF p_stage ? 'startTrigger'
       AND COALESCE(p_stage ->> 'startTrigger', '') NOT IN ('on_project_start', 'after_previous', 'fixed_offset') THEN
        RETURN false;
    END IF;
    IF p_stage ? 'lagDays' THEN
        IF pg_catalog.jsonb_typeof(p_stage -> 'lagDays') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
        IF (p_stage ->> 'lagDays')::numeric NOT BETWEEN 0 AND 90
           OR (p_stage ->> 'lagDays')::numeric <> pg_catalog.trunc((p_stage ->> 'lagDays')::numeric) THEN
            RETURN false;
        END IF;
    END IF;
    IF p_stage ? 'chainReaction' AND pg_catalog.jsonb_typeof(p_stage -> 'chainReaction') IS DISTINCT FROM 'boolean' THEN
        RETURN false;
    END IF;
    IF p_stage ? 'priceCents' THEN
        IF pg_catalog.jsonb_typeof(p_stage -> 'priceCents') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
        IF (p_stage ->> 'priceCents')::numeric < 0 THEN RETURN false; END IF;
    END IF;
    IF p_stage ? 'intensity'
       AND COALESCE(p_stage ->> 'intensity', '') NOT IN ('low', 'standard', 'high') THEN
        RETURN false;
    END IF;
    IF NOT catalogue.fn_tier_price_ok(p_stage -> 'lowPriceCents') THEN RETURN false; END IF;
    IF NOT catalogue.fn_tier_price_ok(p_stage -> 'highPriceCents') THEN RETURN false; END IF;
    RETURN true;
END;
$$;

-- Do a tiered stage's own prices keep their order? Low never above the stage's price and High never
-- below it, each compared only where both figures are set.
CREATE OR REPLACE FUNCTION catalogue.fn_tier_prices_ordered(p_stage jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
DECLARE
    v_low numeric := CASE WHEN pg_catalog.jsonb_typeof(p_stage -> 'lowPriceCents') = 'number'
        THEN (p_stage ->> 'lowPriceCents')::numeric END;
    v_high numeric := CASE WHEN pg_catalog.jsonb_typeof(p_stage -> 'highPriceCents') = 'number'
        THEN (p_stage ->> 'highPriceCents')::numeric END;
    v_standard numeric := CASE WHEN pg_catalog.jsonb_typeof(p_stage -> 'priceCents') = 'number'
        THEN (p_stage ->> 'priceCents')::numeric END;
BEGIN
    IF v_low IS NOT NULL AND v_high IS NOT NULL AND v_low > v_high THEN RETURN false; END IF;
    IF v_low IS NOT NULL AND v_standard IS NOT NULL AND v_low > v_standard THEN RETURN false; END IF;
    IF v_high IS NOT NULL AND v_standard IS NOT NULL AND v_high < v_standard THEN RETURN false; END IF;
    RETURN true;
END;
$$;

-- Is one `team_roles` element readable? A named role with a sane headcount (`BlueprintTeamRoleSchema`).
CREATE OR REPLACE FUNCTION catalogue.fn_team_role_shape_ok(p_role jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
    IF pg_catalog.jsonb_typeof(p_role) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
    IF pg_catalog.jsonb_typeof(p_role -> 'name') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    IF pg_catalog.char_length(pg_catalog.btrim(p_role ->> 'name')) NOT BETWEEN 1 AND 80 THEN RETURN false; END IF;
    IF p_role ? 'count' THEN
        IF pg_catalog.jsonb_typeof(p_role -> 'count') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
        IF (p_role ->> 'count')::numeric NOT BETWEEN 1 AND 20 THEN RETURN false; END IF;
    END IF;
    RETURN true;
END;
$$;

-- May the caller put this file on a listing? It must be live, finished uploading (never quarantined)
-- and theirs: their own library, or the library of the team the listing belongs to while they are an
-- active member of it. INVOKER, so the files policies decide what the caller can see at all.
CREATE OR REPLACE FUNCTION catalogue.fn_listing_file_ok(p_file uuid, p_team uuid, p_mime_prefix text DEFAULT NULL)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM files.items fi
         WHERE fi.id = p_file
           AND fi.deleted_at IS NULL
           AND fi.status = 'uploaded'::files.file_status
           AND (p_mime_prefix IS NULL OR fi.mime_type LIKE p_mime_prefix || '%')
           AND (
               fi.owner_user_id = auth.uid ()
               OR (p_team IS NOT NULL
                   AND fi.owner_type = 'team'::files.owner_kind
                   AND fi.owner_entity_id = p_team
                   AND org.is_active_team_member (p_team))
           )
    )
$$;
-- #endregion

-- #region Save
-- Apply an editor patch. Only the keys PRESENT in `p_patch` change — an absent key keeps its value,
-- a key present as JSON null clears it — so a partial autosave cannot wipe fields it did not send.
--
-- Recognised keys (Decision #217):
--   listing    title · category · description_html · description_text · delivery_label ·
--              amount_cents · ticket_price_cents · session_price_cents · seats_per_session ·
--              free_revisions · extra_revision_price_cents · seo_title · seo_description ·
--              create_category · currency (until first published)
--   service    delivery_model (while a draft) · intake (ids and kinds fixed once first published) ·
--              stage_template · allow_tiered_intensity · team_roles · deliverables ·
--              turnaround_days · session_minutes · session_count · session_plan · session_rolling ·
--              meeting_provider · max_seats_per_cohort · allow_continuous_enrollment · pricing_unit (SC10)
--   product    format · licence · attribution_required · file_manifest
--   children   skills (`org.skills` labels) · tags (at most 10) · collections (names)
--   envelopes  offer — a `ListingOffer` (camelCase, discriminated by `archetype`) decoded onto the
--              keys above; seo — { seoTitle, seoDescription, createCategory, tags }
--   guard      expected_updated_at — the `updated_at` the editor loaded; a mismatch is PC409
-- The showcase has its own door (`apply_listing_media`); availability is a preset binding on the
-- blueprint, not a listing key.
-- The door (T&S SN4; Decisions #621 (C), #650 (A)): the catalogue service screens the listing's copy (title, description,
-- delivery label, SEO text, and a service's stages, roles, deliverables, plan and questions), then
-- calls this as `service_role` with the seller it acts for. No client role executes it or the body.
CREATE OR REPLACE FUNCTION catalogue.save_listing(p_actor uuid, p_listing uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor, true);
    v_out jsonb;
BEGIN
    v_out := catalogue.fn_save_listing (p_listing, p_patch);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body. INVOKER, run as the door's definer: who may edit is checked inline (catalogue.fn_manages_listing:
-- a personal listing's owner, or a team listing's publish_listings holders, Decision #500 (A)). Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_save_listing(p_listing uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = catalogue, marketplace, org, files, public, pg_temp
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_patch jsonb := COALESCE(p_patch, '{}'::jsonb);
    v_row catalogue.listings;
    v_model marketplace.service_delivery_model;
    v_archetype text;
    v_offer jsonb;
    v_offer_archetype text;
    v_envelope jsonb;
    v_expected timestamptz;
    v_doc jsonb;
    v_rows integer;
    v_item jsonb;
    v_ord bigint;
    v_name text;
    v_collection uuid;
    v_tiered boolean;
    v_next_model marketplace.service_delivery_model;
    v_extra bigint;
    v_base bigint;
    v_unit text;
    v_att jsonb;
    v_att_ord bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to edit a listing' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.jsonb_typeof(v_patch) <> 'object' THEN
        RAISE EXCEPTION 'A save is an object of changed fields' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    -- A personal listing answers to its owner; a team's to any member holding publish_listings, whoever
    -- created it (Decision #500 (A); catalogue.fn_manages_listing).
    IF NOT catalogue.fn_manages_listing(p_listing) THEN
        RAISE EXCEPTION '%', CASE WHEN v_row.owner_team_id IS NULL THEN 'Only the seller who owns this listing can edit it'
                                  ELSE 'Only a team member who can publish listings can edit this team''s listings' END USING ERRCODE = '42501';
    END IF;

    -- #region Stale-write guard — compared to the millisecond, the precision a browser round-trips
    IF pg_catalog.jsonb_typeof(v_patch -> 'expected_updated_at') = 'string' THEN
        v_expected := (v_patch ->> 'expected_updated_at')::timestamptz;
        IF pg_catalog.date_trunc('milliseconds', v_expected) <> pg_catalog.date_trunc('milliseconds', v_row.updated_at) THEN
            RAISE EXCEPTION 'This listing was changed somewhere else since you opened it' USING ERRCODE = 'PC409',
                DETAIL = 'stale:' || pg_catalog.to_char(v_row.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
        END IF;
    END IF;
    -- #endregion

    IF v_row.kind = 'service' THEN
        SELECT b.delivery_model INTO v_model FROM marketplace.service_blueprints b WHERE b.id = v_row.service_blueprint_id;
    END IF;
    v_archetype := catalogue.fn_form_archetype(v_row.kind, v_model);

    -- #region Envelopes — decoded onto the flat keys, which then take the one path below
    IF v_patch ? 'offer' THEN
        v_offer := v_patch -> 'offer';
        IF pg_catalog.jsonb_typeof(v_offer) IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'An offer is an object' USING ERRCODE = '22023', DETAIL = 'offer';
        END IF;
        v_offer_archetype := v_offer ->> 'archetype';
        -- The solo/cohort toggle is the one archetype change an offer may carry: both edit the same
        -- session fields, and the delivery-model rule below still holds it to a draft.
        IF v_offer_archetype IS DISTINCT FROM v_archetype
           AND NOT (v_archetype IN ('session', 'cohort') AND v_offer_archetype IN ('session', 'cohort')) THEN
            RAISE EXCEPTION 'This listing takes a % offer', v_archetype USING ERRCODE = '22023', DETAIL = 'offer.archetype';
        END IF;
        SELECT pg_catalog.jsonb_object_agg(m.dst, v_offer -> m.src) INTO v_envelope
          FROM (VALUES
              ('product', 'format', 'format'),
              ('product', 'licence', 'licence'),
              ('product', 'attributionRequired', 'attribution_required'),
              ('product', 'attachments', 'file_manifest'),
              ('one_off', 'milestones', 'stage_template'),
              ('one_off', 'turnaroundDays', 'turnaround_days'),
              ('one_off', 'scope', 'deliverables'),
              ('one_off', 'teamRoles', 'team_roles'),
              ('pipeline', 'stages', 'stage_template'),
              ('pipeline', 'allowTieredIntensity', 'allow_tiered_intensity'),
              ('pipeline', 'teamRoles', 'team_roles'),
              ('session', 'minutes', 'session_minutes'),
              ('session', 'count', 'session_count'),
              ('session', 'plan', 'session_plan'),
              ('session', 'rolling', 'session_rolling'),
              ('session', 'meetingProvider', 'meeting_provider'),
              ('session', 'pricingUnit', 'pricing_unit'),
              ('cohort', 'minutes', 'session_minutes'),
              ('cohort', 'count', 'session_count'),
              ('cohort', 'plan', 'session_plan'),
              ('cohort', 'meetingProvider', 'meeting_provider'),
              ('cohort', 'pricingUnit', 'pricing_unit'),
              ('cohort', 'maxSeatsPerCohort', 'max_seats_per_cohort'),
              ('cohort', 'continuousEnrollment', 'allow_continuous_enrollment')
          ) AS m (archetype, src, dst)
         WHERE m.archetype = v_offer_archetype AND v_offer ? m.src;
        v_patch := (v_patch - 'offer') || COALESCE(v_envelope, '{}'::jsonb);
        IF v_offer_archetype <> v_archetype THEN
            v_patch := v_patch || pg_catalog.jsonb_build_object(
                'delivery_model', CASE v_offer_archetype WHEN 'cohort' THEN 'group_session' ELSE 'session' END);
        END IF;
        IF v_offer_archetype = 'cohort' THEN
            v_patch := v_patch || '{"session_rolling": false}'::jsonb;
        END IF;
    END IF;

    IF v_patch ? 'seo' THEN
        IF pg_catalog.jsonb_typeof(v_patch -> 'seo') IS DISTINCT FROM 'object' THEN
            RAISE EXCEPTION 'SEO settings are an object' USING ERRCODE = '22023', DETAIL = 'seo';
        END IF;
        SELECT pg_catalog.jsonb_object_agg(m.dst, v_patch -> 'seo' -> m.src) INTO v_envelope
          FROM (VALUES
              ('seoTitle', 'seo_title'),
              ('seoDescription', 'seo_description'),
              ('createCategory', 'create_category'),
              ('tags', 'tags')
          ) AS m (src, dst)
         WHERE (v_patch -> 'seo') ? m.src;
        v_patch := (v_patch - 'seo') || COALESCE(v_envelope, '{}'::jsonb);
    END IF;
    -- #endregion

    -- #region Validation — refuse the whole save before anything is written
    IF v_patch ? 'title' AND pg_catalog.btrim(COALESCE(v_patch ->> 'title', '')) = '' THEN
        RAISE EXCEPTION 'A listing needs a title' USING ERRCODE = '22023', DETAIL = 'title';
    END IF;

    IF v_row.kind = 'product' AND (
        v_patch ?| ARRAY['delivery_model', 'intake', 'stage_template', 'allow_tiered_intensity', 'team_roles',
                         'deliverables', 'turnaround_days',
                         'session_minutes', 'session_count', 'session_plan', 'session_rolling', 'pricing_unit',
                         'meeting_provider', 'max_seats_per_cohort', 'allow_continuous_enrollment']
    ) THEN
        RAISE EXCEPTION 'A product has no service terms' USING ERRCODE = '22023', DETAIL = 'kind';
    END IF;
    IF v_row.kind = 'service' AND (v_patch ?| ARRAY['format', 'licence', 'attribution_required', 'file_manifest']) THEN
        RAISE EXCEPTION 'A service has no product terms' USING ERRCODE = '22023', DETAIL = 'kind';
    END IF;

    -- A live listing keeps its delivery model, a published one its currency and its questions' ids, order
    -- and kinds: catalogue.trg_published_locks holds those on the tables, so a direct write meets them too.
    IF v_patch ? 'currency' AND pg_catalog.upper(COALESCE(v_patch ->> 'currency', '')) !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'A currency is a three-letter ISO code' USING ERRCODE = '22023', DETAIL = 'currency';
    END IF;

    -- The listing as it will stand after this save (Decision #525): an extra revision round costs at most
    -- half the price it revises (a Pipeline's baseline ticket, a One-Off's or Direct Deliverable's fee),
    -- floored to the minor unit; unpriced (NULL) and free (0, unlimited) always pass, and a model that
    -- sells no revisions is not judged. A Direct Deliverable instantiates as one Delivery stage, so it
    -- takes no milestones.
    IF v_row.kind = 'service' THEN
        v_next_model := CASE WHEN v_patch ? 'delivery_model'
            THEN (v_patch ->> 'delivery_model')::marketplace.service_delivery_model ELSE v_model END;
        IF v_patch ?| ARRAY['extra_revision_price_cents', 'amount_cents', 'ticket_price_cents']
           AND v_next_model IN ('one_off', 'direct_deliverable', 'pipeline') THEN
            v_extra := CASE WHEN v_patch ? 'extra_revision_price_cents'
                THEN (v_patch ->> 'extra_revision_price_cents')::bigint ELSE v_row.extra_revision_price_cents END;
            v_base := CASE WHEN v_next_model = 'pipeline'
                THEN CASE WHEN v_patch ? 'ticket_price_cents'
                    THEN (v_patch ->> 'ticket_price_cents')::bigint ELSE v_row.ticket_price_cents END
                ELSE CASE WHEN v_patch ? 'amount_cents'
                    THEN COALESCE((v_patch ->> 'amount_cents')::bigint, 0) ELSE v_row.amount_cents END
            END;
            IF COALESCE(v_extra, 0) > 0 AND COALESCE(v_base, 0) <= 0 THEN
                RAISE EXCEPTION 'Set the price before pricing an extra revision round' USING ERRCODE = '22023',
                    DETAIL = 'extra_revision_price_cents';
            END IF;
            IF COALESCE(v_extra, 0) > 0 AND v_extra > v_base / 2 THEN
                RAISE EXCEPTION 'An extra revision round can cost at most half the price' USING ERRCODE = '22023',
                    DETAIL = 'extra_revision_price_cents';
            END IF;
        END IF;
        IF v_next_model = 'direct_deliverable' AND v_patch ? 'stage_template'
           AND pg_catalog.jsonb_typeof(v_patch -> 'stage_template') = 'array'
           AND pg_catalog.jsonb_array_length(v_patch -> 'stage_template') > 0 THEN
            RAISE EXCEPTION 'A Direct Deliverable is one piece of work, delivered once, so it has no milestones'
                USING ERRCODE = '22023', DETAIL = 'stage_template';
        END IF;
    END IF;

    IF v_patch ? 'intake' AND pg_catalog.jsonb_typeof(COALESCE(v_patch -> 'intake', '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION 'Buyer questions are a list' USING ERRCODE = '22023', DETAIL = 'intake';
    END IF;

    IF v_patch ? 'stage_template' THEN
        v_doc := COALESCE(v_patch -> 'stage_template', '[]'::jsonb);
        IF pg_catalog.jsonb_typeof(v_doc) <> 'array' OR pg_catalog.jsonb_array_length(v_doc) > 12 THEN
            RAISE EXCEPTION 'A listing has at most 12 stages' USING ERRCODE = '22023', DETAIL = 'stage_template';
        END IF;
        FOR v_item, v_ord IN SELECT s.value, s.ordinality FROM pg_catalog.jsonb_array_elements(v_doc) WITH ORDINALITY AS s LOOP
            IF NOT catalogue.fn_stage_shape_ok(v_item) THEN
                RAISE EXCEPTION 'Stage % needs a name (up to 80 characters), at most 12 deliverables, a known start trigger and intensity, and whole prices', v_ord
                    USING ERRCODE = '22023', DETAIL = 'stage_template.' || (v_ord - 1);
            END IF;
        END LOOP;
    END IF;

    IF v_patch ? 'allow_tiered_intensity'
       AND pg_catalog.jsonb_typeof(v_patch -> 'allow_tiered_intensity') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Tiered intensity pricing is on or off' USING ERRCODE = '22023', DETAIL = 'allow_tiered_intensity';
    END IF;

    -- A tiered stage's own prices keep their order (Decision #417), judged on the template the save
    -- leaves stored whenever it leaves the listing tiered. A fixed listing keeps them unread.
    IF v_row.kind = 'service' AND v_patch ?| ARRAY['stage_template', 'allow_tiered_intensity'] THEN
        SELECT CASE WHEN v_patch ? 'allow_tiered_intensity'
                    THEN (v_patch ->> 'allow_tiered_intensity')::boolean ELSE b.allow_tiered_intensity END,
               CASE WHEN v_patch ? 'stage_template'
                    THEN COALESCE(v_patch -> 'stage_template', '[]'::jsonb) ELSE b.stage_template END
          INTO v_tiered, v_doc
          FROM marketplace.service_blueprints b
         WHERE b.id = v_row.service_blueprint_id;
        IF v_tiered THEN
            FOR v_item, v_ord IN SELECT s.value, s.ordinality FROM pg_catalog.jsonb_array_elements(v_doc) WITH ORDINALITY AS s LOOP
                IF NOT catalogue.fn_tier_prices_ordered(v_item) THEN
                    RAISE EXCEPTION 'Stage %''s Low price cannot be above its price, nor its High price below it', v_ord
                        USING ERRCODE = '22023', DETAIL = 'stage_template.' || (v_ord - 1);
                END IF;
            END LOOP;
        END IF;
    END IF;

    IF v_patch ? 'team_roles' THEN
        v_doc := COALESCE(v_patch -> 'team_roles', '[]'::jsonb);
        IF pg_catalog.jsonb_typeof(v_doc) <> 'array' OR pg_catalog.jsonb_array_length(v_doc) > 12 THEN
            RAISE EXCEPTION 'A listing names at most 12 team roles' USING ERRCODE = '22023', DETAIL = 'team_roles';
        END IF;
        FOR v_item, v_ord IN SELECT s.value, s.ordinality FROM pg_catalog.jsonb_array_elements(v_doc) WITH ORDINALITY AS s LOOP
            IF NOT catalogue.fn_team_role_shape_ok(v_item) THEN
                RAISE EXCEPTION 'Team role % needs a name and a headcount of 1 to 20', v_ord
                    USING ERRCODE = '22023', DETAIL = 'team_roles.' || (v_ord - 1);
            END IF;
        END LOOP;
    END IF;

    IF v_patch ? 'deliverables' THEN
        v_doc := COALESCE(v_patch -> 'deliverables', '[]'::jsonb);
        IF pg_catalog.jsonb_typeof(v_doc) <> 'array' OR pg_catalog.jsonb_array_length(v_doc) > 24
           OR EXISTS (
               SELECT 1 FROM pg_catalog.jsonb_array_elements(v_doc) d
                WHERE pg_catalog.jsonb_typeof(d) <> 'string'
                   OR pg_catalog.char_length(pg_catalog.btrim(d #>> '{}')) NOT BETWEEN 1 AND 140
           ) THEN
            RAISE EXCEPTION 'Scope is up to 24 lines of up to 140 characters' USING ERRCODE = '22023', DETAIL = 'deliverables';
        END IF;
    END IF;

    IF v_patch ? 'session_plan' THEN
        v_doc := COALESCE(v_patch -> 'session_plan', '[]'::jsonb);
        IF pg_catalog.jsonb_typeof(v_doc) <> 'array' OR pg_catalog.jsonb_array_length(v_doc) > 52 THEN
            RAISE EXCEPTION 'A session plan describes at most 52 sessions' USING ERRCODE = '22023', DETAIL = 'session_plan';
        END IF;
        FOR v_item, v_ord IN SELECT s.value, s.ordinality FROM pg_catalog.jsonb_array_elements(v_doc) WITH ORDINALITY AS s LOOP
            IF pg_catalog.jsonb_typeof(v_item) IS DISTINCT FROM 'object'
               OR (v_item ? 'title' AND (pg_catalog.jsonb_typeof(v_item -> 'title') IS DISTINCT FROM 'string'
                   OR pg_catalog.char_length(v_item ->> 'title') > 80))
               OR (v_item ? 'description' AND (pg_catalog.jsonb_typeof(v_item -> 'description') IS DISTINCT FROM 'string'
                   OR pg_catalog.char_length(v_item ->> 'description') > 600)) THEN
                RAISE EXCEPTION 'Session % takes a title of up to 80 characters and a description of up to 600', v_ord
                    USING ERRCODE = '22023', DETAIL = 'session_plan.' || (v_ord - 1);
            END IF;
            -- A sitting's own length (SC10): 15 to 600 minutes, in fives (`SittingMinutes`).
            IF v_item ? 'durationMinutes' AND pg_catalog.jsonb_typeof(v_item -> 'durationMinutes') <> 'null'
               AND (pg_catalog.jsonb_typeof(v_item -> 'durationMinutes') <> 'number'
                    OR (v_item ->> 'durationMinutes')::numeric NOT BETWEEN 15 AND 600
                    OR (v_item ->> 'durationMinutes')::numeric % 5 <> 0) THEN
                RAISE EXCEPTION 'Session % runs 15 to 600 minutes, in steps of 5', v_ord
                    USING ERRCODE = '22023', DETAIL = 'session_plan.' || (v_ord - 1);
            END IF;
            -- The files a sitting hands its buyer (SC12, Decision #638): at most 8, each named once, with
            -- the policy that opens it, and each the seller's own library file, the rule file_manifest's
            -- attachments meet below (catalogue.fn_listing_file_ok), because a buyer receives it.
            IF v_item ? 'attachments' AND pg_catalog.jsonb_typeof(v_item -> 'attachments') <> 'null' THEN
                IF pg_catalog.jsonb_typeof(v_item -> 'attachments') <> 'array'
                   OR pg_catalog.jsonb_array_length(v_item -> 'attachments') > 8 THEN
                    RAISE EXCEPTION 'Session % hands over at most 8 files', v_ord
                        USING ERRCODE = '22023', DETAIL = 'session_plan.' || (v_ord - 1) || '.attachments';
                END IF;
                FOR v_att, v_att_ord IN
                    SELECT a.value, a.ordinality FROM pg_catalog.jsonb_array_elements(v_item -> 'attachments') WITH ORDINALITY AS a
                LOOP
                    IF pg_catalog.jsonb_typeof(v_att) IS DISTINCT FROM 'object'
                       OR pg_catalog.jsonb_typeof(v_att -> 'name') IS DISTINCT FROM 'string'
                       OR pg_catalog.char_length(pg_catalog.btrim(v_att ->> 'name')) NOT BETWEEN 1 AND 200
                       OR COALESCE(v_att ->> 'revealPolicy', '') NOT IN ('on_booking', 'at_session_start', 'on_session_complete', 'manual')
                       OR COALESCE(v_att ->> 'fileId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                       OR EXISTS (SELECT 1 FROM pg_catalog.jsonb_array_elements(v_item -> 'attachments') WITH ORDINALITY AS o (value, ordinality)
                                   WHERE o.ordinality < v_att_ord AND o.value ->> 'fileId' = v_att ->> 'fileId') THEN
                        RAISE EXCEPTION 'Each file on session % is a library file named once, with when it opens', v_ord
                            USING ERRCODE = '22023', DETAIL = 'session_plan.' || (v_ord - 1) || '.attachments.' || (v_att_ord - 1);
                    END IF;
                    IF NOT catalogue.fn_listing_file_ok((v_att ->> 'fileId')::uuid, v_row.owner_team_id) THEN
                        RAISE EXCEPTION 'A session''s file must be one of your own' USING ERRCODE = '42501',
                            DETAIL = 'session_plan.' || (v_ord - 1) || '.attachments.' || (v_att_ord - 1);
                    END IF;
                END LOOP;
            END IF;
        END LOOP;
    END IF;

    -- How a session listing is priced (SC10): per session or per hour, and sittings of different lengths
    -- only per hour, judged on the listing as this save leaves it (the table's
    -- ck_service_blueprints_session_lengths holds the same rule for any other write).
    IF v_patch ? 'pricing_unit' AND (v_patch ->> 'pricing_unit') IS DISTINCT FROM 'per_session'
       AND (v_patch ->> 'pricing_unit') IS DISTINCT FROM 'per_hour' THEN
        RAISE EXCEPTION 'Sessions are priced per session or per hour' USING ERRCODE = '22023', DETAIL = 'pricing_unit';
    END IF;
    IF v_row.kind = 'service' AND v_patch ?| ARRAY['pricing_unit', 'session_plan'] THEN
        SELECT CASE WHEN v_patch ? 'pricing_unit' THEN v_patch ->> 'pricing_unit' ELSE b.pricing_unit END,
               CASE WHEN v_patch ? 'session_plan' THEN COALESCE(v_patch -> 'session_plan', '[]'::jsonb) ELSE b.session_plan END
          INTO v_unit, v_doc
          FROM marketplace.service_blueprints b WHERE b.id = v_row.service_blueprint_id;
        IF v_unit <> 'per_hour' AND pg_catalog.jsonb_path_exists(v_doc, '$[*].durationMinutes ? (@ != null)') THEN
            RAISE EXCEPTION 'Sessions of different lengths are priced per hour' USING ERRCODE = '22023', DETAIL = 'pricing_unit';
        END IF;
    END IF;

    IF v_patch ? 'session_rolling' AND pg_catalog.jsonb_typeof(v_patch -> 'session_rolling') IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'Rolling sessions are on or off' USING ERRCODE = '22023', DETAIL = 'session_rolling';
    END IF;

    IF v_patch ? 'file_manifest' THEN
        v_doc := COALESCE(v_patch -> 'file_manifest', '[]'::jsonb);
        IF pg_catalog.jsonb_typeof(v_doc) <> 'array' OR pg_catalog.jsonb_array_length(v_doc) > 24 THEN
            RAISE EXCEPTION 'A product bundle lists at most 24 files' USING ERRCODE = '22023', DETAIL = 'file_manifest';
        END IF;
        FOR v_item, v_ord IN SELECT s.value, s.ordinality FROM pg_catalog.jsonb_array_elements(v_doc) WITH ORDINALITY AS s LOOP
            IF pg_catalog.jsonb_typeof(v_item) IS DISTINCT FROM 'object'
               OR pg_catalog.jsonb_typeof(v_item -> 'name') IS DISTINCT FROM 'string' THEN
                RAISE EXCEPTION 'Attachment % needs a name', v_ord USING ERRCODE = '22023', DETAIL = 'file_manifest.' || (v_ord - 1);
            END IF;
            -- An attached library file is delivered to buyers, so it must be the seller's to sell.
            IF v_item ? 'fileId' AND NOT catalogue.fn_listing_file_ok(NULLIF(v_item ->> 'fileId', '')::uuid, v_row.owner_team_id) THEN
                RAISE EXCEPTION 'An attachment must be one of your own files' USING ERRCODE = '42501',
                    DETAIL = 'file_manifest.' || (v_ord - 1);
            END IF;
        END LOOP;
    END IF;
    -- #endregion

    -- #region The listing's own columns
    UPDATE catalogue.listings l SET
        title = CASE WHEN v_patch ? 'title' THEN pg_catalog.btrim(v_patch ->> 'title') ELSE l.title END,
        category = CASE WHEN v_patch ? 'category' THEN COALESCE(v_patch ->> 'category', '') ELSE l.category END,
        description = CASE WHEN v_patch ? 'description_html'
            THEN pg_catalog.jsonb_build_object('html', COALESCE(v_patch ->> 'description_html', ''))
            ELSE l.description END,
        description_text = CASE WHEN v_patch ? 'description_text'
            THEN COALESCE(v_patch ->> 'description_text', '') ELSE l.description_text END,
        delivery_label = CASE WHEN v_patch ? 'delivery_label'
            THEN COALESCE(v_patch ->> 'delivery_label', '') ELSE l.delivery_label END,
        amount_cents = CASE WHEN v_patch ? 'amount_cents'
            THEN COALESCE((v_patch ->> 'amount_cents')::bigint, 0) ELSE l.amount_cents END,
        ticket_price_cents = CASE WHEN v_patch ? 'ticket_price_cents'
            THEN (v_patch ->> 'ticket_price_cents')::bigint ELSE l.ticket_price_cents END,
        session_price_cents = CASE WHEN v_patch ? 'session_price_cents'
            THEN (v_patch ->> 'session_price_cents')::bigint ELSE l.session_price_cents END,
        seats_per_session = CASE WHEN v_patch ? 'seats_per_session'
            THEN (v_patch ->> 'seats_per_session')::integer ELSE l.seats_per_session END,
        free_revisions = CASE WHEN v_patch ? 'free_revisions'
            THEN (v_patch ->> 'free_revisions')::integer ELSE l.free_revisions END,
        extra_revision_price_cents = CASE WHEN v_patch ? 'extra_revision_price_cents'
            THEN (v_patch ->> 'extra_revision_price_cents')::bigint ELSE l.extra_revision_price_cents END,
        seo_title = CASE WHEN v_patch ? 'seo_title'
            THEN NULLIF(pg_catalog.btrim(COALESCE(v_patch ->> 'seo_title', '')), '') ELSE l.seo_title END,
        seo_description = CASE WHEN v_patch ? 'seo_description'
            THEN NULLIF(pg_catalog.btrim(COALESCE(v_patch ->> 'seo_description', '')), '') ELSE l.seo_description END,
        create_category = CASE WHEN v_patch ? 'create_category'
            THEN (v_patch ->> 'create_category')::org.create_category ELSE l.create_category END,
        currency = CASE WHEN v_patch ? 'currency'
            THEN pg_catalog.upper(v_patch ->> 'currency') ELSE l.currency END,
        updated_at = pg_catalog.now()
    WHERE l.id = p_listing;

    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing;
    -- #endregion

    -- #region The subject — kept in step with the listing, in the same transaction
    IF v_row.kind = 'product' THEN
        UPDATE catalogue.products p SET
            title = v_row.title,
            description = v_row.description,
            description_text = v_row.description_text,
            category = v_row.category,
            price_cents = v_row.amount_cents,
            currency = v_row.currency,
            format = CASE WHEN v_patch ? 'format'
                THEN (v_patch ->> 'format')::catalogue.product_format ELSE p.format END,
            licence = CASE WHEN v_patch ? 'licence'
                THEN (v_patch ->> 'licence')::catalogue.product_licence ELSE p.licence END,
            attribution_required = CASE WHEN v_patch ? 'attribution_required'
                THEN COALESCE((v_patch ->> 'attribution_required')::boolean, false) ELSE p.attribution_required END,
            file_manifest = CASE WHEN v_patch ? 'file_manifest'
                THEN COALESCE(v_patch -> 'file_manifest', '[]'::jsonb) ELSE p.file_manifest END,
            updated_at = pg_catalog.now()
        WHERE p.id = v_row.product_id;
    ELSE
        UPDATE marketplace.service_blueprints b SET
            title = v_row.title,
            description = v_row.description,
            description_text = v_row.description_text,
            category = v_row.category,
            price_cents = v_row.amount_cents,
            ticket_price_cents = v_row.ticket_price_cents,
            session_price_cents = v_row.session_price_cents,
            currency = v_row.currency,
            free_revisions = v_row.free_revisions,
            extra_revision_price_cents = v_row.extra_revision_price_cents,
            max_seats_per_cohort = CASE
                WHEN pg_catalog.jsonb_typeof(v_patch -> 'max_seats_per_cohort') = 'number'
                THEN (v_patch ->> 'max_seats_per_cohort')::integer
                ELSE COALESCE(v_row.seats_per_session, b.max_seats_per_cohort) END,
            allow_continuous_enrollment = CASE
                WHEN pg_catalog.jsonb_typeof(v_patch -> 'allow_continuous_enrollment') = 'boolean'
                THEN (v_patch ->> 'allow_continuous_enrollment')::boolean
                ELSE b.allow_continuous_enrollment END,
            delivery_model = CASE WHEN v_patch ? 'delivery_model'
                THEN (v_patch ->> 'delivery_model')::marketplace.service_delivery_model ELSE b.delivery_model END,
            intake_fields = CASE WHEN v_patch ? 'intake' THEN COALESCE(v_patch -> 'intake', '[]'::jsonb) ELSE b.intake_fields END,
            stage_template = CASE WHEN v_patch ? 'stage_template'
                THEN COALESCE(v_patch -> 'stage_template', '[]'::jsonb) ELSE b.stage_template END,
            allow_tiered_intensity = CASE
                WHEN pg_catalog.jsonb_typeof(v_patch -> 'allow_tiered_intensity') = 'boolean'
                THEN (v_patch ->> 'allow_tiered_intensity')::boolean
                ELSE b.allow_tiered_intensity END,
            team_roles = CASE WHEN v_patch ? 'team_roles'
                THEN COALESCE(v_patch -> 'team_roles', '[]'::jsonb) ELSE b.team_roles END,
            deliverables = CASE WHEN v_patch ? 'deliverables'
                THEN ARRAY(
                    SELECT pg_catalog.btrim(d.value)
                      FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_patch -> 'deliverables', '[]'::jsonb)) WITH ORDINALITY AS d (value, n)
                     ORDER BY d.n
                )
                ELSE b.deliverables END,
            turnaround_days = CASE WHEN v_patch ? 'turnaround_days'
                THEN (v_patch ->> 'turnaround_days')::smallint ELSE b.turnaround_days END,
            session_minutes = CASE WHEN v_patch ? 'session_minutes'
                THEN (v_patch ->> 'session_minutes')::integer ELSE b.session_minutes END,
            session_count = CASE WHEN v_patch ? 'session_count'
                THEN (v_patch ->> 'session_count')::integer ELSE b.session_count END,
            session_plan = CASE WHEN v_patch ? 'session_plan'
                THEN COALESCE(v_patch -> 'session_plan', '[]'::jsonb) ELSE b.session_plan END,
            session_rolling = CASE WHEN v_patch ? 'session_rolling'
                THEN (v_patch ->> 'session_rolling')::boolean ELSE b.session_rolling END,
            pricing_unit = CASE WHEN v_patch ? 'pricing_unit' THEN v_patch ->> 'pricing_unit' ELSE b.pricing_unit END,
            meeting_provider = CASE WHEN v_patch ? 'meeting_provider'
                THEN NULLIF(v_patch ->> 'meeting_provider', '') ELSE b.meeting_provider END,
            updated_at = pg_catalog.now()
        WHERE b.id = v_row.service_blueprint_id;
    END IF;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows <> 1 THEN
        RAISE EXCEPTION 'This listing''s % could not be updated with it', CASE v_row.kind WHEN 'product' THEN 'product' ELSE 'service' END
            USING ERRCODE = '42501';
    END IF;
    -- #endregion

    -- #region Skills — the controlled vocabulary only; a label nothing matches is dropped, not invented
    IF v_patch ? 'skills' THEN
        DELETE FROM catalogue.listing_skills WHERE listing_id = p_listing;
        INSERT INTO catalogue.listing_skills (listing_id, skill_id)
        SELECT DISTINCT p_listing, s.id
          FROM org.skills s
         WHERE pg_catalog.lower(s.label) IN (
               SELECT pg_catalog.lower(pg_catalog.btrim(x)) FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_patch -> 'skills', '[]'::jsonb)) x
         );
    END IF;
    -- #endregion

    -- #region Tags — the seller's own words, trimmed, de-duplicated case-insensitively; at most 10
    -- (`catalogue.trg_listing_tags_max` refuses the 11th with PG422 tags_max, so nothing is cut silently)
    IF v_patch ? 'tags' THEN
        DELETE FROM catalogue.listing_tags WHERE listing_id = p_listing;
        INSERT INTO catalogue.listing_tags (listing_id, tag)
        SELECT p_listing, t.tag
          FROM (
              SELECT DISTINCT ON (pg_catalog.lower(pg_catalog.btrim(x))) pg_catalog.btrim(x) AS tag
                FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_patch -> 'tags', '[]'::jsonb)) x
               WHERE pg_catalog.length(pg_catalog.btrim(x)) BETWEEN 1 AND 40
          ) t;
    END IF;
    -- #endregion

    -- #region Collections — by name; a new name becomes a new collection of the seller's
    IF v_patch ? 'collections' THEN
        DELETE FROM catalogue.collection_listings cl
         USING catalogue.collections c
         WHERE cl.listing_id = p_listing AND c.id = cl.collection_id AND c.owner_user_id = v_uid;
        FOR v_name IN
            SELECT DISTINCT ON (pg_catalog.lower(pg_catalog.btrim(x))) pg_catalog.btrim(x)
              FROM pg_catalog.jsonb_array_elements_text(COALESCE(v_patch -> 'collections', '[]'::jsonb)) x
             WHERE pg_catalog.length(pg_catalog.btrim(x)) BETWEEN 1 AND 80
        LOOP
            INSERT INTO catalogue.collections (owner_user_id, name, slug)
            VALUES (
                v_uid, v_name,
                COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.regexp_replace(pg_catalog.lower(v_name), '[^a-z0-9]+', '-', 'g'), '-'), ''), 'collection')
            )
            ON CONFLICT (owner_user_id, slug) DO UPDATE SET updated_at = pg_catalog.now()
            RETURNING id INTO v_collection;
            INSERT INTO catalogue.collection_listings (collection_id, listing_id)
            VALUES (v_collection, p_listing)
            ON CONFLICT DO NOTHING;
        END LOOP;
    END IF;
    -- #endregion

    RETURN pg_catalog.jsonb_build_object('listing_id', p_listing, 'updated_at', v_row.updated_at);
END;
$$;

COMMENT ON FUNCTION catalogue.fn_save_listing(uuid, jsonb) IS
'The body of catalogue.save_listing (the service-role door, T&S SN4). Apply an editor patch to a listing AND its product or service blueprint in one transaction, as someone who
manages it (catalogue.fn_manages_listing: the owner, or a team''s publish_listings holders, Decision #500 (A)). Only keys present in the patch change; children (skills, tags, collections) are
replaced whole when present; `offer` and `seo` envelopes are decoded onto the flat keys. Returns
{ listing_id, updated_at }. Refusals: 42501 not the seller / a file that is not theirs / the subject
could not be updated · 22023 malformed patch, a changed currency or question id/kind/order after first
publish, or a live listing''s delivery model (DETAIL names the key; catalogue.trg_published_locks) ·
PB404 no such listing · PC409 expected_updated_at is stale (DETAIL stale:<current updated_at>) · PG422
more than 10 tags, or a published Pipeline''s last stage removed (DETAIL at least one stage).';
-- #endregion

-- #region Tag cap (Decision #217(f))
-- At most 10 tags per listing, on the table rather than only in save_listing, so a direct insert under
-- the owner policy is held to the same cap. A BEFORE ROW trigger sees the rows its own statement has
-- already inserted, so one multi-row INSERT of 11 is refused at the 11th. The listing row is locked
-- first, so two concurrent writers cannot each count 9 and insert past the cap. A definer so the count
-- and the lock do not depend on what the caller's policies let them see.
CREATE OR REPLACE FUNCTION catalogue.trg_listing_tags_max()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    PERFORM 1 FROM catalogue.listings l WHERE l.id = NEW.listing_id FOR UPDATE;
    IF (SELECT pg_catalog.count(*) FROM catalogue.listing_tags t WHERE t.listing_id = NEW.listing_id) >= 10 THEN
        RAISE EXCEPTION 'A listing carries at most 10 tags' USING ERRCODE = 'PG422', DETAIL = 'tags_max';
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region Showcase
-- Replace a listing's six-slot showcase (Decision #217(e)). `p_slots` is an array of at most 6
-- { position 1–6, file_id, kind 'image'|'video', rendition_file_id?, poster_file_id?, alt_text? }; an empty
-- array clears it. Every file must be the caller's (`fn_listing_file_ok`) and match its kind; a
-- poster is an image. Slot 1 must be an image (`ck_listing_media_cover_is_image`). A service's
-- blueprint cover follows slot 1 — its rendition when one was cut, else the original — so the card,
-- the hero and every booking surface show the same picture; no slot 1 clears it, except on a published
-- listing, which keeps a cover (PG422 at commit, catalogue.trg_listing_keeps_cover). INVOKER: the owner
-- policy on `listing_media` is the gate, as it is for every other listing child, and since #494 it asks
-- `fn_listing_file_ok` of every file too, so a direct write cannot name another person's file.
CREATE OR REPLACE FUNCTION catalogue.apply_listing_media(p_listing uuid, p_slots jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = catalogue, marketplace, files, public
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_slots jsonb := COALESCE(p_slots, '[]'::jsonb);
    v_row catalogue.listings;
    v_item jsonb;
    v_ord bigint;
    v_position integer;
    v_kind text;
    v_file uuid;
    v_rendition uuid;
    v_poster uuid;
    v_cover uuid;
    v_rows integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to edit a listing' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.jsonb_typeof(v_slots) <> 'array' OR pg_catalog.jsonb_array_length(v_slots) > 6 THEN
        RAISE EXCEPTION 'A showcase holds at most 6 items' USING ERRCODE = '22023', DETAIL = 'slots';
    END IF;

    -- Read first, then ask who manages it, then lock: under RLS a FOR UPDATE skips a row the caller may
    -- read but not update, which would answer a team member "no longer exists" instead of why.
    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing(p_listing) THEN
        RAISE EXCEPTION '%', CASE WHEN v_row.owner_team_id IS NULL THEN 'Only the seller who owns this listing can edit it'
                                  ELSE 'Only a team member who can publish listings can edit this team''s listings' END USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing FOR UPDATE;

    FOR v_item, v_ord IN SELECT s.value, s.ordinality FROM pg_catalog.jsonb_array_elements(v_slots) WITH ORDINALITY AS s LOOP
        IF pg_catalog.jsonb_typeof(v_item) IS DISTINCT FROM 'object'
           OR pg_catalog.jsonb_typeof(v_item -> 'position') IS DISTINCT FROM 'number'
           OR pg_catalog.jsonb_typeof(v_item -> 'file_id') IS DISTINCT FROM 'string' THEN
            RAISE EXCEPTION 'Showcase item % needs a position and a file', v_ord USING ERRCODE = '22023', DETAIL = 'slots.' || (v_ord - 1);
        END IF;
        v_position := (v_item ->> 'position')::integer;
        v_kind := COALESCE(v_item ->> 'kind', 'image');
        v_file := (v_item ->> 'file_id')::uuid;
        v_rendition := NULLIF(v_item ->> 'rendition_file_id', '')::uuid;
        v_poster := NULLIF(v_item ->> 'poster_file_id', '')::uuid;
        IF v_kind NOT IN ('image', 'video') THEN
            RAISE EXCEPTION 'A showcase item is an image or a video' USING ERRCODE = '22023', DETAIL = 'slots.' || (v_ord - 1);
        END IF;
        IF NOT catalogue.fn_listing_file_ok(v_file, v_row.owner_team_id, v_kind || '/')
           OR (v_rendition IS NOT NULL AND NOT catalogue.fn_listing_file_ok(v_rendition, v_row.owner_team_id, v_kind || '/'))
           OR (v_poster IS NOT NULL AND NOT catalogue.fn_listing_file_ok(v_poster, v_row.owner_team_id, 'image/')) THEN
            RAISE EXCEPTION 'A showcase item must be one of your own % files', v_kind
                USING ERRCODE = '42501', DETAIL = 'slots.' || (v_ord - 1);
        END IF;
        IF v_position = 1 THEN
            v_cover := COALESCE(v_rendition, v_file);
        END IF;
    END LOOP;
    -- Said here rather than left to the DEFERRED unique constraint, which would only fire at commit.
    IF (SELECT pg_catalog.count(DISTINCT s.value ->> 'position') FROM pg_catalog.jsonb_array_elements(v_slots) s)
       <> pg_catalog.jsonb_array_length(v_slots) THEN
        RAISE EXCEPTION 'Two showcase items share a position' USING ERRCODE = '22023', DETAIL = 'slots';
    END IF;

    DELETE FROM catalogue.listing_media WHERE listing_id = p_listing;
    INSERT INTO catalogue.listing_media (listing_id, file_id, kind, rendition_file_id, poster_file_id, alt_text, position)
    SELECT p_listing,
           (s.value ->> 'file_id')::uuid,
           COALESCE(s.value ->> 'kind', 'image'),
           NULLIF(s.value ->> 'rendition_file_id', '')::uuid,
           NULLIF(s.value ->> 'poster_file_id', '')::uuid,
           pg_catalog.left(COALESCE(s.value ->> 'alt_text', s.value ->> 'alt', ''), 200),
           (s.value ->> 'position')::smallint
      FROM pg_catalog.jsonb_array_elements(v_slots) AS s;

    IF v_row.kind = 'service' THEN
        UPDATE marketplace.service_blueprints b
           SET cover_file_id = v_cover, updated_at = pg_catalog.now()
         WHERE b.id = v_row.service_blueprint_id;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows <> 1 THEN
            RAISE EXCEPTION 'This listing''s service could not be updated with it' USING ERRCODE = '42501';
        END IF;
    END IF;

    UPDATE catalogue.listings l SET updated_at = pg_catalog.now() WHERE l.id = p_listing;

    RETURN pg_catalog.jsonb_build_object(
        'listing_id', p_listing,
        'slots', pg_catalog.jsonb_array_length(v_slots),
        'cover_file_id', v_cover
    );
END;
$$;

COMMENT ON FUNCTION catalogue.apply_listing_media(uuid, jsonb) IS
'Replace a listing''s showcase (at most 6 slots, positions 1–6, slot 1 an image) as someone who manages it
(catalogue.fn_manages_listing, Decision #500 (A)), and mirror slot 1 (rendition, else original) into service_blueprints.cover_file_id. Returns
{ listing_id, slots, cover_file_id }. Refusals: 42501 not the seller / a file that is not theirs or not
of its kind · 22023 malformed slots or two items in one position · 23514 a video in slot 1 ·
PB404 no such listing · PG422 at commit, a published listing left without a cover (DETAIL a cover image).';
-- #endregion

-- #region Product versions and delivery (Decision #488, ASSET_DELIVERY_ARCHITECTURE.md §6, §10)
-- Publishing a product freezes what it delivers (ruling A6). The seller's `file_manifest` is the
-- draft; this writes the next catalogue.product_versions row from the entries that name a library
-- file, in the seller's order, de-duplicated by file — unless the newest version already delivers
-- exactly that, in which case it is answered and nothing is written. Bytes cannot be copied from SQL:
-- the catalogue service copies each file into `originals` as the service role and then calls
-- catalogue.mark_product_version_ready; a purchase made before then is answered 503 + Retry-After by
-- the download route, which retries the copy itself.
--
-- A file the draft still names but the seller has since deleted, or that never finished uploading,
-- refuses the publish (PG422) rather than freezing a bundle with a hole in it. A draft that names no
-- library file never reaches here: the publish gate refuses it (`a file to deliver`, MK-60); a product
-- put on sale before that gate freezes nothing and answers NULL.
--
-- A definer, because no client writes a version. Reached only from set_listing_status (a definer too,
-- Decision #494 (B)); it still re-checks what that door checks — the caller manages the listing
-- (catalogue.fn_manages_listing, Decision #500 (A)), and the listing is published.
CREATE OR REPLACE FUNCTION catalogue.fn_freeze_product_version(p_listing uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_listing catalogue.listings;
    v_product catalogue.products;
    v_manifest jsonb;
    v_missing text;
    v_latest catalogue.product_versions;
    v_id uuid;
    v_version integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to publish a listing' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_listing FROM catalogue.listings l WHERE l.id = p_listing;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing(p_listing) THEN
        RAISE EXCEPTION 'Only someone who may publish this listing can freeze what it delivers' USING ERRCODE = '42501';
    END IF;
    IF v_listing.kind <> 'product'::catalogue.listing_kind OR v_listing.product_id IS NULL THEN
        RETURN NULL;
    END IF;
    IF v_listing.status <> 'published'::catalogue.listing_status THEN
        RAISE EXCEPTION 'Only a published listing freezes what it delivers' USING ERRCODE = 'PG409';
    END IF;

    -- Two publishes of one product queue here, so they cannot both write version N + 1.
    SELECT * INTO v_product FROM catalogue.products p WHERE p.id = v_listing.product_id FOR UPDATE;

    WITH entries AS (
        SELECT m.e, m.ord,
               CASE WHEN (m.e ->> 'fileId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    THEN (m.e ->> 'fileId')::uuid END AS file_id
          FROM pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(v_product.file_manifest) = 'array'
                        THEN v_product.file_manifest ELSE '[]'::jsonb END
               ) WITH ORDINALITY AS m (e, ord)
         WHERE m.e ? 'fileId'
    ),
    firsts AS (
        SELECT DISTINCT ON (COALESCE(en.file_id::text, 'bad:' || en.ord::text)) en.e, en.ord, en.file_id
          FROM entries en
         ORDER BY COALESCE(en.file_id::text, 'bad:' || en.ord::text), en.ord
    ),
    resolved AS (
        SELECT f.e, f.ord, fi.id, fi.display_name, fi.size_bytes, fi.mime_type
          FROM firsts f
          LEFT JOIN files.items fi
            ON fi.id = f.file_id
           AND fi.deleted_at IS NULL
           AND fi.status = 'uploaded'::files.file_status
           AND fi.source = 'supabase'::files.file_source
           -- The same rule catalogue.fn_listing_file_ok applied when the seller attached it.
           AND (fi.owner_user_id = v_product.owner_user_id
                OR (v_product.owner_team_id IS NOT NULL
                    AND fi.owner_type = 'team'::files.owner_kind
                    AND fi.owner_entity_id = v_product.owner_team_id))
    )
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'fileId', r.id,
               'name', COALESCE(NULLIF(pg_catalog.btrim(r.e ->> 'name'), ''), r.display_name),
               'label', COALESCE(NULLIF(pg_catalog.btrim(r.e ->> 'label'), ''), ''),
               'extension', COALESCE(NULLIF(pg_catalog.btrim(r.e ->> 'extension'), ''), ''),
               'bytes', r.size_bytes,
               'mime', r.mime_type
           ) ORDER BY r.ord) FILTER (WHERE r.id IS NOT NULL),
           pg_catalog.min(COALESCE(NULLIF(pg_catalog.btrim(r.e ->> 'name'), ''), 'an attachment'))
               FILTER (WHERE r.id IS NULL)
      INTO v_manifest, v_missing
      FROM resolved r;

    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'Attach % again before publishing — it is no longer in your library', v_missing
            USING ERRCODE = 'PG422', DETAIL = 'every file it delivers';
    END IF;
    IF v_manifest IS NULL THEN
        RETURN NULL;
    END IF;
    -- A product minted from a client's grant delivers granted files only, each the file granted or one
    -- with the same whole-file SHA-256 (MARKETPLACE SC7, #493 (b)): the grant is the licence to sell.
    IF v_product.sale_request_id IS NOT NULL THEN
        SELECT m ->> 'name' INTO v_missing
          FROM pg_catalog.jsonb_array_elements(v_manifest) m
          JOIN files.items fi ON fi.id = (m ->> 'fileId')::uuid
          JOIN catalogue.sale_requests sr ON sr.id = v_product.sale_request_id
         WHERE sr.status <> 'approved'
            OR NOT COALESCE(fi.id = ANY (sr.granted_file_ids)
                    OR (fi.hash_algo = 'sha-256' AND NOT fi.hash_sampled AND fi.content_hash IN (
                            SELECT g ->> 'sha256' FROM pg_catalog.jsonb_array_elements(sr.files) g
                             WHERE (g ->> 'file_id')::uuid = ANY (sr.granted_file_ids))), false)
         LIMIT 1;
        IF v_missing IS NOT NULL THEN
            RAISE EXCEPTION '% is not among the files the client granted for sale', v_missing
                USING ERRCODE = 'PG422', DETAIL = 'every file it delivers';
        END IF;
    END IF;

    -- Every file a product delivers passed the sale-original check for its current bytes (MARKETPLACE
    -- SC9 phase 2, Decision #658; ASSET §8.2, §8.3): the whitelist by sniffed format, the archive rules and
    -- the malware scan, recorded by the catalogue service at attach and again before publishing. A
    -- refusal, a check of other bytes or no check at all is refused here, whoever calls the door.
    SELECT m ->> 'name' INTO v_missing
      FROM pg_catalog.jsonb_array_elements(v_manifest) m
      JOIN files.items fi ON fi.id = (m ->> 'fileId')::uuid
     WHERE NOT EXISTS (
               SELECT 1
                 FROM catalogue.sale_original_checks c
                WHERE c.file_id = fi.id
                  AND c.content_hash = COALESCE(fi.content_hash, '')
                  AND c.admitted)
     LIMIT 1;
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION '% hasn''t passed the format and malware check for files sold as products', v_missing
            USING ERRCODE = 'PS422', DETAIL = 'sale_original';
    END IF;

    SELECT * INTO v_latest FROM catalogue.product_versions pv
     WHERE pv.product_id = v_product.id ORDER BY pv.version DESC LIMIT 1;
    IF FOUND AND v_latest.manifest = v_manifest THEN
        RETURN pg_catalog.jsonb_build_object('version_id', v_latest.id, 'version', v_latest.version,
            'created', false, 'ready', v_latest.ready_at IS NOT NULL);
    END IF;

    INSERT INTO catalogue.product_versions (product_id, version, manifest)
    VALUES (v_product.id, COALESCE(v_latest.version, 0) + 1, v_manifest)
    RETURNING id, version INTO v_id, v_version;
    RETURN pg_catalog.jsonb_build_object('version_id', v_id, 'version', v_version,
        'created', true, 'ready', false);
END;
$$;

COMMENT ON FUNCTION catalogue.fn_freeze_product_version(uuid) IS
'Freeze a published product listing''s attached library files into the next catalogue.product_versions
row (Decision #488, ruling A6), as someone who may publish it (catalogue.fn_manages_listing, #500 (a)); reached from set_listing_status''s publish
arm. Answers { version_id, version, created, ready }, the newest version unchanged when it already
delivers exactly these files, or NULL when the listing is not a product or names no library file.
Refusals: 42501 signed out / not the seller · PB404 no such listing · PG409 not published · PG422 an
attached file is gone from the seller''s library (DETAIL `every file it delivers`).';

-- The service's word that every file of a version now sits in `originals`. Idempotent: the first
-- stamp stands. Service role only — no client can claim bytes were copied.
CREATE OR REPLACE FUNCTION catalogue.mark_product_version_ready(p_version uuid)
RETURNS timestamptz
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE catalogue.product_versions pv
       SET ready_at = COALESCE(pv.ready_at, pg_catalog.now())
     WHERE pv.id = p_version
    RETURNING pv.ready_at;
$$;

COMMENT ON FUNCTION catalogue.mark_product_version_ready(uuid) IS
'Stamp a product version ready once the catalogue service has copied every file of its manifest into
the originals bucket (Decision #488). Returns ready_at (the first stamp), NULL for an unknown version.
Service role only.';

-- Publishing a session listing freezes the files its plan hands buyers (MARKETPLACE SC12, Decision #638
-- (1), ruling A6 extended): this writes the next catalogue.session_plan_versions row from every plan
-- entry's attachments, by sitting and then in the seller's order, de-duplicated per sitting, unless the
-- newest version already holds exactly that, which is answered and nothing is written. Only the entries
-- the listing books are read (its `session_count`; a group session's cohorts read them all). A file the
-- plan still names but the library no longer holds refuses the publish (PG422), as a product's does. A
-- first publish with no file freezes nothing (NULL); a later one with none writes an EMPTY version, so
-- bookings from then on receive nothing, and an empty version is ready at once. The bytes are copied by
-- the session-files service (`materialiseSessionVersion`), which then calls
-- catalogue.mark_session_plan_version_ready. A definer reached only from set_listing_status, which
-- re-checks what that door checks.
CREATE OR REPLACE FUNCTION catalogue.fn_freeze_session_plan_version(p_listing uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_listing catalogue.listings;
    v_bp marketplace.service_blueprints;
    v_manifest jsonb;
    v_missing text;
    v_latest catalogue.session_plan_versions;
    v_found boolean;
    v_id uuid;
    v_version integer;
    v_empty boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to publish a listing' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_listing FROM catalogue.listings l WHERE l.id = p_listing;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing(p_listing) THEN
        RAISE EXCEPTION 'Only someone who may publish this listing can freeze what it delivers' USING ERRCODE = '42501';
    END IF;
    IF v_listing.kind <> 'service'::catalogue.listing_kind OR v_listing.service_blueprint_id IS NULL THEN
        RETURN NULL;
    END IF;
    IF v_listing.status <> 'published'::catalogue.listing_status THEN
        RAISE EXCEPTION 'Only a published listing freezes what it delivers' USING ERRCODE = 'PG409';
    END IF;

    -- Two publishes of one listing queue here, so they cannot both write version N + 1.
    SELECT * INTO v_bp FROM marketplace.service_blueprints b WHERE b.id = v_listing.service_blueprint_id FOR UPDATE;
    IF v_bp.delivery_model NOT IN ('session'::marketplace.service_delivery_model,
                                   'group_session'::marketplace.service_delivery_model) THEN
        RETURN NULL;
    END IF;

    WITH entries AS (
        SELECT (p.ord - 1)::integer AS position, a.value AS e, a.ord AS aord,
               CASE WHEN (a.value ->> 'fileId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    THEN (a.value ->> 'fileId')::uuid END AS file_id
          FROM pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(v_bp.session_plan) = 'array' THEN v_bp.session_plan ELSE '[]'::jsonb END
               ) WITH ORDINALITY AS p (value, ord)
         CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(p.value -> 'attachments') = 'array' THEN p.value -> 'attachments' ELSE '[]'::jsonb END
               ) WITH ORDINALITY AS a (value, ord)
         WHERE NOT v_bp.session_rolling
           AND (v_bp.session_count IS NULL OR p.ord <= v_bp.session_count)
    ),
    firsts AS (
        SELECT DISTINCT ON (en.position, COALESCE(en.file_id::text, 'bad:' || en.aord::text)) en.position, en.e, en.aord, en.file_id
          FROM entries en
         ORDER BY en.position, COALESCE(en.file_id::text, 'bad:' || en.aord::text), en.aord
    ),
    resolved AS (
        SELECT f.position, f.e, f.aord, fi.id, fi.display_name, fi.size_bytes, fi.mime_type,
               COALESCE(NULLIF(pg_catalog.btrim(f.e ->> 'name'), ''), fi.display_name) AS shown
          FROM firsts f
          LEFT JOIN files.items fi
            ON fi.id = f.file_id
           AND fi.deleted_at IS NULL
           AND fi.status = 'uploaded'::files.file_status
           AND fi.source = 'supabase'::files.file_source
           -- The rule catalogue.fn_listing_file_ok applied when the seller attached it.
           AND (fi.owner_user_id = v_listing.owner_user_id
                OR (v_listing.owner_team_id IS NOT NULL
                    AND fi.owner_type = 'team'::files.owner_kind
                    AND fi.owner_entity_id = v_listing.owner_team_id))
    )
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'fileId', r.id,
               'name', r.shown,
               'extension', pg_catalog.lower(COALESCE(pg_catalog.substring(r.shown, '\.([A-Za-z0-9]{1,10})$'), '')),
               'bytes', r.size_bytes,
               'mime', r.mime_type,
               'position', r.position,
               -- A policy this door does not know never opens on its own: it waits for the seller.
               'revealPolicy', CASE WHEN r.e ->> 'revealPolicy' IN ('on_booking', 'at_session_start', 'on_session_complete', 'manual')
                                    THEN r.e ->> 'revealPolicy' ELSE 'manual' END
           ) ORDER BY r.position, r.aord) FILTER (WHERE r.id IS NOT NULL),
           pg_catalog.min(COALESCE(NULLIF(pg_catalog.btrim(r.e ->> 'name'), ''), 'a session''s file'))
               FILTER (WHERE r.id IS NULL)
      INTO v_manifest, v_missing
      FROM resolved r;

    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION 'Attach % again before publishing — it is no longer in your library', v_missing
            USING ERRCODE = 'PG422', DETAIL = 'every file a session hands over';
    END IF;
    v_manifest := COALESCE(v_manifest, '[]'::jsonb);
    v_empty := pg_catalog.jsonb_array_length(v_manifest) = 0;

    SELECT * INTO v_latest FROM catalogue.session_plan_versions sv
     WHERE sv.blueprint_id = v_bp.id ORDER BY sv.version DESC LIMIT 1;
    v_found := FOUND;
    IF NOT v_found AND v_empty THEN
        RETURN NULL;
    END IF;
    IF v_found AND v_latest.manifest = v_manifest THEN
        RETURN pg_catalog.jsonb_build_object('version_id', v_latest.id, 'version', v_latest.version,
            'created', false, 'ready', v_latest.ready_at IS NOT NULL);
    END IF;

    INSERT INTO catalogue.session_plan_versions (blueprint_id, version, manifest, ready_at)
    VALUES (v_bp.id, COALESCE(v_latest.version, 0) + 1, v_manifest, CASE WHEN v_empty THEN pg_catalog.now() END)
    RETURNING id, version INTO v_id, v_version;
    RETURN pg_catalog.jsonb_build_object('version_id', v_id, 'version', v_version,
        'created', true, 'ready', v_empty);
END;
$$;

COMMENT ON FUNCTION catalogue.fn_freeze_session_plan_version(uuid) IS
'Freeze a published session listing''s plan files into the next catalogue.session_plan_versions row
(MARKETPLACE SC12, Decision #638 (1)), as someone who may publish it (catalogue.fn_manages_listing, #500 (a)); reached from set_listing_status''s
publish arm. Answers { version_id, version, created, ready }, the newest version unchanged when it
already holds exactly these files, or NULL when the listing is not a session listing or a first publish
names no file. Refusals: 42501 signed out / not the seller · PB404 no such listing · PG409 not published ·
PG422 an attached file is gone from the seller''s library (DETAIL `every file a session hands over`).';

-- The service's word that every file of a session plan version now sits in `originals`. Idempotent:
-- the first stamp stands. Service role only.
CREATE OR REPLACE FUNCTION catalogue.mark_session_plan_version_ready(p_version uuid)
RETURNS timestamptz
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
    UPDATE catalogue.session_plan_versions sv
       SET ready_at = COALESCE(sv.ready_at, pg_catalog.now())
     WHERE sv.id = p_version
    RETURNING sv.ready_at;
$$;

COMMENT ON FUNCTION catalogue.mark_session_plan_version_ready(uuid) IS
'Stamp a session plan version ready once the session-files service has copied every file of its
manifest into the originals bucket (MARKETPLACE SC12, Decision #638). Returns ready_at (the first stamp),
NULL for an unknown version. Service role only.';

-- One completed delivery of a bought file (ruling A8): the response streamed the whole object to its
-- last byte. Stamps the entitlement's `first_delivered_at` once — the fact MONEY's refund rule reads —
-- and writes a files.download_events row (`via = 'purchase'`) for each delivery, while the seller's
-- library row still exists (its FK cascades; the stamp on the entitlement does not). Service role
-- only: "this was downloaded" is not a claim a browser gets to make (files.download_events).
CREATE OR REPLACE FUNCTION catalogue.fn_record_delivery(p_entitlement uuid, p_file uuid, p_actor uuid)
RETURNS timestamptz
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_first timestamptz;
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM catalogue.entitlements e
          JOIN catalogue.product_versions pv ON pv.id = e.version_id
         WHERE e.id = p_entitlement
           AND pv.manifest @> pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('fileId', p_file))
    ) THEN
        RAISE EXCEPTION 'That file is not part of this purchase' USING ERRCODE = 'PB404';
    END IF;

    UPDATE catalogue.entitlements e
       SET first_delivered_at = COALESCE(e.first_delivered_at, pg_catalog.now()),
           updated_at = CASE WHEN e.first_delivered_at IS NULL THEN pg_catalog.now() ELSE e.updated_at END
     WHERE e.id = p_entitlement
    RETURNING e.first_delivered_at INTO v_first;

    IF EXISTS (SELECT 1 FROM files.items fi WHERE fi.id = p_file)
       AND (p_actor IS NULL OR EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_actor)) THEN
        INSERT INTO files.download_events (item_id, actor_user_id, via)
        VALUES (p_file, p_actor, 'purchase'::files.download_via);
    END IF;
    RETURN v_first;
END;
$$;

COMMENT ON FUNCTION catalogue.fn_record_delivery(uuid, uuid, uuid) IS
'Record one completed delivery of a bought file (Decision #488, ruling A8): stamps
catalogue.entitlements.first_delivered_at once and writes a files.download_events row (via purchase)
while the seller''s library row exists. Returns first_delivered_at. Refusal: PB404 the file is not in
the entitlement''s version. Service role only.';
-- #endregion

-- #region Registry and licence tokens (MARKETPLACE SC9 phase 6, Decision #656; ASSET_DELIVERY_ARCHITECTURE.md §9.3)
-- Who holds a purchase: the person who bought it, or an active member of the team, business or
-- enterprise that did. The entitlements SELECT policy (00002020) and both token doors ask this one
-- predicate, so "who holds it" has one answer, and the service adds that the acting context IS the
-- holder, as the download gate does (ASSET §6 gate 4). INVOKER: it reads no table, and the org
-- membership helpers it calls are definers granted to `authenticated`.
CREATE OR REPLACE FUNCTION catalogue.fn_is_entitlement_holder(p_type files.owner_kind, p_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT COALESCE(CASE p_type
        WHEN 'user'::files.owner_kind THEN p_id = auth.uid ()
        WHEN 'team'::files.owner_kind THEN org.is_active_team_member (p_id)
        WHEN 'business'::files.owner_kind THEN org.is_active_business_member (p_id)
        WHEN 'enterprise'::files.owner_kind THEN org.is_enterprise_member (p_id)
    END, false);
$$;

COMMENT ON FUNCTION catalogue.fn_is_entitlement_holder(files.owner_kind, uuid) IS
'Whether the caller holds a purchase held by (p_type, p_id): the person, or an active member of the holding team, business or enterprise. The entitlements SELECT policy and the licence-token doors (Decision #656) ask it. INVOKER.';

-- Mint a registry token on a purchase the caller holds (Decision #656 (c): whoever may download it). The
-- service generates the secret, shows it once and passes only its SHA-256. The purchase is locked, so
-- two requests cannot both take the tenth place. Refusals, each in words: 42501 signed out · 22023 a
-- hash that is not 32 bytes, a label over 80 characters or with a control character, a product that is
-- not source code (DETAIL names which) · PB404 no such purchase the caller holds · 55000 a refunded or
-- withdrawn purchase · 54000 ten live tokens already · 23505 a hash already stored.
CREATE OR REPLACE FUNCTION catalogue.create_licence_token(p_entitlement uuid, p_label text, p_token_hash bytea)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_label text := btrim(COALESCE(p_label, ''));
    v_ent record;
    v_live integer;
    v_row catalogue.licence_tokens;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to create a token' USING ERRCODE = '42501';
    END IF;
    IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
        RAISE EXCEPTION 'A token is stored as its 32-byte SHA-256' USING ERRCODE = '22023', DETAIL = 'token_hash';
    END IF;
    IF char_length(v_label) > 80 THEN
        RAISE EXCEPTION 'A token''s name is at most 80 characters' USING ERRCODE = '22023', DETAIL = 'label';
    END IF;
    IF v_label ~ '[[:cntrl:]]' THEN
        RAISE EXCEPTION 'A token''s name cannot hold a control character' USING ERRCODE = '22023', DETAIL = 'label';
    END IF;

    SELECT e.id, e.status, p.format
      INTO v_ent
      FROM catalogue.entitlements e
      LEFT JOIN catalogue.products p ON p.id = e.product_id
     WHERE e.id = p_entitlement
       AND catalogue.fn_is_entitlement_holder (e.holder_type, e.holder_id)
       FOR UPDATE OF e;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No such purchase' USING ERRCODE = 'PB404';
    END IF;
    IF v_ent.status <> 'active'::catalogue.entitlement_status THEN
        RAISE EXCEPTION 'This purchase is no longer active, so it cannot have a new token' USING ERRCODE = '55000';
    END IF;
    IF v_ent.format IS DISTINCT FROM 'source_code'::catalogue.product_format THEN
        RAISE EXCEPTION 'Only a source code product installs from the registry' USING ERRCODE = '22023', DETAIL = 'format';
    END IF;

    SELECT count(*) INTO v_live
      FROM catalogue.licence_tokens t
     WHERE t.entitlement_id = p_entitlement AND t.revoked_at IS NULL;
    IF v_live >= 10 THEN
        RAISE EXCEPTION 'A purchase holds at most 10 live tokens. Revoke one first' USING ERRCODE = '54000';
    END IF;

    INSERT INTO catalogue.licence_tokens (entitlement_id, label, token_hash)
    VALUES (p_entitlement, v_label, p_token_hash)
    RETURNING * INTO v_row;
    RETURN jsonb_build_object('id', v_row.id, 'label', v_row.label, 'created_at', v_row.created_at,
                              'last_used_at', v_row.last_used_at, 'revoked_at', v_row.revoked_at);
END;
$$;

COMMENT ON FUNCTION catalogue.create_licence_token(uuid, text, bytea) IS
'Mint a registry token (Decision #656) on an active source-code purchase the caller holds: the SHA-256 only, at most 10 live per purchase. Returns { id, label, created_at, last_used_at, revoked_at }. 42501 · 22023 (DETAIL token_hash | label | format) · PB404 · 55000 · 54000 · 23505.';

-- Revoke one of a purchase's tokens (idempotent: a revoked token answers as it is). The row stays, so
-- the holder's list and an investigation can still see it; the resolver ignores it from now on, so the
-- registry answers it 404 and the gateway `valid: false`. 42501 signed out · PB404 no such token on
-- that purchase, or a purchase the caller does not hold. A refunded purchase's tokens are still the
-- holder's to revoke.
CREATE OR REPLACE FUNCTION catalogue.revoke_licence_token(p_entitlement uuid, p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row catalogue.licence_tokens;
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to revoke a token' USING ERRCODE = '42501';
    END IF;
    SELECT t.* INTO v_row
      FROM catalogue.licence_tokens t
      JOIN catalogue.entitlements e ON e.id = t.entitlement_id
     WHERE t.id = p_token
       AND t.entitlement_id = p_entitlement
       AND catalogue.fn_is_entitlement_holder (e.holder_type, e.holder_id)
       FOR UPDATE OF t;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'No such token' USING ERRCODE = 'PB404';
    END IF;
    IF v_row.revoked_at IS NULL THEN
        UPDATE catalogue.licence_tokens SET revoked_at = now() WHERE id = p_token RETURNING * INTO v_row;
    END IF;
    RETURN jsonb_build_object('id', v_row.id, 'label', v_row.label, 'created_at', v_row.created_at,
                              'last_used_at', v_row.last_used_at, 'revoked_at', v_row.revoked_at);
END;
$$;

COMMENT ON FUNCTION catalogue.revoke_licence_token(uuid, uuid) IS
'Revoke a registry token (Decision #656) on a purchase the caller holds; idempotent, the row kept. Returns the token. 42501 · PB404.';

-- The registry's and the gateway's one lookup (service role only): a token's SHA-256 to what it may
-- install, or NULL. NULL for an unknown or revoked token, a refunded or withdrawn purchase, a product
-- that is gone or not source code, or a purchase with no version. The version's manifest is returned
-- for the service to pack; `ready` says whether its files have landed in `originals`. Stamps
-- `last_used_at` at most every five minutes, so a busy CI does not write on every request.
CREATE OR REPLACE FUNCTION catalogue.fn_resolve_licence_token(p_token_hash bytea)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_token uuid;
    v_used timestamptz;
    v_out jsonb;
BEGIN
    IF p_token_hash IS NULL OR octet_length(p_token_hash) <> 32 THEN
        RETURN NULL;
    END IF;
    SELECT t.id, t.last_used_at,
           jsonb_build_object(
               'token_id', t.id,
               'entitlement_id', e.id,
               'entitlement_slug', e.slug,
               'licence', e.licence,
               'seats', e.seats,
               'purchased_at', e.created_at,
               'product_id', p.id,
               'product_slug', p.slug,
               'version_id', v.id,
               'version', v.version,
               'manifest', v.manifest,
               'ready', v.ready_at IS NOT NULL)
      INTO v_token, v_used, v_out
      FROM catalogue.licence_tokens t
      JOIN catalogue.entitlements e ON e.id = t.entitlement_id
      JOIN catalogue.products p ON p.id = e.product_id
      JOIN catalogue.product_versions v ON v.id = e.version_id
     WHERE t.token_hash = p_token_hash
       AND t.revoked_at IS NULL
       AND e.status = 'active'::catalogue.entitlement_status
       AND p.format = 'source_code'::catalogue.product_format;
    IF v_token IS NULL THEN
        RETURN NULL;
    END IF;
    IF v_used IS NULL OR v_used < now() - interval '5 minutes' THEN
        UPDATE catalogue.licence_tokens SET last_used_at = now() WHERE id = v_token;
    END IF;
    RETURN v_out;
END;
$$;

COMMENT ON FUNCTION catalogue.fn_resolve_licence_token(bytea) IS
'Service role only (Decision #656): a registry token''s SHA-256 to { token_id, entitlement_id, entitlement_slug, licence, seats, purchased_at, product_id, product_slug, version_id, version, manifest, ready }, or NULL (unknown, revoked, inactive, not source code, no version). Stamps last_used_at at most every 5 minutes.';
-- #endregion

-- #region Status
-- Move a listing through its lifecycle (draft · published · paused · archived — nothing is ever
-- deleted). Publishing passes the gate the console shows — a title, a price, an image in showcase
-- slot 1, for a Pipeline at least one stage and for a product a file to deliver (MK-60) —
-- checked HERE as well, so a request built by hand cannot publish a listing the page would not have
-- let through. A service's blueprint follows the listing's publication, so discovery, booking and the
-- listing never disagree about whether the service is on sale.
--
-- The write itself, shared by the seller's door below and the operator's takedown
-- (ops.take_down_listing, MARKETPLACE SC8, Decision #496 (B)), so a takedown pauses a listing exactly
-- as its seller would: the listing's status and first-publish stamp, and a service's blueprint with
-- it. Every check is its callers'. Internal: no role may call it (00002510).
CREATE OR REPLACE FUNCTION catalogue.fn_apply_listing_status(p_listing uuid, p_status text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_row catalogue.listings;
    v_rows integer;
BEGIN
    UPDATE catalogue.listings l SET
        status = p_status::catalogue.listing_status,
        published_at = CASE WHEN p_status = 'published' THEN COALESCE(l.published_at, pg_catalog.now()) ELSE l.published_at END,
        updated_at = pg_catalog.now()
    WHERE l.id = p_listing
    RETURNING * INTO v_row;

    IF v_row.kind = 'service' THEN
        UPDATE marketplace.service_blueprints b
           SET is_published = (p_status = 'published'), updated_at = pg_catalog.now()
         WHERE b.id = v_row.service_blueprint_id;
        GET DIAGNOSTICS v_rows = ROW_COUNT;
        IF v_rows <> 1 THEN
            RAISE EXCEPTION 'This listing''s service could not be updated with it' USING ERRCODE = '42501';
        END IF;
    END IF;
END;
$$;

COMMENT ON FUNCTION catalogue.fn_apply_listing_status(uuid, text) IS
'Internal: write a listing''s status (and a service''s blueprint with it) for catalogue.set_listing_status
and ops.take_down_listing, which make every check first. No role may call it.';

-- The one door to `status`, `published_at` and `is_published` (Decision #494): a client write to them
-- is refused (security.fn_guard_* in 00001895, the INSERT policies in 00002020), so this is a definer
-- and keeps its own ownership check. A listing's first publish tells the owning party's followers.
-- While an operator's takedown hold stands (Decision #496 (B)), `published` is refused PT423; draft,
-- paused and archived stay the seller's.
CREATE OR REPLACE FUNCTION catalogue.set_listing_status(p_listing uuid, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_row catalogue.listings;
    v_missing text[] := ARRAY[]::text[];
    v_version jsonb;
    v_party_type text;
    v_name text;
    v_slug text;
    v_follower uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to change a listing' USING ERRCODE = '42501';
    END IF;
    IF p_status IS NULL OR p_status NOT IN ('draft', 'published', 'paused', 'archived') THEN
        RAISE EXCEPTION 'A listing is draft, published, paused or archived' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing(p_listing) THEN
        RAISE EXCEPTION '%', CASE WHEN v_row.owner_team_id IS NULL THEN 'Only the seller who owns this listing can change it'
                                  ELSE 'Only a team member who can publish listings can change this team''s listings' END USING ERRCODE = '42501';
    END IF;
    IF p_status = 'published' AND v_row.takedown_at IS NOT NULL THEN
        RAISE EXCEPTION 'This listing was taken down after a copyright claim, so it stays off sale until a reviewer lifts the hold'
            USING ERRCODE = 'PT423', DETAIL = 'takedown';
    END IF;

    IF p_status = 'published' THEN
        IF pg_catalog.btrim(v_row.title) = '' THEN
            v_missing := v_missing || 'a title'::text;
        END IF;
        IF NOT (v_row.amount_cents > 0 OR COALESCE(v_row.ticket_price_cents, 0) > 0 OR COALESCE(v_row.session_price_cents, 0) > 0) THEN
            v_missing := v_missing || 'a price'::text;
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM catalogue.listing_media m
             WHERE m.listing_id = p_listing AND m.position = 1 AND m.kind = 'image'
        ) THEN
            v_missing := v_missing || 'a cover image'::text;
        END IF;
        -- A Pipeline is bought as its stages; one with none could not be added to a project.
        IF v_row.kind = 'service' AND EXISTS (
            SELECT 1 FROM marketplace.service_blueprints b
             WHERE b.id = v_row.service_blueprint_id
               AND b.delivery_model = 'pipeline'::marketplace.service_delivery_model
               AND pg_catalog.jsonb_array_length(b.stage_template) = 0
        ) THEN
            v_missing := v_missing || 'at least one stage'::text;
        END IF;
        -- A product is bought for its files; one whose draft names no library file would sell nothing.
        IF v_row.kind = 'product' AND NOT EXISTS (
            SELECT 1
              FROM catalogue.products p
             CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(p.file_manifest) = 'array' THEN p.file_manifest ELSE '[]'::jsonb END
               ) AS e (value)
             WHERE p.id = v_row.product_id AND e.value ? 'fileId'
        ) THEN
            v_missing := v_missing || 'a file to deliver'::text;
        END IF;
        IF pg_catalog.cardinality(v_missing) > 0 THEN
            RAISE EXCEPTION 'Add % before publishing', pg_catalog.array_to_string(v_missing, ', ')
                USING ERRCODE = 'PG422', DETAIL = pg_catalog.array_to_string(v_missing, '|');
        END IF;
    END IF;

    PERFORM catalogue.fn_apply_listing_status(p_listing, p_status);

    -- A product freezes what a buyer will receive (Decision #488, ruling A6): each publish, a first one
    -- or a re-publish, writes a new version only when the attached files changed.
    IF p_status = 'published' AND v_row.kind = 'product' THEN
        v_version := catalogue.fn_freeze_product_version(p_listing);
    END IF;
    -- A session listing freezes the files its plan hands buyers the same way (SC12, Decision #638 (1)).
    IF p_status = 'published' AND v_row.kind = 'service' THEN
        v_version := catalogue.fn_freeze_session_plan_version(p_listing);
    END IF;

    -- A first publish is news to the people who follow the seller (Decision #494, (b) and (C)): keyed on
    -- `published_at` being empty before the UPDATE above, so a resume, a re-publish from draft and an
    -- account restore tell no one. One group per owning party, so a day's publishes — a batch's
    -- included — collapse into one notice. The publisher is never told, as comms.fn_notify_many drops
    -- the actor; that helper takes no link, so the loop is written out in its order.
    -- shortcut: fans out inline in the publish; move to comms.notification_queue once a party has
    -- thousands of followers.
    IF p_status = 'published' AND v_row.published_at IS NULL THEN
        v_party_type := CASE WHEN v_row.owner_team_id IS NULL THEN 'user' ELSE 'team' END;
        v_name := CASE WHEN v_row.owner_team_id IS NULL
            THEN (SELECT COALESCE(NULLIF(pg_catalog.btrim(pg_catalog.concat_ws(' ', u.first_name, u.last_name)), ''), u.username)
                    FROM org.users_public u WHERE u.user_id = v_row.owner_user_id)
            ELSE (SELECT t.name FROM org.teams t WHERE t.id = v_row.owner_team_id) END;
        v_slug := CASE WHEN v_row.kind = 'service'
            THEN (SELECT b.slug FROM marketplace.service_blueprints b WHERE b.id = v_row.service_blueprint_id)
            ELSE (SELECT p.slug FROM catalogue.products p WHERE p.id = v_row.product_id) END;
        FOR v_follower IN
            SELECT f.follower_user_id
              FROM org.profile_follows f
             WHERE f.target_entity_type = v_party_type
               AND f.target_entity_id = COALESCE(v_row.owner_team_id, v_row.owner_user_id)
               AND f.follower_user_id <> v_uid
             ORDER BY f.follower_user_id
        LOOP
            PERFORM comms.fn_notify(
                v_follower, 'catalogue.listing_published',
                pg_catalog.format('%s published a listing', COALESCE(v_name, 'A seller you follow')), v_row.title,
                'catalogue.listings', p_listing,
                pg_catalog.jsonb_build_object('listing', v_slug, 'kind', v_row.kind),
                v_uid, NULL, NULL,
                'listing_published:' || v_party_type || ':' || COALESCE(v_row.owner_team_id, v_row.owner_user_id),
                p_action_url => '/view/' || v_slug
            );
        END LOOP;
    END IF;

    RETURN pg_catalog.jsonb_build_object('listing_id', p_listing, 'status', p_status, 'version', v_version);
END;
$$;

COMMENT ON FUNCTION catalogue.set_listing_status(uuid, text) IS
'Move a listing to draft / published / paused / archived, as someone who manages it (its owner, or a team''s
publish_listings holders, catalogue.fn_manages_listing, Decision #500 (A)); a service''s
blueprint follows. The one door to status, published_at and is_published (Decision #494), hence a definer.
Publishing needs a title, a price, a slot-1 cover image, (Pipeline) a stage and (product) a file to deliver;
a published product freezes its attached files (catalogue.fn_freeze_product_version, Decision #488) and a
published session listing its plan''s files (catalogue.fn_freeze_session_plan_version, Decision #638); a
first publish tells the owning party''s followers (catalogue.listing_published, one daily group).
Returns { listing_id, status, version } — version is that freeze''s answer, NULL otherwise. Refusals: 42501 not the
seller · 22023 unknown status · PB404 no such listing · PG422 the publish gate (DETAIL lists what is
missing, separated by |), or an attached file gone from the seller''s library · PM403 the seller is
under 18 (catalogue.trg_listings_publish_age_gate) · PK403 payout_not_ready, the seller of a product or
session listing cannot be paid yet (catalogue.trg_listings_publish_payout_gate, Decision #337 ruling M4) ·
PT423 an operator''s takedown hold stands (Decision #496 (B)): only published is refused.';
-- #endregion

-- #region Sales
-- What each of the caller's listings has sold: completed orders and their gross, per currency, from
-- the buyers' order lines — which the seller's own policies cannot read, hence a definer. It answers
-- only for listings the caller owns (or belongs to the owning team of), so it discloses nothing about
-- any other seller. `p_since` narrows to a reporting window; NULL is all time. A refunded or
-- cancelled order is not a sale, and one still awaiting payment is not a sale yet.
CREATE OR REPLACE FUNCTION catalogue.get_listing_sales(p_listing_ids uuid[], p_since timestamptz DEFAULT NULL)
RETURNS TABLE (listing_id uuid, orders bigint, revenue_minor bigint, currency text, week_start date)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT l.id,
           pg_catalog.count(ol.id),
           COALESCE(pg_catalog.sum(ol.line_total_minor), 0)::bigint,
           pg_catalog.upper(ol.currency),
           pg_catalog.date_trunc('week', ol.created_at)::date
      FROM catalogue.listings l
      JOIN finance.order_lines ol
        ON (l.kind = 'product'::catalogue.listing_kind AND ol.item_type = 'digital_product'::finance.purchasable_item_kind
            AND ol.item_id = l.product_id)
        OR (l.kind = 'service'::catalogue.listing_kind AND ol.item_id = l.service_blueprint_id)
      JOIN finance.orders o
        ON o.id = ol.order_id AND o.status IN ('confirmed'::finance.order_status, 'invoiced'::finance.order_status)
     WHERE l.id = ANY (p_listing_ids)
       AND (l.owner_user_id = auth.uid ()
            OR (l.owner_team_id IS NOT NULL AND org.is_active_team_member (l.owner_team_id)))
       AND (p_since IS NULL OR ol.created_at >= p_since)
     GROUP BY l.id, pg_catalog.upper(ol.currency), pg_catalog.date_trunc('week', ol.created_at)::date
$$;

COMMENT ON FUNCTION catalogue.get_listing_sales(uuid[], timestamptz) IS
'Per listing, per currency, per week: completed (confirmed or invoiced) order lines and their gross, for
the caller''s own listings only (owned, or of a team they are an active member of). p_since narrows to a
window; NULL is all time.';
-- #endregion

-- #region Listing analytics read
-- The listing rollups (analytics.fn_rollup_listings) as the catalogue's Analytics read takes them.
-- `analytics` is not a PostgREST-exposed schema, so this INVOKER door in `catalogue` is the read:
-- `analytics.daily_rollups`' own policy (fn_subject_visible('listing')) still decides each row, so a
-- listing the caller may not see answers nothing. Ordered for paging past max_rows.
CREATE OR REPLACE FUNCTION catalogue.get_listing_rollups(p_listing_ids uuid[], p_from date, p_to date)
RETURNS TABLE (day date, metric text, subject_id uuid, dimensions jsonb, value numeric, sample_count integer)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    SELECT r.day, r.metric, r.subject_id, r.dimensions, r.value, r.sample_count
      FROM analytics.daily_rollups r
     WHERE r.subject_kind = 'listing'::analytics.subject_kind
       AND r.subject_id = ANY (p_listing_ids)
       AND r.day BETWEEN p_from AND p_to
       AND p_to - p_from <= 800
     ORDER BY r.day, r.subject_id, r.metric, r.id
$$;

COMMENT ON FUNCTION catalogue.get_listing_rollups(uuid[], date, date) IS
'The listing rollups for the given listings over [p_from, p_to] (at most 800 days), as the caller may
read them: INVOKER, so analytics.daily_rollups'' policy (fn_subject_visible(''listing'')) decides. The
read behind the catalogue''s Analytics view and tab, because analytics is not an exposed schema.';
-- #endregion

-- #region Publish age gate (Decision #190)
-- A seller under 18 cannot put a listing on sale. Held on the table rather than in set_listing_status
-- so no write — this door, a direct PATCH, a future one — publishes past it; and as a trigger it can
-- be a definer while the doors above stay invokers, so org.fn_assert_adult needs no client grant.
CREATE OR REPLACE FUNCTION catalogue.trg_listings_publish_age_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.status = 'published'::catalogue.listing_status
       AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status) THEN
        PERFORM org.fn_assert_adult(NEW.owner_user_id);
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region Publish payout gate (Decision #337, ruling M4)
-- A listing that earns its seller money without a ticket cannot go on sale until that seller can be
-- paid: a product, and a service sold as sessions (`session`, `group_session`), need
-- finance.fn_assert_payout_ready to pass for the owner — a team listing for the team, so every
-- shareholder. A Pipeline, one-off or direct-deliverable service binds no seller (its tickets are
-- claimed through the gated doors, FA K3), so it publishes freely, and drafting is always free. On the
-- table, as the age gate is, so no write path publishes past it; it fires on becoming `published`, a
-- resume from `paused` included. PK403 `payout_not_ready:` with HINT `self` (the publisher) or `team`.
CREATE OR REPLACE FUNCTION catalogue.trg_listings_publish_payout_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF NEW.status = 'published'::catalogue.listing_status
       AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM NEW.status)
       AND (
           NEW.kind = 'product'::catalogue.listing_kind
           OR EXISTS (
               SELECT 1 FROM marketplace.service_blueprints b
                WHERE b.id = NEW.service_blueprint_id
                  AND b.delivery_model IN ('session'::marketplace.service_delivery_model,
                                           'group_session'::marketplace.service_delivery_model)
           )
       ) THEN
        IF NEW.owner_team_id IS NOT NULL THEN
            PERFORM finance.fn_assert_payout_ready('team', NEW.owner_team_id);
        ELSE
            PERFORM finance.fn_assert_payout_ready('freelancer', NEW.owner_user_id);
        END IF;
    END IF;
    RETURN NEW;
END;
$$;
-- #endregion

-- #region Published locks (Decision #217, #494 (a) and (d); MK-57)
-- What a listing's first publish fixes, and what a published listing keeps, held on the tables so a
-- direct PATCH meets the refusal the editor gives (save_listing used to hold the first three in its
-- body). Keyed on `published_at`, which outlives a return to draft: the currency is fixed — the
-- listing's, and its product's or blueprint's, which may only move to the listing's own — and the
-- buyer questions keep their ids, order and kinds (answers are stored under them), while their wording
-- and options still change. A live (not draft) listing keeps its delivery model. A published Pipeline
-- keeps at least one stage, refused PG422 in the gate's own words (#494 (d)).
-- INVOKER and client-only, as security.fn_guard_derived_columns is and for the same reason: the role
-- running the statement is what tells a client from a definer, the service role or the seed.
CREATE OR REPLACE FUNCTION catalogue.trg_published_locks()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_listing catalogue.listings;
BEGIN
    -- A client's write, or a seller's through a catalogue door (its marker, T&S SN4).
    IF current_user NOT IN ('anon', 'authenticated')
       AND COALESCE(pg_catalog.current_setting('projective.client_write', true), '') <> 'on' THEN
        RETURN NEW;
    END IF;
    SELECT l.* INTO v_listing
      FROM catalogue.listings l
     WHERE CASE TG_TABLE_NAME
               WHEN 'listings' THEN l.id = OLD.id
               WHEN 'products' THEN l.product_id = OLD.id
               ELSE l.service_blueprint_id = OLD.id
           END;
    IF NOT FOUND THEN
        RETURN NEW;
    END IF;

    IF v_listing.published_at IS NOT NULL AND NEW.currency IS DISTINCT FROM OLD.currency
       AND (TG_TABLE_NAME = 'listings' OR NEW.currency IS DISTINCT FROM v_listing.currency) THEN
        RAISE EXCEPTION 'A listing keeps its currency once it has been published' USING ERRCODE = '22023',
            DETAIL = 'currency';
    END IF;

    IF TG_TABLE_NAME = 'service_blueprints' THEN
        IF NEW.delivery_model IS DISTINCT FROM OLD.delivery_model
           AND v_listing.status <> 'draft'::catalogue.listing_status THEN
            RAISE EXCEPTION 'A live listing keeps its delivery model; archive it and create a new one'
                USING ERRCODE = '22023', DETAIL = 'delivery_model';
        END IF;
        IF v_listing.published_at IS NOT NULL AND (
            SELECT COALESCE(pg_catalog.jsonb_agg(
                       pg_catalog.jsonb_build_array(f.value ->> 'id', f.value ->> 'kind') ORDER BY f.n), '[]'::jsonb)
              FROM pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(NEW.intake_fields) = 'array' THEN NEW.intake_fields ELSE '[]'::jsonb END
               ) WITH ORDINALITY AS f (value, n)
        ) IS DISTINCT FROM (
            SELECT COALESCE(pg_catalog.jsonb_agg(
                       pg_catalog.jsonb_build_array(f.value ->> 'id', f.value ->> 'kind') ORDER BY f.n), '[]'::jsonb)
              FROM pg_catalog.jsonb_array_elements(
                   CASE WHEN pg_catalog.jsonb_typeof(OLD.intake_fields) = 'array' THEN OLD.intake_fields ELSE '[]'::jsonb END
               ) WITH ORDINALITY AS f (value, n)
        ) THEN
            RAISE EXCEPTION 'A published listing keeps its questions; only their wording and options can change'
                USING ERRCODE = '22023', DETAIL = 'intake';
        END IF;
        IF v_listing.status = 'published'::catalogue.listing_status
           AND NEW.delivery_model = 'pipeline'::marketplace.service_delivery_model
           AND NEW.stage_template IS DISTINCT FROM OLD.stage_template
           AND pg_catalog.jsonb_typeof(NEW.stage_template) = 'array'
           AND pg_catalog.jsonb_array_length(NEW.stage_template) = 0 THEN
            RAISE EXCEPTION 'A published Pipeline keeps at least one stage; pause it before removing the last'
                USING ERRCODE = 'PG422', DETAIL = 'at least one stage';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

COMMENT ON FUNCTION catalogue.trg_published_locks() IS
'BEFORE UPDATE on catalogue.listings, catalogue.products and marketplace.service_blueprints: a client write
cannot change a published listing''s currency (22023 currency; a product''s or blueprint''s may only move to
the listing''s), its questions'' ids, order or kinds (22023 intake), a live listing''s delivery model (22023
delivery_model), or empty a published Pipeline''s stages (PG422 at least one stage). Definers, the service
role and the seed pass.';

-- A published listing keeps a cover (#494 (d)). Deferred to the end of the transaction, because the
-- showcase door replaces every slot (a DELETE, then the INSERT): only the state it leaves is judged.
-- Client-only like the locks above; at commit the role is still the request's.
CREATE OR REPLACE FUNCTION catalogue.trg_listing_keeps_cover()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF current_user IN ('anon', 'authenticated')
       AND EXISTS (SELECT 1 FROM catalogue.listings l
                    WHERE l.id = OLD.listing_id AND l.status = 'published'::catalogue.listing_status)
       AND NOT EXISTS (SELECT 1 FROM catalogue.listing_media m
                        WHERE m.listing_id = OLD.listing_id AND m.position = 1 AND m.kind = 'image') THEN
        RAISE EXCEPTION 'A published listing keeps a cover image; pause it before removing the last'
            USING ERRCODE = 'PG422', DETAIL = 'a cover image';
    END IF;
    RETURN NULL;
END;
$$;

COMMENT ON FUNCTION catalogue.trg_listing_keeps_cover() IS
'Deferred AFTER DELETE OR UPDATE constraint trigger on catalogue.listing_media: a client transaction may not
leave a published listing without an image in showcase slot 1 (PG422 a cover image). Definers, the service
role and the seed pass.';
-- #endregion

-- #region Batch status
-- The console's batch action (`BatchActionSchema` status): `set_listing_status` per listing, each in
-- its own sub-transaction, so one listing the gate refuses does not undo the others. At most 100 ids;
-- repeats are applied once, in first-seen order. Returns one outcome per listing:
-- { listing_id, ok, code, detail, message } — `code` is the refusal's SQLSTATE (PG422 for the
-- publish gate, with `detail` listing what is missing), NULL on success. A definer like the door it
-- calls (Decision #494 (B)); set_listing_status checks the caller for each listing.
CREATE OR REPLACE FUNCTION catalogue.set_listings_status(p_listings uuid[], p_status text)
RETURNS jsonb[]
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_ids uuid[];
    v_id uuid;
    v_out jsonb[] := ARRAY[]::jsonb[];
    v_code text;
    v_message text;
    v_detail text;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Sign in to change a listing' USING ERRCODE = '42501';
    END IF;
    SELECT COALESCE(pg_catalog.array_agg(x.id ORDER BY x.first), ARRAY[]::uuid[]) INTO v_ids
      FROM (
          SELECT u.id, pg_catalog.min(u.n) AS first
            FROM pg_catalog.unnest(COALESCE(p_listings, ARRAY[]::uuid[])) WITH ORDINALITY AS u (id, n)
           WHERE u.id IS NOT NULL
           GROUP BY u.id
      ) x;
    IF pg_catalog.cardinality(v_ids) > 100 THEN
        RAISE EXCEPTION 'A batch changes at most 100 listings' USING ERRCODE = '22023', DETAIL = 'listings';
    END IF;

    FOREACH v_id IN ARRAY v_ids LOOP
        BEGIN
            PERFORM catalogue.set_listing_status(v_id, p_status);
            v_out := v_out || pg_catalog.jsonb_build_object(
                'listing_id', v_id, 'ok', true, 'code', NULL, 'detail', NULL, 'message', NULL);
        EXCEPTION WHEN OTHERS THEN
            GET STACKED DIAGNOSTICS v_code = RETURNED_SQLSTATE, v_message = MESSAGE_TEXT, v_detail = PG_EXCEPTION_DETAIL;
            v_out := v_out || pg_catalog.jsonb_build_object(
                'listing_id', v_id, 'ok', false, 'code', v_code,
                'detail', NULLIF(v_detail, ''), 'message', v_message);
        END;
    END LOOP;
    RETURN v_out;
END;
$$;

COMMENT ON FUNCTION catalogue.set_listings_status(uuid[], text) IS
'Batch set_listing_status: each listing in its own sub-transaction, so a refused one leaves the rest
applied. At most 100 ids, de-duplicated. Returns jsonb[] of { listing_id, ok, code, detail, message }.
Refusals of the whole call: 42501 not signed in · 22023 more than 100 ids.';
-- #endregion

-- #region Duplicate
-- Copy a listing as a new DRAFT: its subject row (every column, through a row-to-json round trip so a
-- column added later is copied without editing this function), the listing, its showcase by file id
-- (the same files, never re-uploaded), skills, tags and the seller's own collections. The copy gets
-- its own `svc-`/`prd-` address from `security.fn_slug_guard` (the slug is sent as NULL), starts
-- unpublished, unpromoted and with zeroed derived counters, and its title is marked "(copy)".
-- A service bound to a preset forked for the original alone (`scope = 'service'`) falls back to the
-- schedule default, since that preset belongs to the original; a library preset binding is kept.
-- The door (T&S SN4; Decisions #621 (C), #650 (A)): a copy carries text already screened, so the service screens nothing new;
-- it calls this as `service_role` with the seller it acts for. No client role executes it or the body.
CREATE OR REPLACE FUNCTION catalogue.duplicate_listing(p_actor uuid, p_listing uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor, true);
    v_out jsonb;
BEGIN
    v_out := catalogue.fn_duplicate_listing (p_listing);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body. INVOKER, run as the door's definer: who may copy is checked inline (catalogue.fn_manages_listing,
-- Decision #500 (A)), and the copy is made by the copier. Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_duplicate_listing(p_listing uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = catalogue, marketplace, public, pg_temp
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_row catalogue.listings;
    v_listing uuid := gen_random_uuid();
    v_subject uuid := gen_random_uuid();
    v_title text;
    v_slug text;
    v_bp marketplace.service_blueprints;
    v_product catalogue.products;
    v_preset uuid;
    v_scope text;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to duplicate a listing' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    IF NOT catalogue.fn_manages_listing(p_listing) THEN
        RAISE EXCEPTION '%', CASE WHEN v_row.owner_team_id IS NULL THEN 'Only the seller who owns this listing can copy it'
                                  ELSE 'Only a team member who can publish listings can copy this team''s listings' END USING ERRCODE = '42501';
    END IF;
    -- The copy is made by whoever copies it (Decision #500 (A)): a service is delivered by a freelancer,
    -- as create_listing requires.
    IF v_row.kind = 'service' AND NOT EXISTS (SELECT 1 FROM org.freelancer_profiles fp WHERE fp.user_id = v_uid) THEN
        RAISE EXCEPTION 'Only a freelancer can sell a service' USING ERRCODE = '42501';
    END IF;
    -- A copy would put the claimed work back on sale past the hold (Decision #496 (B)).
    IF v_row.takedown_at IS NOT NULL THEN
        RAISE EXCEPTION 'This listing was taken down after a copyright claim, so it can''t be copied'
            USING ERRCODE = 'PT423', DETAIL = 'takedown';
    END IF;
    v_title := pg_catalog.left(v_row.title, 193) || ' (copy)';

    IF v_row.kind = 'service' THEN
        SELECT * INTO v_bp FROM marketplace.service_blueprints WHERE id = v_row.service_blueprint_id;
        v_preset := v_bp.availability_preset_id;
        IF v_preset IS NOT NULL THEN
            SELECT p.scope::text INTO v_scope FROM scheduling.availability_presets p WHERE p.id = v_preset;
            IF v_scope IS DISTINCT FROM 'library' THEN
                v_preset := NULL;
            END IF;
        END IF;
        INSERT INTO marketplace.service_blueprints
        SELECT (pg_catalog.jsonb_populate_record(NULL::marketplace.service_blueprints,
            pg_catalog.to_jsonb(v_bp) || pg_catalog.jsonb_build_object(
                'id', v_subject, 'slug', NULL, 'title', v_title, 'is_published', false,
                'freelancer_profile_id', v_uid,
                'availability_preset_id', v_preset,
                'rating_average', 0, 'rating_count', 0,
                'created_at', pg_catalog.now(), 'updated_at', pg_catalog.now()
            ))).*
        RETURNING slug INTO v_slug;
    ELSE
        SELECT * INTO v_product FROM catalogue.products WHERE id = v_row.product_id;
        INSERT INTO catalogue.products
        SELECT (pg_catalog.jsonb_populate_record(NULL::catalogue.products,
            pg_catalog.to_jsonb(v_product) || pg_catalog.jsonb_build_object(
                'id', v_subject, 'slug', NULL, 'title', v_title, 'owner_user_id', v_uid,
                'rating_average', 0, 'rating_count', 0,
                'created_at', pg_catalog.now(), 'updated_at', pg_catalog.now()
            ))).*
        RETURNING slug INTO v_slug;
    END IF;

    INSERT INTO catalogue.listings
    SELECT (pg_catalog.jsonb_populate_record(NULL::catalogue.listings,
        pg_catalog.to_jsonb(v_row) || pg_catalog.jsonb_build_object(
            'id', v_listing, 'owner_user_id', v_uid, 'title', v_title, 'status', 'draft', 'published_at', NULL, 'promoted', false,
            'service_blueprint_id', CASE WHEN v_row.kind = 'service' THEN v_subject END,
            'product_id', CASE WHEN v_row.kind = 'product' THEN v_subject END,
            'view_count', 0, 'order_count', 0, 'rating_average', 0, 'rating_count', 0,
            'created_at', pg_catalog.now(), 'updated_at', pg_catalog.now()
        ))).*;

    INSERT INTO catalogue.listing_media (listing_id, file_id, kind, rendition_file_id, poster_file_id, alt_text, position)
    SELECT v_listing, m.file_id, m.kind, m.rendition_file_id, m.poster_file_id, m.alt_text, m.position
      FROM catalogue.listing_media m WHERE m.listing_id = p_listing;
    INSERT INTO catalogue.listing_skills (listing_id, skill_id)
    SELECT v_listing, s.skill_id FROM catalogue.listing_skills s WHERE s.listing_id = p_listing;
    INSERT INTO catalogue.listing_tags (listing_id, tag)
    SELECT v_listing, t.tag FROM catalogue.listing_tags t WHERE t.listing_id = p_listing;
    INSERT INTO catalogue.collection_listings (collection_id, listing_id, position)
    SELECT cl.collection_id, v_listing, cl.position
      FROM catalogue.collection_listings cl
      JOIN catalogue.collections c ON c.id = cl.collection_id AND c.owner_user_id = v_uid
     WHERE cl.listing_id = p_listing;

    RETURN pg_catalog.jsonb_build_object('listing_id', v_listing, 'slug', v_slug);
END;
$$;

COMMENT ON FUNCTION catalogue.fn_duplicate_listing(uuid) IS
'The body of catalogue.duplicate_listing (the service-role door, T&S SN4). Copy a listing, its subject (product or service blueprint), showcase (by file id), skills, tags and
the copier''s collections as a new DRAFT with a freshly minted slug and "(copy)" title, made by the copier: the
owner of a personal listing, or any publish_listings holder of the owning team (Decision #500 (A)); a team
listing''s copy is the team''s. Returns { listing_id, slug }. Refusals: 42501 not someone who manages the
listing, or not a freelancer (a service) · PB404 no such listing · PT423 the listing is under a takedown hold
(Decision #496 (B)).';
-- #endregion

-- #region Delete (Decision #221)
-- How much buyer history a listing has: every row another person holds against it or its subject —
-- inquiry threads, quote requests, discovery calls, projects instantiated from the blueprint and the
-- requests that started them, waitlist places, basket and order lines, reviews and paid placements.
-- Zero is the ONLY state a listing may be hard-deleted from (the #163 carve-out from root §5, applied
-- to listings); anything else is archived. A definer because most of those rows are the buyer's and
-- invisible to the seller under RLS; it reveals a count, never a row. Internal — not granted.
CREATE OR REPLACE FUNCTION catalogue.fn_listing_engagements(p_listing uuid)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE((
        SELECT (
            (SELECT count(*) FROM comms.dm_threads t WHERE t.subject_listing_id = l.id)
            + CASE WHEN l.kind = 'service' THEN
                (SELECT count(*) FROM marketplace.quote_requests q
                  WHERE q.blueprint_id = l.service_blueprint_id)
              + (SELECT count(*) FROM scheduling.discovery_calls d
                  WHERE d.service_blueprint_id = l.service_blueprint_id)
              + (SELECT count(*) FROM projects.projects p
                  WHERE p.source_blueprint_id = l.service_blueprint_id)
              + (SELECT count(*) FROM projects.service_instantiations i
                  WHERE i.blueprint_id = l.service_blueprint_id)
              + (SELECT count(*) FROM projects.waitlists w
                  WHERE w.service_blueprint_id = l.service_blueprint_id)
              + (SELECT count(*) FROM finance.order_lines ol
                  WHERE ol.item_id = l.service_blueprint_id
                    AND ol.item_type IN ('service_ticket', 'one_off_service', 'single_service_task',
                                         'service_session', 'set_session', 'course_group_session'))
              + (SELECT count(*) FROM finance.basket_items bi
                  WHERE bi.item_id = l.service_blueprint_id
                    AND bi.item_type IN ('service_ticket', 'one_off_service', 'single_service_task',
                                         'service_session', 'set_session', 'course_group_session'))
              + (SELECT count(*) FROM reviews.entity_reviews r
                  WHERE (r.target_entity_id = l.service_blueprint_id
                         AND r.target_entity_type = 'service_blueprint')
                     OR r.service_blueprint_id = l.service_blueprint_id)
              + (SELECT count(*) FROM marketplace.promoted_placements pp
                  WHERE pp.entity_type = 'service' AND pp.entity_id = l.service_blueprint_id)
            ELSE
                (SELECT count(*) FROM finance.order_lines ol
                  WHERE ol.item_id = l.product_id AND ol.item_type = 'digital_product')
              + (SELECT count(*) FROM finance.basket_items bi
                  WHERE bi.item_id = l.product_id AND bi.item_type = 'digital_product')
              + (SELECT count(*) FROM reviews.entity_reviews r
                  WHERE r.target_entity_id = l.product_id AND r.target_entity_type = 'product')
              + (SELECT count(*) FROM marketplace.promoted_placements pp
                  WHERE pp.entity_type = 'product' AND pp.entity_id = l.product_id)
            END
        )::integer
          FROM catalogue.listings l
         WHERE l.id = p_listing
    ), 0);
$$;

COMMENT ON FUNCTION catalogue.fn_listing_engagements(uuid) IS
'The number of buyer-held rows against a listing or its subject (inquiries, quotes, discovery calls,
instantiated projects and their requests, waitlist places, basket and order lines, reviews, paid
placements). Zero = deletable. Internal to catalogue.get_listing_engagement / delete_listing.';

-- Who may hard-delete a listing (Decision #500 (A)): a personal listing's owner; on a team's, its creator
-- while they still hold publish_listings, or a member at the admin or owner rank (a custom role ranks as
-- its base preset, org.team_members.role). Everyone else who manages it archives it. The rule for
-- delete_listing and for the console's read below. Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_may_delete_listing(p_listing uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid () IS NOT NULL
       AND EXISTS (
           SELECT 1
             FROM catalogue.listings l
            WHERE l.id = p_listing
              AND CASE
                      WHEN l.owner_team_id IS NULL THEN l.owner_user_id = auth.uid ()
                      ELSE (l.owner_user_id = auth.uid ()
                            AND org.fn_member_can ('team', l.owner_team_id, 'publish_listings'::org.workspace_capability))
                        OR EXISTS (
                               SELECT 1 FROM org.team_members m
                                WHERE m.team_id = l.owner_team_id AND m.user_id = auth.uid () AND m.status = 'active'
                                  AND org.fn_preset_rank (m.role) >= org.fn_preset_rank ('admin'))
                  END
       );
$$;

COMMENT ON FUNCTION catalogue.fn_may_delete_listing(uuid) IS
'Whether the caller may hard-delete the listing (Decision #500 (A)): a personal listing''s owner; a team listing''s creator while still a publish_listings holder, or a member at the admin or owner rank. Internal: delete_listing and get_listing_engagement.';

-- The console's read of which listings may be deleted: the engagement count of each listing in
-- `p_listings` the caller may delete (fn_may_delete_listing, the delete door's rule); the rest are left
-- out, so an absent row means "archive only".
CREATE OR REPLACE FUNCTION catalogue.get_listing_engagement(p_listings uuid[])
RETURNS TABLE (listing_id uuid, engagements integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF auth.uid () IS NULL THEN
        RAISE EXCEPTION 'Sign in to read your listings' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.cardinality(p_listings) > 200 THEN
        RAISE EXCEPTION 'At most 200 listings at a time' USING ERRCODE = '22023', DETAIL = 'listings';
    END IF;
    RETURN QUERY
        SELECT l.id, catalogue.fn_listing_engagements (l.id)
          FROM catalogue.listings l
         WHERE l.id = ANY (p_listings)
           AND catalogue.fn_may_delete_listing (l.id);
END;
$$;

COMMENT ON FUNCTION catalogue.get_listing_engagement(uuid[]) IS
'Engagement counts for up to 200 listings the caller may delete (catalogue.fn_may_delete_listing;
{ listing_id, engagements }); others are omitted. Refusals: 42501 signed out · 22023 more than 200 ids.';

-- Hard-delete a listing that has never been engaged with (fn_may_delete_listing: a personal listing's
-- owner; a team listing's creator while still a holder, or an admin or owner, Decision #500 (A)): its media,
-- skills, tags and collection memberships go with it (FK cascade), and so does its subject — the
-- product or service blueprint was minted for it alone (create_listing / duplicate_listing), so
-- leaving it would orphan a slug, a search row and a rating. Saves and recent views of the subject are
-- removed, because both lists render what they point at. Analytics rows (rollups, interest events)
-- stay: they are soft references no read resolves once the listing is gone. A listing with any history
-- is refused PE409 and must be archived instead.
CREATE OR REPLACE FUNCTION catalogue.delete_listing(p_listing uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid ();
    v_row catalogue.listings;
    v_subject uuid;
    v_engagements integer;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to delete a listing' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_row FROM catalogue.listings WHERE id = p_listing FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That listing no longer exists' USING ERRCODE = 'PB404';
    END IF;
    -- A personal listing answers to its owner. A team's is deleted by its creator while they still hold
    -- publish_listings, or by a member at the admin or owner rank (a custom role ranks as its base
    -- preset, org.team_members.role); anyone else archives it (Decision #500 (A)).
    IF NOT catalogue.fn_may_delete_listing(p_listing) THEN
        RAISE EXCEPTION '%', CASE WHEN v_row.owner_team_id IS NULL
                                  THEN 'Only the seller who owns this listing can delete it'
                                  ELSE 'Only the team member who created this listing, or a team admin or owner, can delete it' END
            USING ERRCODE = '42501';
    END IF;
    -- A held listing is the record of a copyright claim: archived, never deleted (Decision #496 (B)).
    IF v_row.takedown_at IS NOT NULL THEN
        RAISE EXCEPTION 'This listing was taken down after a copyright claim, so it can only be archived'
            USING ERRCODE = 'PT423', DETAIL = 'takedown';
    END IF;

    -- #region Lock the subject, then count
    IF v_row.kind = 'service' THEN
        v_subject := v_row.service_blueprint_id;
        PERFORM 1 FROM marketplace.service_blueprints b WHERE b.id = v_subject FOR UPDATE;
    ELSE
        v_subject := v_row.product_id;
        PERFORM 1 FROM catalogue.products p WHERE p.id = v_subject FOR UPDATE;
    END IF;

    v_engagements := catalogue.fn_listing_engagements (p_listing);
    IF v_engagements > 0 THEN
        RAISE EXCEPTION 'This listing has buyer history, so it can only be archived'
            USING ERRCODE = 'PE409', DETAIL = v_engagements::text;
    END IF;
    -- #endregion

    -- #region Remove
    DELETE FROM org.user_bookmarks ub
     WHERE ub.entity_id = v_subject
       AND ub.entity_type = (CASE WHEN v_row.kind = 'service' THEN 'service_blueprint' ELSE 'product' END)::org.bookmark_entity_type;
    DELETE FROM org.recent_views rv
     WHERE rv.entity_id = v_subject
       AND rv.entity_type = CASE WHEN v_row.kind = 'service' THEN 'service_blueprint' ELSE 'product' END;

    DELETE FROM catalogue.listings l WHERE l.id = p_listing;

    IF v_row.kind = 'service' THEN
        DELETE FROM marketplace.service_blueprints b WHERE b.id = v_subject;
    ELSE
        DELETE FROM search.catalogue_index ci WHERE ci.entity_type = 'product' AND ci.entity_id = v_subject;
        DELETE FROM catalogue.products p WHERE p.id = v_subject;
    END IF;
    -- #endregion

    RETURN pg_catalog.jsonb_build_object('listing_id', p_listing, 'kind', v_row.kind);
END;
$$;

COMMENT ON FUNCTION catalogue.delete_listing(uuid) IS
'Hard-delete a listing with no buyer history, and its product or service blueprint (Decision #221), as
catalogue.fn_may_delete_listing allows (Decision #500 (A)). Returns { listing_id, kind }. Refusals: 42501
signed out / not someone who may delete it ·
PB404 no such listing · PE409 the listing has buyer history (DETAIL = the count) — archive it instead ·
PT423 the listing is under a takedown hold (Decision #496 (B)).';
-- #endregion

-- #region Client pipeline (Decision #217, C5)
-- May the caller manage this listing — and so read who is buying it? A personal listing answers to its
-- owner; a team listing to whoever holds `publish_listings` on that team (the owner, admin and lead
-- presets, or a custom role that grants it), asked of the permission twin rather than a role name.
-- A definer because `org.fn_member_can` is internal; it reveals one boolean about the caller.
CREATE OR REPLACE FUNCTION catalogue.fn_manages_listing(p_listing uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT auth.uid () IS NOT NULL
       AND EXISTS (
           SELECT 1
             FROM catalogue.listings l
            WHERE l.id = p_listing
              AND CASE
                      WHEN l.owner_team_id IS NULL THEN l.owner_user_id = auth.uid ()
                      ELSE org.fn_member_can ('team', l.owner_team_id, 'publish_listings'::org.workspace_capability)
                  END
       );
$$;

COMMENT ON FUNCTION catalogue.fn_manages_listing(uuid) IS
'True when the caller may manage the listing: its owner when personal, a holder of publish_listings on
the owning team when a team''s. The gate for the client pipeline and listing analytics.';

-- The listings the caller could manage, found through two indexed paths (their personal listings by
-- owner, their teams' listings through their active memberships) so neither caller scans the whole
-- catalogue; `fn_manages_listing` then decides each one. `p_listing` narrows to one.
CREATE OR REPLACE FUNCTION catalogue.fn_candidate_listings(p_listing uuid DEFAULT NULL)
RETURNS SETOF catalogue.listings
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT l.*
      FROM catalogue.listings l
     WHERE l.owner_user_id = auth.uid ()
       AND l.owner_team_id IS NULL
       AND (p_listing IS NULL OR l.id = p_listing)
    UNION ALL
    SELECT l.*
      FROM org.team_members tm
      JOIN catalogue.listings l ON l.owner_team_id = tm.team_id
     WHERE tm.user_id = auth.uid ()
       AND tm.status = 'active'
       AND (p_listing IS NULL OR l.id = p_listing);
$$;

COMMENT ON FUNCTION catalogue.fn_candidate_listings(uuid) IS
'The caller''s personal listings and their active teams'' listings, by index; fn_manages_listing then
decides each. The candidate set for get_client_pipeline and fn_seller_order_lines.';

-- The order lines that bought one of the caller's listings — the one pipeline arm the seller's own
-- policies cannot read, because `finance.orders` / `order_lines` are the buyer's. A narrow projection,
-- like `get_listing_sales` beside it: the buyer, the order's status and instant, and the line's own
-- money. Never the payment method, card, promo, other sellers' lines or the order's totals. Answers
-- only for listings `fn_manages_listing` admits; `p_listing` NULL is all of them.
-- The buyer is the order's owner: a person by username, a team or business by its slug, with its
-- owner as `buyer_contact_handle` because a message is person-to-person and `dm-<slug>` reaches
-- nobody (Decisions #422 (b), #500 (C)). An enterprise has no handle and stays unnamed.
CREATE OR REPLACE FUNCTION catalogue.fn_seller_order_lines(p_listing uuid DEFAULT NULL)
RETURNS TABLE (
    listing_id uuid,
    order_line_id uuid,
    item_type text,
    buyer_user_id uuid,
    buyer_kind text,
    buyer_handle text,
    buyer_contact_handle text,
    order_status text,
    placed_at timestamptz,
    updated_at timestamptz,
    line_total_minor bigint,
    currency text,
    scheduled_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    WITH mine AS (
        SELECT c.id, c.kind, c.service_blueprint_id, c.product_id
          FROM catalogue.fn_candidate_listings (p_listing) c
         WHERE catalogue.fn_manages_listing (c.id)
    ),
    lines AS (
        SELECT m.id AS listing_id, ol.*
          FROM mine m
          JOIN finance.order_lines ol
            ON ol.item_id = m.product_id AND ol.item_type = 'digital_product'::finance.purchasable_item_kind
         WHERE m.kind = 'product'::catalogue.listing_kind
        UNION ALL
        SELECT m.id, ol.*
          FROM mine m
          JOIN finance.order_lines ol
            ON ol.item_id = m.service_blueprint_id
           AND ol.item_type NOT IN (
                   'digital_product'::finance.purchasable_item_kind,
                   'project_ticket'::finance.purchasable_item_kind,
                   'one_off_project'::finance.purchasable_item_kind,
                   'one_off_task'::finance.purchasable_item_kind,
                   'paid_revision'::finance.purchasable_item_kind
               )
         WHERE m.kind = 'service'::catalogue.listing_kind
    )
    SELECT x.listing_id,
           x.id,
           x.item_type::text,
           CASE WHEN o.owner_type IN ('user', 'freelancer') THEN o.owner_id END,
           o.owner_type,
           COALESCE(u.username, t.slug, b.slug),
           cu.username,
           o.status::text,
           o.placed_at,
           o.updated_at,
           x.line_total_minor,
           pg_catalog.upper(x.currency),
           x.scheduled_at
      FROM lines x
      JOIN finance.orders o ON o.id = x.order_id
      LEFT JOIN org.users_public u
        ON o.owner_type IN ('user', 'freelancer') AND u.user_id = o.owner_id
      LEFT JOIN org.teams t ON o.owner_type = 'team' AND t.id = o.owner_id
      LEFT JOIN org.business_profiles b ON o.owner_type = 'business' AND b.id = o.owner_id
      LEFT JOIN org.users_public cu ON cu.user_id = COALESCE(t.owner_user_id, b.owner_user_id);
$$;

COMMENT ON FUNCTION catalogue.fn_seller_order_lines(uuid) IS
'The order lines that bought the caller''s listings (fn_manages_listing), narrowed to the buyer (a
person, team or business: its kind, handle and, for an entity, its owner as the contact), the order''s
status and instant, and the line''s money. The order arm of get_client_pipeline.';

-- One read of everyone buying, asking about or booking the caller's listings, one row per engagement.
-- INVOKER, so every arm but the order one answers under the caller's own policies (thread
-- participant, quote host, call host, cohort owner, project access); orders come through the narrow
-- definer above. Each row carries its source table's OWN status, never a lane: the pipeline's lanes
-- are derived in TypeScript (`laneOf`, @projective/types/catalogue/clients.ts), so this read invents no
-- vocabulary (root CLAUDE.md §5). `action_reasons` names what is waiting on the seller.
-- `href` is the surface the engagement lives on, by slug (Decision #88): the conversation with the buyer
-- (`/messages/dm-<handle>`, which answers 303 to the pair's `cht-` thread, Decision #500 (B)), the
-- calendar event (`?event=`, #388) or the project. Every arm's buyer is a person (`buyer_kind` 'user')
-- but an order's, which may be a team or business reached through its contact (fn_seller_order_lines).
-- `p_listing` NULL is every listing the caller manages; `p_limit` is clamped to 1–500, newest
-- activity first.
CREATE OR REPLACE FUNCTION catalogue.get_client_pipeline(p_listing uuid DEFAULT NULL, p_limit integer DEFAULT 200)
RETURNS TABLE (
    engagement_kind text,
    engagement_id uuid,
    listing_id uuid,
    buyer_user_id uuid,
    buyer_kind text,
    buyer_handle text,
    buyer_contact_handle text,
    status text,
    opened_at timestamptz,
    last_activity_at timestamptz,
    amount_minor bigint,
    currency text,
    next_event_at timestamptz,
    action_reasons text[],
    href text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
    WITH mine AS (
        SELECT c.id, c.service_blueprint_id
          FROM catalogue.fn_candidate_listings (p_listing) c
         WHERE catalogue.fn_manages_listing (c.id)
    ),
    open_rounds AS (
        SELECT r.event_id, r.round, r.status, r.opened_by_user_id
          FROM scheduling.event_reschedules r
         WHERE r.status IN ('collecting', 'awaiting_counterparty', 'voting')
    ),
    sales AS (
        SELECT * FROM catalogue.fn_seller_order_lines (p_listing)
    ),
    arms AS (
        SELECT 'inquiry'::text AS engagement_kind,
               t.id AS engagement_id,
               m.id AS listing_id,
               NULLIF(t.created_by_user_id, auth.uid ()) AS buyer_user_id,
               'user'::text AS buyer_kind,
               u.username AS buyer_handle,
               NULL::text AS buyer_contact_handle,
               me.inbox_folder AS status,
               t.created_at AS opened_at,
               COALESCE(lm.created_at, t.created_at) AS last_activity_at,
               NULL::bigint AS amount_minor,
               NULL::text AS currency,
               NULL::timestamptz AS next_event_at,
               CASE WHEN lm.sender_user_id IS DISTINCT FROM auth.uid () AND lm.sender_user_id IS NOT NULL
                    THEN ARRAY['inquiry_unanswered'] ELSE ARRAY[]::text[] END AS action_reasons,
               '/messages/dm-' || COALESCE(u.username, '') AS href
          FROM mine m
          JOIN comms.dm_threads t
            ON t.subject_listing_id = m.id AND t.kind = 'service_inquiry'::comms.conversation_kind
          JOIN comms.dm_participants me
            ON me.thread_id = t.id AND me.user_id = auth.uid () AND me.deleted_at IS NULL
          -- The buyer is the thread's creator: an inquiry is opened by the buyer to the listing's seller
          -- (comms.get_or_create_dm_thread) and never holds a third person, while the participants
          -- policy shows the caller only their own row.
          LEFT JOIN org.users_public u ON u.user_id = NULLIF(t.created_by_user_id, auth.uid ())
          LEFT JOIN LATERAL (
              SELECT dm.sender_user_id, dm.created_at FROM comms.dm_messages dm
               WHERE dm.thread_id = t.id AND dm.deleted_at IS NULL
               ORDER BY dm.created_at DESC, dm.id DESC
               LIMIT 1
          ) lm ON true

        UNION ALL

        SELECT 'quote', q.id, m.id, q.requester_user_id, 'user', u.username, NULL, q.status,
               q.created_at, GREATEST(q.updated_at, COALESCE(q.answered_at, q.created_at)),
               -- The live (pending or accepted) offer's price once the host has priced it, else the
               -- buyer's soft budget (Decision #458).
               COALESCE(qo.price_cents, q.budget_cents),
               CASE WHEN qo.price_cents IS NOT NULL THEN qo.currency ELSE q.currency END,
               NULL::timestamptz,
               CASE WHEN q.status = 'sent' THEN ARRAY['inquiry_unanswered'] ELSE ARRAY[]::text[] END,
               '/messages/dm-' || COALESCE(u.username, '')
          FROM mine m
          JOIN marketplace.quote_requests q ON q.blueprint_id = m.service_blueprint_id
          LEFT JOIN org.users_public u ON u.user_id = q.requester_user_id
          LEFT JOIN LATERAL (
              SELECT o.price_cents, o.currency FROM marketplace.quote_offers o
               WHERE o.quote_request_id = q.id AND o.status IN ('pending', 'accepted')
               ORDER BY o.created_at DESC
               LIMIT 1
          ) qo ON true

        UNION ALL

        SELECT 'discovery_call', d.id, m.id, d.requester_user_id, 'user', u.username, NULL, d.status::text,
               d.proposed_at, d.updated_at,
               d.fee_amount_minor, pg_catalog.upper(d.fee_currency::text),
               CASE WHEN COALESCE(d.confirmed_start, d.proposed_start) > pg_catalog.now()
                         AND d.status IN ('proposed'::scheduling.call_status, 'confirmed'::scheduling.call_status)
                    THEN COALESCE(d.confirmed_start, d.proposed_start) END,
               pg_catalog.array_remove(ARRAY[
                   CASE WHEN d.status = 'proposed'::scheduling.call_status THEN 'inquiry_unanswered' END,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM open_rounds r
                        WHERE r.event_id = d.event_id
                          AND r.opened_by_user_id IS DISTINCT FROM auth.uid ()
                   ) THEN 'reschedule_open' END
               ], NULL),
               CASE WHEN d.event_id IS NOT NULL THEN '/calendar?event=' || d.event_id::text
                    ELSE '/messages/dm-' || COALESCE(u.username, '') END
          FROM mine m
          JOIN scheduling.discovery_calls d ON d.service_blueprint_id = m.service_blueprint_id
          LEFT JOIN org.users_public u ON u.user_id = d.requester_user_id

        UNION ALL

        SELECT 'order', s.order_line_id, s.listing_id, s.buyer_user_id, s.buyer_kind, s.buyer_handle,
               s.buyer_contact_handle, s.order_status,
               s.placed_at, s.updated_at, s.line_total_minor, s.currency, NULL::timestamptz,
               ARRAY[]::text[],
               '/messages/dm-' || COALESCE(s.buyer_contact_handle, s.buyer_handle, '')
          FROM sales s
         WHERE s.item_type NOT IN ('service_session', 'set_session', 'course_group_session')

        UNION ALL

        SELECT 'session_booking', cm.id, m.id, cm.user_id, 'user', u.username, NULL, cm.status,
               cm.joined_at,
               GREATEST(cm.joined_at, COALESCE(cm.cancelled_at, cm.joined_at), COALESCE(sit.touched, cm.joined_at)),
               s.line_total_minor, s.currency,
               sit.next_start,
               pg_catalog.array_remove(ARRAY[
                   CASE WHEN EXISTS (
                       SELECT 1 FROM open_rounds r
                         JOIN scheduling.events e ON e.id = r.event_id
                         JOIN projects.session_events se ON se.id = e.source_session_event_id
                        WHERE se.cohort_id = c.id AND r.round = 0 AND r.status = 'collecting'
                   ) THEN 'handshake_pending' END,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM open_rounds r
                         JOIN scheduling.events e ON e.id = r.event_id
                         JOIN projects.session_events se ON se.id = e.source_session_event_id
                        WHERE se.cohort_id = c.id AND r.round > 0
                          AND r.opened_by_user_id IS DISTINCT FROM auth.uid ()
                   ) THEN 'reschedule_open' END,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM finance.disputes dp
                         JOIN finance.escrows es ON es.id = dp.escrow_id
                        WHERE dp.status IN ('open'::public.dispute_status, 'awaiting_response'::public.dispute_status,
                                            'under_review'::public.dispute_status)
                          AND (es.cohort_membership_id = cm.id
                               OR es.session_event_id IN (SELECT se.id FROM projects.session_events se WHERE se.cohort_id = c.id))
                   ) THEN 'dispute_open' END
               ], NULL),
               CASE WHEN sit.next_event_id IS NOT NULL THEN '/calendar?event=' || sit.next_event_id::text
                    ELSE '/projects/' || p.slug END
          FROM mine m
          JOIN projects.projects p ON p.source_blueprint_id = m.service_blueprint_id AND p.session_kind <> 'none'
          JOIN projects.cohorts c ON c.project_id = p.id
          JOIN projects.cohort_memberships cm ON cm.cohort_id = c.id
          LEFT JOIN org.users_public u ON u.user_id = cm.user_id
          LEFT JOIN sales s ON s.order_line_id = cm.order_line_id
          LEFT JOIN LATERAL (
              SELECT pg_catalog.max(se.updated_at) AS touched,
                     pg_catalog.min(se.start_time) FILTER (
                         WHERE se.status = 'scheduled'::projects.session_event_status AND se.start_time > pg_catalog.now()
                     ) AS next_start,
                     (SELECT e.id FROM projects.session_events se2
                        JOIN scheduling.events e ON e.source_session_event_id = se2.id
                       WHERE se2.cohort_id = c.id
                         AND se2.status = 'scheduled'::projects.session_event_status
                         AND se2.start_time > pg_catalog.now()
                       ORDER BY se2.start_time, e.id
                       LIMIT 1) AS next_event_id
                FROM projects.session_events se
               WHERE se.cohort_id = c.id
          ) sit ON true
         WHERE cm.user_id <> auth.uid ()

        UNION ALL

        SELECT 'pipeline_project', p.id, m.id, COALESCE(p.client_user_id, p.owner_user_id), 'user', u.username, NULL,
               p.status::text,
               p.created_at, p.last_activity_at,
               p.budget_amount_cents, pg_catalog.upper(p.currency),
               (SELECT pg_catalog.min(e.starts_at) FROM scheduling.events e
                 WHERE e.project_id = p.id AND e.starts_at > pg_catalog.now()),
               pg_catalog.array_remove(ARRAY[
                   CASE WHEN EXISTS (
                       SELECT 1 FROM projects.stage_revision_requests rv
                         JOIN projects.project_stages ps ON ps.id = rv.project_stage_id
                        WHERE ps.project_id = p.id AND rv.status = 'open'
                   ) THEN 'revision_requested' END,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM open_rounds r
                         JOIN scheduling.events e ON e.id = r.event_id
                        WHERE e.project_id = p.id AND r.opened_by_user_id IS DISTINCT FROM auth.uid ()
                   ) THEN 'reschedule_open' END,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM finance.disputes dp
                         JOIN finance.escrows es ON es.id = dp.escrow_id
                         JOIN projects.project_stages ps ON ps.id = es.project_stage_id
                        WHERE ps.project_id = p.id
                          AND dp.status IN ('open'::public.dispute_status, 'awaiting_response'::public.dispute_status,
                                            'under_review'::public.dispute_status)
                   ) THEN 'dispute_open' END,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM projects.stage_submissions sb
                         JOIN projects.project_stages ps ON ps.id = sb.project_stage_id
                        WHERE ps.project_id = p.id AND sb.status = 'draft'
                   ) THEN 'submission_pending' END
               ], NULL),
               '/projects/' || p.slug
          FROM mine m
          JOIN projects.projects p ON p.source_blueprint_id = m.service_blueprint_id AND p.session_kind = 'none'
          -- The buyer is the client person: `client_user_id` on a seller-owned service (Decision #427).
          LEFT JOIN org.users_public u ON u.user_id = COALESCE(p.client_user_id, p.owner_user_id)
         WHERE COALESCE(p.client_user_id, p.owner_user_id) <> auth.uid ()
    )
    SELECT a.engagement_kind, a.engagement_id, a.listing_id, a.buyer_user_id, a.buyer_kind, a.buyer_handle,
           a.buyer_contact_handle, a.status,
           a.opened_at, a.last_activity_at, a.amount_minor, a.currency, a.next_event_at,
           a.action_reasons, a.href
      FROM arms a
     ORDER BY a.last_activity_at DESC, a.engagement_kind, a.engagement_id
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 200), 1), 500);
$$;

COMMENT ON FUNCTION catalogue.get_client_pipeline(uuid, integer) IS
'Every engagement on the caller''s listings (fn_manages_listing): inquiry threads, quote requests,
discovery calls, orders, session bookings and pipeline projects, each with its buyer (a person, or an
order''s team or business and its contact), its source table''s own status, the reasons it waits on
the seller and its deep link by slug (no uuid but ?event=). INVOKER: the arms answer under RLS,
orders through fn_seller_order_lines. Lanes are derived in TypeScript (laneOf).';
-- #endregion

-- #region Requests to sell (MARKETPLACE SC7, Decision #493)
-- A maker asks to sell an asset they made on a released stage, the client grants or declines it, and
-- a grant mints a draft product with provenance that the maker edits and publishes through the normal
-- gate (PRODUCT_SPEC §Digital Marketplace & IP Governance 1, 3, 5; PRODUCT_MANAGEMENT §3.11). Rules
-- (#493): a request opens only on a stage that is `paid` (released) and was paid to the caller, in
-- person or through a team they may list for (`publish_listings`). `exclusive_transfer` and
-- `licensed_use` need the client's grant; `shared_ownership` lets the maker sell already, so its request
-- is approved as it is made, with no royalty, and the client is told ((d)); `projective_partner` is
-- refused. The maker proposes a royalty of 0–50 % of the seller's net (`sale_royalty_max_bp` may lower
-- the ceiling), which the client approves or declines as proposed, never counters ((A), (G)). A person
-- client decides alone; a business through a member holding `manage_projects`; a 13–17 account is
-- refused on both sides. The client may grant all the files asked for or some of them, each by its
-- SHA-256 ((b), ruled); the stage's `ip_mode` is never rewritten ((c), ruled). ⚖️ A grant is refused
-- while `sale_grants_enabled` is off: counsel writes the licence it creates (#493). The royalty leg is
-- finance.place_wallet_order's. These doors are definers: they write rows the caller's own policies
-- do not reach (the maker's draft, on the client's grant).

-- The caller's standing on a stage as its maker: the project, the stage's IP mode, the team that sells
-- (NULL for a person), the client party, and why a request would be refused (NULL when it would not).
-- No row when the caller was not paid on the stage. Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_sale_stage_party(p_stage uuid)
RETURNS TABLE (
    project_id uuid,
    ip_mode public.ip_option_mode,
    seller_team_id uuid,
    client_user_id uuid,
    client_business_id uuid,
    refusal text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    s projects.project_stages;
    p projects.projects;
    v_team uuid;
    v_client uuid;
BEGIN
    SELECT * INTO s FROM projects.project_stages st WHERE st.id = p_stage;
    IF NOT FOUND OR v_uid IS NULL THEN
        RETURN;
    END IF;
    SELECT * INTO p FROM projects.projects pr WHERE pr.id = s.project_id;
    IF NOT EXISTS (SELECT 1 FROM finance.escrows e
                    WHERE e.project_stage_id = s.id AND e.status = 'released'
                      AND e.payee_type = 'freelancer' AND e.payee_id = v_uid) THEN
        SELECT e.payee_id INTO v_team FROM finance.escrows e
         WHERE e.project_stage_id = s.id AND e.status = 'released' AND e.payee_type = 'team'
           AND org.fn_member_can('team', e.payee_id, 'publish_listings')
         ORDER BY e.payee_id
         LIMIT 1;
        IF v_team IS NULL THEN
            RETURN;
        END IF;
    END IF;
    v_client := CASE WHEN p.client_business_id IS NULL THEN COALESCE(p.client_user_id, p.owner_user_id) END;
    project_id := p.id;
    ip_mode := s.ip_mode;
    seller_team_id := v_team;
    client_user_id := v_client;
    client_business_id := p.client_business_id;
    refusal := CASE
        WHEN s.status <> 'paid' THEN 'Only a released stage can be sold from'
        WHEN s.ip_mode IS NULL OR s.ip_mode = 'projective_partner'
            THEN 'A Projective Partner stage can''t be sold from until its partner terms exist'
        WHEN org.fn_is_minor(v_uid) THEN 'Selling from a project needs an adult account'
        WHEN v_client = v_uid THEN 'You are this project''s client'
        WHEN v_client IS NOT NULL AND org.fn_is_minor(v_client) THEN 'This project''s client can''t grant a sale'
    END;
    RETURN NEXT;
END;
$$;

-- The files delivered on a stage by its maker (the caller, or an active member of the selling team), as
-- a request names them: [{ file_id, name, bytes, sha256 }], `sha256` NULL when the file has no
-- whole-file fingerprint (a sampled one cannot be the link, #493 (b)). Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_stage_delivered_files(p_stage uuid, p_team uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'file_id', fi.id,
               'name', fi.display_name,
               'bytes', fi.size_bytes,
               'sha256', CASE WHEN fi.hash_algo = 'sha-256' AND NOT fi.hash_sampled THEN fi.content_hash END
           ) ORDER BY fi.display_name, fi.id), '[]'::jsonb)
      FROM (SELECT DISTINCT sf.file_id
              FROM projects.stage_submissions s
              JOIN projects.submission_files sf ON sf.submission_id = s.id
             WHERE s.project_stage_id = p_stage
               AND (s.submitted_by = auth.uid()
                    OR (p_team IS NOT NULL AND EXISTS (
                        SELECT 1 FROM org.team_members tm
                         WHERE tm.team_id = p_team AND tm.user_id = s.submitted_by AND tm.status = 'active')))) d
      JOIN files.items fi ON fi.id = d.file_id AND fi.deleted_at IS NULL;
$$;

-- An approved request's draft product: a `catalogue.products` row owned by the maker (and the selling
-- team), naming the request (`sale_request_id`, its provenance), priced at 0 in the seller's currency,
-- delivering the granted files; and its draft listing. The maker edits and publishes it through the
-- normal gate, where catalogue.fn_freeze_product_version lets it deliver granted files only.
-- Returns { listing_id, product_id, slug }. Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_mint_sale_product(p_request uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    sr catalogue.sale_requests;
    v_currency text;
    v_manifest jsonb;
    v_product uuid;
    v_slug text;
    v_listing uuid;
BEGIN
    SELECT * INTO sr FROM catalogue.sale_requests r WHERE r.id = p_request AND r.status = 'approved';
    IF NOT FOUND OR sr.requested_by IS NULL THEN
        RAISE EXCEPTION 'That request to sell is not approved' USING ERRCODE = 'PG409';
    END IF;
    v_currency := COALESCE(
        CASE WHEN sr.seller_team_id IS NOT NULL THEN org.fn_entity_currency(sr.seller_team_id) END,
        org.fn_currency_for_country((SELECT up.country FROM org.user_preferences up WHERE up.user_id = sr.requested_by)));
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'fileId', f ->> 'file_id',
               'name', f ->> 'name',
               'label', '',
               'extension', COALESCE(pg_catalog.lower(pg_catalog.substring(f ->> 'name', '\.([A-Za-z0-9]{1,10})$')), ''),
               'bytes', f -> 'bytes'
           ) ORDER BY o)
      INTO v_manifest
      FROM pg_catalog.jsonb_array_elements(sr.files) WITH ORDINALITY AS x (f, o)
     WHERE (f ->> 'file_id')::uuid = ANY (sr.granted_file_ids);
    INSERT INTO catalogue.products (owner_user_id, owner_team_id, sale_request_id, title, price_cents, currency, file_manifest)
    VALUES (sr.requested_by, sr.seller_team_id, sr.id, sr.title, 0, v_currency, COALESCE(v_manifest, '[]'::jsonb))
    RETURNING id, slug INTO v_product, v_slug;
    INSERT INTO catalogue.listings (owner_user_id, owner_team_id, kind, status, product_id, title, delivery_label, currency)
    VALUES (sr.requested_by, sr.seller_team_id, 'product', 'draft', v_product, sr.title, 'Instant download', v_currency)
    RETURNING id INTO v_listing;
    RETURN pg_catalog.jsonb_build_object('listing_id', v_listing, 'product_id', v_product, 'slug', v_slug);
END;
$$;

-- Ask to sell an asset made on a stage (user door): a title, the delivered files it is made of (1–24,
-- each with a whole-file fingerprint), the proposed royalty in basis points and a note to the client.
-- On a `shared_ownership` stage it is approved as it is made, its draft minted and the client told; on
-- any other it waits for the client (`sale_request.received`). One open request per stage and maker.
-- Returns { request_id, status, listing_id, slug } (the last two once a draft exists).
-- The door (T&S SN4; Decisions #621 (C), #650 (A)): the title becomes a product's and its listing's, so the sale-request
-- service screens it, then calls this as `service_role` with the maker it acts for. No client role
-- executes it or the body below (00002510).
CREATE OR REPLACE FUNCTION catalogue.request_sale(
    p_actor uuid,
    p_stage uuid,
    p_title text,
    p_file_ids uuid[],
    p_royalty_bp integer,
    p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_prior text := security.fn_assume_actor (p_actor);
    v_out jsonb;
BEGIN
    v_out := catalogue.fn_request_sale (p_stage, p_title, p_file_ids, p_royalty_bp, p_note);
    PERFORM security.fn_release_actor (v_prior);
    RETURN v_out;
END;
$$;

-- The body, run as the acting user. Internal.
CREATE OR REPLACE FUNCTION catalogue.fn_request_sale(
    p_stage uuid,
    p_title text,
    p_file_ids uuid[],
    p_royalty_bp integer,
    p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    x record;
    v_title text := pg_catalog.btrim(COALESCE(p_title, ''));
    v_note text := pg_catalog.btrim(COALESCE(p_note, ''));
    v_max integer;
    v_delivered jsonb;
    v_picked jsonb;
    v_ids uuid[];
    v_unlinked text;
    v_shared boolean;
    v_id uuid;
    v_out jsonb := '{}'::jsonb;
    v_slugs record;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to ask to sell' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO x FROM catalogue.fn_sale_stage_party(p_stage);
    IF x.project_id IS NULL THEN
        RAISE EXCEPTION 'That stage doesn''t exist, or it didn''t pay you' USING ERRCODE = 'P0002';
    END IF;
    IF x.refusal IS NOT NULL THEN
        RAISE EXCEPTION '%', x.refusal USING ERRCODE = 'PG409';
    END IF;
    IF v_title = '' OR pg_catalog.length(v_title) > 200 THEN
        RAISE EXCEPTION 'Name what you want to sell (up to 200 characters)' USING ERRCODE = '22023', DETAIL = 'title';
    END IF;
    IF pg_catalog.length(v_note) > 2000 THEN
        RAISE EXCEPTION 'Keep the note to the client under 2,000 characters' USING ERRCODE = '22023', DETAIL = 'note';
    END IF;
    v_shared := x.ip_mode = 'shared_ownership';
    v_max := LEAST(COALESCE((SELECT (pp.value #>> '{}')::integer FROM security.platform_params pp
                              WHERE pp.key = 'sale_royalty_max_bp'), 5000), 5000);
    IF v_shared AND COALESCE(p_royalty_bp, 0) <> 0 THEN
        RAISE EXCEPTION 'A shared-ownership stage carries no royalty' USING ERRCODE = '22023', DETAIL = 'royaltyBp';
    END IF;
    IF NOT v_shared AND (p_royalty_bp IS NULL OR p_royalty_bp < 0 OR p_royalty_bp > v_max) THEN
        RAISE EXCEPTION 'Propose a royalty from 0 %% to % %%', v_max / 100.0 USING ERRCODE = '22023', DETAIL = 'royaltyBp';
    END IF;

    v_delivered := catalogue.fn_stage_delivered_files(p_stage, x.seller_team_id);
    SELECT COALESCE(pg_catalog.array_agg(DISTINCT i), '{}') INTO v_ids FROM pg_catalog.unnest(COALESCE(p_file_ids, '{}')) i;
    SELECT pg_catalog.jsonb_agg(f ORDER BY f ->> 'name'), pg_catalog.min(f ->> 'name') FILTER (WHERE f ->> 'sha256' IS NULL)
      INTO v_picked, v_unlinked
      FROM pg_catalog.jsonb_array_elements(v_delivered) f
     WHERE (f ->> 'file_id')::uuid = ANY (v_ids);
    IF pg_catalog.cardinality(v_ids) NOT BETWEEN 1 AND 24
       OR COALESCE(pg_catalog.jsonb_array_length(v_picked), 0) <> pg_catalog.cardinality(v_ids) THEN
        RAISE EXCEPTION 'Choose 1 to 24 files you delivered on this stage' USING ERRCODE = '22023', DETAIL = 'fileIds';
    END IF;
    IF v_unlinked IS NOT NULL THEN
        RAISE EXCEPTION '% has no full fingerprint, so it can''t be linked to this project. Deliver it again.', v_unlinked
            USING ERRCODE = '22023', DETAIL = 'fileIds';
    END IF;
    IF EXISTS (SELECT 1 FROM catalogue.sale_requests r
                WHERE r.stage_id = p_stage AND r.requested_by = v_uid AND r.status = 'requested') THEN
        RAISE EXCEPTION 'You already asked to sell from this stage. Wait for the client, or withdraw it.' USING ERRCODE = 'PG409';
    END IF;

    INSERT INTO catalogue.sale_requests (
        project_id, stage_id, requested_by, seller_team_id, ip_mode, client_user_id, client_business_id,
        title, note, royalty_bp, files, status, granted_file_ids, decided_at
    ) VALUES (
        x.project_id, p_stage, v_uid, x.seller_team_id, x.ip_mode, x.client_user_id, x.client_business_id,
        v_title, v_note, COALESCE(p_royalty_bp, 0), v_picked,
        CASE WHEN v_shared THEN 'approved' ELSE 'requested' END,
        CASE WHEN v_shared THEN v_ids END,
        CASE WHEN v_shared THEN pg_catalog.now() END
    )
    RETURNING id INTO v_id;
    IF v_shared THEN
        v_out := catalogue.fn_mint_sale_product(v_id);
    END IF;

    SELECT p.slug AS project_slug, s.slug AS stage_slug, s.name AS stage_name, p.owner_user_id
      INTO v_slugs
      FROM projects.project_stages s JOIN projects.projects p ON p.id = s.project_id
     WHERE s.id = p_stage;
    PERFORM comms.fn_notify(
        COALESCE(x.client_user_id, v_slugs.owner_user_id),
        CASE WHEN v_shared THEN 'sale_request.shared_listed' ELSE 'sale_request.received' END,
        CASE WHEN v_shared THEN 'Work from your project is being listed' ELSE 'A request to sell work from your project' END,
        CASE WHEN v_shared
             THEN pg_catalog.format('"%s", made on "%s" under shared ownership, is being listed for sale. Shared ownership lets either of you sell it, so no grant is needed.', v_title, v_slugs.stage_name)
             ELSE pg_catalog.format('Your freelancer asks to sell "%s", made on "%s", for a %s %% royalty to you. Approve or decline it.', v_title, v_slugs.stage_name, COALESCE(p_royalty_bp, 0) / 100.0)
        END,
        'catalogue.sale_requests', v_id, pg_catalog.jsonb_build_object('stage_id', p_stage),
        v_uid, 'project', x.project_id, NULL,
        '/projects/' || v_slugs.project_slug || '?sell=' || v_slugs.stage_slug
    );
    RETURN pg_catalog.jsonb_build_object('request_id', v_id,
        'status', CASE WHEN v_shared THEN 'approved' ELSE 'requested' END) || v_out;
END;
$$;

-- The client approves or declines a request as proposed (user door): a person client, or a member of
-- the client business holding `manage_projects`; no 13–17 account. Approving names the files granted
-- (all asked for, or some of them) and the client's own words for the scope, mints the maker's draft
-- and tells the maker; it is refused while `sale_grants_enabled` is off (⚖️ counsel, 55000). Declining
-- may say why. Returns { request_id, status, listing_id, slug }.
CREATE OR REPLACE FUNCTION catalogue.decide_sale_request(
    p_request uuid,
    p_approve boolean,
    p_file_ids uuid[] DEFAULT NULL,
    p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    sr catalogue.sale_requests;
    v_note text := NULLIF(pg_catalog.btrim(COALESCE(p_note, '')), '');
    v_asked uuid[];
    v_granted uuid[];
    v_out jsonb := '{}'::jsonb;
    v_slugs record;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to decide a request to sell' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO sr FROM catalogue.sale_requests r WHERE r.id = p_request FOR UPDATE;
    IF NOT FOUND OR NOT COALESCE(sr.client_user_id = v_uid
                                 OR (sr.client_business_id IS NOT NULL
                                     AND org.fn_member_can('business', sr.client_business_id, 'manage_projects')), false) THEN
        RAISE EXCEPTION 'That request to sell doesn''t exist' USING ERRCODE = 'P0002';
    END IF;
    IF sr.status <> 'requested' THEN
        RAISE EXCEPTION 'This request was already decided or withdrawn' USING ERRCODE = 'PG409';
    END IF;
    IF org.fn_is_minor(v_uid) THEN
        RAISE EXCEPTION 'Deciding a request to sell needs an adult account' USING ERRCODE = '42501';
    END IF;
    IF pg_catalog.length(COALESCE(v_note, '')) > 2000 THEN
        RAISE EXCEPTION 'Keep your note under 2,000 characters' USING ERRCODE = '22023', DETAIL = 'note';
    END IF;

    IF COALESCE(p_approve, false) THEN
        IF NOT COALESCE((SELECT (pp.value #>> '{}')::boolean FROM security.platform_params pp
                          WHERE pp.key = 'sale_grants_enabled'), false) THEN
            RAISE EXCEPTION 'Grants open once Projective''s counsel has written the licence a grant creates. You can decline now, or decide later.'
                USING ERRCODE = '55000';
        END IF;
        SELECT pg_catalog.array_agg((f ->> 'file_id')::uuid) INTO v_asked FROM pg_catalog.jsonb_array_elements(sr.files) f;
        SELECT COALESCE(pg_catalog.array_agg(DISTINCT i), '{}') INTO v_granted
          FROM pg_catalog.unnest(COALESCE(p_file_ids, v_asked)) i;
        IF pg_catalog.cardinality(v_granted) = 0 OR NOT (v_granted <@ v_asked) THEN
            RAISE EXCEPTION 'Grant one or more of the files asked for' USING ERRCODE = '22023', DETAIL = 'fileIds';
        END IF;
        UPDATE catalogue.sale_requests
           SET status = 'approved', granted_file_ids = v_granted, scope_note = v_note, decided_by = v_uid,
               decided_at = pg_catalog.now(), updated_at = pg_catalog.now()
         WHERE id = sr.id;
        v_out := catalogue.fn_mint_sale_product(sr.id);
    ELSE
        UPDATE catalogue.sale_requests
           SET status = 'declined', decision_note = v_note, decided_by = v_uid,
               decided_at = pg_catalog.now(), updated_at = pg_catalog.now()
         WHERE id = sr.id;
    END IF;

    SELECT p.slug AS project_slug, s.slug AS stage_slug INTO v_slugs
      FROM projects.project_stages s JOIN projects.projects p ON p.id = s.project_id
     WHERE s.id = sr.stage_id;
    IF sr.requested_by IS NOT NULL THEN
        PERFORM comms.fn_notify(
            sr.requested_by,
            CASE WHEN p_approve THEN 'sale_request.approved' ELSE 'sale_request.declined' END,
            CASE WHEN p_approve THEN 'Your request to sell was approved' ELSE 'Your request to sell was declined' END,
            CASE WHEN p_approve
                 THEN pg_catalog.format('The client granted "%s" for sale. Its draft is ready: set a price and publish it.', sr.title)
                 ELSE pg_catalog.format('The client declined "%s".%s You may ask again.', sr.title,
                          COALESCE(' They said: "' || v_note || '".', ''))
            END,
            'catalogue.sale_requests', sr.id, pg_catalog.jsonb_build_object('stage_id', sr.stage_id),
            v_uid, 'project', sr.project_id, NULL,
            '/projects/' || v_slugs.project_slug || '?sell=' || v_slugs.stage_slug
        );
    END IF;
    RETURN pg_catalog.jsonb_build_object('request_id', sr.id,
        'status', CASE WHEN p_approve THEN 'approved' ELSE 'declined' END) || v_out;
END;
$$;

-- The maker withdraws an open request (user door); the client is told. Returns { request_id, status }.
CREATE OR REPLACE FUNCTION catalogue.withdraw_sale_request(p_request uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    sr catalogue.sale_requests;
    v_slugs record;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Sign in to withdraw a request' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO sr FROM catalogue.sale_requests r WHERE r.id = p_request FOR UPDATE;
    IF NOT FOUND OR sr.requested_by IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'That request to sell doesn''t exist' USING ERRCODE = 'P0002';
    END IF;
    IF sr.status <> 'requested' THEN
        RAISE EXCEPTION 'Only an open request can be withdrawn' USING ERRCODE = 'PG409';
    END IF;
    UPDATE catalogue.sale_requests SET status = 'withdrawn', updated_at = pg_catalog.now() WHERE id = sr.id;
    SELECT p.slug AS project_slug, s.slug AS stage_slug, p.owner_user_id INTO v_slugs
      FROM projects.project_stages s JOIN projects.projects p ON p.id = s.project_id
     WHERE s.id = sr.stage_id;
    PERFORM comms.fn_notify(
        COALESCE(sr.client_user_id, v_slugs.owner_user_id), 'sale_request.withdrawn',
        'A request to sell was withdrawn',
        pg_catalog.format('Your freelancer withdrew the request to sell "%s".', sr.title),
        'catalogue.sale_requests', sr.id, '{}'::jsonb, v_uid, 'project', sr.project_id, NULL,
        '/projects/' || v_slugs.project_slug
    );
    RETURN pg_catalog.jsonb_build_object('request_id', sr.id, 'status', 'withdrawn');
END;
$$;

-- A project's requests to sell as the caller may act on them (read; the Overview's "Requests to sell"):
-- `stages` — the released stages the caller may ask to sell from, each with its IP mode, the reason a
-- request would be refused and the files delivered on it; `requests` — every request the caller made
-- (or their team) or decides as the client, with what they may do now; and the switch and ceiling a
-- form needs (`grants_enabled`, `royalty_max_bp`).
CREATE OR REPLACE FUNCTION catalogue.project_sale_requests(p_project uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_stages jsonb := '[]'::jsonb;
    v_requests jsonb;
    s record;
    x record;
BEGIN
    IF v_uid IS NULL THEN
        RETURN NULL;
    END IF;
    FOR s IN
        SELECT st.id, st.slug, st.name
          FROM projects.project_stages st
         WHERE st.project_id = p_project AND st.status = 'paid'
         ORDER BY st.sort_order, st.id
    LOOP
        SELECT * INTO x FROM catalogue.fn_sale_stage_party(s.id);
        CONTINUE WHEN x.project_id IS NULL;
        v_stages := v_stages || pg_catalog.jsonb_build_object(
            'stage_id', s.id, 'stage_slug', s.slug, 'stage_name', s.name, 'ip_mode', x.ip_mode,
            'refusal', x.refusal,
            'open_request', EXISTS (SELECT 1 FROM catalogue.sale_requests r
                                     WHERE r.stage_id = s.id AND r.requested_by = v_uid AND r.status = 'requested'),
            'files', catalogue.fn_stage_delivered_files(s.id, x.seller_team_id));
    END LOOP;

    SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
               'id', r.id, 'stage_id', r.stage_id, 'stage_slug', st.slug, 'stage_name', st.name,
               'title', r.title, 'status', r.status, 'ip_mode', r.ip_mode, 'royalty_bp', r.royalty_bp,
               'note', r.note, 'files', r.files, 'granted_file_ids', COALESCE(pg_catalog.to_jsonb(r.granted_file_ids), '[]'::jsonb),
               'scope_note', r.scope_note, 'decision_note', r.decision_note,
               'created_at', r.created_at, 'decided_at', r.decided_at,
               'role', CASE WHEN COALESCE(r.requested_by = v_uid
                                 OR (r.seller_team_id IS NOT NULL AND org.is_active_team_member(r.seller_team_id)), false)
                            THEN 'maker' ELSE 'client' END,
               'can_decide', COALESCE(r.status = 'requested' AND r.requested_by IS DISTINCT FROM v_uid
                             AND (r.client_user_id = v_uid
                                  OR (r.client_business_id IS NOT NULL
                                      AND org.fn_member_can('business', r.client_business_id, 'manage_projects'))), false),
               'can_withdraw', COALESCE(r.status = 'requested' AND r.requested_by = v_uid, false),
               'product_slug', (SELECT pr.slug FROM catalogue.products pr
                                 WHERE pr.sale_request_id = r.id AND (pr.owner_user_id = v_uid
                                       OR (pr.owner_team_id IS NOT NULL AND org.is_active_team_member(pr.owner_team_id)))
                                 ORDER BY pr.created_at LIMIT 1)
           ) ORDER BY r.created_at DESC, r.id), '[]'::jsonb)
      INTO v_requests
      FROM catalogue.sale_requests r
      JOIN projects.project_stages st ON st.id = r.stage_id
     WHERE r.project_id = p_project
       AND (r.requested_by = v_uid
            OR (r.seller_team_id IS NOT NULL AND org.is_active_team_member(r.seller_team_id))
            OR r.client_user_id = v_uid
            OR (r.client_business_id IS NOT NULL
                AND org.fn_member_can('business', r.client_business_id, 'manage_projects')));

    RETURN pg_catalog.jsonb_build_object(
        'grants_enabled', COALESCE((SELECT (pp.value #>> '{}')::boolean FROM security.platform_params pp
                                    WHERE pp.key = 'sale_grants_enabled'), false),
        'royalty_max_bp', LEAST(COALESCE((SELECT (pp.value #>> '{}')::integer FROM security.platform_params pp
                                          WHERE pp.key = 'sale_royalty_max_bp'), 5000), 5000),
        'stages', v_stages,
        'requests', v_requests);
END;
$$;
-- #endregion
