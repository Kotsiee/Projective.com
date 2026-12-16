import type { JSX } from "preact";
import { Partial as SwapPartial } from "@projective/render/runtime";
import type { WalletHomeData, WalletRead } from "../core/wallet-ssr.ts";
import type { WalletView } from "../core/wallet-model.ts";
import { WALLET_BODY_PARTIAL, walletNavLabel } from "../core/wallet-nav.ts";
import WalletHeroHost from "../islands/WalletHeroHost.island.tsx";
import WalletSwap from "../islands/WalletSwap.island.tsx";
import WalletNavSync from "../islands/WalletNavSync.island.tsx";
import WalletHome from "../islands/WalletHome.island.tsx";

/**
 * WalletBody — the frame every `/wallet` page renders in (Decision #704): the overview, transactions,
 * analytics and invoices alike, so a swap between any two of them finds the same partial in the same
 * place.
 *
 * - `.wlt` is the page's named region, outside the partial: it holds the hero and the sheet, and its
 *   `aria-labelledby` names whichever `#wlt-title` is drawn (the hero's, or the failure body's).
 * - `WalletHeroHost` sits first, OUTSIDE the partial, so the hero and its aurora persist across swaps.
 * - `.wlt-frame` draws no box (`display: contents`). `WalletSwap` sits first in it, outside the partial,
 *   so it persists and can hold the sheet's placeholder while a swap is in flight.
 * - The `wallet-body` partial holds the sheet (`WalletHome`) and its `WalletNavSync`. The runtime
 *   reconciles a swapped partial's islands by position, so every island inside it carries the
 *   request's `stamp` as its key (Decision #51): a new stamp forces a clean mount, never a re-used
 *   island holding the last page's signals. `WalletHome` takes the bare stamp; the sync takes it
 *   with a suffix, because two siblings may never share a key.
 *
 * One partial only, never a second band: the Wallet registers no header or footer band.
 */

/** A fresh key for one render of a wallet page; the islands inside its body carry it. */
export function walletStamp(): string {
	return crypto.randomUUID();
}

export interface WalletBodyProps {
	/** This render's {@link walletStamp}. */
	stamp: string;
	/** The page this route renders. */
	view: WalletView;
	/** The page's reads, or why the wallet could not be read. */
	home: WalletRead<WalletHomeData>;
	/** The address's `?w=` and `?currency=`, for a page whose wallet could not be read. */
	requested: { wallet: string | null; currency: string | null };
}

export function WalletBody(props: WalletBodyProps): JSX.Element {
	const data = props.home.ok ? props.home.data : null;
	const view = data ? props.view : null;
	return (
		// A named region, not a second `<main>`: the shell's canvas is the page's one main landmark.
		<section class="wlt" aria-labelledby="wlt-title">
			<WalletHeroHost
				view={props.view}
				overview={data?.overview ?? null}
				switcher={data?.switcher ?? null}
				display={data?.display ?? ""}
				flow={data?.period ?? null}
			/>
			<div class="wlt-frame">
				<WalletSwap
					wallet={data?.wallet ?? props.requested.wallet ?? ""}
					currency={data ? data.currency : props.requested.currency}
					display={data?.display ?? ""}
					flow={data?.period ?? null}
				/>
				<SwapPartial name={WALLET_BODY_PARTIAL}>
					<WalletNavSync
						key={`${props.stamp}:nav`}
						view={view}
						label={walletNavLabel(view)}
						flow={data?.period ?? null}
					/>
					<WalletHome key={props.stamp} home={props.home} />
				</SwapPartial>
			</div>
		</section>
	);
}
