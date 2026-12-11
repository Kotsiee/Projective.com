-- Indexes: org (from 0003, 0314)

CREATE INDEX idx_business_roles_business ON org.business_roles (business_id);
CREATE INDEX idx_business_members_user ON org.business_members (user_id);
CREATE INDEX idx_team_roles_team ON org.team_roles (team_id);
CREATE INDEX idx_team_members_user ON org.team_members (user_id);
CREATE INDEX idx_user_bookmarks_lookup ON org.user_bookmarks (user_id, entity_type);
-- Serves the collection FK's ON DELETE SET NULL and the /saved collection filter.
CREATE INDEX idx_user_bookmarks_collection ON org.user_bookmarks (collection_id) WHERE collection_id IS NOT NULL;
-- (No separate token index: `token` is UNIQUE, which is already an index.)

-- #region Discovery signals (search.record_view · search.trending_entities, 00001400)
-- The Home feed's viewer pass reads a person's latest views and saves; Trending scans the window's
-- views and saves across everyone (the UNIQUE (user_id, entity_type, entity_id) keys serve neither).
CREATE INDEX idx_recent_views_user_viewed ON org.recent_views (user_id, viewed_at DESC);
CREATE INDEX idx_recent_views_viewed ON org.recent_views (viewed_at DESC);
-- The owner's own reach (org.get_my_profile_reach, 00001040, Decision #680) reads one profile's
-- viewers on every Analytics load.
CREATE INDEX idx_recent_views_entity ON org.recent_views (entity_id, entity_type);
CREATE INDEX idx_user_bookmarks_user_created ON org.user_bookmarks (user_id, created_at DESC);
CREATE INDEX idx_user_bookmarks_created ON org.user_bookmarks (created_at DESC);
-- #endregion

-- #region Email addresses (00001050)
-- One row per address per person (case-insensitively — an address is), and at most one primary per
-- person. The primary index is partial and so never deferrable, which is why org.set_primary_email
-- clears the old primary BEFORE setting the new one.
CREATE UNIQUE INDEX uq_user_emails_user_email ON org.user_emails (user_id, lower(email));
CREATE UNIQUE INDEX uq_user_emails_one_primary ON org.user_emails (user_id) WHERE is_primary;
-- "Who holds this address verified" — projects.invite_by_email resolves an invitee by it, and
-- org.confirm_user_email refuses `email_in_use` by it.
CREATE INDEX idx_user_emails_verified_email ON org.user_emails (lower(email)) WHERE verified_at IS NOT NULL;
-- A reissue expires, and a confirm consumes, every outstanding token of one address.
-- (No separate hash index: `token_hash` is UNIQUE, which is already an index.)
CREATE INDEX idx_email_verification_tokens_email ON org.email_verification_tokens (email_id);
-- #endregion

-- #region Handle history + scheduled removals (00001060)
-- The change-policy clock reads a person's latest changes; the 90-day hold looks a handle up.
CREATE INDEX idx_handle_changes_user_changed ON org.handle_changes (user_id, changed_at DESC);
CREATE INDEX idx_handle_changes_old_handle ON org.handle_changes (lower(old_handle), changed_at DESC);
-- One open request per person per scope; the sweep reads the due ones.
CREATE UNIQUE INDEX uq_deletion_requests_one_open ON org.deletion_requests (user_id, scope) WHERE status = 'scheduled';
CREATE INDEX idx_deletion_requests_due ON org.deletion_requests (scheduled_for) WHERE status = 'scheduled';
-- One open data export per person; the 24-hour limit and the status read take the latest; the job
-- claims the open ones oldest first and sweeps the ready ones past their expiry (Decision #450).
CREATE UNIQUE INDEX uq_data_export_requests_one_open ON org.data_export_requests (user_id) WHERE status IN ('pending', 'building');
CREATE INDEX idx_data_export_requests_user_requested ON org.data_export_requests (user_id, requested_at DESC);
CREATE INDEX idx_data_export_requests_open ON org.data_export_requests (requested_at) WHERE status IN ('pending', 'building');
CREATE INDEX idx_data_export_requests_expiry ON org.data_export_requests (expires_at) WHERE status = 'ready';
-- #endregion

-- #region Workspace membership invariants (Decision #122)
-- These are the constraints a row-level CHECK cannot state, because each one spans rows.

-- Exactly one active owner per entity. Not deferrable (a partial unique index never is), which is why
-- org.transfer_workspace_ownership demotes the outgoing owner BEFORE seating the successor.
CREATE UNIQUE INDEX uq_team_members_one_owner ON org.team_members (team_id) WHERE role = 'owner' AND status = 'active';
CREATE UNIQUE INDEX uq_business_members_one_owner ON org.business_members (business_id) WHERE role = 'owner' AND status = 'active';

-- Each preset exists once per entity, and a live role's name is unique within it (case-insensitively;
-- an archived role frees its name).
CREATE UNIQUE INDEX uq_team_roles_preset ON org.team_roles (team_id, preset) WHERE preset IS NOT NULL;
CREATE UNIQUE INDEX uq_business_roles_preset ON org.business_roles (business_id, preset) WHERE preset IS NOT NULL;
CREATE UNIQUE INDEX uq_team_roles_name ON org.team_roles (team_id, lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX uq_business_roles_name ON org.business_roles (business_id, lower(name)) WHERE archived_at IS NULL;

-- A person or an address has at most one PENDING invitation to an entity, so a double-press or a
-- re-send cannot stack offers. The RPC maps the violation to "they already have a pending invitation".
CREATE UNIQUE INDEX uq_org_invitations_pending_user ON org.org_invitations (COALESCE(team_id, business_id), target_user_id)
    WHERE status = 'pending' AND target_user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_org_invitations_pending_email ON org.org_invitations (COALESCE(team_id, business_id), lower(target_email))
    WHERE status = 'pending' AND target_email IS NOT NULL;

-- The invitee's inbox and the entity's queue.
CREATE INDEX idx_org_invitations_target_user ON org.org_invitations (target_user_id) WHERE status = 'pending';
CREATE INDEX idx_org_invitations_team ON org.org_invitations (team_id) WHERE team_id IS NOT NULL;
CREATE INDEX idx_org_invitations_business ON org.org_invitations (business_id) WHERE business_id IS NOT NULL;

-- Invite links & join requests (Decision #318). ONE active link per entity: a concurrent first mint
-- that loses this re-reads the winner. ONE pending request per person per entity, so a double-press of
-- Ask to join cannot stack requests.
CREATE UNIQUE INDEX uq_org_invite_links_active ON org.org_invite_links (COALESCE(team_id, business_id))
    WHERE status = 'active';
CREATE UNIQUE INDEX uq_org_join_requests_pending ON org.org_join_requests (COALESCE(team_id, business_id), requester_user_id)
    WHERE status = 'pending';
-- The entity's queue (oldest first) and the requester's own pending asks.
CREATE INDEX idx_org_join_requests_entity ON org.org_join_requests (COALESCE(team_id, business_id), created_at)
    WHERE status = 'pending';
CREATE INDEX idx_org_join_requests_requester ON org.org_join_requests (requester_user_id) WHERE status = 'pending';
CREATE INDEX idx_org_join_requests_link ON org.org_join_requests (invite_link_id) WHERE invite_link_id IS NOT NULL;

-- Foreign keys a role archive or a manager removal has to scan.
CREATE INDEX idx_team_members_role ON org.team_members (role_id);
CREATE INDEX idx_business_members_role ON org.business_members (role_id);
CREATE INDEX idx_team_members_reports_to ON org.team_members (reports_to) WHERE reports_to IS NOT NULL;
CREATE INDEX idx_business_members_reports_to ON org.business_members (reports_to) WHERE reports_to IS NOT NULL;
-- #endregion

CREATE INDEX idx_enterprises_owner ON org.enterprises (owner_user_id);
CREATE INDEX idx_enterprises_handle ON org.enterprises (lower(handle));
CREATE INDEX idx_enterprise_members_user ON org.enterprise_members (user_id);
CREATE INDEX idx_enterprise_members_org ON org.enterprise_members (enterprise_id);

-- #region Legal acceptance (00001010, Decision #446)
CREATE INDEX idx_legal_acceptances_user_document ON org.legal_acceptances (user_id, document_slug, kind);
CREATE INDEX idx_legal_acceptances_enterprise ON org.legal_acceptances (enterprise_id) WHERE enterprise_id IS NOT NULL;
-- #endregion

-- #region Public profile resolution + the profile detail ledgers (00001040)
-- org.fn_resolve_profile matches a handle case-insensitively in four namespaces; without these the
-- profile page's first read is a sequential scan of every user, team and business on the platform.
CREATE INDEX idx_users_public_username_lower ON org.users_public (lower(username));
CREATE INDEX idx_teams_slug_lower ON org.teams (lower(slug));
CREATE INDEX idx_business_profiles_slug_lower ON org.business_profiles (lower(slug));

-- The Experience section reads each ledger by owner in the owner's own order.
CREATE INDEX idx_education_entries_user ON org.education_entries (user_id, sort_order);
CREATE INDEX idx_experience_entries_user ON org.experience_entries (user_id, sort_order);
CREATE INDEX idx_certifications_user ON org.certifications (user_id, sort_order);

-- #region Profile directories (Decision #694, 00001041)
-- The dialogs search as the owner types: a substring of the name (pg_trgm lives in `public`), and a
-- university also by any of its domains ("bolton.ac.uk"). Ten thousand universities make a sequential
-- scan per keystroke the thing to avoid; the curated lists are small but share the shape.
CREATE INDEX idx_directory_universities_name_trgm ON org.directory_universities
    USING gin (lower(name) public.gin_trgm_ops);
CREATE INDEX idx_directory_universities_domains ON org.directory_universities USING gin (domains);
CREATE INDEX idx_directory_organizations_name_trgm ON org.directory_organizations
    USING gin (lower(name) public.gin_trgm_ops);
CREATE INDEX idx_directory_cert_issuers_name_trgm ON org.directory_cert_issuers
    USING gin (lower(name) public.gin_trgm_ops);
CREATE INDEX idx_certification_catalog_name_trgm ON org.certification_catalog
    USING gin (lower(name) public.gin_trgm_ops);
CREATE INDEX idx_directory_terms_kind_rank ON org.directory_terms (kind, sort_rank, label);
-- The ledger FKs' ON DELETE SET NULL, and the proof file's.
CREATE INDEX idx_education_entries_university ON org.education_entries (university_id)
    WHERE university_id IS NOT NULL;
CREATE INDEX idx_experience_entries_organization ON org.experience_entries (organization_id)
    WHERE organization_id IS NOT NULL;
CREATE INDEX idx_experience_entries_business ON org.experience_entries (business_id)
    WHERE business_id IS NOT NULL;
CREATE INDEX idx_certifications_issuer ON org.certifications (issuer_id) WHERE issuer_id IS NOT NULL;
CREATE INDEX idx_certifications_catalog ON org.certifications (catalog_id) WHERE catalog_id IS NOT NULL;
CREATE INDEX idx_certifications_proof ON org.certifications (proof_file_id)
    WHERE proof_file_id IS NOT NULL;
-- #endregion
CREATE INDEX idx_portfolios_user ON org.portfolios (user_id, sort_order);
-- A piece's items by file, for the in-use check a new rendition is held to (org.save_portfolio_piece);
-- the (portfolio_id, position) unique constraint already serves the read in order.
CREATE INDEX idx_portfolio_media_file ON org.portfolio_media (file_id);
-- Blocks (Decision #749): one LIVE block per (blocker, blocked), which also serves org.is_blocked's
-- blocker-first probe; the blocked-first probe (the other direction) and the blocker's list.
CREATE UNIQUE INDEX ux_person_blocks_live ON org.person_blocks (blocker_user_id, blocked_user_id)
    WHERE lifted_at IS NULL;
CREATE INDEX idx_person_blocks_blocked_live ON org.person_blocks (blocked_user_id, blocker_user_id)
    WHERE lifted_at IS NULL;
-- #endregion
