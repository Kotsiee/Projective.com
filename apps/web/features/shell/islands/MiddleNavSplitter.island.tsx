import type { JSX } from "preact";
import {
	MiddleNavSplitter as Splitter,
	type MiddleNavSplitterProps,
} from "@projective/ui/navigation";
import { LocalKeys } from "@web/utils/storage-keys.ts";
import { MIDDLE_LANE_TOGGLE_EVENT } from "@web/utils/lane-events.ts";
import { writeLaneWidthCookie } from "@web/utils/lane-width-context.ts";

/** Props for the app's lane splitter: the package's, plus the width the server read. */
export interface AppMiddleNavSplitterProps extends MiddleNavSplitterProps {
	/**
	 * The SHARED lane's width as the server read it from the `pj.lane_w` cookie (`ctx.state.laneWidth`),
	 * or `null` when it could not. Ignored for a lane with its own `storageKey` (the entity view's
	 * article lane), whose width the cookie does not mirror.
	 */
	serverWidth?: number | null;
}

/**
 * Hydration wrapper for the package's drag-resizable Blue-lane Splitter (DESIGN_SYSTEM.md Part D.2).
 * Supplies the app's registered lane-width storage key so the portable package never hardcodes an
 * app key literal, and wires the shared collapse event so a lane's own footer toggle can shut/open the
 * rail. `publishWidthVar` hoists the live lane width onto `.ui-app-shell` so the nested-frame seam
 * (`.ui-shell-frame::after`) — which sits inline-start-adjacent to the lane but outside its subtree —
 * tracks drag/collapse in real time. Callers may still override any of these via props.
 *
 * **Zero-jitter first paint.** For the shared lane, the server's copy of the width (`serverWidth`)
 * becomes `initial`, so the SSR lane, its density band and the restored width are one number; with
 * no cookie the server render inherits the `:root` value `_app.tsx`'s pre-paint script restored
 * instead (`inheritWidthOnServer`). Every committed width is mirrored back into the cookie, so the
 * next response is painted right in the first byte.
 */
export default function MiddleNavSplitter(
	{ serverWidth = null, ...props }: AppMiddleNavSplitterProps,
): JSX.Element {
	const shared = !props.storageKey || props.storageKey === LocalKeys.MIDDLE_LANE_WIDTH;
	const firstPaint = shared
		? {
			initial: serverWidth ?? undefined,
			inheritWidthOnServer: serverWidth === null,
			onCommit: writeLaneWidthCookie,
		}
		: {};
	return (
		<Splitter
			storageKey={LocalKeys.MIDDLE_LANE_WIDTH}
			collapseEventName={MIDDLE_LANE_TOGGLE_EVENT}
			publishWidthVar="--shell-lane-w"
			{...firstPaint}
			{...props}
		/>
	);
}
