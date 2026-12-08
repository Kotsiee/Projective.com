import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import type { FlowPeriod, WalletView } from "../core/wallet-model.ts";
import { announceWalletNav } from "../core/wallet-nav.ts";

/**
 * WalletNavSync — the page body's report to the Wallet's persistent parts (Decision #704). It lives
 * inside the `wallet-body` partial, keyed per request, so it mounts once on the first paint and again
 * after every swap; on mount it announces the page its body rendered. The lane's highlight and the
 * hero's page follow it (both sit outside the partial and would otherwise keep the page they were first
 * drawn for), and the swap host ends the swap on it.
 *
 * It draws nothing visible, but it renders a hidden element: an island that returns `null` has no node
 * to hydrate against, and never mounts.
 */

export interface WalletNavSyncProps {
	/** The page the body shows, or `null` for the failure body. */
	view: WalletView | null;
	/** The name the arrival is announced by. */
	label: string;
	/** The body's cash-flow window. */
	flow: FlowPeriod | null;
}

export default function WalletNavSync(props: WalletNavSyncProps): JSX.Element {
	useEffect(() => {
		announceWalletNav({ view: props.view, label: props.label, flow: props.flow });
	}, []);
	return <span hidden aria-hidden="true" data-wallet-nav={props.view ?? "failed"} />;
}
