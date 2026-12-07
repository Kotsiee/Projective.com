-- =============================================================================================
-- 00001041_functions_org_directories.sql — the profile directories' reads and the logo resolver's
-- one write (Category 1: functions, Decision #694). Zod SSOT: packages/types/profile/directory.ts.
--
-- The Add education ⁄ Add a role ⁄ Add a certification dialogs search these as the owner types
-- (`GET /api/lookup/[kind]`, DirectoryBackendService). Every read is a plain ranked substring match:
-- the whole name first, then a name that starts with the term, then a later word that does, then the
-- term anywhere inside — shorter names first within a rank, so "Bolton" offers "University of Bolton"
-- before a longer name that merely contains it. A university is also found by its domain's first label
-- ("mit" → mit.edu, "ucl" → ucl.ac.uk), because an institution is often called by its acronym.
--
-- The tables are public reference data (00002010), so the reads run as the caller (INVOKER) — except
-- org.lookup_organizations, which also offers public Projective businesses, a table no client role
-- reads directly (00002520), and is therefore a definer that returns only public, active ones.
-- =============================================================================================

-- #region Matching helpers

-- A text that is a uuid, as one; anything else (a forged or malformed id in a save) as NULL, so a
-- save drops the match instead of failing on the cast.
CREATE OR REPLACE FUNCTION org.fn_uuid_or_null(p_text text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_text::uuid
    END;
$$;

-- A search term as the body of a LIKE pattern: lower-cased, trimmed, and its wildcards escaped, so a
-- typed "%" or "_" is matched as itself (LIKE's default escape is the backslash).
CREATE OR REPLACE FUNCTION org.fn_directory_like(p_q text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT replace(replace(replace(lower(btrim(COALESCE(p_q, ''))), '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- How well a name answers a term: 0 the whole name, 1 its start, 2 the start of a later word, 3
-- anywhere inside, 4 not at all. `p_term` is the plain lowered term, `p_like` its fn_directory_like.
CREATE OR REPLACE FUNCTION org.fn_directory_rank(p_name text, p_term text, p_like text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT CASE
        WHEN p_term = '' THEN 1
        WHEN lower(p_name) = p_term THEN 0
        WHEN lower(p_name) LIKE p_like || '%' THEN 1
        WHEN lower(p_name) LIKE '% ' || p_like || '%'
          OR lower(p_name) LIKE '%-' || p_like || '%'
          OR lower(p_name) LIKE '%(' || p_like || '%'
          OR lower(p_name) LIKE '%/' || p_like || '%' THEN 2
        WHEN lower(p_name) LIKE '%' || p_like || '%' THEN 3
        ELSE 4
    END;
$$;

-- A requested row count held to 1–20, eight when unstated.
CREATE OR REPLACE FUNCTION org.fn_directory_limit(p_limit integer)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
    SELECT LEAST(GREATEST(COALESCE(p_limit, 8), 1), 20);
$$;
-- #endregion

-- #region The lookups

-- Universities: by name, or by a domain's first label ("mit") or a whole domain ("bolton.ac.uk").
-- Two characters at least — one letter matches half the world's institutions.
CREATE OR REPLACE FUNCTION org.lookup_universities(p_q text, p_limit integer DEFAULT 8)
RETURNS TABLE (
    id uuid,
    name text,
    country text,
    alpha_two_code text,
    domain text,
    logo_path text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH q AS (
        SELECT lower(btrim(COALESCE(p_q, ''))) AS term, org.fn_directory_like (p_q) AS pat
    ),
    hits AS (
        SELECT
            u.id, u.name, u.country, u.alpha_two_code, u.domains[1] AS domain, u.logo_path,
            -- A domain or its first label typed whole is as good as the name typed whole: "mit" means
            -- mit.edu before "MIT World Peace University".
            CASE
                WHEN q.term = ANY (u.domains)
                  OR EXISTS (SELECT 1 FROM unnest(u.domains) d WHERE split_part(d, '.', 1) = q.term)
                THEN 0
                ELSE org.fn_directory_rank (u.name, q.term, q.pat)
            END AS rank
        FROM org.directory_universities u, q
        WHERE char_length(q.term) >= 2
          AND (
              lower(u.name) LIKE '%' || q.pat || '%'
              OR q.term = ANY (u.domains)
              OR EXISTS (SELECT 1 FROM unnest(u.domains) d WHERE split_part(d, '.', 1) = q.term)
          )
    )
    SELECT h.id, h.name, h.country, h.alpha_two_code, h.domain, h.logo_path
    FROM hits h
    ORDER BY h.rank, char_length(h.name), h.name
    LIMIT org.fn_directory_limit (p_limit);
$$;

-- Employers and clients: the directory's, and public, active Projective businesses (`source`
-- 'business', with the business's own logo and handle). A definer only so it can read
-- org.business_profiles; it returns nothing a guest could not already read on that business's page.
-- plpgsql, not sql, because files.fn_public_media_ref is created later in the chain (00001160) and a
-- plpgsql body is resolved when it runs, not when it is created.
CREATE OR REPLACE FUNCTION org.lookup_organizations(p_q text, p_limit integer DEFAULT 8)
RETURNS TABLE (
    source text,
    id uuid,
    name text,
    domain text,
    industry text,
    logo_path text,
    logo jsonb,
    slug text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    RETURN QUERY
    WITH q AS (
        SELECT lower(btrim(COALESCE(p_q, ''))) AS term, org.fn_directory_like (p_q) AS pat
    ),
    hits AS (
        SELECT
            'directory'::text AS source, o.id, o.name, o.domain, o.industry, o.logo_path,
            NULL::jsonb AS logo, NULL::text AS slug,
            org.fn_directory_rank (o.name, q.term, q.pat) AS rank
        FROM org.directory_organizations o, q
        WHERE char_length(q.term) >= 1
          AND (lower(o.name) LIKE '%' || q.pat || '%' OR o.domain = q.term)
        UNION ALL
        SELECT
            'business'::text, b.id, b.name, NULL::text, NULL::text, NULL::text,
            files.fn_public_media_ref (b.logo_file_id), b.slug,
            org.fn_directory_rank (b.name, q.term, q.pat)
        FROM org.business_profiles b, q
        WHERE char_length(q.term) >= 2
          AND b.status = 'active' AND b.visibility = 'public'
          AND lower(b.name) LIKE '%' || q.pat || '%'
    )
    SELECT h.source, h.id, h.name, h.domain, h.industry, h.logo_path, h.logo, h.slug
    FROM hits h
    ORDER BY h.rank, char_length(h.name), h.name, h.source
    LIMIT org.fn_directory_limit (p_limit);
END;
$$;

-- Certificate issuers. An empty term lists them alphabetically (the list is short, and the dialog
-- offers it on focus); a typed one ranks the matches.
CREATE OR REPLACE FUNCTION org.lookup_cert_issuers(p_q text, p_limit integer DEFAULT 8)
RETURNS TABLE (
    id uuid,
    name text,
    domain text,
    category text,
    logo_path text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH q AS (
        SELECT lower(btrim(COALESCE(p_q, ''))) AS term, org.fn_directory_like (p_q) AS pat
    )
    SELECT i.id, i.name, i.domain, i.category, i.logo_path
    FROM org.directory_cert_issuers i, q
    WHERE q.term = ''
       OR lower(i.name) LIKE '%' || q.pat || '%'
       OR i.domain = q.term
       OR split_part(i.domain, '.', 1) = q.term
    ORDER BY org.fn_directory_rank (i.name, q.term, q.pat),
        CASE WHEN q.term = '' THEN 0 ELSE char_length(i.name) END, i.name
    LIMIT org.fn_directory_limit (p_limit);
$$;

-- Certifications. With an issuer: that issuer's, all of them for an empty term. Without one: across
-- every issuer, two characters at least, each carrying its issuer so the pick can fill both fields.
CREATE OR REPLACE FUNCTION org.lookup_certifications(
    p_q text,
    p_issuer_id uuid DEFAULT NULL,
    p_limit integer DEFAULT 8
)
RETURNS TABLE (
    id uuid,
    name text,
    issuer_id uuid,
    issuer_name text,
    issuer_domain text,
    logo_path text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH q AS (
        SELECT lower(btrim(COALESCE(p_q, ''))) AS term, org.fn_directory_like (p_q) AS pat
    )
    SELECT k.id, k.name, i.id, i.name, i.domain, i.logo_path
    FROM org.certification_catalog k
    JOIN org.directory_cert_issuers i ON i.id = k.issuer_id, q
    WHERE (p_issuer_id IS NULL OR k.issuer_id = p_issuer_id)
      AND (
          (p_issuer_id IS NOT NULL AND q.term = '')
          OR (char_length(q.term) >= CASE WHEN p_issuer_id IS NULL THEN 2 ELSE 1 END
              AND lower(k.name) LIKE '%' || q.pat || '%')
      )
    ORDER BY org.fn_directory_rank (k.name, q.term, q.pat),
        CASE WHEN q.term = '' THEN 0 ELSE char_length(k.name) END, k.name
    LIMIT org.fn_directory_limit (p_limit);
$$;

-- Qualification ⁄ field-of-study ⁄ role-title suggestions, by label or any alias. An empty term
-- offers the most common (`sort_rank`) for the dialog to show on focus.
CREATE OR REPLACE FUNCTION org.lookup_directory_terms(p_kind text, p_q text, p_limit integer DEFAULT 8)
RETURNS TABLE (
    id uuid,
    label text
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    WITH q AS (
        SELECT lower(btrim(COALESCE(p_q, ''))) AS term, org.fn_directory_like (p_q) AS pat
    ),
    hits AS (
        SELECT
            t.id, t.label, t.sort_rank,
            LEAST(
                org.fn_directory_rank (t.label, q.term, q.pat),
                COALESCE((SELECT min(org.fn_directory_rank (a, q.term, q.pat)) FROM unnest(t.aliases) a), 4)
            ) AS rank
        FROM org.directory_terms t, q
        WHERE t.kind = p_kind
          AND (
              q.term = ''
              OR lower(t.label) LIKE '%' || q.pat || '%'
              OR EXISTS (SELECT 1 FROM unnest(t.aliases) a WHERE lower(a) LIKE '%' || q.pat || '%')
          )
    )
    SELECT h.id, h.label
    FROM hits h
    ORDER BY h.rank, h.sort_rank, char_length(h.label), h.label
    LIMIT org.fn_directory_limit (p_limit);
$$;
-- #endregion

-- #region Logos (directory-logo.ts)

-- What the logo resolver needs for a domain: the directory row's website, and the re-hosted logo or
-- when one was last looked for. One row (a resolved logo first); none when no directory names the
-- domain, which the route answers 404 — the resolver never fetches a site the directory does not list.
CREATE OR REPLACE FUNCTION org.directory_logo_source(p_domain text)
RETURNS TABLE (
    web_page text,
    logo_path text,
    logo_checked_at timestamptz
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
    SELECT s.web_page, s.logo_path, s.logo_checked_at
    FROM (
        SELECT u.web_page, u.logo_path, u.logo_checked_at, 1 AS pref
        FROM org.directory_universities u
        WHERE u.domains @> ARRAY[lower(btrim(p_domain))] AND u.domains[1] = lower(btrim(p_domain))
        UNION ALL
        SELECT o.web_page, o.logo_path, o.logo_checked_at, 2
        FROM org.directory_organizations o WHERE o.domain = lower(btrim(p_domain))
        UNION ALL
        SELECT i.web_page, i.logo_path, i.logo_checked_at, 3
        FROM org.directory_cert_issuers i WHERE i.domain = lower(btrim(p_domain))
    ) s
    ORDER BY (s.logo_path IS NULL), s.pref
    LIMIT 1;
$$;

-- The resolver's one write: every directory row whose primary domain is `p_domain` takes the
-- re-hosted path (NULL = looked, none usable) and the time it was looked for. Service role only.
CREATE OR REPLACE FUNCTION org.set_directory_logo(p_domain text, p_path text)
RETURNS void
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
    UPDATE org.directory_universities u SET logo_path = p_path, logo_checked_at = now()
    WHERE u.domains @> ARRAY[lower(btrim(p_domain))] AND u.domains[1] = lower(btrim(p_domain));
    UPDATE org.directory_organizations o SET logo_path = p_path, logo_checked_at = now()
    WHERE o.domain = lower(btrim(p_domain));
    UPDATE org.directory_cert_issuers i SET logo_path = p_path, logo_checked_at = now()
    WHERE i.domain = lower(btrim(p_domain));
$$;
-- #endregion
