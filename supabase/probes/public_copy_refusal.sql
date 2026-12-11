-- =============================================================================================
-- Probe: public copy is refused at the database floor (T&S P2a; Decision #147 §1.B, #622 (A), #634).
--   1. Every public free-text column of every surface refuses every category the categoriser knows
--      (comms.fn_pii_categories, #628) with 22023, DETAIL the column, HINT 'public_copy' and the
--      sentence '<column>: Public text can't include <words>.': listings, products, articles, service
--      blueprints (every string of their stages, roles, sessions and intake questions), project
--      briefs (drafts and private ones too), reviews and replies, and the person, team and business
--      profile's headline and story. The rest of a public profile, a listing's tags and a collection
--      are proven column by column in public_profile_copy.sql (PRD-D17, PRD-D18).
--   2. As the owner, a direct PostgREST write to a listing or a blueprint holds no grant since T&S
--      SN4 (42501, #621 (C)); through the doors, called as the write service calls them (service_role,
--      for the acting user), the floor refuses as it does everywhere: catalogue.save_listing and
--      org.save_profile (an IBAN in the story) and org.update_enterprise (PRD-D23, #748), which the
--      owner cannot call themselves.
--   3. Markup hides nothing: a number split by a tag, a contact link in an href and an @ written as
--      a character reference are all refused.
--   4. Clean copy saves, the #622 flag (a) shapes included ("2019 - 2024", "12.05.2024", "1 000 000").
--   5. Structured links (#622 (A), #634): https only; payment hosts, messaging and direct-message
--      links, booking pages and other marketplaces refused; a portfolio and a social profile pass.
--   6. A row stored before the rule is not frozen: an edit that leaves the column alone saves.
--   7. None of the helpers is a client RPC, and all 23 of the floor's triggers are in place (a
--      person's own name, PRD-D24, is the 23rd; public_profile_copy.sql proves it).
--
-- Rollback-safe: one transaction, ends in ROLLBACK, writes nothing. Run against a migrated local DB:
--   docker exec -i supabase_db_Projective psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
--     < supabase/probes/public_copy_refusal.sql
-- A clean run prints only PASS notices; any gap raises `FAIL …` and aborts.
-- =============================================================================================

\set ON_ERROR_STOP on
BEGIN;
-- The probe's pg_temp helpers run under SET LOCAL ROLE authenticated too (rolled back).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

-- #region 0. Helpers and the corpus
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

/** The SQL a write runs must be refused for want of a grant (42501): no client writes public copy. */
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

DO $$
DECLARE
    r record;
BEGIN
    FOR r IN SELECT * FROM corpus LOOP
        IF comms.fn_pii_categories(r.sample) IS DISTINCT FROM ARRAY[r.category] THEN
            RAISE EXCEPTION 'FAIL the corpus sample for % categorises as %', r.category, comms.fn_pii_categories(r.sample);
        END IF;
        IF security.fn_public_copy_category_words(ARRAY[r.category]) IS DISTINCT FROM r.words THEN
            RAISE EXCEPTION 'FAIL % is named "%"', r.category, security.fn_public_copy_category_words(ARRAY[r.category]);
        END IF;
    END LOOP;
    IF security.fn_public_copy_category_words(ARRAY['phone', 'email']) <> 'email addresses and phone numbers'
       OR security.fn_public_copy_category_words(ARRAY['phone', 'email', 'iban'])
          <> 'email addresses, bank account numbers and phone numbers' THEN
        RAISE EXCEPTION 'FAIL several categories are not named in pass order';
    END IF;
    RAISE NOTICE 'PASS 0 each corpus sample is its own category, named in plain words';
END $$;
-- #endregion

-- #region Fixtures (as postgres)
DO $$
DECLARE
    v_listing uuid; v_listing_owner uuid;
    v_product uuid; v_article uuid; v_article_owner uuid;
    v_blueprint uuid; v_blueprint_owner uuid;
    v_project uuid; v_project_owner uuid;
    v_review uuid; v_team uuid; v_business uuid; v_user uuid;
    v_enterprise uuid; v_link uuid;
BEGIN
    SELECT l.id, l.owner_user_id INTO v_listing, v_listing_owner FROM catalogue.listings l
     WHERE l.owner_team_id IS NULL ORDER BY l.id LIMIT 1;
    SELECT p.id INTO v_product FROM catalogue.products p ORDER BY p.id LIMIT 1;
    SELECT a.id, a.owner_user_id INTO v_article, v_article_owner FROM catalogue.articles a
     WHERE a.owner_team_id IS NULL ORDER BY a.id LIMIT 1;
    SELECT b.id, b.freelancer_profile_id INTO v_blueprint, v_blueprint_owner FROM marketplace.service_blueprints b
     WHERE b.owner_team_id IS NULL ORDER BY b.id LIMIT 1;
    SELECT p.id, p.owner_user_id INTO v_project, v_project_owner FROM projects.projects p
     WHERE p.session_kind IS DISTINCT FROM 'consultation' AND projects.can_edit_project_details(p.id) IS NOT NULL
     ORDER BY p.id LIMIT 1;
    SELECT r.id INTO v_review FROM reviews.entity_reviews r WHERE r.reply_comment IS NOT NULL ORDER BY r.id LIMIT 1;
    SELECT t.id INTO v_team FROM org.teams t ORDER BY t.id LIMIT 1;
    SELECT b.id INTO v_business FROM org.business_profiles b ORDER BY b.id LIMIT 1;
    SELECT u.user_id INTO v_user FROM org.users_public u WHERE u.user_id <> v_listing_owner ORDER BY u.user_id LIMIT 1;
    IF v_listing IS NULL OR v_product IS NULL OR v_article IS NULL OR v_blueprint IS NULL OR v_project IS NULL
       OR v_review IS NULL OR v_team IS NULL OR v_business IS NULL OR v_user IS NULL THEN
        RAISE EXCEPTION 'FAIL no fixture: a seeded surface is missing (deno task db:reset)';
    END IF;

    INSERT INTO org.enterprises (owner_user_id, legal_name, handle, corporate_email, default_currency)
    VALUES (v_listing_owner, 'Probe Holdings Ltd', 'probe-holdings-p2a', 'ops@probe-holdings.example', 'GBP')
    RETURNING id INTO v_enterprise;
    INSERT INTO org.profile_links (profile_type, profile_id, kind, url)
    VALUES ('user', v_user, 'website', 'https://jane.design') RETURNING id INTO v_link;

    PERFORM set_config('probe.listing', v_listing::text, true);
    PERFORM set_config('probe.listing_owner', v_listing_owner::text, true);
    PERFORM set_config('probe.product', v_product::text, true);
    PERFORM set_config('probe.article', v_article::text, true);
    PERFORM set_config('probe.article_owner', v_article_owner::text, true);
    PERFORM set_config('probe.blueprint', v_blueprint::text, true);
    PERFORM set_config('probe.blueprint_owner', v_blueprint_owner::text, true);
    PERFORM set_config('probe.project', v_project::text, true);
    PERFORM set_config('probe.project_owner', v_project_owner::text, true);
    PERFORM set_config('probe.review', v_review::text, true);
    PERFORM set_config('probe.team', v_team::text, true);
    PERFORM set_config('probe.business', v_business::text, true);
    PERFORM set_config('probe.user', v_user::text, true);
    PERFORM set_config('probe.enterprise', v_enterprise::text, true);
    PERFORM set_config('probe.link', v_link::text, true);
END $$;

-- Every public column, with how a probe value is written into it (%s is the sample, quoted).
CREATE TEMP TABLE surface (tbl text, keycol text, keyname text, col text, expr text) ON COMMIT DROP;
INSERT INTO surface VALUES
    ('catalogue.listings', 'id', 'listing', 'title', '%s'),
    ('catalogue.listings', 'id', 'listing', 'description', 'jsonb_build_object(''html'', ''<p>'' || %s || ''</p>'')'),
    ('catalogue.listings', 'id', 'listing', 'description_text', '%s'),
    ('catalogue.listings', 'id', 'listing', 'seo_title', 'left(%s, 70)'),
    ('catalogue.listings', 'id', 'listing', 'seo_description', '%s'),
    ('catalogue.listings', 'id', 'listing', 'delivery_label', '%s'),
    ('catalogue.products', 'id', 'product', 'title', '%s'),
    ('catalogue.products', 'id', 'product', 'description', 'jsonb_build_object(''html'', %s)'),
    ('catalogue.products', 'id', 'product', 'description_text', '%s'),
    ('catalogue.products', 'id', 'product', 'specs', 'jsonb_build_array(jsonb_build_object(''label'', ''Support'', ''value'', %s))'),
    ('catalogue.products', 'id', 'product', 'compatibility', 'jsonb_build_array(jsonb_build_object(''app'', ''Deno'', ''versions'', %s))'),
    ('catalogue.products', 'id', 'product', 'file_manifest', 'jsonb_build_array(jsonb_build_object(''name'', ''kit.zip'', ''bytes'', 10, ''label'', %s))'),
    ('catalogue.articles', 'id', 'article', 'title', '%s'),
    ('catalogue.articles', 'id', 'article', 'topic', '%s'),
    ('catalogue.articles', 'id', 'article', 'summary', '%s'),
    ('catalogue.articles', 'id', 'article', 'body', 'jsonb_build_array(jsonb_build_object(''type'', ''paragraph'', ''text'', %s))'),
    ('catalogue.articles', 'id', 'article', 'body_text', '%s'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'title', '%s'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'description', 'jsonb_build_object(''text'', %s)'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'description_text', '%s'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'deliverables', 'ARRAY[%s]'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'stage_template', 'jsonb_build_array(jsonb_build_object(''name'', ''Kickoff'', ''tasks'', jsonb_build_array(jsonb_build_object(''title'', %s))))'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'team_roles', 'jsonb_build_array(jsonb_build_object(''name'', ''Lead'', ''summary'', %s))'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'session_plan', 'jsonb_build_array(jsonb_build_object(''title'', ''One'', ''description'', %s))'),
    ('marketplace.service_blueprints', 'id', 'blueprint', 'intake_fields', 'jsonb_build_array(jsonb_build_object(''id'', ''q1'', ''label'', %s))'),
    ('projects.projects', 'id', 'project', 'title', '%s'),
    ('projects.projects', 'id', 'project', 'description', 'jsonb_build_object(''text'', %s)'),
    ('projects.projects', 'id', 'project', 'description_text', '%s'),
    ('projects.projects', 'id', 'project', 'screening_questions', 'jsonb_build_array(jsonb_build_object(''question'', %s))'),
    ('reviews.entity_reviews', 'id', 'review', 'title', '%s'),
    ('reviews.entity_reviews', 'id', 'review', 'comment', '%s'),
    ('reviews.entity_reviews', 'id', 'review', 'reply_comment', '%s'),
    ('org.users_public', 'user_id', 'user', 'headline', '%s'),
    ('org.users_public', 'user_id', 'user', 'bio', 'jsonb_build_object(''text'', %s)'),
    ('org.teams', 'id', 'team', 'headline', '%s'),
    ('org.teams', 'id', 'team', 'bio', 'jsonb_build_object(''text'', %s)'),
    ('org.business_profiles', 'id', 'business', 'headline', '%s'),
    ('org.business_profiles', 'id', 'business', 'bio', 'jsonb_build_object(''text'', %s)');
-- #endregion

-- #region 1. Every column refuses every category, on every path (the floor, as postgres)
DO $$
DECLARE
    s record;
    c record;
    v_sql text;
    v_n integer := 0;
BEGIN
    FOR s IN SELECT * FROM surface LOOP
        FOR c IN SELECT * FROM corpus LOOP
            v_sql := format('UPDATE %s SET %I = %s WHERE %I = %L', s.tbl, s.col,
                            format(s.expr, quote_literal(c.sample)), s.keycol, current_setting('probe.' || s.keyname));
            PERFORM pg_temp.refused(v_sql, s.col, c.words, s.tbl || '.' || s.col || ' / ' || c.category);
            v_n := v_n + 1;
        END LOOP;
    END LOOP;
    RAISE NOTICE 'PASS 1 % columns × 9 categories: % writes refused 22023, each naming its column and its category', (SELECT count(*) FROM surface), v_n;
END $$;
-- #endregion

-- #region 4. Clean copy saves on every column (the #622 flag (a) shapes included)
DO $$
DECLARE
    s record;
    v_clean text[] := ARRAY['Worked there 2019 - 2024', 'Signed on 12.05.2024', 'A budget of 1 000 000',
                            'See the portfolio at https://jane.design/work'];
    v text;
BEGIN
    FOR s IN SELECT * FROM surface LOOP
        FOREACH v IN ARRAY v_clean LOOP
            -- A review comment is at least 100 characters (entity_reviews_comment_check).
            IF s.col = 'comment' THEN v := v || repeat(' Clear, thorough and delivered on time.', 3); END IF;
            PERFORM pg_temp.saves(format('UPDATE %s SET %I = %s WHERE %I = %L', s.tbl, s.col,
                                         format(s.expr, quote_literal(v)), s.keycol,
                                         current_setting('probe.' || s.keyname)),
                                  s.tbl || '.' || s.col || ' / ' || v);
        END LOOP;
    END LOOP;
    RAISE NOTICE 'PASS 4 clean copy saves on every column: years, dates, spaced figures and a portfolio address';
END $$;

-- A reference is not copy: a UUID under an identifier key never reads as a phone or a card, though one
-- random UUID in seven does as text. Under any other key the same string is judged.
DO $$
DECLARE
    v_phone_like constant text := '00011f81-9135-430e-adad-64066d1b186b';
    v_card_like constant text := '013a02df-92fc-4918-8482-41708b01d3e6';
BEGIN
    IF comms.fn_pii_categories(v_phone_like) <> '{phone}' OR comms.fn_pii_categories(v_card_like) <> '{card}' THEN
        RAISE EXCEPTION 'FAIL 4b fixture: the two UUIDs no longer read as a phone and a card';
    END IF;
    IF security.fn_public_copy_categories(jsonb_build_array(
           jsonb_build_object('name', 'Bundle.zip', 'fileId', v_phone_like, 'bytes', 1),
           jsonb_build_object('id', v_card_like, 'file_id', v_phone_like))) <> '{}' THEN
        RAISE EXCEPTION 'FAIL 4b a UUID under an identifier key was read as copy';
    END IF;
    IF security.fn_public_copy_categories(jsonb_build_object('name', v_phone_like)) <> '{phone}' THEN
        RAISE EXCEPTION 'FAIL 4b the same UUID under a shown key was not judged';
    END IF;
    UPDATE catalogue.products
       SET file_manifest = jsonb_build_array(jsonb_build_object('name', 'Bundle.zip', 'label', 'Bundle',
                                                                'extension', '.zip', 'bytes', 1, 'fileId', v_phone_like))
     WHERE id = current_setting('probe.product')::uuid;
    RAISE NOTICE 'PASS 4b a file manifest naming its file by a UUID saves; the same string as shown copy is judged';
END $$;
-- #endregion

-- #region 3. Markup hides nothing
DO $$
DECLARE
    v_listing text := current_setting('probe.listing');
BEGIN
    PERFORM pg_temp.refused(format('UPDATE catalogue.listings SET description = %L WHERE id = %L',
        '{"html": "<p>Call <strong>+44</strong> 7700 900123</p>"}', v_listing), 'description', 'phone numbers',
        'a number split by a tag');
    PERFORM pg_temp.refused(format('UPDATE catalogue.listings SET description = %L WHERE id = %L',
        '{"html": "<p>See my <a href=\"https://t.me/janedoe\">portfolio</a></p>"}', v_listing), 'description',
        'links to messaging apps, social media, booking pages or other marketplaces', 'a contact link in an href');
    PERFORM pg_temp.refused(format('UPDATE catalogue.listings SET description_text = %L WHERE id = %L',
        'Write to jane&#64;example.com', v_listing), 'description_text', 'email addresses', 'an @ as a character reference');
    PERFORM pg_temp.saves(format('UPDATE catalogue.listings SET description = %L WHERE id = %L',
        '{"html": "<p>Fast <strong>turnaround</strong>, three rounds of revisions</p>"}', v_listing), 'clean markup');
    RAISE NOTICE 'PASS 3 a tag-split number, an href and a character reference are refused; clean markup saves';
END $$;
-- #endregion

-- #region 2. As the owner, directly and through the doors
SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.listing_owner'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_listing text := current_setting('probe.listing');
BEGIN
    PERFORM pg_temp.denied(format('UPDATE catalogue.listings SET description_text = %L WHERE id = %L',
        'WhatsApp me on +44 7700 900123', v_listing), 'the seller''s direct PostgREST write');
    IF (SELECT count(*) FROM catalogue.listings WHERE id = v_listing::uuid) <> 1 THEN
        RAISE EXCEPTION 'FAIL the seller cannot see their own listing (no fixture)';
    END IF;
    PERFORM pg_temp.denied(format('SELECT catalogue.save_listing(auth.uid(), %L, %L)', v_listing,
        '{"title": "Fast turnaround"}'), 'the seller calling the door themselves');
    -- As the catalogue service calls it: service_role, for the seller.
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.refused(format('SELECT catalogue.save_listing(auth.uid(), %L, %L)', v_listing,
        '{"description_html": "<p>WhatsApp me on <em>+44 7700</em> 900123</p>", "description_text": "Fast turnaround"}'),
        'description', 'phone numbers', 'catalogue.save_listing with clean text beside a dirty body');
    PERFORM set_config('role', 'authenticated', true);
    RAISE NOTICE 'PASS 2 the seller''s direct write holds no grant; catalogue.save_listing refuses on the column';
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.blueprint_owner'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.denied(format('UPDATE marketplace.service_blueprints SET stage_template = %L WHERE id = %L',
        '[{"name": "Kickoff", "tasks": [{"title": "Brief", "notes": "send it to jane.doe@example.com"}]}]',
        current_setting('probe.blueprint')), 'the seller''s direct write of a stage_template');
    RAISE NOTICE 'PASS 2 the seller''s direct write of a stage_template holds no grant (section 1 proves the floor on it)';
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.user'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.denied(format('SELECT org.save_profile(auth.uid(), %L, %L, %L)', 'user',
        current_setting('probe.user'), '{"headline": "Designer"}'), 'the person calling the door themselves');
    -- As the profile service calls it: service_role, for the person.
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.refused(format('SELECT org.save_profile(auth.uid(), %L, %L, %L)', 'user', current_setting('probe.user'),
        '{"story": "Pay me at GB82 WEST 1234 5698 7654 32"}'), 'bio', 'bank account numbers',
        'org.save_profile with an IBAN in the story');
    PERFORM pg_temp.refused(format('SELECT org.save_profile(auth.uid(), %L, %L, %L)', 'user', current_setting('probe.user'),
        '{"headline": "Designer, call +44 7700 900123"}'), 'headline', 'phone numbers', 'org.save_profile headline');
    PERFORM set_config('role', 'authenticated', true);
    RAISE NOTICE 'PASS 2 org.save_profile refuses an IBAN in the story (bio) and a phone in the headline';
END $$;
RESET ROLE;

SELECT set_config('request.jwt.claims',
    json_build_object('sub', current_setting('probe.listing_owner'), 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
DO $$
BEGIN
    PERFORM pg_temp.denied(format('SELECT org.update_enterprise(auth.uid(), %L, %L)', current_setting('probe.enterprise'),
        '{"website": "https://www.linkedin.com/company/probe-holdings"}'), 'the owner calling the enterprise door themselves');
    -- As the enterprise service calls it: service_role, for the owner (PRD-D23, #748).
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.refused(format('SELECT org.update_enterprise(auth.uid(), %L, %L)', current_setting('probe.enterprise'),
        '{"website": "https://wa.me/447700900123"}'), 'website', NULL, 'org.update_enterprise website on wa.me');
    PERFORM pg_temp.saves(format('SELECT org.update_enterprise(auth.uid(), %L, %L)', current_setting('probe.enterprise'),
        '{"website": "https://www.linkedin.com/company/probe-holdings"}'), 'an enterprise website on LinkedIn');
    PERFORM set_config('role', 'authenticated', true);
    RAISE NOTICE 'PASS 2 org.update_enterprise refuses a WhatsApp website and keeps a LinkedIn one; the owner cannot call it';
END $$;
RESET ROLE;
-- #endregion

-- #region 5. Structured links
DO $$
DECLARE
    v text;
    v_link text := current_setting('probe.link');
BEGIN
    FOREACH v IN ARRAY ARRAY['https://jane.design', 'https://www.linkedin.com/in/jane', 'https://instagram.com/jane',
                             'https://x.com/jane', 'https://www.facebook.com/jane', 'https://github.com/jane',
                             'https://www.tiktok.com/@jane', 'HTTPS://Jane.Design/Work'] LOOP
        PERFORM pg_temp.saves(format('UPDATE org.profile_links SET url = %L WHERE id = %L', v, v_link), 'link ' || v);
    END LOOP;
    FOREACH v IN ARRAY ARRAY['https://wa.me/447700900123', 'https://ig.me/m/jane', 'https://m.me/jane',
                             'https://www.messenger.com/t/jane', 'https://t.me/jane', 'https://discord.gg/abc',
                             'https://calendly.com/jane', 'https://cal.com/jane', 'https://www.fiverr.com/jane',
                             'https://www.upwork.com/freelancers/jane', 'https://paypal.me/jane',
                             'https://gumroad.com/l/kit', 'https://www.patreon.com/jane', 'mailto:jane@jane.design',
                             'tel:+447700900123', 'sms:+447700900123', 'http://jane.design',
                             'javascript:alert(1)', 'https://user@wa.me/44'] LOOP
        PERFORM pg_temp.refused(format('UPDATE org.profile_links SET url = %L WHERE id = %L', v, v_link), 'url', NULL,
                                'link ' || v);
    END LOOP;
    PERFORM pg_temp.refused(format('INSERT INTO org.profile_links (profile_type, profile_id, kind, url) VALUES (%L, %L, %L, %L)',
        'user', current_setting('probe.user'), 'whatsapp', 'https://wa.me/447700900123'), 'url', NULL, 'a new WhatsApp link');
    PERFORM pg_temp.refused(format('UPDATE org.enterprises SET website = %L WHERE id = %L', 'https://calendly.com/probe',
        current_setting('probe.enterprise')), 'website', NULL, 'an enterprise website on Calendly');
    RAISE NOTICE 'PASS 5 a portfolio and social profiles pass; payment, messaging, DM, booking and marketplace hosts and every non-https scheme are refused';
END $$;
-- #endregion

-- #region 6. A row stored before the rule is not frozen
DO $$
DECLARE
    v_listing text := current_setting('probe.listing');
BEGIN
    ALTER TABLE catalogue.listings DISABLE TRIGGER trg_listings_public_copy;
    UPDATE catalogue.listings SET description_text = 'Legacy: call +44 7700 900123' WHERE id = v_listing::uuid;
    ALTER TABLE catalogue.listings ENABLE TRIGGER trg_listings_public_copy;
    PERFORM pg_temp.saves(format('UPDATE catalogue.listings SET title = title || %L WHERE id = %L', ' (v2)', v_listing),
        'an edit beside a legacy column');
    PERFORM pg_temp.saves(format('UPDATE catalogue.listings SET description_text = description_text WHERE id = %L', v_listing),
        'rewriting a legacy column unchanged');
    PERFORM pg_temp.refused(format('UPDATE catalogue.listings SET description_text = %L WHERE id = %L',
        'Legacy: call +44 7700 900124', v_listing), 'description_text', 'phone numbers', 'changing a legacy column');
    RAISE NOTICE 'PASS 6 a legacy row saves edits that leave its column alone, and is refused once the column changes';
END $$;
-- #endregion

-- #region 7. The helpers are internal
DO $$
DECLARE
    v_bad text;
BEGIN
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_bad
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'security'
       AND p.proname IN ('fn_public_copy_category_words', 'fn_public_copy_text', 'fn_public_copy_links',
                         'fn_public_copy_categories', 'fn_assert_public_copy', 'fn_public_link_refusal',
                         'fn_public_name_refusal', 'tg_refuse_public_pii', 'tg_refuse_public_link',
                         'tg_refuse_public_name')
       AND (has_function_privilege('authenticated', p.oid, 'EXECUTE') OR has_function_privilege('anon', p.oid, 'EXECUTE'));
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'FAIL a public-copy helper is a client RPC: %', v_bad; END IF;
    IF (SELECT count(*) FROM pg_trigger t WHERE NOT t.tgisinternal
          AND t.tgfoid IN ('security.tg_refuse_public_pii()'::regprocedure, 'security.tg_refuse_public_link()'::regprocedure,
                           'security.tg_refuse_public_name()'::regprocedure)) <> 30 THEN
        RAISE EXCEPTION 'FAIL expected 30 public-copy triggers (PRD-D17, PRD-D18, PRD-D21, PRD-D24)';
    END IF;
    RAISE NOTICE 'PASS 7 the ten helpers are internal; twenty-three triggers carry the floor';
END $$;
-- #endregion

ROLLBACK;
