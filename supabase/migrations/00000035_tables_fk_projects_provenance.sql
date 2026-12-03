-- =============================================================================================
-- 00000035_tables_fk_projects_provenance.sql — trailing FK closure (Category 0).
--
-- The permitted `ALTER TABLE ... ADD CONSTRAINT ... FOREIGN KEY` (root CLAUDE.md §1), for the reason
-- the rule carves out: a genuine circular dependency inside `00000015_tables_projects.sql`.
--
--   projects.tickets  --project_id-->       projects.projects  (inline, 00000015)
--   projects.projects --source_ticket_id--> projects.tickets   (this file; Decision #678)
--
-- `projects` is created before `tickets`, so a linked project cannot name the ticket it was spun off
-- from inline. SET NULL: a ticket that is hard-deleted (a pristine one, projects.delete_ticket) takes
-- only the pointer with it, never the standalone engagement that was created from it.
-- =============================================================================================

ALTER TABLE projects.projects
    ADD CONSTRAINT projects_source_ticket_id_fkey
    FOREIGN KEY (source_ticket_id)
    REFERENCES projects.tickets (id) ON DELETE SET NULL;
