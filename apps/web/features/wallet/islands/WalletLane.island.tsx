import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/wallet.css";
import { Icon } from "@projective/ui/icons";
import { LaneRow, MiddleLane } from "@projective/ui/navigation";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import {
	type FlowPeriod,
	viewLabel,
	WALLET_VIEWS,
	walletPageHref,
	type WalletView,
} from "../core/wallet-model.ts";
import { walletDisplayLive, walletFlowLive } from "../core/wallet-state.ts";
import { onWalletNav, onWalletNavStart } from "../core/wallet-nav.ts";
import { VIEW_ICON } from "../components/WalletPageNav.tsx";

/** Props for {@link WalletLane}. */
export interface WalletLaneProps {
	/** The page on screen. */
	view: WalletView | null;
	/** The `?w=` param of the wallet on screen. */
	wallet: string;
	display: string;
	flow: FlowPeriod | null;
	/** The currency wallet the page is narrowed to (`?currency=`, Decision #435). */
	currency?: string | null;
}

/**
 * The `/wallet` middle-nav lane, identical on every wallet page: a fixed 56px icon rail
 * (`walletLaneOptionsFor`) of the wallet's four pages, with Settings at its foot. It never widens, so
 * everything with words lives on the sheet: the verification line leads its pages and the pots are an
 * overview tile. It carries no money action: Top up, Transfer, Withdraw and the rest live in the hero.
 *
 * The lane is the Wallet's persistent half (Decision #704): it sits outside the `wallet-body` partial,
 * and its page links opt into client navigation, so moving between the wallet's pages swaps the sheet
 * while the lane stays. A swap never re-renders it, so the page it marks follows the swap: the
 * destination the moment a swap starts (`pj:wallet-nav-start`), the page that arrived once the body's
 * `WalletNavSync` announces it (`pj:wallet-nav`). Its links carry the display currency and the
 * cash-flow window the page body last published.
 */
export default function WalletLane(props: WalletLaneProps): JSX.Element {
	/** The page the lane marks: the first paint's, then each swap's destination and arrival. */
	const view = useSignal<WalletView | null>(props.view);

	useEffect(() => {
		const offStart = onWalletNavStart((target) => {
			view.value = target.view;
		});
		// The failure body names no page; the lane keeps marking the one that was asked for.
		const offNav = onWalletNav((detail) => {
			if (detail.view) view.value = detail.view;
		});
		return () => {
			offStart();
			offNav();
		};
	}, []);

	const flow = walletFlowLive.value ?? props.flow;
	const display = walletDisplayLive.value ?? props.display;

	return (
		<MiddleLane
			label="Wallet"
			settings={{
				label: "Wallet settings",
				onClick: () => void openSettings("verification"),
			}}
		>
			<nav class="wlt-pages" aria-label="Wallet pages" f-client-nav>
				{WALLET_VIEWS.map((page) => (
					<LaneRow
						key={page}
						label={viewLabel(page)}
						leading={<Icon name={VIEW_ICON[page]} size="md" />}
						href={walletPageHref(page, props.wallet, display, flow, props.currency)}
						current={page === view.value}
					/>
				))}
			</nav>
		</MiddleLane>
	);
}
