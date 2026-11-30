/**
 * `/pricing` — every public plan, its price in the viewer's currency, and what no plan can buy. A thin
 * route: the handler and page live in the pricing feature's controller (SBP S6, Decision #252).
 */
export { default, handler } from "@features/pricing/routes/PricingScreen.tsx";
