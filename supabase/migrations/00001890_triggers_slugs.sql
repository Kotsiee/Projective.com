-- =============================================================================================
-- 00001890_triggers_slugs.sql — route-slug fill + immutability triggers (Category 1).
--
-- One trigger per slugged table, all five in one file on purpose. They are the same declaration
-- five times over, differing only in the prefix passed to `security.fn_slug_guard`, and keeping
-- them adjacent is what makes a divergence visible: a sixth slugged table added without a trigger
-- would insert NULL into a NOT NULL column and fail loudly, but a trigger given the WRONG prefix
-- would mint `prj-` addresses for stages and nothing would notice until a link resolved against
-- the wrong table.
--
-- Depends on `security.mint_slug` / `security.fn_slug_guard` (00001001), which is why this is a
-- category-1 trigger file and not a column DEFAULT: a DEFAULT is laid down with the table in
-- category 0, before any function exists to call, and cannot contain a subquery anyway.
--
-- BEFORE INSERT: fills a slug the insert did not supply. This runs before NOT NULL is checked, so
-- the column needs neither a DEFAULT nor nullability.
-- BEFORE UPDATE: refuses any change to an existing slug. An ordinary title or status write never
-- mentions the column, so `NEW.slug` already equals `OLD.slug` and nothing fires.
-- =============================================================================================

DROP TRIGGER IF EXISTS trg_projects_slug ON projects.projects;
CREATE TRIGGER trg_projects_slug
    BEFORE INSERT OR UPDATE ON projects.projects
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('prj');

DROP TRIGGER IF EXISTS trg_project_stages_slug ON projects.project_stages;
CREATE TRIGGER trg_project_stages_slug
    BEFORE INSERT OR UPDATE ON projects.project_stages
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('stg');

DROP TRIGGER IF EXISTS trg_service_blueprints_slug ON marketplace.service_blueprints;
CREATE TRIGGER trg_service_blueprints_slug
    BEFORE INSERT OR UPDATE ON marketplace.service_blueprints
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('svc');

DROP TRIGGER IF EXISTS trg_session_events_slug ON projects.session_events;
CREATE TRIGGER trg_session_events_slug
    BEFORE INSERT OR UPDATE ON projects.session_events
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('ssn');

-- Tickets carry the `?tkv=` deep-link address. Every ticket insert on this platform goes through
-- either PostgREST (the board's commit) or a `SECURITY DEFINER` RPC, and neither supplies a slug —
-- this trigger is what mints it, so a ticket created by any path is addressable from the moment it
-- exists. (With a reset-driven schema there are no pre-existing rows to backfill: every ticket is
-- inserted through this trigger, seed data included.)
DROP TRIGGER IF EXISTS trg_tickets_slug ON projects.tickets;
CREATE TRIGGER trg_tickets_slug
    BEFORE INSERT OR UPDATE ON projects.tickets
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('tkt');

-- The discovery corpus's two remaining public entities (`/view/prd-…`, `/view/art-…`). Before these,
-- a product had no address of its own and an article's slug was free text the seed filled with a
-- corpus id — so the only way to link either was by uuid, which is the shape Decision #88 retired.
DROP TRIGGER IF EXISTS trg_products_slug ON catalogue.products;
CREATE TRIGGER trg_products_slug
    BEFORE INSERT OR UPDATE ON catalogue.products
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('prd');

DROP TRIGGER IF EXISTS trg_articles_slug ON catalogue.articles;
CREATE TRIGGER trg_articles_slug
    BEFORE INSERT OR UPDATE ON catalogue.articles
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('art');

-- A bought product's delivery address (`/api/downloads/ent-…/{fileId}`, Decision #488).
-- finance.place_wallet_order never supplies one.
DROP TRIGGER IF EXISTS trg_entitlements_slug ON catalogue.entitlements;
CREATE TRIGGER trg_entitlements_slug
    BEFORE INSERT OR UPDATE ON catalogue.entitlements
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('ent');

-- A room's address: what a join goes through, so a provider's link never leaves the server early.
DROP TRIGGER IF EXISTS trg_rooms_slug ON scheduling.rooms;
CREATE TRIGGER trg_rooms_slug
    BEFORE INSERT OR UPDATE ON scheduling.rooms
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('rom');

-- An availability preset's address. save_availability_preset and the seed never supply one.
DROP TRIGGER IF EXISTS trg_availability_presets_slug ON scheduling.availability_presets;
CREATE TRIGGER trg_availability_presets_slug
    BEFORE INSERT OR UPDATE ON scheduling.availability_presets
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('avp');

-- A routine's address, read by `/calendar?routine=` (Decision #389).
DROP TRIGGER IF EXISTS trg_routines_slug ON scheduling.routines;
CREATE TRIGGER trg_routines_slug
    BEFORE INSERT OR UPDATE ON scheduling.routines
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('rtn');

-- A conversation's address (`/messages/cht-…`, Decision #339 ruling N1). It lives in `ref` because an
-- entity channel's `#` name already holds `slug` (Decision #306), so its guard is fn_ref_guard: the
-- same fill-and-pin, except that the insert always mints and no caller chooses a thread's address.
DROP TRIGGER IF EXISTS trg_dm_threads_ref ON comms.dm_threads;
CREATE TRIGGER trg_dm_threads_ref
    BEFORE INSERT OR UPDATE ON comms.dm_threads
    FOR EACH ROW EXECUTE FUNCTION security.fn_ref_guard('cht');

-- A stored file's inspector address (`/inspect/fil-…`, PROJECTS FL3, Decision #563). No insert path
-- supplies one: uploads, copies, links, mounts, renditions and the seed all leave it to this guard.
DROP TRIGGER IF EXISTS trg_items_slug ON files.items;
CREATE TRIGGER trg_items_slug
    BEFORE INSERT OR UPDATE ON files.items
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('fil');

-- A transfer record's address (`ipt-…`, LEGAL LG4, Decision #643): its PDF and the public check name
-- it. projects.fn_record_ip_transfer_request never supplies one.
DROP TRIGGER IF EXISTS trg_ip_transfer_deeds_slug ON projects.ip_transfer_deeds;
CREATE TRIGGER trg_ip_transfer_deeds_slug
    BEFORE INSERT OR UPDATE ON projects.ip_transfer_deeds
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('ipt');

-- An audit pack's address (`apk-…`, LEGAL LG5, Decision #646): its download names it.
DROP TRIGGER IF EXISTS trg_audit_packs_slug ON projects.audit_packs;
CREATE TRIGGER trg_audit_packs_slug
    BEFORE INSERT OR UPDATE ON projects.audit_packs
    FOR EACH ROW EXECUTE FUNCTION security.fn_slug_guard('apk');
