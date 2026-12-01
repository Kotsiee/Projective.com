-- =============================================================================
-- RLS POLICIES — reviews & marketplace schemas
-- Consolidated verbatim from the original numbered migrations (Category 2:
-- Security, RLS & Permissions). Source file noted before each statement group.
-- =============================================================================


-- --- from 0215_marketplace.sql ---

-- A team's draft is read by its active members, as its listing is (00002020 "Owners see their own
-- listings"), so a colleague can open a team service they did not create (Decision #500 (A)).
CREATE POLICY "Public can view published blueprints" ON marketplace.service_blueprints FOR
SELECT TO public USING (
        is_published = true
        OR freelancer_profile_id = auth.uid ()
        OR (
            owner_team_id IS NOT NULL
            AND org.is_active_team_member (owner_team_id)
        )
    );

-- The seller writes their own blueprint, in their own name, and a team-owned blueprint only as an
-- active member of that team — the same shape as `catalogue.listings` (00002020), so a listing and
-- the blueprint behind it cannot answer "who may edit this" differently. Split from a single
-- `FOR ALL` for two reasons: a team could be named by anyone (the old arm checked only the
-- freelancer), and `FOR ALL` included DELETE, a hard delete that cascaded into
-- `catalogue.listings`. Nothing is hard-deleted (root CLAUDE.md §5): a blueprint is withdrawn by
-- `is_published`. Ratings are guarded separately (`security.fn_guard_derived_columns`).
-- No INSERT policy since T&S SN4 (#621 (C)): a blueprint is created by catalogue.create_listing, the
-- catalogue service's definer, which checks the freelancer and the team itself. The UPDATE policy below
-- holds the two columns a client still writes (00002520).

-- A personal blueprint answers to its freelancer; a team's to whoever manages its listing (a
-- publish_listings holder, catalogue.fn_manages_listing, Decision #500 (A)), not to its creator. The
-- client's columns name no owner, so no update can hand a blueprint to somebody else.
CREATE POLICY "Freelancers update own blueprints" ON marketplace.service_blueprints FOR
UPDATE TO authenticated USING (
    CASE
        WHEN owner_team_id IS NULL THEN freelancer_profile_id = auth.uid ()
        ELSE EXISTS (
            SELECT 1 FROM catalogue.listings l
             WHERE l.service_blueprint_id = service_blueprints.id
               AND catalogue.fn_manages_listing (l.id)
        )
    END
)
WITH
    CHECK (
        CASE
            WHEN owner_team_id IS NULL THEN freelancer_profile_id = auth.uid ()
            ELSE EXISTS (
                SELECT 1 FROM catalogue.listings l
                 WHERE l.service_blueprint_id = service_blueprints.id
                   AND catalogue.fn_manages_listing (l.id)
            )
        END
    );


-- --- from 0216_reviews.sql ---

-- Every visible review is public: a withdrawn or operator-hidden one is kept but read by no client,
-- signed in or not (Decision #487). A blind review, waiting on an engagement for the other side's
-- (Decision #486 (A)), is read by its author alone, and by nobody else until it is revealed.
CREATE POLICY "Visible reviews are public" ON reviews.entity_reviews FOR
SELECT TO public USING (
    is_visible
    OR (
        reviewer_user_id = auth.uid ()
        AND withdrawn_at IS NULL
        AND hidden_at IS NULL
    )
);

-- NO CLIENT WRITE POLICY, and no client write privilege either (00002500 / 00002520): a review moves
-- a public rating (the definer trigger `reviews.recalculate_entity_rating` recomputes the target's
-- average on every write), so the only honest write path is one that proves the reviewer had an
-- ENGAGEMENT with what they are reviewing and is not its owner. That path is the doors in 00001670 —
-- submit_review, edit_review, withdraw_review, reply_to_review, edit_reply and hide_review — which
-- check the anchor (a completed project or a released seat on it, a completed sitting or cohort
-- membership, and, once CK1 records a delivery, the `finance.order_lines` row that bought a product).

-- The one-reminder ledger (00000019) is the reminder job's alone: RLS on with no policy, and no
-- client privilege (00002520).
ALTER TABLE reviews.review_reminders ENABLE ROW LEVEL SECURITY;

-- The Client Trust Score (Decision #486 (B)) is public once it is shown, from 3 reviews; below that a
-- reader sees no row. Its one writer is reviews.fn_recompute_client_trust.
ALTER TABLE reviews.client_trust_scores ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Shown trust scores are public" ON reviews.client_trust_scores FOR
SELECT TO public USING (review_count >= 3);

-- The Informed Consent log (#486 (C)): RLS on with no policy and no client privilege. Its writer is
-- reviews.acknowledge_client_trust; the proposal and hire doors read it as its owner.
ALTER TABLE reviews.client_trust_consents ENABLE ROW LEVEL SECURITY;


-- --- marketplace.promoted_placements: the paid-placement ledger ---
--
-- An ACTIVE placement is public on purpose: it is what the "AD" disclosure on a card is answerable
-- from, and a disclosure only the sponsor can read is not a disclosure. A sponsor additionally sees
-- their own history (scheduled, ended, cancelled).
--
-- There is deliberately NO client write policy. A placement is PAID for, so it is created by the
-- billing path that took the payment (a definer or the service role), never by a PostgREST insert —
-- a client-writable ledger is a free advert for anyone who can compose the request.
CREATE POLICY "Active placements are public" ON marketplace.promoted_placements FOR
SELECT TO anon, authenticated USING (
        cancelled_at IS NULL
        AND starts_at <= now ()
        AND ends_at > now ()
    );

CREATE POLICY "Sponsors see their own placements" ON marketplace.promoted_placements FOR
SELECT TO authenticated USING (sponsor_user_id = auth.uid ());


-- --- marketplace.quote_requests: a buyer asking a seller to price bespoke scope ---
--
-- Readable by its two parties and nobody else — a quote request carries a budget and a brief, which
-- is exactly what a competing buyer or seller should not be able to page through.
--
-- No client writes (Decision #458). Each move belongs to one party — the buyer raises and withdraws,
-- the host prices and declines — and a policy cannot tell which party is moving which status, so a
-- shared UPDATE let a buyer mark their own request `answered`. Every write is a door in 00001177
-- (`request_quote` pins the host to the blueprint's seller); `trg_quote_requests_parties` still pins
-- the parties and the blueprint against the doors themselves.
CREATE POLICY "Parties see their quote requests" ON marketplace.quote_requests FOR
SELECT TO authenticated USING (
        requester_user_id = auth.uid ()
        OR host_user_id = auth.uid ()
    );

-- --- marketplace.quote_offers: the host's priced answers ---
-- Readable by the request's two parties. No client writes: `send_quote_offer`, `withdraw_quote_offer`,
-- `accept_quote_offer` and `decline_quote_offer` (00001177) are the only way in.
CREATE POLICY "Parties see their quote offers" ON marketplace.quote_offers FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1
            FROM marketplace.quote_requests q
            WHERE
                q.id = quote_offers.quote_request_id
                AND (q.requester_user_id = auth.uid () OR q.host_user_id = auth.uid ())
        )
    );

-- --- marketplace.quote_events: the record either party can point to (Decision #522) ---
-- Readable by the request's two parties. No client writes: the doors in 00001177 and checkout append
-- it, and trg_quote_events_kept refuses every change.
CREATE POLICY "Parties see their quote events" ON marketplace.quote_events FOR
SELECT TO authenticated USING (
        EXISTS (
            SELECT 1
            FROM marketplace.quote_requests q
            WHERE
                q.id = quote_events.quote_request_id
                AND (q.requester_user_id = auth.uid () OR q.host_user_id = auth.uid ())
        )
    );
