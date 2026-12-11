import type { JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import { useScreenShareActive } from "@projective/ui/utils/screen-share";
import { setScreenShareMode } from "@web/features/shell/core/screen-share-request.ts";

/** The mark's accessible name: what it says, then what a press does (DESIGN_SYSTEM.md §B.14 item 4). */
export const SCREEN_SHARE_INDICATOR_LABEL = "Screen sharing mode on, turn off";

/**
 * ScreenShareIndicator — the top bar's reminder that screen sharing mode is on (Decision #297): one
 * icon-only toggle button (`eye-off`, `aria-pressed="true"`), drawn only while the mode is on, from
 * the first byte (it resolves the request's context on the server and the store once hydrated). A
 * press asks the bridge to turn the mode off. It is a control, so it may be contained (§B.11).
 *
 * It is a plain `<button>` dressed by its host's own icon-button class (`shell-util__btn` in the
 * signed-in tray, `site-header__share` in the public header), so it sits beside its neighbours at
 * their size, and the landing's header island pulls in no field package for it.
 */
export function ScreenShareIndicator(props: { class: string }): JSX.Element | null {
	const active = useScreenShareActive();
	if (!active) return null;
	return (
		<button
			type="button"
			class={props.class}
			aria-pressed="true"
			aria-label={SCREEN_SHARE_INDICATOR_LABEL}
			title="Screen sharing mode is on"
			onClick={() => setScreenShareMode(false)}
		>
			<Icon name="eye-off" />
		</button>
	);
}
