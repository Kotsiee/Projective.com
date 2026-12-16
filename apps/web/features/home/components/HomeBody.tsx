import type { ComponentChildren, JSX } from "preact";
import { Partial } from "@projective/render/runtime";
import type { HomeTab } from "@projective/types/home";
import {
	HOME_BODY_PARTIAL,
	homeIslandKey,
	HomeStampContext,
	homeTabLabel,
} from "../core/home-nav.ts";
import HomeSwap from "../islands/HomeSwap.island.tsx";
import HomeNavSync from "../islands/HomeNavSync.island.tsx";

/**
 * HomeBody — the frame every `/home` tab body renders in (Decision #704, on #699's rules), so a swap
 * between any two tabs finds the same partial in the same place.
 *
 * - `.home-frame` draws no box (`display: contents`): the body lays out as a child of `.home` exactly
 *   as it did unframed.
 * - `HomeSwap` sits first, OUTSIDE the partial, so it persists across swaps and can hold the skeleton
 *   while one is in flight.
 * - The `home-body` partial holds the tab's view and its `HomeNavSync`. The runtime reconciles a
 *   swapped partial's islands by position, so every island inside it carries a key built from the
 *   request's `stamp` (Decision #51), read through `HomeStampContext` (`homeIslandKey`): a new
 *   stamp forces a clean mount, never a re-used island holding the last tab's signals.
 *
 * The band and the page tabs are not here: they are the same on every tab and persist.
 */

export interface HomeBodyProps {
	/** This render's stamp (`homeStamp`). */
	stamp: string;
	/** The tab the body shows. */
	tab: HomeTab;
	/** Whether the home is a seller's, for the swap's placeholders. */
	seller: boolean;
	/** Whether the home is a person's own, whose Analytics counts their work in hand. */
	person: boolean;
	/** The tab's view. */
	children: ComponentChildren;
}

export function HomeBody(props: HomeBodyProps): JSX.Element {
	return (
		<div class="home-frame">
			<HomeSwap seller={props.seller} person={props.person} />
			<Partial name={HOME_BODY_PARTIAL}>
				<HomeStampContext.Provider value={props.stamp}>
					<HomeNavSync
						key={homeIslandKey(props.stamp, "nav")}
						tab={props.tab}
						label={homeTabLabel(props.tab)}
					/>
					{props.children}
				</HomeStampContext.Provider>
			</Partial>
		</div>
	);
}
