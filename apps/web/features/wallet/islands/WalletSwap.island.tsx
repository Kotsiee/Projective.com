import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { computed, useSignal } from "@preact/signals";
import "../styles/wallet.css";
import { startPartialSwap } from "@web/utils/partial-swap.ts";
import type { FlowPeriod, WalletView } from "../core/wallet-model.ts";
import {
	announceWalletNavStart,
	onWalletNav,
	walletNavLabel,
	walletSwapOwns,
	walletViewOf,
} from "../core/wallet-nav.ts";
import {
	setWalletSwapping,
	walletDialog,
	walletDisplayLive,
	walletFlowLive,
	walletOverviewLive,
	walletSchedulesLive,
} from "../core/wallet-state.ts";
import { WalletSheetSkeleton } from "../components/WalletSheetSkeleton.tsx";

/** Props for {@link WalletSwap}. */
export interface WalletSwapProps {
	/** The wallet the page shows (`?w=`, as the server resolved it); a swap never leaves it. */
	wallet: string;
	/** The currency wallet the page is narrowed to (`?currency=`); `null` for all of them. */
	currency: string | null;
	/** The first paint's display currency and window, for the placeholder's page links. */
	display: string;
	flow: FlowPeriod | null;
}

/**
 * WalletSwap — the Wallet's swap host (Decision #704). It sits first in `.wlt-frame`, OUTSIDE the
 * `wallet-body` partial, so it persists across every swap. The client navigation runtime does the
 * swap itself and the shared engine (`startPartialSwap`) runs everything around it; this island
 * gives it the Wallet's parts:
 *
 * - **Owns** a wallet page on the same wallet and currency wallet (`walletSwapOwns`). Anything refused
 *   is the browser's ordinary navigation.
 * - **Holds** while a wallet dialog is open: a money flow is never interrupted by a swap. The engine
 *   declines every click, and Back or Forward loads the entry in full, so a half-finished form is never
 *   remounted blank in the next body (where its module-level signal would reopen it).
 * - **Start.** A polite status says what is loading; `pj:wallet-nav-start` turns the lane's highlight
 *   and the hero to the destination at once; no dialog opens until the next body has arrived
 *   (`setWalletSwapping`), because the body that would host it is on its way out.
 * - **Skeleton.** Past the gate, the old sheet leaves the flow (`data-swap="skeleton"` on the frame)
 *   and the destination's sheet placeholder takes its place, under the hero.
 * - **End.** The new body's `WalletNavSync` announces itself on mount; the engine settles and the status
 *   names the arrival.
 */
export default function WalletSwap(props: WalletSwapProps): JSX.Element {
	const rootRef = useRef<HTMLDivElement>(null);
	/** The page the placeholder draws while it shows; `null` when a body is on screen. */
	const skeleton = useSignal<WalletView | null>(null);
	const said = useSignal("");

	useEffect(() => {
		const frame = rootRef.current?.parentElement ?? null;
		const here = { wallet: props.wallet, currency: props.currency };

		const swap = startPartialSwap({
			frame,
			owns: (url) => walletSwapOwns(url, here),
			hold: computed(() => walletDialog.value !== null),
			onStart: (dest) => {
				const view = walletViewOf(dest);
				setWalletSwapping(true);
				said.value = `Loading ${walletNavLabel(view)}`;
				if (view) announceWalletNavStart({ view });
			},
			onSkeleton: (dest) => {
				skeleton.value = walletViewOf(dest) ?? "overview";
			},
			onSettle: () => {
				skeleton.value = null;
				setWalletSwapping(false);
			},
			heading: () => document.getElementById("wlt-title"),
		});

		const offNav = onWalletNav((detail) => {
			if (swap.arrive()) said.value = detail.label;
		});

		return () => {
			offNav();
			swap.dispose();
		};
	}, []);

	const view = skeleton.value;
	return (
		<div ref={rootRef} class="wlt-swap">
			<p class="ui-visually-hidden" role="status" aria-live="polite">{said.value}</p>
			{view === null ? null : (
				<WalletSheetSkeleton
					view={view}
					overview={walletOverviewLive.peek()}
					schedules={walletSchedulesLive.peek()}
					wallet={props.wallet}
					currency={props.currency}
					display={walletDisplayLive.peek() ?? props.display}
					flow={walletFlowLive.peek() ?? props.flow}
					label={`Loading ${walletNavLabel(view)}`}
				/>
			)}
		</div>
	);
}
