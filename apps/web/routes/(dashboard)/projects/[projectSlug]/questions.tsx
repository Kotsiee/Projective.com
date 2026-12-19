/**
 * `/projects/[projectSlug]/questions` — a project's screening-questions builder (Decision #779). The
 * controller lives with its feature (`features/projects/routes/questions.tsx`); this file only places it
 * in the route tree.
 */
export { default, handler } from "@features/projects/routes/questions.tsx";
