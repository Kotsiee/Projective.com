import { partialNavChannel } from "@web/utils/partial-swap.ts";
import { type FlowPeriod, viewLabel, viewOfPath, type WalletView } from "./wallet-model.ts";

/**
 * wallet-nav — the Wallet's in-place navigation (Decision #704): the name of its one Fresh
 * Partial, which addresses it swaps, and its channel on the shared swap engine
 * (`@web/utils/partial-swap.ts`): arrival `pj:wallet-nav`, start `pj:wallet-nav-start`.
 *
 * Only the sheet swaps. The lane and the hero sit outside the partial and are never re-rendered by a
 * swap, so they learn which page arrived from the body's `WalletNavSync` (arrival) and point at the
 * destination the moment a swap starts (start). Their figures follow what the arriving body publishes
 * (`wallet-state.ts`), as they already did after a money movement.
 *
 * A swap stays on one wallet: the destination must name the wallet (`?w=`) and the currency wallet
 * (`?currency=`) the page already shows, because the hero's tint, the lane's links and the carousel are
 * drawn for that wallet once and kept. Another wallet is a full load, as it was before.
 */

// #region Partial
/** The page body's one partial: the sheet and the dialogs it hosts. */
export const WALLET_BODY_PARTIAL = "wallet-body";
// #endregion

// #region Addresses
/** The wallet the page on screen shows, as its address names it. */
export interface WalletIdentity {
	/** The `?w=` param of the wallet the server resolved. */
	wallet: string;
	/** The currency wallet the page is narrowed to (`?currency=`); `null` for all of them. */
	currency: string | null;
}

/** The page a swap toward `url` brings in, or `null` for an address that is not a wallet page. */
export function walletViewOf(url: URL): WalletView | null {
	return viewOfPath(url.pathname);
}

/**
 * Whether a swap may take `dest` in place: a wallet page (never a retired deep page, which redirects),
 * on the same wallet and currency wallet as the page on screen. The browser's ordinary navigation takes
 * anything refused. An open wallet dialog is the engine's `hold`, not this rule: it must also turn Back
 * and Forward into full loads, which only the hold can do.
 */
export function walletSwapOwns(dest: URL, here: WalletIdentity): boolean {
	if (walletViewOf(dest) === null) return false;
	const params = dest.searchParams;
	return params.get("w") === here.wallet && (params.get("currency") ?? null) === here.currency;
}
// #endregion

// #region Events
/** What a page body rendered, as its `WalletNavSync` announces it on mount. */
export interface WalletNavDetail {
	/** The page the body shows, or `null` when the wallet could not be read (the failure body). */
	view: WalletView | null;
	/** The name the arrival is announced by. */
	label: string;
	/** The body's cash-flow window, which the hero carries into another wallet's address. */
	flow: FlowPeriod | null;
}

/** Where a swap that just started is going. */
export interface WalletNavTarget {
	view: WalletView;
}

/** The name a page is announced by when it arrives: its label, or "Wallet" for the failure body. */
export function walletNavLabel(view: WalletView | null): string {
	return view ? viewLabel(view) : "Wallet";
}

/** The Wallet's channel on the shared swap engine. */
const walletNav = partialNavChannel<WalletNavDetail, WalletNavTarget>("wallet");

/** Tell the page's persistent parts which page its body now shows. */
export function announceWalletNav(detail: WalletNavDetail): void {
	walletNav.announceArrival(detail);
}

/** Listen for {@link announceWalletNav}; returns the unsubscribe. */
export function onWalletNav(listener: (detail: WalletNavDetail) => void): () => void {
	return walletNav.onArrival(listener);
}

/** Tell the page's persistent parts where a swap that just started is going. */
export function announceWalletNavStart(target: WalletNavTarget): void {
	walletNav.announceStart(target);
}

/** Listen for {@link announceWalletNavStart}; returns the unsubscribe. */
export function onWalletNavStart(listener: (target: WalletNavTarget) => void): () => void {
	return walletNav.onStart(listener);
}

/** The arrival event's name. */
export const WALLET_NAV_EVENT = walletNav.arrivalEvent;
/** The start event's name. */
export const WALLET_NAV_START_EVENT = walletNav.startEvent;
// #endregion
