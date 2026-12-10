/**
 * `/help/discovery-score` — how the Discovery and Readiness Scores are earned (Decision #716), the
 * page the score modals' footer link opens. A static route inside the help centre, so it wins over
 * `[...path]`. The controller lives in the help feature.
 */
export { default, handler } from "@features/help/routes/discovery-score.tsx";
