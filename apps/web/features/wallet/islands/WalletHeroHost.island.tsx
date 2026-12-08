import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import "../styles/wallet.css";
import type { WalletOverview, WalletSwitcher } from "../types/wallet-types.ts";
import { resolveHeroActions } from "../core/wallet-home.ts";
import type { FlowPeriod, WalletView } from "../core/wallet-model.ts";
import { onWalletNav, onWalletNavStart } from "../core/wallet-nav.ts";
import {
	openWalletDialog,
	walletDisplayLive,
	walletFlowLive,
	walletOverviewLive,
	walletSwitcherLive,
} from "../core/wallet-state.ts";
import { tintHero } from "../core/hero-tint.ts";
import { WalletHero } from "../components/WalletHero.tsx";

/** Props for {@link WalletHeroHost}. */
export interface WalletHeroHostProps {
	/** The page the first paint shows. */
	view: WalletView;
	/** The wallet as the first paint read it, or `null` when it could not be read. */
	overview: WalletOverview | null;
	switcher: WalletSwitcher | null;
	/** The currency the first paint's figures are drawn in. */
	display: string;
	/** The first paint's cash-flow window. */
	flow: FlowPeriod | null;
}

function reducedMotion(): boolean {
	if (typeof document === "undefined") return true;
	if (document.documentElement.dataset.motion === "reduced") return true;
	return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** The sheet on screen: the arrived body's, or the swap's placeholder while it shows. */
function visibleSheet(): HTMLElement | null {
	for (const sheet of document.querySelectorAll<HTMLElement>(".wlt-sheet")) {
		if (sheet.getClientRects().length > 0) return sheet;
	}
	return null;
}

/**
 * The hero itself, mounted while there is a wallet to head. Its effects belong to the hero element: a
 * team's or a business's hero takes its colour from the vault's picture, once (a swap never changes
 * the wallet), and a control focused under the sheet scrolls the hero back into view.
 */
function HeroLive(
	props: {
		view: WalletView;
		overview: WalletOverview;
		switcher: WalletSwitcher;
		display: string;
		flow: FlowPeriod | null;
	},
): JSX.Element {
	const heroRef = useRef<HTMLElement>(null);

	useEffect(() => {
		const host = heroRef.current;
		const { scope, avatar } = props.switcher.active;
		if (!host || !avatar || scope === "personal" || scope === "aggregate") return;
		let live = true;
		void tintHero(host, avatar, () => live);
		return () => {
			live = false;
		};
	}, []);

	useEffect(() => {
		const hero = heroRef.current;
		if (!hero) return;
		const onFocus = (e: FocusEvent) => {
			const sheet = visibleSheet();
			const target = e.target as HTMLElement | null;
			if (!sheet || !target) return;
			if (target.getBoundingClientRect().bottom > sheet.getBoundingClientRect().top) {
				globalThis.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
			}
		};
		hero.addEventListener("focusin", onFocus);
		return () => hero.removeEventListener("focusin", onFocus);
	}, []);

	return (
		<WalletHero
			view={props.view}
			overview={props.overview}
			switcher={props.switcher}
			actions={resolveHeroActions(props.overview)}
			display={props.display}
			flow={props.flow}
			heroRef={heroRef}
			onAction={(item) => openWalletDialog({ kind: "action", action: item.action })}
		/>
	);
}

/**
 * WalletHeroHost — the Wallet's hero, outside the swapped body (Decision #704): the carousel, the
 * balance, the fund-state figures and every money action, over the live aurora. It sits first in the
 * wallet's frame, beside the `wallet-body` partial, so a move between the wallet's pages never remounts
 * it: the aurora keeps running and only the hero's page (the overview's full hero or a page's compact
 * banner) changes.
 *
 * - **Page.** It turns to the destination the moment a swap starts (`pj:wallet-nav-start`), so a slow
 *   swap's placeholder sheet already sits under the right banner, and settles on the arrival
 *   (`pj:wallet-nav`). An arrival of the failure body hides it: that body draws its own.
 * - **Figures.** The overview, the switcher and the display currency follow what the page body
 *   publishes (`wallet-state.ts`) on every mount and after every money movement, as the lane does.
 * - **Actions** open their dialogs in the page body, which refuses them while a swap is in flight.
 *
 * With nothing to head it renders a hidden element, so it still hydrates and hears the next arrival.
 */
export default function WalletHeroHost(props: WalletHeroHostProps): JSX.Element {
	/** The page the hero heads; `null` while the body on screen is the failure body. */
	const view = useSignal<WalletView | null>(props.overview ? props.view : null);
	const flow = useSignal<FlowPeriod | null>(props.flow);

	useEffect(() => {
		const offStart = onWalletNavStart((target) => {
			view.value = target.view;
		});
		const offNav = onWalletNav((detail) => {
			view.value = detail.view;
			flow.value = detail.flow;
		});
		return () => {
			offStart();
			offNav();
		};
	}, []);

	const overview = walletOverviewLive.value ?? props.overview;
	const switcher = walletSwitcherLive.value ?? props.switcher;
	const page = view.value;
	if (!page || !overview || !switcher) {
		return <span hidden aria-hidden="true" data-wallet-hero="none" />;
	}
	return (
		<HeroLive
			view={page}
			overview={overview}
			switcher={switcher}
			display={walletDisplayLive.value ?? props.display}
			flow={walletFlowLive.value ?? flow.value}
		/>
	);
}
