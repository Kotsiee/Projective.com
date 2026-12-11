-- =============================================================================================
-- Probe: the rest of a public profile, and a listing's tags and collections, refuse contact details
-- (PRD-D17, PRD-D18; T&S P2a's floor, Decision #634, extended by #737), and a person's own name does
-- too (PRD-D24, #748).
--   1. Every column a visitor reads on a profile or beside a listing refuses every category the
--      categoriser knows with 22023, DETAIL the column, HINT 'public_copy' and the sentence
--      '<column>: Public text can't include <words>.': a portfolio piece (title, description, client,
--      category) and its items' captions, a showcase slot's alternative text, experience entries
--      (employer, role, summary), education entries (school, credential, field), certifications (name,
--      issuer), a freelancer's skills and hire questions, a team's name and hire questions, a
--      business's name, an organisation's legal and trading names, a person's first and last name, a
--      listing's tags, and a collection's name and description.
--   2. Clean copy saves on every one of them, a certification's own shapes included
--      ("ISO 27001:2013 Lead Auditor", "Cisco CCNA 200-301").
--   3. A certification's link takes the link rule: an issuer's verification page passes (Credly,
--      Microsoft Learn, Coursera, LinkedIn Learning, Udemy, Credential Manager), a payment,
--      messaging, booking or marketplace host and any non-https address are refused.
--   4. The doors, as their services call them: org.save_profile names the ledger row it refuses
--      (`experience.1.org_name`, `education.0.field`, `certifications.0.credential_url`) and refuses
--      skills and a team's and a business's name; org.update_workspace refuses a name;
--      org.save_portfolio_piece refuses a client and a description; org.save_showcase refuses a slot's
--      alternative text; org.update_enterprise refuses a trading name; org.create_workspace refuses a
--      business's name (PRD-D23, #748: all four are the service role's, for the acting person);
--      catalogue.save_listing refuses a tag and a collection name. A clean save of each passes.
--   5. No client role writes a listing's tags or a collection (PRD-D18, #621 (C)): no INSERT,
--      UPDATE or DELETE grant, no write policy; the owner still reads their collection.
--   6. Every table named above carries its trigger.
--   7. No client role executes org.create_workspace, org.save_portfolio_piece, org.save_showcase,
--      org.update_enterprise, their bodies or org.check_public_name; the client signatures are gone;
--      the service role executes every door (PRD-D23, #748).
--   8. A person's own name (PRD-D24, #748): a phone number split across the first and the last name is
--      refused on the half that completes it; an edit that leaves a stored name alone saves;
--      org.save_profile answers on first_name or last_name; org.check_public_name answers as the floor
--      does; an email sign-up (public.handle_new_user, inside GoTrue's insert) and an OAuth completion
--      (public.complete_onboarding) with a refused name are provisioned with no name and the audit says
--      so, while a clean name is kept.
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/public_profile_copy.sql
-- A clean run prints only PASS notices; any gap raises `FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
-- The probe's pg_temp helpers run under SET LOCAL ROLE authenticated too (rolled back).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers and the corpus (public_copy_refusal.sql's)
CREATE TEMP TABLE corpus (category text PRIMARY KEY, sample text NOT NULL, words text NOT NULL) ON COMMIT DROP;
INSERT INTO corpus VALUES
    ('email', 'Write to jane.doe@example.com', 'email addresses'),
    ('payment_link', 'Pay at paypal.me/janedoe', 'payment links'),
    ('contact_link', 'Message me on t.me/janedoe', 'links to messaging apps, social media, booking pages or other marketplaces'),
    ('social_handle', 'instagram: @janedoe', 'social media handles'),
    ('handle', 'Send it to $janedoe', 'payment handles'),
    ('crypto', 'BTC bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'crypto wallet addresses'),
    ('iban', 'IBAN GB82 WEST 1234 5698 7654 32', 'bank account numbers'),
    ('card', 'Card 4111 1111 1111 1111', 'card numbers'),
    ('phone', 'WhatsApp me on +44 7700 900123', 'phone numbers');
GRANT SELECT ON corpus TO PUBLIC;

/** The SQL a write runs must be refused for public copy, naming p_column, with p_words if given. */
CREATE FUNCTION pg_temp.refused(p_sql text, p_column text, p_words text, p_label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_state text;
    v_detail text;
    v_hint text;
    v_msg text;
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_detail = PG_EXCEPTION_DETAIL,
            v_hint = PG_EXCEPTION_HINT, v_msg = MESSAGE_TEXT;
        IF v_state = '22023' AND v_detail = p_column AND v_hint = 'public_copy'
           AND v_msg LIKE p_column || ': %'
           AND (p_words IS NULL OR v_msg = p_column || ': Public text can''t include ' || p_words || '.') THEN
            RETURN;
        END IF;
        RAISE EXCEPTION 'FAIL %: refused wrongly: % / % / % / %', p_label, v_state, v_detail, v_hint, v_msg;
    END;
    RAISE EXCEPTION 'FAIL %: was stored', p_label;
END;
$$;

/** The SQL a write runs must be refused for want of a grant (42501). */
CREATE FUNCTION pg_temp.denied(p_sql text, p_label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN
        EXECUTE p_sql;
    EXCEPTION WHEN insufficient_privilege THEN
        RETURN;
    END;
    RAISE EXCEPTION 'FAIL %: a client wrote public copy', p_label;
END;
$$;

/** The SQL a write runs must succeed. */
CREATE FUNCTION pg_temp.saves(p_sql text, p_label text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'FAIL %: clean copy refused: % %', p_label, SQLSTATE, SQLERRM;
END;
$$;
-- #endregion

-- #region Fixtures (as postgres)
DO $$
DECLARE
    v_freelancer uuid;
    v_piece uuid; v_media uuid;
    v_experience uuid; v_education uuid; v_certification uuid; v_showcase uuid;
    v_team uuid; v_team_owner uuid; v_business uuid; v_business_owner uuid;
    v_listing uuid; v_seller uuid; v_tag text;
    v_collection uuid; v_enterprise uuid;
    v_slot record; v_creator uuid;
BEGIN
    -- A freelancer with a portfolio piece; their ledger rows are added where the seed has none.
    SELECT pf.user_id, pf.id INTO v_freelancer, v_piece FROM org.portfolios pf
     WHERE pf.archived_at IS NULL ORDER BY pf.user_id, pf.id LIMIT 1;
    SELECT e.id INTO v_experience FROM org.experience_entries e WHERE e.user_id = v_freelancer ORDER BY e.id LIMIT 1;
    IF v_experience IS NULL THEN
        INSERT INTO org.experience_entries (user_id, org_name, role, start_year, summary)
        VALUES (v_freelancer, 'Atelier North', 'Lead designer', '2019', '') RETURNING id INTO v_experience;
    END IF;
    SELECT d.id INTO v_education FROM org.education_entries d WHERE d.user_id = v_freelancer ORDER BY d.id LIMIT 1;
    IF v_education IS NULL THEN
        INSERT INTO org.education_entries (user_id, school, credential, field, start_year)
        VALUES (v_freelancer, 'Royal College of Art', 'MA', 'Communication Design', '2014') RETURNING id INTO v_education;
    END IF;
    SELECT c.id INTO v_certification FROM org.certifications c WHERE c.user_id = v_freelancer ORDER BY c.id LIMIT 1;
    IF v_certification IS NULL THEN
        INSERT INTO org.certifications (user_id, name, issuer, issued_year)
        VALUES (v_freelancer, 'Google UX Design Certificate', 'Google', '2022') RETURNING id INTO v_certification;
    END IF;
    INSERT INTO org.portfolio_media (portfolio_id, position, kind, caption)
    VALUES (v_piece, 5, 'image', 'The final spread') RETURNING id INTO v_media;
    SELECT s.id INTO v_showcase FROM org.profile_showcase_items s ORDER BY s.id LIMIT 1;

    SELECT t.id, t.owner_user_id INTO v_team, v_team_owner FROM org.teams t ORDER BY t.id LIMIT 1;
    SELECT b.id, b.owner_user_id INTO v_business, v_business_owner FROM org.business_profiles b ORDER BY b.id LIMIT 1;

    SELECT l.id, l.owner_user_id INTO v_listing, v_seller FROM catalogue.listings l
     WHERE l.owner_team_id IS NULL AND EXISTS (SELECT 1 FROM catalogue.listing_tags t WHERE t.listing_id = l.id)
     ORDER BY l.id LIMIT 1;
    SELECT t.tag INTO v_tag FROM catalogue.listing_tags t WHERE t.listing_id = v_listing ORDER BY t.tag LIMIT 1;
    INSERT INTO catalogue.collections (owner_user_id, name, slug)
    VALUES (v_seller, 'Starter kits', 'starter-kits-d17-probe') RETURNING id INTO v_collection;

    INSERT INTO org.enterprises (owner_user_id, legal_name, handle, corporate_email, default_currency)
    VALUES (v_seller, 'Probe Holdings Ltd', 'probe-holdings-d17', 'ops@probe-holdings.example', 'GBP')
    RETURNING id INTO v_enterprise;

    IF v_freelancer IS NULL OR v_showcase IS NULL OR v_team IS NULL OR v_business IS NULL
       OR v_listing IS NULL OR v_tag IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: a seeded surface is missing (deno task db:reset)';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM org.freelancer_profiles f WHERE f.user_id = v_freelancer) THEN
        RAISE EXCEPTION 'FAIL no fixture: the portfolio''s owner has no freelancer profile';
    END IF;

    PERFORM set_config('probe.freelancer', v_freelancer::text, true);
    PERFORM set_config('probe.piece', v_piece::text, true);
    PERFORM set_config('probe.media', v_media::text, true);
    PERFORM set_config('probe.experience', v_experience::text, true);
    PERFORM set_config('probe.education', v_education::text, true);
    PERFORM set_config('probe.certification', v_certification::text, true);
    PERFORM set_config('probe.showcase', v_showcase::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.team_owner', v_team_owner::text, true);
    PERFORM set_config('probe.business', v_business::text, true);
    PERFORM set_config('probe.business_owner', v_business_owner::text, true);
    PERFORM set_config('probe.listing', v_listing::text, true);
    PERFORM set_config('probe.seller', v_seller::text, true);
    PERFORM set_config('probe.tag', v_tag, true);
    PERFORM set_config('probe.collection', v_collection::text, true);
    PERFORM set_config('probe.enterprise', v_enterprise::text, true);

    -- A person's first showcase slot, for org.save_showcase; an adult with a business still to spare,
    -- for org.create_workspace (PRD-D23).
    SELECT s.owner_id, s.position, s.file_id INTO v_slot FROM org.profile_showcase_items s
     WHERE s.owner_type = 'user' ORDER BY s.owner_id, s.position LIMIT 1;
    SELECT u.user_id INTO v_creator FROM org.users_public u
     WHERE org.fn_age_years(u.dob, u.timezone) >= 18
       AND COALESCE(finance.fn_effective_limit('user', u.user_id, 'businesses_owned'), 1000)
           > finance.fn_footprint_usage('user', u.user_id, 'businesses_owned')
     ORDER BY u.user_id LIMIT 1;
    IF v_slot.owner_id IS NULL OR v_creator IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: a person''s showcase slot or an adult who may create a business';
    END IF;
    PERFORM set_config('probe.slot_owner', v_slot.owner_id::text, true);
    PERFORM set_config('probe.slot_position', v_slot.position::text, true);
    PERFORM set_config('probe.slot_file', v_slot.file_id::text, true);
    PERFORM set_config('probe.creator', v_creator::text, true);
END $$;

-- Every new public column, with how a probe value is written into it (%s is the value, quoted). A
-- tag's row is addressed by its listing and tag, so the WHERE is the surface's own.
CREATE TEMP TABLE surface (tbl text, col text, expr text, cond text) ON COMMIT DROP;
INSERT INTO surface VALUES
    ('org.portfolios', 'title', '%s', 'id = current_setting(''probe.piece'')::uuid'),
    ('org.portfolios', 'description', '%s', 'id = current_setting(''probe.piece'')::uuid'),
    ('org.portfolios', 'client_name', '%s', 'id = current_setting(''probe.piece'')::uuid'),
    ('org.portfolios', 'category', '%s', 'id = current_setting(''probe.piece'')::uuid'),
    ('org.portfolio_media', 'caption', '%s', 'id = current_setting(''probe.media'')::uuid'),
    ('org.profile_showcase_items', 'alt', '%s', 'id = current_setting(''probe.showcase'')::uuid'),
    ('org.experience_entries', 'org_name', '%s', 'id = current_setting(''probe.experience'')::uuid'),
    ('org.experience_entries', 'role', '%s', 'id = current_setting(''probe.experience'')::uuid'),
    ('org.experience_entries', 'summary', '%s', 'id = current_setting(''probe.experience'')::uuid'),
    ('org.education_entries', 'school', '%s', 'id = current_setting(''probe.education'')::uuid'),
    ('org.education_entries', 'credential', '%s', 'id = current_setting(''probe.education'')::uuid'),
    ('org.education_entries', 'field', '%s', 'id = current_setting(''probe.education'')::uuid'),
    ('org.certifications', 'name', '%s', 'id = current_setting(''probe.certification'')::uuid'),
    ('org.certifications', 'issuer', '%s', 'id = current_setting(''probe.certification'')::uuid'),
    ('org.freelancer_profiles', 'skills', 'ARRAY[''figma'', %s]', 'user_id = current_setting(''probe.freelancer'')::uuid'),
    ('org.freelancer_profiles', 'hire_intake', 'jsonb_build_array(jsonb_build_object(''id'', ''q1'', ''label'', %s))', 'user_id = current_setting(''probe.freelancer'')::uuid'),
    ('org.teams', 'name', '%s', 'id = current_setting(''probe.team'')::uuid'),
    ('org.teams', 'hire_intake', 'jsonb_build_array(jsonb_build_object(''id'', ''q1'', ''label'', %s))', 'id = current_setting(''probe.team'')::uuid'),
    ('org.business_profiles', 'name', '%s', 'id = current_setting(''probe.business'')::uuid'),
    ('org.enterprises', 'legal_name', '%s', 'id = current_setting(''probe.enterprise'')::uuid'),
    ('org.enterprises', 'trading_name', '%s', 'id = current_setting(''probe.enterprise'')::uuid'),
    ('org.users_public', 'first_name', '%s', 'user_id = current_setting(''probe.freelancer'')::uuid'),
    ('org.users_public', 'last_name', '%s', 'user_id = current_setting(''probe.freelancer'')::uuid'),
    ('catalogue.listing_tags', 'tag', '%s', 'listing_id = current_setting(''probe.listing'')::uuid AND tag = current_setting(''probe.tag'')'),
    ('catalogue.collections', 'name', '%s', 'id = current_setting(''probe.collection'')::uuid'),
    ('catalogue.collections', 'description_text', '%s', 'id = current_setting(''probe.collection'')::uuid');
-- #endregion

-- #region 1. Every column refuses every category (the floor, as postgres)
DO $$
DECLARE
    s record;
    c record;
    v_n integer := 0;
BEGIN
    FOR s IN SELECT * FROM surface LOOP
        FOR c IN SELECT * FROM corpus LOOP
            PERFORM pg_temp.refused(
                format('UPDATE %s SET %I = %s WHERE %s', s.tbl, s.col, format(s.expr, quote_literal(c.sample)), s.cond),
                s.col, c.words, s.tbl || '.' || s.col || ' / ' || c.category);
            v_n := v_n + 1;
        END LOOP;
    END LOOP;
    -- A new row is held as an edit is.
    PERFORM pg_temp.refused(format('INSERT INTO catalogue.listing_tags (listing_id, tag) VALUES (%L, %L)',
        current_setting('probe.listing'), 'call 07700 900123'), 'tag', 'phone numbers', 'a new tag');
    PERFORM pg_temp.refused(format('INSERT INTO catalogue.collections (owner_user_id, name, slug) VALUES (%L, %L, %L)',
        current_setting('probe.seller'), 'DM @janedoe on instagram', 'dm'), 'name', 'social media handles', 'a new collection');
    PERFORM pg_temp.refused(format(
        'INSERT INTO org.experience_entries (user_id, org_name, role, start_year, summary) VALUES (%L, %L, %L, %L, %L)',
        current_setting('probe.freelancer'), 'Atelier', 'Lead', '2019', 'Reach me at jane.doe@example.com'),
        'summary', 'email addresses', 'a new experience entry');
    RAISE NOTICE 'PASS 1 % columns × 9 categories: % edits refused 22023, each naming its column and category; a new tag, collection and role are refused too',
        (SELECT count(*) FROM surface), v_n;
END $$;
-- #endregion

-- #region 2. Clean copy saves on every column
DO $$
DECLARE
    s record;
    v_clean text[] := ARRAY['Worked there 2019 - 2024', 'Signed on 12.05.2024', 'A budget of 1 000 000',
                            'ISO 27001:2013 Lead Auditor', 'Cisco CCNA 200-301', 'Product Design @ Spotify',
                            'See jane.design/work'];
    v text;
BEGIN
    FOR s IN SELECT * FROM surface LOOP
        FOREACH v IN ARRAY v_clean LOOP
            PERFORM pg_temp.saves(
                format('UPDATE %s SET %I = %s WHERE %s', s.tbl, s.col, format(s.expr, quote_literal(v)), s.cond),
                s.tbl || '.' || s.col || ' / ' || v);
            -- A tag is its row's key: follow the renamed row.
            IF s.tbl = 'catalogue.listing_tags' THEN PERFORM set_config('probe.tag', v, true); END IF;
        END LOOP;
    END LOOP;
    RAISE NOTICE 'PASS 2 clean copy saves on every column: years, dates, spaced figures, certification codes and an @ in prose';
END $$;
-- #endregion

-- #region 3. A certification's link takes the link rule
DO $$
DECLARE
    v text;
    v_cert text := current_setting('probe.certification');
BEGIN
    FOREACH v IN ARRAY ARRAY[
        'https://www.credly.com/badges/1a2b3c4d-1234-5678-9abc-def012345678/public_url',
        'https://learn.microsoft.com/api/credentials/share/en-gb/JaneDoe-1234/ABCDEF1234567890',
        'https://www.coursera.org/account/accomplishments/verify/ABC123XYZ',
        'https://www.linkedin.com/learning/certificates/0123456789abcdef',
        'https://www.udemy.com/certificate/UC-1234abcd-5678/',
        'https://cp.certmetrics.com/amazon/en/public/verify/credential/447700900123'] LOOP
        PERFORM pg_temp.saves(format('UPDATE org.certifications SET credential_url = %L WHERE id = %L', v, v_cert), 'issuer link ' || v);
    END LOOP;
    FOREACH v IN ARRAY ARRAY['https://wa.me/447700900123', 'https://paypal.me/jane', 'https://calendly.com/jane',
                             'https://www.fiverr.com/jane', 'https://user@t.me/jane', 'http://www.credly.com/badges/1',
                             'mailto:jane@jane.design'] LOOP
        PERFORM pg_temp.refused(format('UPDATE org.certifications SET credential_url = %L WHERE id = %L', v, v_cert),
                                'credential_url', NULL, 'certification link ' || v);
    END LOOP;
    RAISE NOTICE 'PASS 3 an issuer''s verification page passes, a long id in its path included; payment, messaging, booking and marketplace hosts and non-https addresses are refused';
END $$;
-- #endregion

-- #region 4. The doors, as their services call them
-- org.save_profile and org.update_workspace: service_role, for the acting person (T&S SN4).
SET LOCAL ROLE service_role;
DO $$
DECLARE
    v_who text := current_setting('probe.freelancer');
    v_role jsonb := '{"org_name": "Atelier North", "role": "Lead designer", "start_year": "2019", "summary": "Led the rebrand."}';
    v_school jsonb := '{"school": "Royal College of Art", "credential": "MA", "field": "Communication Design", "start_year": "2014"}';
    v_cert jsonb := '{"name": "AWS Certified Solutions Architect", "issuer": "Amazon Web Services", "issued_year": "2023", "credential_url": "https://www.credly.com/badges/abc"}';
BEGIN
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        jsonb_build_object('experience', jsonb_build_array(v_role, v_role || '{"org_name": "Write to jane.doe@example.com"}'))),
        'experience.1.org_name', 'email addresses', 'save_profile: an employer');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        jsonb_build_object('experience', jsonb_build_array(v_role || '{"summary": "Call +44 7700 900123"}'))),
        'experience.0.summary', 'phone numbers', 'save_profile: a role''s summary');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        jsonb_build_object('education', jsonb_build_array(v_school || '{"field": "instagram: @janedoe"}'))),
        'education.0.field', 'social media handles', 'save_profile: a field of study');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        jsonb_build_object('certifications', jsonb_build_array(v_cert || '{"issuer": "Pay at paypal.me/janedoe"}'))),
        'certifications.0.issuer', 'payment links', 'save_profile: an issuer');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        jsonb_build_object('certifications', jsonb_build_array(v_cert || '{"credential_url": "https://wa.me/447700900123"}'))),
        'certifications.0.credential_url', NULL, 'save_profile: a credential on WhatsApp');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        '{"skills": ["Figma", "WhatsApp +44 7700 900123"]}'), 'skills', 'phone numbers', 'save_profile: a skill');
    PERFORM pg_temp.saves(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        jsonb_build_object('experience', jsonb_build_array(v_role), 'education', jsonb_build_array(v_school),
                           'certifications', jsonb_build_array(v_cert), 'skills', '["Figma", "Brand identity"]'::jsonb)),
        'save_profile: a clean ledger');

    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', current_setting('probe.team_owner'), 'team',
        current_setting('probe.team'), '{"name": "Studio t.me/janedoe"}'), 'name',
        'links to messaging apps, social media, booking pages or other marketplaces', 'save_profile: a team name');
    PERFORM pg_temp.refused(format('SELECT org.update_workspace(%L, %L, %L, %L)', current_setting('probe.team_owner'), 'team',
        current_setting('probe.team'), '{"name": "Studio jane.doe@example.com"}'), 'name', 'email addresses',
        'update_workspace: a team name');
    PERFORM pg_temp.refused(format('SELECT org.update_workspace(%L, %L, %L, %L)', current_setting('probe.business_owner'),
        'business', current_setting('probe.business'), '{"name": "Acme +44 7700 900123"}'), 'name', 'phone numbers',
        'update_workspace: a business name');
    PERFORM pg_temp.saves(format('SELECT org.update_workspace(%L, %L, %L, %L)', current_setting('probe.team_owner'), 'team',
        current_setting('probe.team'), '{"name": "Studio North 24"}'), 'update_workspace: a clean team name');
    RAISE NOTICE 'PASS 4 org.save_profile names the ledger row it refuses and refuses a skill and a team name; org.update_workspace refuses a team''s and a business''s name';
END $$;
RESET ROLE;

-- catalogue.save_listing: service_role, for the seller.
SET LOCAL ROLE service_role;
DO $$
DECLARE
    v_seller text := current_setting('probe.seller');
    v_listing text := current_setting('probe.listing');
BEGIN
    PERFORM pg_temp.refused(format('SELECT catalogue.save_listing(%L, %L, %L)', v_seller, v_listing,
        '{"tags": ["branding", "call 07700 900123"]}'), 'tag', 'phone numbers', 'save_listing: a tag');
    PERFORM pg_temp.refused(format('SELECT catalogue.save_listing(%L, %L, %L)', v_seller, v_listing,
        '{"seo": {"tags": ["branding", "jane.doe@example.com"]}}'), 'tag', 'email addresses', 'save_listing: a tag in the SEO envelope');
    PERFORM pg_temp.refused(format('SELECT catalogue.save_listing(%L, %L, %L)', v_seller, v_listing,
        '{"collections": ["Pay at paypal.me/janedoe"]}'), 'name', 'payment links', 'save_listing: a collection name');
    PERFORM pg_temp.saves(format('SELECT catalogue.save_listing(%L, %L, %L)', v_seller, v_listing,
        '{"tags": ["branding", "logo 2024"], "collections": ["Starter kits 2024"]}'), 'save_listing: clean tags and a collection');
    RAISE NOTICE 'PASS 4 catalogue.save_listing refuses a tag (either key) and a collection name, and saves clean ones';
END $$;
RESET ROLE;

-- org.save_portfolio_piece, org.save_showcase, org.update_enterprise and org.create_workspace:
-- service_role, for the acting person, since PRD-D23 (#748).
SET LOCAL ROLE service_role;
DO $$
DECLARE
    v_who text := current_setting('probe.freelancer');
    v_piece jsonb := jsonb_build_object('id', current_setting('probe.piece'), 'title', 'Brand refresh',
                                        'description', 'A new identity.', 'category', 'Branding');
    v_owner text := current_setting('probe.slot_owner');
    v_slot jsonb := jsonb_build_object('position', current_setting('probe.slot_position')::integer,
                                       'file_id', current_setting('probe.slot_file'));
BEGIN
    PERFORM pg_temp.refused(format('SELECT org.save_portfolio_piece(%L, %L, %L, %L)', v_who, 'user', v_who,
        v_piece || '{"client": "Acme, ring 07700 900123"}'), 'client_name', 'phone numbers', 'save_portfolio_piece: a client');
    PERFORM pg_temp.refused(format('SELECT org.save_portfolio_piece(%L, %L, %L, %L)', v_who, 'user', v_who,
        v_piece || '{"description": "Brief me at jane.doe@example.com"}'), 'description', 'email addresses',
        'save_portfolio_piece: a description');
    PERFORM pg_temp.saves(format('SELECT org.save_portfolio_piece(%L, %L, %L, %L)', v_who, 'user', v_who,
        v_piece || '{"client": "Acme Ltd"}'), 'save_portfolio_piece: a clean piece');
    RAISE NOTICE 'PASS 4 org.save_portfolio_piece refuses a client and a description, and saves a clean piece';

    PERFORM pg_temp.refused(format('SELECT org.save_showcase(%L, %L, %L, %L)', v_owner, 'user', v_owner,
        jsonb_build_array(v_slot || '{"alt": "The cover; call +44 7700 900123"}')), 'alt', 'phone numbers',
        'save_showcase: a slot''s alternative text');
    PERFORM pg_temp.saves(format('SELECT org.save_showcase(%L, %L, %L, %L)', v_owner, 'user', v_owner,
        jsonb_build_array(v_slot || '{"alt": "The finished cover, front and back"}')), 'save_showcase: clean alternative text');
    RAISE NOTICE 'PASS 4 org.save_showcase refuses a slot''s alternative text with a phone number and saves a clean one';

    PERFORM pg_temp.refused(format('SELECT org.update_enterprise(%L, %L, %L)', current_setting('probe.seller'),
        current_setting('probe.enterprise'), '{"tradingName": "Probe, call +44 7700 900123"}'), 'trading_name',
        'phone numbers', 'update_enterprise: a trading name');
    PERFORM pg_temp.saves(format('SELECT org.update_enterprise(%L, %L, %L)', current_setting('probe.seller'),
        current_setting('probe.enterprise'), '{"tradingName": "Probe Studio"}'), 'update_enterprise: a clean trading name');
    RAISE NOTICE 'PASS 4 org.update_enterprise refuses a trading name with a phone number and keeps a clean one';

    PERFORM pg_temp.refused(format('SELECT org.create_workspace(%L, %L, %L, %L)', current_setting('probe.creator'),
        'business', 'Studio t.me/janedoe', 'probe-d23-studio'), 'name',
        'links to messaging apps, social media, booking pages or other marketplaces', 'create_workspace: a business name');
    PERFORM pg_temp.saves(format('SELECT org.create_workspace(%L, %L, %L, %L)', current_setting('probe.creator'),
        'business', 'Studio North 24', 'probe-d23-studio'), 'create_workspace: a clean business name');
    RAISE NOTICE 'PASS 4 org.create_workspace refuses a business name with a messaging link and creates a clean one';
END $$;
RESET ROLE;
-- #endregion

-- #region 5. No client role writes a listing's tags or a collection (PRD-D18)
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.seller'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_listing text := current_setting('probe.listing');
BEGIN
    IF (SELECT count(*) FROM catalogue.listing_tags WHERE listing_id = v_listing::uuid) = 0 THEN
        RAISE EXCEPTION 'FAIL the seller cannot read their own listing''s tags';
    END IF;
    IF (SELECT count(*) FROM catalogue.collections WHERE id = current_setting('probe.collection')::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL the seller cannot read their own collection';
    END IF;
    PERFORM pg_temp.denied(format('INSERT INTO catalogue.listing_tags (listing_id, tag) VALUES (%L, %L)', v_listing, 'clean'),
        'a direct tag insert');
    PERFORM pg_temp.denied(format('UPDATE catalogue.listing_tags SET tag = %L WHERE listing_id = %L', 'clean', v_listing),
        'a direct tag edit');
    PERFORM pg_temp.denied(format('DELETE FROM catalogue.listing_tags WHERE listing_id = %L', v_listing), 'a direct tag delete');
    PERFORM pg_temp.denied(format('INSERT INTO catalogue.collections (owner_user_id, name, slug) VALUES (auth.uid(), %L, %L)',
        'Starter kits', 'starter-kits-direct'), 'a direct collection insert');
    PERFORM pg_temp.denied(format('UPDATE catalogue.collections SET name = %L WHERE id = %L', 'Kits',
        current_setting('probe.collection')), 'a direct collection rename');
    PERFORM pg_temp.denied(format('DELETE FROM catalogue.collections WHERE id = %L', current_setting('probe.collection')),
        'a direct collection delete');
END $$;
RESET ROLE;

DO $$
DECLARE
    v_bad text;
BEGIN
    SELECT string_agg(r || ' ' || t || ' ' || p, ', ') INTO v_bad
      FROM unnest(ARRAY['anon', 'authenticated']) r,
           unnest(ARRAY['catalogue.listing_tags', 'catalogue.collections']) t,
           unnest(ARRAY['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
     WHERE has_table_privilege(r, t, p);
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL a client role writes public words: %', v_bad; END IF;
    SELECT string_agg(polname, ', ') INTO v_bad FROM pg_policy
     WHERE polrelid IN ('catalogue.listing_tags'::regclass, 'catalogue.collections'::regclass) AND polcmd <> 'r';
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL a write policy remains: %', v_bad; END IF;
    RAISE NOTICE 'PASS 5 no client role holds a write grant or a write policy on listing tags or collections; the owner reads both';
END $$;
-- #endregion

-- #region 6. Every table carries its trigger
DO $$
DECLARE
    v_missing text;
BEGIN
    SELECT string_agg(x.tbl || ' (' || x.fn || ')', ', ') INTO v_missing
      FROM (VALUES
          ('org.portfolios', 'tg_refuse_public_pii'), ('org.portfolio_media', 'tg_refuse_public_pii'),
          ('org.profile_showcase_items', 'tg_refuse_public_pii'), ('org.experience_entries', 'tg_refuse_public_pii'),
          ('org.education_entries', 'tg_refuse_public_pii'), ('org.certifications', 'tg_refuse_public_pii'),
          ('org.certifications', 'tg_refuse_public_link'), ('org.freelancer_profiles', 'tg_refuse_public_pii'),
          ('org.teams', 'tg_refuse_public_pii'), ('org.business_profiles', 'tg_refuse_public_pii'),
          ('org.enterprises', 'tg_refuse_public_pii'), ('catalogue.listing_tags', 'tg_refuse_public_pii'),
          ('catalogue.collections', 'tg_refuse_public_pii'), ('org.users_public', 'tg_refuse_public_name')) AS x (tbl, fn)
     WHERE NOT EXISTS (
         SELECT 1 FROM pg_trigger t
          WHERE t.tgrelid = x.tbl::regclass AND NOT t.tgisinternal
            AND t.tgfoid = ('security.' || x.fn || '()')::regprocedure);
    IF v_missing IS NOT NULL THEN RAISE EXCEPTION 'FAIL no floor on %', v_missing; END IF;
    RAISE NOTICE 'PASS 6 the thirteen tables carry their floor (a certification its link rule too, a person''s name its own)';
END $$;
-- #endregion

-- #region 7. No client role executes a public-copy door (PRD-D23, #748)
DO $$
DECLARE
    v_bad text;
BEGIN
    SELECT string_agg(r || ' ' || f, ', ') INTO v_bad
      FROM unnest(ARRAY['anon', 'authenticated']) r,
           unnest(ARRAY['org.create_workspace(uuid,text,text,text)', 'org.fn_create_workspace(text,text,text)',
                        'org.save_portfolio_piece(uuid,text,uuid,jsonb)', 'org.fn_save_portfolio_piece(text,uuid,jsonb)',
                        'org.save_showcase(uuid,text,uuid,jsonb)', 'org.fn_save_showcase(text,uuid,jsonb)',
                        'org.update_enterprise(uuid,uuid,jsonb)', 'org.fn_update_enterprise(uuid,jsonb)',
                        'org.check_public_name(text,text)', 'security.fn_public_name_refusal(text,text,boolean,boolean)']) f
     WHERE has_function_privilege(r, f, 'EXECUTE');
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL a client role executes a public-copy door: %', v_bad; END IF;
    SELECT string_agg(f, ', ') INTO v_bad
      FROM unnest(ARRAY['org.create_workspace(text,text,text)', 'org.save_portfolio_piece(text,uuid,jsonb)',
                        'org.save_showcase(text,uuid,jsonb)', 'org.update_enterprise(uuid,jsonb)']) f
     WHERE pg_catalog.to_regprocedure(f) IS NOT NULL;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL a client signature survives: %', v_bad; END IF;
    SELECT string_agg(f, ', ') INTO v_bad
      FROM unnest(ARRAY['org.create_workspace(uuid,text,text,text)', 'org.save_portfolio_piece(uuid,text,uuid,jsonb)',
                        'org.save_showcase(uuid,text,uuid,jsonb)', 'org.update_enterprise(uuid,uuid,jsonb)',
                        'org.check_public_name(text,text)']) f
     WHERE NOT has_function_privilege('service_role', f, 'EXECUTE');
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL the service role cannot execute: %', v_bad; END IF;
    RAISE NOTICE 'PASS 7 no client role executes the four doors, their bodies or org.check_public_name; the old signatures are gone; the service role executes each';
END $$;
-- #endregion

-- #region 8. A person's own name (PRD-D24, #748)
DO $$
DECLARE
    v_who uuid := current_setting('probe.freelancer')::uuid;
BEGIN
    -- Each half alone is section 1's. Here the two side by side, as every surface shows them.
    UPDATE org.users_public SET first_name = 'Sam', last_name = 'Lee' WHERE user_id = v_who;
    PERFORM pg_temp.refused(format('UPDATE org.users_public SET first_name = %L, last_name = %L WHERE user_id = %L',
        '07700', '900123', v_who), 'last_name', 'phone numbers', 'a phone number split across both halves');
    PERFORM pg_temp.saves(format('UPDATE org.users_public SET first_name = %L WHERE user_id = %L', '07700', v_who),
        'five digits beside a clean last name');
    PERFORM pg_temp.refused(format('UPDATE org.users_public SET last_name = %L WHERE user_id = %L', '900123', v_who),
        'last_name', 'phone numbers', 'a last name that completes a phone number');
    UPDATE org.users_public SET first_name = 'Sam', last_name = '900123' WHERE user_id = v_who;
    PERFORM pg_temp.refused(format('UPDATE org.users_public SET first_name = %L WHERE user_id = %L', '07700', v_who),
        'first_name', 'phone numbers', 'a first name that completes a phone number');

    -- A name stored before the rule is not frozen: an edit that leaves it alone saves.
    ALTER TABLE org.users_public DISABLE TRIGGER trg_users_public_public_name;
    UPDATE org.users_public SET first_name = 'Legacy +44 7700 900123', last_name = 'Lee' WHERE user_id = v_who;
    ALTER TABLE org.users_public ENABLE TRIGGER trg_users_public_public_name;
    PERFORM pg_temp.saves(format('UPDATE org.users_public SET headline = %L, last_name = %L WHERE user_id = %L',
        'Designer', 'Leigh', v_who), 'an edit beside a legacy name');
    PERFORM pg_temp.refused(format('UPDATE org.users_public SET first_name = %L WHERE user_id = %L',
        'Legacy +44 7700 900124', v_who), 'first_name', 'phone numbers', 'changing a legacy name');
    UPDATE org.users_public SET first_name = 'Sam', last_name = 'Lee' WHERE user_id = v_who;
    RAISE NOTICE 'PASS 8 a phone number split across a person''s two names is refused on the half that completes it; a legacy name is not frozen';
END $$;

-- org.save_profile answers on the field; org.check_public_name answers as the floor does.
SET LOCAL ROLE service_role;
DO $$
DECLARE
    v_who text := current_setting('probe.freelancer');
    v jsonb;
BEGIN
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        '{"first_name": "Sam t.me/samlee"}'), 'first_name',
        'links to messaging apps, social media, booking pages or other marketplaces', 'save_profile: a first name');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        '{"first_name": "Sam", "last_name": "Lee, ring 07700 900123"}'), 'last_name', 'phone numbers',
        'save_profile: a last name');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        '{"first_name": "07700", "last_name": "900123"}'), 'last_name', 'phone numbers', 'save_profile: a split number');
    PERFORM pg_temp.saves(format('SELECT org.save_profile(%L, %L, %L, %L)', v_who, 'user', v_who,
        '{"first_name": "Samira", "last_name": "Lee-Okafor"}'), 'save_profile: a clean name');

    v := org.check_public_name('Samira', 'Lee-Okafor');
    IF v <> '{}'::jsonb THEN RAISE EXCEPTION 'FAIL check_public_name refused a clean name: %', v; END IF;
    v := org.check_public_name('07700', '900123');
    IF v <> '{"last_name": "Public text can''t include phone numbers."}'::jsonb THEN
        RAISE EXCEPTION 'FAIL check_public_name on a split number: %', v;
    END IF;
    v := org.check_public_name('Write to jane.doe@example.com', 'instagram: @janedoe');
    IF v <> '{"first_name": "Public text can''t include email addresses.", "last_name": "Public text can''t include social media handles."}'::jsonb THEN
        RAISE EXCEPTION 'FAIL check_public_name on two refused halves: %', v;
    END IF;
    RAISE NOTICE 'PASS 8 org.save_profile answers a refused name on first_name or last_name; org.check_public_name answers both halves in the floor''s words';
END $$;
RESET ROLE;

-- Sign-up provisioning withholds a refused name rather than failing the account's creation.
DO $$
DECLARE
    v_legal jsonb := jsonb_build_object('terms', org.fn_current_legal_version('terms'),
        'acceptable-use', org.fn_current_legal_version('acceptable-use'), 'privacy', org.fn_current_legal_version('privacy'));
    v_email uuid := gen_random_uuid();
    v_clean uuid := gen_random_uuid();
    v_oauth uuid := gen_random_uuid();
    v_row org.users_public%ROWTYPE;
BEGIN
    -- An email sign-up as GoTrue writes it: public.handle_new_user provisions inside the same insert.
    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
    VALUES (v_email, 'd24-email-' || v_email || '@projective.invalid', 'authenticated', 'authenticated', jsonb_build_object(
        'first_name', 'Sam', 'last_name', 'WhatsApp +44 7700 900123', 'username', 'd24-withheld-probe', 'dob', '1990-01-01',
        'timezone', 'UTC', 'objective', 'client', 'legal_acceptance', v_legal));
    SELECT * INTO v_row FROM org.users_public WHERE user_id = v_email;
    IF NOT FOUND THEN RAISE EXCEPTION 'FAIL the sign-up with a refused name was not provisioned'; END IF;
    IF v_row.first_name IS NOT NULL OR v_row.last_name IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL a refused name was stored at sign-up: % %', v_row.first_name, v_row.last_name;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM security.audit_logs a WHERE a.user_id = v_email AND a.action = 'user.onboarded'
                    AND (a.metadata ->> 'name_withheld')::boolean) THEN
        RAISE EXCEPTION 'FAIL the onboarding audit does not say the name was withheld';
    END IF;

    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
    VALUES (v_clean, 'd24-clean-' || v_clean || '@projective.invalid', 'authenticated', 'authenticated', jsonb_build_object(
        'first_name', 'Samira', 'last_name', 'Lee', 'username', 'd24-kept-probe', 'dob', '1990-01-01',
        'timezone', 'UTC', 'objective', 'client', 'legal_acceptance', v_legal));
    SELECT * INTO v_row FROM org.users_public WHERE user_id = v_clean;
    IF v_row.first_name IS DISTINCT FROM 'Samira' OR v_row.last_name IS DISTINCT FROM 'Lee' THEN
        RAISE EXCEPTION 'FAIL a clean name was not kept at sign-up: % %', v_row.first_name, v_row.last_name;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM security.audit_logs a WHERE a.user_id = v_clean AND a.action = 'user.onboarded'
                    AND (a.metadata ->> 'name_withheld') = 'false') THEN
        RAISE EXCEPTION 'FAIL the onboarding audit of a clean name does not say it was kept';
    END IF;

    -- An OAuth completion on /join, the name split across both halves.
    INSERT INTO auth.users (id, email, aud, role, raw_user_meta_data)
    VALUES (v_oauth, 'd24-oauth-' || v_oauth || '@projective.invalid', 'authenticated', 'authenticated', '{}'::jsonb);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_oauth, 'role', 'authenticated')::text, true);
    PERFORM public.complete_onboarding(jsonb_build_object('first_name', '07700', 'last_name', '900123',
        'username', 'd24-oauth-probe', 'dob', '1990-01-01', 'timezone', 'UTC', 'legal_acceptance', v_legal));
    PERFORM set_config('request.jwt.claims', '', true);
    SELECT * INTO v_row FROM org.users_public WHERE user_id = v_oauth;
    IF NOT FOUND OR v_row.first_name IS NOT NULL OR v_row.last_name IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL an OAuth completion with a split number was not provisioned without a name';
    END IF;
    RAISE NOTICE 'PASS 8 an email sign-up and an OAuth completion with a refused name are provisioned with no name (audited), and a clean name is kept';
END $$;
-- #endregion

ROLLBACK;
