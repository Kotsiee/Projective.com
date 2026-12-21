/** How long a leaving overlay is waited for before the action runs regardless. */
const LEAVE_TIMEOUT_MS = 1000;
const POLL_MS = 40;

/**
 * Whether the overlay is still leaving: its panel is in the document, or the page behind it is still
 * `inert`. Both, because the focus trap lifts `inert` and hands focus back a moment after the panel has
 * gone, and a field cannot take focus until it has.
 */
function leaving(overlay: string | Element): boolean {
	const present = typeof overlay === "string"
		? document.querySelector(overlay) !== null
		: overlay.isConnected;
	return present ||
		(document.querySelector("main")?.closest("[inert]") ?? null) !== null;
}

/**
 * Run `act` once `overlay` (its element, or a selector that matches it) has left and the page behind it is usable again.
 *
 * An overlay hands focus back to its opener as it goes, so an action that moves focus or scrolls the
 * page before then is undone by that hand-back, or lands on a page still marked `inert`. Close the
 * overlay first, then call this. It polls rather than waiting for a transition event, which a background
 * tab never delivers, and gives up waiting after a second.
 */
export function afterOverlay(overlay: string | Element, act: () => void): void {
	const started = Date.now();
	const wait = () => {
		if (leaving(overlay) && Date.now() - started < LEAVE_TIMEOUT_MS) {
			setTimeout(wait, POLL_MS);
			return;
		}
		act();
	};
	setTimeout(wait, POLL_MS);
}
