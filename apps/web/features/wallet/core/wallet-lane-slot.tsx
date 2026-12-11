import type { ComponentChildren } from "preact";
import type { UserContext } from "@projective/types/auth";
import { toDisplayCurrency } from "@projective/types/finance";
import type { State } from "@web/utils/state.ts";
import WalletLane from "../islands/WalletLane.island.tsx";
import { toFlowPeriod, viewOfPath, walletParam, walletQueryFrom } from "./wallet-model.ts";
import { walletLaneSeedFor } from "./wallet-ssr.ts";

/**
 * The middle-nav lane on every `/wallet*` route: the wallet's pages, its pots and standing schedules,
 * and its verification gate. It paints in the first byte from the read its page's handler already made
 * and kept on `state` ({@link walletLaneSeedFor}) — the overview, the resolved wallet and its schedules
 * — so the lane and the page describe the same wallet from one resolution, and the lane reads nothing.
 *
 * A failed read still renders the lane: its page links are the way around the wallet, and the page body
 * beside it already says the wallet could not be reached. Server-only; never imported by an island.
 */
export function walletLaneFor(
	url: URL,
	context: UserContext,
	state: Pick<State, "walletLane">,
): ComponentChildren {
	if (url.pathname !== "/wallet" && !url.pathname.startsWith("/wallet/")) return null;
	const view = viewOfPath(url.pathname);
	// A retired deep-page address is a redirect and never renders; no lane for it.
	if (!view) return null;

	const query = walletQueryFrom(url.searchParams, context);
	const { overview, active, schedules } = walletLaneSeedFor(url, state);
	return (
		<WalletLane
			overview={overview}
			schedules={schedules}
			view={view}
			wallet={active ? walletParam(active.scope, active.id) : query.wallet ?? "personal"}
			display={active?.available.currency ||
				toDisplayCurrency(query.display ?? context.displayCurrency)}
			flow={url.searchParams.has("flow") ? toFlowPeriod(url.searchParams.get("flow")) : null}
			currency={overview?.currencies.find((entry) => entry.selected)?.currency ?? null}
		/>
	);
}
