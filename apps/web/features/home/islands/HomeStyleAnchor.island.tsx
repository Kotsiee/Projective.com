import {
	MetaLine,
	MoneyView,
	StatTile,
	StatTileRow,
	VerificationStampBadge,
} from "@projective/ui/display";
import { InlineNotice, ProgressBar } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { EmptyState, Obscure } from "@projective/ui/utils";
import "../styles/home.css";

/**
 * HomeStyleAnchor — the `/home` stylesheet carrier for the server-rendered sections (Decision #633).
 * A stylesheet imported by a server component never reaches the page, so this island — mounted on
 * every tab and every state of the page — carries `home.css` and the primitives the server sections
 * render (as `PricingStyleAnchor` does for `/pricing`). It renders one hidden, inert anchor.
 */
export default function HomeStyleAnchor() {
	return (
		<div class="home-anchor" hidden aria-hidden="true">
			<MetaLine items={["Anchor"]} />
			<MoneyView minor={0} currency="GBP" />
			<StatTileRow label="Anchor">
				<StatTile label="Anchor" value="0" />
			</StatTileRow>
			<VerificationStampBadge stamp="id_verified" mode="decorative" />
			<ProgressBar value={0} aria-label="Anchor" />
			<InlineNotice text="" />
			<EmptyState title="" />
			<Obscure tier="omit">Anchor</Obscure>
			<Button variant="text" label="Anchor" icon={<Icon name="circle" />} />
		</div>
	);
}
