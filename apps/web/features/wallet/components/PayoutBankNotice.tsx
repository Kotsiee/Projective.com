import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { WalletOverview } from "@projective/types/finance";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { type DevBankPayout, readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import { PAYOUT_BANK_FAILED_TEXT, payoutBankNoticeShown } from "../core/wallet-home.ts";

/**
 * The failed-bank-payout disclosure (FDD X20; Decision #337, ruling M9 ⚖️, as built in #202 (a)): one
 * unboxed `InlineNotice` led by the warning glyph, saying the bank refused a payout and that Stripe
 * sends it again once the payout details are fixed, with a tier-5 text link to where they are fixed
 * (`payoutDetailsHref`, the page `finance.record_bank_payout`'s own notice opens). Shown while a
 * payout's `bank_status` is `failed`, to a viewer who may act on it, and gone once a later bank payout
 * re-pays it ({@link payoutBankNoticeShown}). A required disclosure, so it is a container, never a
 * Tag; the money waits in the connected account's Stripe balance, so it names no figure.
 *
 * Drawn at the head of the wallet overview's board and of a console's Finance tab, which is the same
 * wallet. The dev axis is read after hydration, so the server's first paint is never contradicted.
 */
export function PayoutBankNotice({ overview }: { overview: WalletOverview }): JSX.Element | null {
	const simulated = useSignal<DevBankPayout>("auto");
	useEffect(() => {
		simulated.value = readDevSeam()?.bankPayout ?? "auto";
		return subscribeDevSeam((seam) => (simulated.value = seam?.bankPayout ?? "auto"));
	}, []);
	if (!payoutBankNoticeShown(overview, simulated.value)) return null;
	const href = overview.payoutDetailsHref;
	return (
		<InlineNotice align="start" icon={<Icon name="warning" />}>
			{PAYOUT_BANK_FAILED_TEXT}
			{href && (
				<>
					{" "}
					<a class="wlt-textlink ui-hit" href={href}>Payout details</a>
				</>
			)}
		</InlineNotice>
	);
}
