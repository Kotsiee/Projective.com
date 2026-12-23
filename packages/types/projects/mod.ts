/**
 * `projects` schema shapes — the compact feed projection, feed query/scope state + grouped payload,
 * the six-step Create-Project wizard payload and its tier taxonomy ({@link ./create.ts}), the deep
 * single-engagement reads (detail · board · messages · files · submissions · members), and the two
 * role-split `/projects/[projectId]` projections: the owner's editable configuration + setup ladder
 * ({@link ./setup.ts}) and the freelancer's dashboard ({@link ./overview.ts}).
 *
 * `create.ts` is the domain's LEAF: the engagement-term enums both it and `setup.ts` need are
 * declared there, so the pair stays a one-way edge rather than a cycle between two modules whose
 * corpora build at import time.
 */
export * from "./summary.ts";
export * from "./feed.ts";
export * from "./create.ts";
export * from "./detail.ts";
export * from "./members.ts";
export * from "./messages.ts";
export * from "./message-rich.ts";
export * from "./files.ts";
export * from "./submissions.ts";
export * from "./settlement.ts";
export * from "./copy-delete.ts";
export * from "./board.ts";
export * from "./delivery-time.ts";
export * from "./setup.ts";
export * from "./archetype.ts";
export * from "./linked.ts";
export * from "./ticket-files.ts";
export * from "./overview.ts";
export * from "./access.ts";
export * from "./workspace.ts";
export * from "./timeline.ts";
export * from "./hire.ts";
export * from "./apply.ts";
export * from "./invite-links.ts";
export * from "./nav-activity.ts";
export * from "./sessions.ts";
export * from "./session-files.ts";
export * from "./rows.ts";
export * from "./stage-status.ts";
