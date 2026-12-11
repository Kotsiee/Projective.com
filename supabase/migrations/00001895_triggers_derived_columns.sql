-- =============================================================================================
-- 00001895_triggers_derived_columns.sql — derived- and immutable-column guards (Category 1).
--
-- Attaches `security.fn_guard_derived_columns` (00001001) to every publication table whose OWNER can
-- update their own row through the API while the row also carries numbers the platform computes:
-- ratings recomputed from reviews, and the catalogue console's view and order counters. The owner's
-- policy is right to let them edit a title or a price; it was never meant to let them edit what
-- buyers said about them.
--
-- Scope: the three tables whose schemas became reachable through PostgREST with the live discovery
-- reads (`marketplace`, `catalogue`), and the two `org` profile owners a client once wrote
-- directly (`org.teams`, `org.enterprises`; both are definer-only now) — see the `org` region
-- below for the audit that cleared them. The `org` membership regions keep two other derived facts in
-- step: a member's `role` and the vault projection (finance.vault_permissions).
-- =============================================================================================

-- `is_published` follows the listing, and only catalogue.set_listing_status moves it (Decision #494).
DROP TRIGGER IF EXISTS trg_service_blueprints_derived ON marketplace.service_blueprints;
CREATE TRIGGER trg_service_blueprints_derived
    BEFORE INSERT OR UPDATE ON marketplace.service_blueprints
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns('rating_average', 'rating_count', 'is_published');

DROP TRIGGER IF EXISTS trg_products_derived ON catalogue.products;
CREATE TRIGGER trg_products_derived
    BEFORE INSERT OR UPDATE ON catalogue.products
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns('rating_average', 'rating_count');

-- The free revision rounds a stage has consumed (Decision #167). The owner may edit their stage, never
-- this count: only projects.review_submission (definer, under a row lock) moves it. Nor its clock
-- (PM-WP4a): `started_at` is stamped once by projects.fn_stamp_stage_started, and a Fair Exit's floor
-- reads it, so a client who could rewrite it could lower what the work has earned. Nor when it opened
-- (PM-D7b, #608): `opened_at` is stamped by the opening doors only, so a client cannot open a waiting
-- stage by writing it, around projects.open_stage's `hire` check.
DROP TRIGGER IF EXISTS trg_project_stages_derived ON projects.project_stages;
CREATE TRIGGER trg_project_stages_derived
    BEFORE INSERT OR UPDATE ON projects.project_stages
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns('revisions_used', 'started_at', 'opened_at');

-- A delegate's ticket-management grant (Decision #294). No client role writes the row (ST5); of the
-- definer doors, only projects.set_ticket_manager (review authority + `hire`, audited) and
-- projects.set_member_role (which clears it off an admin/manager seat) move this flag.
DROP TRIGGER IF EXISTS trg_project_participants_derived ON projects.project_participants;
CREATE TRIGGER trg_project_participants_derived
    BEFORE INSERT OR UPDATE ON projects.project_participants
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns('can_manage_tickets');

-- The protected phase (Decision #147) ends only at settlement. `handover_unlocked_at` is stamped by
-- projects.tg_project_handover_on_complete under set_project_status / approve_stage, and `status`
-- moves only through those definers and the definer sweeps, which run the settlement checks. The
-- reviewers' UPDATE policy (00002011) still edits the brief; it can no longer lift every mask.
-- `client_user_id` (Decision #427) is who pays and reviews a seller-owned service: only
-- marketplace.instantiate_service_blueprint writes it, so neither party can re-point the other side.
-- A linked project's provenance (Decision #678) is set at birth by projects.create_project alone, after
-- its review check; a client could otherwise point a project at a pipeline they have no part in.
DROP TRIGGER IF EXISTS trg_projects_derived ON projects.projects;
CREATE TRIGGER trg_projects_derived
    BEFORE INSERT OR UPDATE ON projects.projects
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns(
        'handover_unlocked_at', 'client_user_id', 'source_project_id', 'source_ticket_id'
    );

-- A ticket's file count is its link rows' (Decision #679): projects.fn_ticket_attachment_count recounts
-- it, and no client statement writes it, so a card cannot claim files a ticket does not hold.
DROP TRIGGER IF EXISTS trg_tickets_derived ON projects.tickets;
CREATE TRIGGER trg_tickets_derived
    BEFORE INSERT OR UPDATE ON projects.tickets
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns('attachment_count');

-- A carried file's two marks (Decision #679) open it to the linked project's team, so only
-- projects.create_project writes them, after its own checks. A client's reference file starts unmarked.
DROP TRIGGER IF EXISTS trg_project_attachments_derived ON projects.project_attachments;
CREATE TRIGGER trg_project_attachments_derived
    BEFORE INSERT OR UPDATE ON projects.project_attachments
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns('carried_from_ticket_id', 'carried_by');

DROP TRIGGER IF EXISTS trg_projects_immutable ON projects.projects;
CREATE TRIGGER trg_projects_immutable
    BEFORE UPDATE ON projects.projects
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_immutable_columns('status');

-- A quote request is between a buyer and the seller of one blueprint. Either may move its status;
-- neither may re-address it or point it at another listing (`security.fn_guard_immutable_columns`).
DROP TRIGGER IF EXISTS trg_quote_requests_parties ON marketplace.quote_requests;
CREATE TRIGGER trg_quote_requests_parties
    BEFORE UPDATE ON marketplace.quote_requests
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_immutable_columns(
        'requester_user_id', 'host_user_id', 'blueprint_id'
    );

-- The quote record (Decision #522): an offer's terms_hash is derived from the row on insert; its terms
-- never change after (only its lifecycle columns move); an event is never changed; and none of the three
-- is ever deleted except by the cascade of an erased account (marketplace.fn_quote_record_kept).
DROP TRIGGER IF EXISTS trg_quote_offers_stamp ON marketplace.quote_offers;
CREATE TRIGGER trg_quote_offers_stamp
    BEFORE INSERT ON marketplace.quote_offers
    FOR EACH ROW EXECUTE FUNCTION marketplace.fn_quote_offers_stamp();

DROP TRIGGER IF EXISTS trg_quote_offers_kept ON marketplace.quote_offers;
CREATE TRIGGER trg_quote_offers_kept
    BEFORE UPDATE OR DELETE ON marketplace.quote_offers
    FOR EACH ROW EXECUTE FUNCTION marketplace.fn_quote_record_kept();

DROP TRIGGER IF EXISTS trg_quote_requests_kept ON marketplace.quote_requests;
CREATE TRIGGER trg_quote_requests_kept
    BEFORE DELETE ON marketplace.quote_requests
    FOR EACH ROW EXECUTE FUNCTION marketplace.fn_quote_record_kept();

DROP TRIGGER IF EXISTS trg_quote_events_kept ON marketplace.quote_events;
CREATE TRIGGER trg_quote_events_kept
    BEFORE UPDATE OR DELETE ON marketplace.quote_events
    FOR EACH ROW EXECUTE FUNCTION marketplace.fn_quote_record_kept();

-- #region catalogue — only the doors publish (Decision #494)
-- A listing's lifecycle is the publish door's: `status` and `published_at` move only inside
-- catalogue.set_listing_status (a definer, which runs the gate, freezes a product and tells followers)
-- and the account-lifecycle definers; an INSERT starts as a draft (the policy, 00002020). `promoted`
-- is marketplace.promote_listing's, past its plan check. A member article has no publish door yet, so
-- no client publishes one. Then the published listing's own locks (catalogue.trg_published_locks,
-- catalogue.trg_listing_keeps_cover, 00001170), so a direct write meets what the editor refuses.
-- The takedown hold is the operator doors' alone (ops.take_down_listing, ops.lift_listing_takedown;
-- Decision #496 (B)), so no seller lifts it with a direct write.
DROP TRIGGER IF EXISTS trg_listings_derived ON catalogue.listings;
CREATE TRIGGER trg_listings_derived
    BEFORE INSERT OR UPDATE ON catalogue.listings
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns(
        'rating_average', 'rating_count', 'view_count', 'order_count', 'published_at', 'promoted',
        'takedown_at', 'takedown_by', 'takedown_reason', 'takedown_report_id'
    );

DROP TRIGGER IF EXISTS trg_listings_immutable ON catalogue.listings;
CREATE TRIGGER trg_listings_immutable
    BEFORE UPDATE ON catalogue.listings
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_immutable_columns('status');

DROP TRIGGER IF EXISTS trg_articles_derived ON catalogue.articles;
CREATE TRIGGER trg_articles_derived
    BEFORE INSERT OR UPDATE ON catalogue.articles
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns('published_at');

DROP TRIGGER IF EXISTS trg_articles_immutable ON catalogue.articles;
CREATE TRIGGER trg_articles_immutable
    BEFORE UPDATE ON catalogue.articles
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_immutable_columns('status');

DROP TRIGGER IF EXISTS trg_listings_published_locks ON catalogue.listings;
CREATE TRIGGER trg_listings_published_locks
    BEFORE UPDATE ON catalogue.listings
    FOR EACH ROW EXECUTE FUNCTION catalogue.trg_published_locks();

DROP TRIGGER IF EXISTS trg_products_published_locks ON catalogue.products;
CREATE TRIGGER trg_products_published_locks
    BEFORE UPDATE ON catalogue.products
    FOR EACH ROW EXECUTE FUNCTION catalogue.trg_published_locks();

DROP TRIGGER IF EXISTS trg_service_blueprints_published_locks ON marketplace.service_blueprints;
CREATE TRIGGER trg_service_blueprints_published_locks
    BEFORE UPDATE ON marketplace.service_blueprints
    FOR EACH ROW EXECUTE FUNCTION catalogue.trg_published_locks();

DROP TRIGGER IF EXISTS listing_media_keeps_cover ON catalogue.listing_media;
CREATE CONSTRAINT TRIGGER listing_media_keeps_cover
    AFTER DELETE OR UPDATE ON catalogue.listing_media
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION catalogue.trg_listing_keeps_cover();
-- #endregion

-- #region org — the profile owners a client can still write
-- `org.users_public`, `org.freelancer_profiles`, `org.business_profiles` and (since 2026-09-28)
-- `org.teams` carry no client write policy at all, so nothing reaches them but a definer — a team is
-- renamed through org.update_workspace, which checks `edit_profile`. Since 2026-10-06 the same holds
-- for `org.enterprises`: its bare UPDATE policy is gone and org.update_enterprise (00001020 §5c)
-- is the one write door. The guards below stay as defence in depth: a future policy that re-opens
-- either table must not re-open these columns with it — an enterprise must never be set to a
-- rating, handed to an admin, marked verified, given somebody else's `@handle`, or have its picture
-- pointed at a file from another person's library.
--
-- Audit (2026-09-23) of every writer of the guarded columns — each is SECURITY DEFINER, so inside it
-- `current_user` is the function's owner and the guards let it through:
--   rating_average / rating_count      reviews.recalculate_entity_rating            (00001005)
--   *_project_count                    projects.update_entity_project_counts         (00001100)
--   current_workload_intensity         none on org.teams (Decision #233 (a)); a team's load is
--                                      re-summed into its search row instead (#235)
--   owner · treasury · tier            org.create_workspace, org.transfer_workspace_ownership (00001020)
--   avatar · banner · logo             org.set_profile_avatar — checks the file's owner (00001040)
--   enterprise owner · status ·
--   verification · handle              public.create_enterprise (service role)     (00001010)
-- No INVOKER trigger writes any of them on a client's behalf, so the guards refuse only the client.
-- `service_count` / `product_count` have no writer yet; the guard holds them at what the platform set.

DROP TRIGGER IF EXISTS trg_teams_derived ON org.teams;
CREATE TRIGGER trg_teams_derived
    BEFORE INSERT OR UPDATE ON org.teams
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_derived_columns(
        'rating_average', 'rating_count', 'active_project_count', 'total_project_count',
        'service_count', 'product_count', 'current_workload_intensity'
    );

DROP TRIGGER IF EXISTS trg_teams_immutable ON org.teams;
CREATE TRIGGER trg_teams_immutable
    BEFORE UPDATE ON org.teams
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_immutable_columns(
        'owner_user_id', 'treasury_wallet_id', 'subscription_tier', 'slug',
        'avatar_file_id', 'banner_file_id'
    );

DROP TRIGGER IF EXISTS trg_enterprises_immutable ON org.enterprises;
CREATE TRIGGER trg_enterprises_immutable
    BEFORE UPDATE ON org.enterprises
    FOR EACH ROW EXECUTE FUNCTION security.fn_guard_immutable_columns(
        'owner_user_id', 'status', 'verification_level', 'handle', 'logo_file_id'
    );
-- #endregion

-- #region org — membership integrity
-- A member's `role` is derived from the role row they hold, and the entity's single owner always holds
-- the owner seat (org.fn_member_role_sync, 00001020). Every writer — the workspace RPCs, the seed —
-- passes through it, so the rank every SQL predicate reads cannot disagree with the role held.
DROP TRIGGER IF EXISTS trg_team_members_role_sync ON org.team_members;
CREATE TRIGGER trg_team_members_role_sync
    BEFORE INSERT OR UPDATE ON org.team_members
    FOR EACH ROW EXECUTE FUNCTION org.fn_member_role_sync();

DROP TRIGGER IF EXISTS trg_business_members_role_sync ON org.business_members;
CREATE TRIGGER trg_business_members_role_sync
    BEFORE INSERT OR UPDATE ON org.business_members
    FOR EACH ROW EXECUTE FUNCTION org.fn_member_role_sync();
-- #endregion

-- #region search — a team's live W_i follows its membership (Decision #235)
-- A team's search row carries its active members' live W_i (search.fn_refresh_team_workload,
-- 00001400). Ticket moves re-sum it from projects.fn_sync_workload_intensity; this re-sums it when a
-- member joins, leaves or is moved, since their tickets then enter or leave the team's figure.
DROP TRIGGER IF EXISTS trg_team_members_search_workload ON org.team_members;
CREATE TRIGGER trg_team_members_search_workload
    AFTER INSERT OR DELETE OR UPDATE OF team_id, user_id, status ON org.team_members
    FOR EACH ROW EXECUTE FUNCTION search.fn_team_members_workload_touch();
-- #endregion

-- #region org — the vault projection's backstop (Decision #226 (e))
-- finance.vault_permissions is derived from who holds what (org.fn_sync_vault_permissions, 00001020).
-- The workspace RPCs sync it explicitly; these re-project it on every other write to a member's role,
-- status or overrides, to a role's capabilities, or to the entity's owner (FINANCE_AUDIT V2). AFTER, so
-- the member row (and its `role`, set by the BEFORE trigger above) is what the projection reads.
DROP TRIGGER IF EXISTS trg_team_members_sync_vault ON org.team_members;
CREATE TRIGGER trg_team_members_sync_vault
    AFTER INSERT OR UPDATE OF role_id, status, granted_capabilities, revoked_capabilities ON org.team_members
    FOR EACH ROW EXECUTE FUNCTION org.fn_trg_sync_vault_member();

DROP TRIGGER IF EXISTS trg_business_members_sync_vault ON org.business_members;
CREATE TRIGGER trg_business_members_sync_vault
    AFTER INSERT OR UPDATE OF role_id, status, granted_capabilities, revoked_capabilities ON org.business_members
    FOR EACH ROW EXECUTE FUNCTION org.fn_trg_sync_vault_member();

DROP TRIGGER IF EXISTS trg_team_roles_sync_vault ON org.team_roles;
CREATE TRIGGER trg_team_roles_sync_vault
    AFTER UPDATE OF capabilities, base_preset ON org.team_roles
    FOR EACH ROW EXECUTE FUNCTION org.fn_trg_sync_vault_role();

DROP TRIGGER IF EXISTS trg_business_roles_sync_vault ON org.business_roles;
CREATE TRIGGER trg_business_roles_sync_vault
    AFTER UPDATE OF capabilities, base_preset ON org.business_roles
    FOR EACH ROW EXECUTE FUNCTION org.fn_trg_sync_vault_role();

DROP TRIGGER IF EXISTS trg_teams_sync_vault_owner ON org.teams;
CREATE TRIGGER trg_teams_sync_vault_owner
    AFTER UPDATE OF owner_user_id ON org.teams
    FOR EACH ROW EXECUTE FUNCTION org.fn_trg_sync_vault_owner();

DROP TRIGGER IF EXISTS trg_business_profiles_sync_vault_owner ON org.business_profiles;
CREATE TRIGGER trg_business_profiles_sync_vault_owner
    AFTER UPDATE OF owner_user_id ON org.business_profiles
    FOR EACH ROW EXECUTE FUNCTION org.fn_trg_sync_vault_owner();
-- #endregion

-- #region public copy — refused, never masked (T&S P2a; Decision #147 §1.B, #622 (A), #634)
-- Every column a stranger can read, on every write, as the table's own floor: clients write some of
-- these tables directly, and the doors that write the rest run as their owner, so only a trigger
-- holds every path. Free text is refused when it carries any contact or payment category
-- (security.tg_refuse_public_pii, 00001001); a structured link by the link rule
-- (security.tg_refuse_public_link). A refusal is 22023 naming the column; the write services answer
-- it as a 422 on that field.
CREATE TRIGGER trg_listings_public_copy
    BEFORE INSERT OR UPDATE OF title, description, description_text, seo_title, seo_description, delivery_label
    ON catalogue.listings
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'description', 'description_text', 'seo_title', 'seo_description', 'delivery_label');

CREATE TRIGGER trg_products_public_copy
    BEFORE INSERT OR UPDATE OF title, description, description_text, specs, compatibility, file_manifest
    ON catalogue.products
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'description', 'description_text', 'specs', 'compatibility', 'file_manifest');

-- An article is public copy like a listing (#622 (A)).
CREATE TRIGGER trg_articles_public_copy
    BEFORE INSERT OR UPDATE OF title, topic, summary, body, body_text
    ON catalogue.articles
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'topic', 'summary', 'body', 'body_text');

-- A service's copy, every string of its stages, roles, sessions and intake questions included.
CREATE TRIGGER trg_service_blueprints_public_copy
    BEFORE INSERT OR UPDATE OF title, description, description_text, deliverables, stage_template, team_roles, session_plan, intake_fields
    ON marketplace.service_blueprints
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'description', 'description_text', 'deliverables', 'stage_template', 'team_roles', 'session_plan', 'intake_fields');

-- A brief, drafts and private ones included: an invitee reads it before any engagement.
CREATE TRIGGER trg_projects_public_copy
    BEFORE INSERT OR UPDATE OF title, description, description_text, screening_questions
    ON projects.projects
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'description', 'description_text', 'screening_questions');

-- A brief's stages (PRD-D21): their names, briefs, milestone lines, default checklists and skills, a
-- staffing role's title and instructions, an open seat's description of need and a budget rule's notes
-- are read where the brief is (an invitee before any engagement; anyone, on a public project: the
-- stage, role, seat and rule read policies, 00002011), so they are the brief's copy and refused like
-- it. A service's stages come from its floored template; what a priced quote adds is masked on its way
-- in (marketplace.fn_write_blueprint_stages), so the floor never stops a paid order.
CREATE TRIGGER trg_project_stages_public_copy
    BEFORE INSERT OR UPDATE OF name, description, description_text, milestone, default_tasks, skills
    ON projects.project_stages
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('name', 'description', 'description_text', 'milestone', 'default_tasks', 'skills');

CREATE TRIGGER trg_stage_staffing_roles_public_copy
    BEFORE INSERT OR UPDATE OF role_title, additional_instructions, skills
    ON projects.stage_staffing_roles
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('role_title', 'additional_instructions', 'skills');

CREATE TRIGGER trg_stage_open_seats_public_copy
    BEFORE INSERT OR UPDATE OF description_of_need
    ON projects.stage_open_seats
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('description_of_need');

CREATE TRIGGER trg_stage_budget_rules_public_copy
    BEFORE INSERT OR UPDATE OF notes
    ON projects.stage_budget_rules
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('notes');

-- A cohort's name and its curriculum, which its public offer shows (projects.get_cohort_offer).
CREATE TRIGGER trg_cohorts_public_copy
    BEFORE INSERT OR UPDATE OF name
    ON projects.cohorts
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('name');

CREATE TRIGGER trg_curriculum_modules_public_copy
    BEFORE INSERT OR UPDATE OF title, summary
    ON projects.curriculum_modules
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'summary');

CREATE TRIGGER trg_curriculum_lessons_public_copy
    BEFORE INSERT OR UPDATE OF title, summary
    ON projects.curriculum_lessons
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'summary');

-- A review and the reply to it are read by anyone once revealed (MARKETPLACE RV1's doors, #487).
CREATE TRIGGER trg_entity_reviews_public_copy
    BEFORE INSERT OR UPDATE OF title, comment, reply_comment
    ON reviews.entity_reviews
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'comment', 'reply_comment');

-- The public profile: org.save_profile is its one writer, and this holds it and any door after it.
CREATE TRIGGER trg_users_public_public_copy
    BEFORE INSERT OR UPDATE OF headline, bio
    ON org.users_public
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('headline', 'bio');

-- A person's own name, shown on every card, message and invitation (PRD-D24, Decision #748): each
-- half alone and the two side by side (security.tg_refuse_public_name). org.save_profile meets it;
-- sign-up provisioning withholds a refused name before its insert, so a sign-up never fails on one.
CREATE TRIGGER trg_users_public_public_name
    BEFORE INSERT OR UPDATE OF first_name, last_name
    ON org.users_public
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_name();

-- A team's and a business's public profile, which org.save_profile writes beside a person's, and
-- the name every card, directory row and invitation shows (org.create_workspace, org.update_workspace,
-- PRD-D17). A team's hire questions are read by any client before an engagement; no door writes them
-- yet, and the rule is waiting for one.
CREATE TRIGGER trg_teams_public_copy
    BEFORE INSERT OR UPDATE OF name, headline, bio, hire_intake
    ON org.teams
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('name', 'headline', 'bio', 'hire_intake');

CREATE TRIGGER trg_business_profiles_public_copy
    BEFORE INSERT OR UPDATE OF name, headline, bio
    ON org.business_profiles
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('name', 'headline', 'bio');

-- An organisation's names, which its profile shows (public.create_enterprise at sign-up,
-- org.save_profile, org.update_enterprise). Its website keeps the link rule below.
CREATE TRIGGER trg_enterprises_public_copy
    BEFORE INSERT OR UPDATE OF legal_name, trading_name
    ON org.enterprises
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('legal_name', 'trading_name');

-- The rest of a public profile (PRD-D17, Decision #737): every word a visitor reads on a
-- freelancer's page. The ledger rows are written only by org.save_profile, which judges each item
-- first so its refusal names the row (`experience.2.org_name`); the trigger holds every other path. A credential's link takes the
-- link rule, never the free-text one: an issuer's verification address carries long ids a phone rule
-- would misread, and its host is what matters. `credential_id` is an issuer's identifier, not copy.
CREATE TRIGGER trg_freelancer_profiles_public_copy
    BEFORE INSERT OR UPDATE OF skills, hire_intake
    ON org.freelancer_profiles
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('skills', 'hire_intake');

CREATE TRIGGER trg_experience_entries_public_copy
    BEFORE INSERT OR UPDATE OF org_name, role, summary
    ON org.experience_entries
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('org_name', 'role', 'summary');

CREATE TRIGGER trg_education_entries_public_copy
    BEFORE INSERT OR UPDATE OF school, credential, field
    ON org.education_entries
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('school', 'credential', 'field');

CREATE TRIGGER trg_certifications_public_copy
    BEFORE INSERT OR UPDATE OF name, issuer
    ON org.certifications
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('name', 'issuer');

CREATE TRIGGER trg_certifications_public_link
    BEFORE INSERT OR UPDATE OF credential_url
    ON org.certifications
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_link('credential_url');

-- A portfolio piece and its items' captions (org.save_portfolio_piece), and a showcase slot's
-- alternative text (org.save_showcase), which a screen reader reads aloud to every visitor.
CREATE TRIGGER trg_portfolios_public_copy
    BEFORE INSERT OR UPDATE OF title, description, client_name, category
    ON org.portfolios
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('title', 'description', 'client_name', 'category');

CREATE TRIGGER trg_portfolio_media_public_copy
    BEFORE INSERT OR UPDATE OF caption
    ON org.portfolio_media
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('caption');

CREATE TRIGGER trg_profile_showcase_items_public_copy
    BEFORE INSERT OR UPDATE OF alt
    ON org.profile_showcase_items
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('alt');

-- A seller's words beside a listing (PRD-D17, PRD-D18, Decision #737): its tags, which search
-- indexes and every card shows, and its collections' names and descriptions. catalogue.save_listing
-- is their one writer since the client write grants went (00002520); the trigger holds it and any
-- door after it.
CREATE TRIGGER trg_listing_tags_public_copy
    BEFORE INSERT OR UPDATE OF tag
    ON catalogue.listing_tags
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('tag');

CREATE TRIGGER trg_collections_public_copy
    BEFORE INSERT OR UPDATE OF name, description_text
    ON catalogue.collections
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_pii('name', 'description_text');

-- Structured links (#622 (A), #634): no writer exists for profile links yet; the rule is waiting for it.
CREATE TRIGGER trg_profile_links_public_link
    BEFORE INSERT OR UPDATE OF url
    ON org.profile_links
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_link('url');

CREATE TRIGGER trg_enterprises_public_link
    BEFORE INSERT OR UPDATE OF website
    ON org.enterprises
    FOR EACH ROW
    EXECUTE FUNCTION security.tg_refuse_public_link('website');
-- #endregion

-- #region the instant a request was answered (T&S P2b)
-- An application's `decided_at` and an invitation's `revoked_at` are stamped here, never by a
-- client: the instants a cooling-off counts from (projects.fn_cooling_off_projects, Decision #622 (B)).
CREATE TRIGGER trg_project_applications_decided
    BEFORE INSERT OR UPDATE ON projects.project_applications
    FOR EACH ROW EXECUTE FUNCTION projects.tg_stamp_request_decision();

CREATE TRIGGER trg_project_invitations_revoked
    BEFORE INSERT OR UPDATE ON projects.project_invitations
    FOR EACH ROW EXECUTE FUNCTION projects.tg_stamp_request_decision();
-- #endregion
