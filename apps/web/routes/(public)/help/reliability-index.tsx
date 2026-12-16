/**
 * `/help/reliability-index` — how the Reliability Index is worked out (Decision #767), the page the
 * `/home` ring's breakdown links to. A static route inside the help centre, so it wins over
 * `[...path]`. The controller lives in the help feature.
 */
export { default, handler } from "@features/help/routes/reliability-index.tsx";
