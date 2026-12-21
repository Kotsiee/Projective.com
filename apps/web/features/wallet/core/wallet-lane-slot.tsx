import type { ComponentChildren } from "preact";
import type { MiddleNavSplitterProps } from "@projective/ui/navigation";
import type { UserContext } from "@projective/types/auth";
import { toDisplayCurrency } from "@projective/types/finance";
import type { State } from "@web/utils/state.ts";
import WalletLane from "../islands/WalletLane.island.tsx";
import { toFlowPeriod, viewOfPath, walletParam, walletQueryFrom } from "./wallet-model.ts";
import { walletLaneSeedFor } from "./wallet-ssr.ts";

/** Whether an address is one of the wallet's own. */
function isWalletPath(pathname: string): boolean {
	return pathname === "/wallet" || pathname.startsWith("/wallet/");
}

/**
 * The middle-nav lane on every `/wallet*` route: the wallet's pages and its settings. It paints in the
 * first byte from the read its page's handler already made and kept on `state`
 * ({@link walletLaneSeedFor}), so its links name the same wallet the page describes, and it reads
 * nothing itself.
 *
 * A failed read still renders the lane: its page links are the way around the wallet, and the page body
 * beside it already says the wallet could not be reached. Server-only; never imported by an island.
 */
export function walletLaneFor(
	url: URL,
	context: UserContext,
	state: Pick<State, "walletLane">,
): ComponentChildren {
	if (!isWalletPath(url.pathname)) return null;
	const view = viewOfPath(url.pathname);
	// A retired deep-page address is a redirect and never renders; no lane for it.
	if (!view) return null;

	const query = walletQueryFrom(url.searchParams, context);
	const { overview, active } = walletLaneSeedFor(url, state);
	return (
		<WalletLane
			view={view}
			wallet={active ? walletParam(active.scope, active.id) : query.wallet ?? "personal"}
			display={active?.available.currency ||
				toDisplayCurrency(query.display ?? context.displayCurrency)}
			flow={url.searchParams.has("flow") ? toFlowPeriod(url.searchParams.get("flow")) : null}
			currency={overview?.currencies.find((entry) => entry.selected)?.currency ?? null}
		/>
	);
}

/**
 * The wallet's lane is a fixed icon rail: four pages need no more, and the hero and the board take the
 * width. `fixed-rail` neither reads nor writes the reader's stored lane width, so the lane they set
 * elsewhere is as they left it when they go back.
 */
export function walletLaneOptionsFor(
	url: URL,
): Pick<MiddleNavSplitterProps, "mode"> | undefined {
	return isWalletPath(url.pathname) ? { mode: "fixed-rail" } : undefined;
}
