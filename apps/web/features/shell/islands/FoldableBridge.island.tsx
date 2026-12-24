import { useEffect } from "preact/hooks";
import { bindFoldState } from "@web/features/shell/core/foldable-state.ts";
import { bindFoldScrollAnchor } from "@web/features/shell/core/fold-scroll-anchor.ts";

/**
 * FoldableBridge — says how a foldable is being held on the shell root (`data-posture`, `data-segments`,
 * `data-fold-axis`) and keeps the reader's place in the page as that changes (DESIGN_SYSTEM.md §D.16).
 *
 * It renders **nothing** and holds no part of the shell's running state: `ShellHost`'s poller and drawers
 * are another island, so a fold cannot restart them. Both shells mount it on every page, in `focus` chrome
 * too, where the page is a step of a checkout.
 */
export default function FoldableBridge(): null {
	useEffect(() => {
		const unbind = bindFoldState();
		const release = bindFoldScrollAnchor();
		return () => {
			release();
			unbind();
		};
	}, []);
	return null;
}
