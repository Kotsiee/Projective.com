import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { TAB_TRACK_CLASS, TabScroller } from "@projective/ui/navigation";
import type { IconName } from "@projective/ui/icons";
import {
	type FlowPeriod,
	viewLabel,
	WALLET_VIEWS,
	walletPageHref,
	type WalletView,
} from "../core/wallet-model.ts";

/** Props for {@link WalletPageNav}. */
export interface WalletPageNavProps {
	/** The page on screen, or `null` when the pathname names none. */
	view: WalletView | null;
	/** The `?w=` param of the wallet every link keeps. */
	wallet: string;
	display: string;
	/** The cash-flow window, carried to the pages that draw one. */
	flow?: FlowPeriod | null;
	/** The currency wallet the pages are narrowed to (`?currency=`, Decision #435), kept on every link. */
	currency?: string | null;
}

/** Each page's glyph on the lane's icon rail. */
export const VIEW_ICON: Readonly<Record<WalletView, IconName>> = {
	overview: "wallet",
	transactions: "list",
	analytics: "analytics",
	invoices: "document",
};

/**
 * The wallet's four page links as the phone's horizontal strip at the top of the sheet, where the
 * shell removes the lane (`WalletLane` is the same four links as an icon rail). Real addresses, each
 * carrying the wallet and the currency. Invoices is listed for every wallet: a wallet that is not
 * billed reads its page as the sentence saying so, so the strip reads the same whichever wallet the
 * carousel lands on. The list carries `f-client-nav`: every link swaps the sheet in place
 * (Decision #704).
 */
export function WalletPageNav(props: WalletPageNavProps): JSX.Element {
	const list = useRef<HTMLUListElement>(null);
	return (
		// Every link stays on the wallet, so the list opts into client navigation (Decision #704): a move
		// swaps the sheet in place; the swap host refuses one that would leave this wallet.
		<nav class="wlt-pagestrip" aria-label="Wallet pages" f-client-nav>
			<TabScroller trackRef={list} activeKey={props.view}>
				<ul ref={list} class={`wlt-pagestrip__list ${TAB_TRACK_CLASS}`}>
					{WALLET_VIEWS.map((view) => (
						<li key={view}>
							<a
								class="wlt-pagestrip__link"
								href={walletPageHref(
									view,
									props.wallet,
									props.display,
									props.flow,
									props.currency,
								)}
								aria-current={view === props.view ? "page" : undefined}
							>
								{viewLabel(view).replace(" & statements", "")}
							</a>
						</li>
					))}
				</ul>
			</TabScroller>
		</nav>
	);
}
