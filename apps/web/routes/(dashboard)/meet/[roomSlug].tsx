import type { RouteConfig } from "@projective/render";

/**
 * `/meet/[roomSlug]` — a meeting's pre-call lobby; the controller lives in the calendar feature.
 *
 * It stays in `(dashboard)` so its middleware's gates still hold (a session, two-step, onboarding,
 * terms), and skips the group's `_layout.tsx`, so it renders with no app shell: no rail, no search
 * bar, no lane (Decision #703).
 */
export const config: RouteConfig = { skipInheritedLayouts: true };

export { default, handler } from "@features/calendar/routes/meet.tsx";
