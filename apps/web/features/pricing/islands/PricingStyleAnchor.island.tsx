import "../styles/pricing.css";
import { MetaLine, MoneyView } from "@projective/ui/display";
import { EmptyState } from "@projective/ui/utils";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";

/**
 * PricingStyleAnchor — a zero-UI style anchor for `/pricing` (SBP S6), the `CardStyleAnchor` pattern.
 *
 * The page body is server components (`PlanColumn`, `PlanMatrix`'s disclosures, `PricingPrinciples`),
 * and a stylesheet imported by a server component reaches no page: CSS travels in an island's graph.
 * `PlaneSwitcher` carries `pricing.css` whenever the band renders, but the page's error state renders
 * no band (there is no catalogue to switch), so that branch would ship unstyled. This island is mounted
 * by every branch: it carries `pricing.css` and the library components the body draws (`MetaLine`,
 * `MoneyView`, the `EmptyState` of a failed read, the checkout notice's `InlineNotice`, SBP S4, and
 * the perks' and trust band's `Icon`, Decision #674). It renders a `hidden`, `aria-hidden` stub that is
 * never visible and never in the accessibility tree.
 */
export default function PricingStyleAnchor() {
	return (
		<div hidden aria-hidden="true">
			<MetaLine items={["Anchor"]} />
			<MoneyView minor={0} currency="GBP" />
			<EmptyState title="" />
			<InlineNotice text="" />
			<Icon name="check" />
		</div>
	);
}
