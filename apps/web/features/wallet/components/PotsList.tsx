import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MoneyView } from "@projective/ui/display/money";
import type { WalletOverview, WalletPotView } from "../types/wallet-types.ts";
import { openWalletDialog } from "../core/wallet-state.ts";
import { WalletGlyph } from "./wallet-glyphs.tsx";

/** Whether the overview board draws a pots tile: a personal wallet that holds a pot or may open one. */
export function hasPots(overview: WalletOverview | null): boolean {
	if (!overview?.personal) return false;
	return overview.personal.pots.length > 0 || overview.potActions.includes("save_pot");
}

function potMeta(pot: WalletPotView): string | null {
	const share = pot.autoAllocateBp / 100;
	return share > 0 ? `Sets aside ${share.toLocaleString("en-GB")}% of income` : null;
}

/**
 * The wallet's pots as an overview tile (Decision #337, ruling M6; FBP UI3): each pot's name opens the
 * Pots dialog, where it is edited and money is set aside or released, and "New pot" opens that dialog on
 * a new one. What the pots hold together is the Earmarked state of the allocation track above. The
 * caller draws it only where {@link hasPots}.
 */
export function PotsList({ overview }: { overview: WalletOverview }): JSX.Element {
	const pots = overview.personal?.pots ?? [];
	return (
		<section class="wlt-section wlt-pots" id="pots" aria-labelledby="wlt-pots-title">
			<header class="wlt-section__head">
				<h2 id="wlt-pots-title" class="wlt-section__title">Pots & reserves</h2>
				{overview.potActions.includes("save_pot") && (
					<Button
						severity="neutral"
						variant="outlined"
						size="sm"
						label="New pot"
						icon={<Icon name="plus" />}
						onClick={() => openWalletDialog({ kind: "pots", start: "new" })}
					/>
				)}
			</header>
			{pots.length > 0
				? (
					<ul class="wlt-rows">
						{pots.map((pot) => {
							const meta = potMeta(pot);
							return (
								<li key={pot.id} class="wlt-row">
									<span class="wlt-row__mark" aria-hidden="true">
										<WalletGlyph name="pot" size="sm" />
									</span>
									<span class="wlt-row__body">
										<button
											type="button"
											class="wlt-row__title--link wlt-row__title--button ui-hit"
											aria-haspopup="dialog"
											onClick={() => openWalletDialog({ kind: "pots" })}
										>
											<span class="wlt-row__title">{pot.name}</span>
										</button>
										{meta && <span class="wlt-row__meta">{meta}</span>}
									</span>
									<span class="wlt-row__trail">
										<MoneyView value={pot.balance} size="body" hideOrigin class="wlt-row__amount" />
									</span>
								</li>
							);
						})}
					</ul>
				)
				: <p class="wlt-empty">Set money aside for tax or a goal.</p>}
		</section>
	);
}
