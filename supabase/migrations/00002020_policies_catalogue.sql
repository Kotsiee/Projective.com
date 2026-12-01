-- =============================================================================================
-- 00002020_policies_catalogue.sql — RLS policies for the `catalogue` schema (Category 2).
--
-- The seller publication layer (00000023) shipped with tables and nothing else. It gets its security
-- layer with its first live reader — the discovery surfaces (`/explore`, `/view/[id]`, the landing
-- page), which read it as a signed-out visitor as often as a signed-in one.
--
-- THE MODEL, in one line: a PUBLISHED row is public, everything else is its owner's.
--
--   * READ   — `anon` and `authenticated` see what is published; the owner (and, for a team-owned
--              row, an active member of that team) additionally sees their own drafts, paused and
--              archived rows. A buyer never sees a seller's draft.
--   * WRITE  — a listing and its children by whoever manages it (catalogue.fn_manages_listing: its
--              owner, or a team listing's publish_listings holders, Decision #500 (A)), through
--              columns that name no owner, so a row can never be moved into somebody else's name;
--              a collection by its owner alone. There is deliberately no DELETE on the three subject tables: nothing on this
--              platform is hard-deleted (root CLAUDE.md §5) — a listing is archived by its status.
--              The one exception, a listing no buyer has engaged with, goes through the
--              `catalogue.delete_listing` definer (00001170, Decision #221), never a policy.
--   * CHILD ROWS (media, skills, tags, availability) are visible exactly when their listing is, by
--              delegating to the listing's own policy through an EXISTS — RLS applies inside the
--              subquery, so the rule is stated once rather than restated per child.
--
-- Team membership reuses `org.is_active_team_member`, the helper every other team-scoped policy on
-- the platform already keys on, so "who is in this team" has one answer here too.
-- =============================================================================================


-- #region listings

CREATE POLICY "Published listings are public" ON catalogue.listings FOR
SELECT TO anon, authenticated USING (status = 'published'::catalogue.listing_status);

CREATE POLICY "Owners see their own listings" ON catalogue.listings FOR
SELECT TO authenticated USING (
        owner_user_id = auth.uid ()
        OR (
            owner_team_id IS NOT NULL
            AND org.is_active_team_member (owner_team_id)
        )
    );

-- A team-owned listing may only be created by a member of that team, in their own name. It starts as a
-- draft: going live is catalogue.set_listing_status's alone (Decision #494), and the derived-column
-- guard (00001895) keeps `published_at` and `promoted` empty on the way in.
-- No INSERT policy since T&S SN4 (#621 (C)): catalogue.create_listing, the catalogue service's definer,
-- creates a draft in the seller's own name and checks the team itself.

-- A client updates one column, `updated_at` (00002520), which catalogue.apply_listing_media touches; it
-- does so for a listing it manages (catalogue.fn_manages_listing: the owner, or a team listing's
-- publish_listings holders, Decision #500 (A)). No client column names an owner, so no update can hand a
-- listing to somebody else.
CREATE POLICY "Sellers update their own listings" ON catalogue.listings FOR
UPDATE TO authenticated USING (catalogue.fn_manages_listing (id))
WITH
    CHECK (catalogue.fn_manages_listing (id));

-- #endregion


-- #region products

-- A product is public when a PUBLISHED listing offers it. The product row carries no status of its
-- own — publication is the listing's job (00000023) — so visibility is delegated to the listing
-- rather than restated as a second status that could disagree with it.
CREATE POLICY "Listed products are public" ON catalogue.products FOR
SELECT TO anon, authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.listings l
            WHERE
                l.product_id = products.id
                AND l.status = 'published'::catalogue.listing_status
        )
    );

CREATE POLICY "Owners see their own products" ON catalogue.products FOR
SELECT TO authenticated USING (
        owner_user_id = auth.uid ()
        OR (
            owner_team_id IS NOT NULL
            AND org.is_active_team_member (owner_team_id)
        )
    );

-- No INSERT or UPDATE policy since T&S SN4 (#621 (C)): a product's copy is written by the catalogue
-- service's definer doors alone, and no client role holds a write grant on it (00002520).

-- #endregion


-- #region articles

CREATE POLICY "Published articles are public" ON catalogue.articles FOR
SELECT TO anon, authenticated USING (status = 'published'::catalogue.listing_status);

CREATE POLICY "Authors see their own articles" ON catalogue.articles FOR
SELECT TO authenticated USING (
        owner_user_id = auth.uid ()
        OR (
            owner_team_id IS NOT NULL
            AND org.is_active_team_member (owner_team_id)
        )
    );

-- No INSERT or UPDATE policy since T&S SN4 (#621 (C) and its flag (a)): an article's body is public
-- copy, and no client role holds a write grant on it (00002520). No article door exists yet; the one
-- that lands screens the body first (Decision #494 (e) left a member article without a publish door).

-- #endregion


-- #region Listing children — media, skills, tags

CREATE POLICY "Listing media follows its listing" ON catalogue.listing_media FOR
SELECT TO anon, authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.listings l
            WHERE
                l.id = listing_media.listing_id
        )
    );

-- Whoever manages the listing writes its showcase (catalogue.fn_manages_listing, Decision #500 (A)). The
-- write check asks what apply_listing_media asks of every slot (Decision #494 (A) 4): each file is live,
-- of its kind and the writer's own, or the team's (catalogue.fn_listing_file_ok, 00001170).
CREATE POLICY "Owners manage their listing media" ON catalogue.listing_media FOR ALL TO authenticated USING (
    catalogue.fn_manages_listing (listing_media.listing_id)
)
WITH
    CHECK (
        catalogue.fn_manages_listing (listing_media.listing_id)
        AND EXISTS (
            SELECT 1
            FROM catalogue.listings l
            WHERE
                l.id = listing_media.listing_id
                AND catalogue.fn_listing_file_ok (listing_media.file_id, l.owner_team_id, listing_media.kind || '/')
                AND (
                    listing_media.rendition_file_id IS NULL
                    OR catalogue.fn_listing_file_ok (listing_media.rendition_file_id, l.owner_team_id, listing_media.kind || '/')
                )
                AND (
                    listing_media.poster_file_id IS NULL
                    OR catalogue.fn_listing_file_ok (listing_media.poster_file_id, l.owner_team_id, 'image/')
                )
        )
    );

CREATE POLICY "Listing skills follow their listing" ON catalogue.listing_skills FOR
SELECT TO anon, authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.listings l
            WHERE
                l.id = listing_skills.listing_id
        )
    );

-- Whoever manages the listing (catalogue.fn_manages_listing: its owner, or a team listing's
-- publish_listings holders, Decision #500 (A)).
CREATE POLICY "Owners manage their listing skills" ON catalogue.listing_skills FOR ALL TO authenticated USING (
    catalogue.fn_manages_listing (listing_skills.listing_id)
)
WITH
    CHECK (catalogue.fn_manages_listing (listing_skills.listing_id));

CREATE POLICY "Listing tags follow their listing" ON catalogue.listing_tags FOR
SELECT TO anon, authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.listings l
            WHERE
                l.id = listing_tags.listing_id
        )
    );

-- Whoever manages the listing (catalogue.fn_manages_listing: its owner, or a team listing's
-- publish_listings holders, Decision #500 (A)).
CREATE POLICY "Owners manage their listing tags" ON catalogue.listing_tags FOR ALL TO authenticated USING (
    catalogue.fn_manages_listing (listing_tags.listing_id)
)
WITH
    CHECK (catalogue.fn_manages_listing (listing_tags.listing_id));

-- #endregion


-- #region Collections
-- A seller's curated groupings. Private to their owner until a surface publishes them: there is no
-- status column to say a collection is public, and "readable by everyone" is not a default this
-- layer should pick on a surface's behalf.

CREATE POLICY "Owners manage their collections" ON catalogue.collections FOR ALL TO authenticated USING (owner_user_id = auth.uid ())
WITH
    CHECK (owner_user_id = auth.uid ());

CREATE POLICY "Owners manage their collection entries" ON catalogue.collection_listings FOR ALL TO authenticated USING (
    EXISTS (
        SELECT 1
        FROM catalogue.collections c
        WHERE
            c.id = collection_listings.collection_id
            AND c.owner_user_id = auth.uid ()
    )
)
WITH
    CHECK (
        EXISTS (
            SELECT 1
            FROM catalogue.collections c
            WHERE
                c.id = collection_listings.collection_id
                AND c.owner_user_id = auth.uid ()
        )
    );

-- #endregion

-- #region Product versions and entitlements (Decision #488)
-- Read-only to every client: a version is written by the publish definer
-- (catalogue.fn_freeze_product_version) and an entitlement by finance.place_wallet_order, so there is
-- no INSERT / UPDATE / DELETE policy on either and 00002520 grants no write.
--
-- An entitlement is its HOLDER's: the person who bought, or an active member of the team, business
-- or enterprise that bought. Deliberately not finance.fn_owner_visible, whose operator arm would let
-- an admin's session read — and the download route then stream — any buyer's purchase. The route
-- also checks that the acting context IS the holder (ASSET §6 gate 4), so a business member acting
-- personally does not download the business's purchase. The holder rule is one predicate,
-- catalogue.fn_is_entitlement_holder (00001170), which the registry-token doors ask too (Decision #656).
CREATE POLICY "Holders read their entitlements" ON catalogue.entitlements FOR
SELECT TO authenticated USING (catalogue.fn_is_entitlement_holder (holder_type, holder_id));

-- A registry token (MARKETPLACE SC9 phase 6, Decision #656) is read by whoever reads its purchase: the
-- EXISTS runs under the policy above, so the holder rule is stated once. Never its hash: 00002520
-- grants every column but `token_hash`. No write policy: catalogue.create_licence_token and
-- catalogue.revoke_licence_token write.
-- A sale-original check (MARKETPLACE SC9 phase 2, Decision #658) has no policy and no client grant
-- (00002520): the catalogue service writes it as the service role, and catalogue.fn_freeze_product_version
-- (a definer) reads it. The editor learns a verdict from the service's answer, never from the table.

CREATE POLICY "Holders read their purchase's tokens" ON catalogue.licence_tokens FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.entitlements e
            WHERE
                e.id = licence_tokens.entitlement_id
        )
    );

-- A version is readable by its product's seller (the creator, or an active member of the owning
-- team) and by whoever holds an entitlement to it — RLS applies inside the EXISTS, so the holder rule
-- is stated once, above. The manifest names no storage address, so neither learns where bytes live.
CREATE POLICY "Sellers read their product versions" ON catalogue.product_versions FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.products p
            WHERE
                p.id = product_versions.product_id
                AND (
                    p.owner_user_id = auth.uid ()
                    OR (
                        p.owner_team_id IS NOT NULL
                        AND org.is_active_team_member (p.owner_team_id)
                    )
                )
        )
    );

CREATE POLICY "Holders read the version they bought" ON catalogue.product_versions FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.entitlements e
            WHERE
                e.version_id = product_versions.id
        )
    );

-- A session plan version (MARKETPLACE SC12, Decision #638) is read by its listing's seller (the creator,
-- or an active member of the owning team), so the publish path can find what to copy. A buyer reads none
-- of it directly: projects.session_files and session_file_location answer for their seat. The manifest
-- names no storage address.
CREATE POLICY "Sellers read their session plan versions" ON catalogue.session_plan_versions FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1
            FROM catalogue.listings l
            WHERE
                l.service_blueprint_id = session_plan_versions.blueprint_id
                AND (
                    l.owner_user_id = auth.uid ()
                    OR (
                        l.owner_team_id IS NOT NULL
                        AND org.is_active_team_member (l.owner_team_id)
                    )
                )
        )
    );

-- A request to sell (MARKETPLACE SC7) is read by its parties: the maker who asked (or a member of the
-- selling team) and the client (the person, or an active member of the client business; deciding one
-- still needs manage_projects, which catalogue.decide_sale_request checks). Every write is a definer in
-- 00001170, so there is no write policy.
CREATE POLICY "Parties read their requests to sell" ON catalogue.sale_requests FOR
SELECT TO authenticated USING (
        requested_by = auth.uid ()
        OR client_user_id = auth.uid ()
        OR (
            seller_team_id IS NOT NULL
            AND org.is_active_team_member (seller_team_id)
        )
        OR (
            client_business_id IS NOT NULL
            AND org.is_active_business_member (client_business_id)
        )
    );

-- #endregion
