/**
 * screen-share-request — how a control asks for screen sharing mode to change (Decision #297), with no
 * imports, so a header island (the account menu row, the top-bar mark, the marketing header) carries
 * nothing of the bridge's sweep. `ScreenShareBridge` is the one owner that applies a request;
 * `screen-share-state.ts` re-exports this module.
 */

/** The `document` event every control (and devtools) turns the mode on or off with. */
export const SCREEN_SHARE_EVENT = "pj:screen-share";

/** The detail of a {@link SCREEN_SHARE_EVENT}. `active` omitted means "toggle". */
export interface ScreenShareRequest {
	active?: boolean;
}

/**
 * Ask the bridge to turn screen sharing mode on (`true`), off (`false`) or over (omitted). The
 * bridge applies it synchronously, inside this call.
 */
export function setScreenShareMode(active?: boolean): void {
	if (typeof document === "undefined") return;
	document.dispatchEvent(
		new CustomEvent<ScreenShareRequest>(SCREEN_SHARE_EVENT, { detail: { active } }),
	);
}
