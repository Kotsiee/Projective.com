-- =============================================================================
-- REALTIME — supabase_realtime publication membership
-- Consolidated verbatim from the original numbered migrations (Category 2:
-- Security, RLS & Permissions). Source file noted before each statement group.
-- =============================================================================


-- --- from 0206_realtime.sql ---

-- No comms table is published (Decision #339, ruling N2; CAS M7). No browser holds a Realtime
-- socket: an open chat long-polls GET /api/messaging/since, which waits on a Deno KV version the
-- one send door bumps, and the notification inbox polls /api/notifications/summary (Decision #173).
-- Publishing the five comms tables streamed private messages to no subscriber and gave every
-- future one a path around the server. Probe: supabase/probes/comms_realtime_publication.sql.

ALTER PUBLICATION supabase_realtime
ADD
TABLE projects.project_activity;

ALTER PUBLICATION supabase_realtime
ADD
TABLE projects.project_stages;

ALTER PUBLICATION supabase_realtime
ADD
TABLE projects.stage_submissions;

ALTER PUBLICATION supabase_realtime
ADD
TABLE projects.stage_assignments;
