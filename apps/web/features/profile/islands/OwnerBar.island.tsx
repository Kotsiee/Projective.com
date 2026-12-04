import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { openSettings } from "@features/settings/core/settings-bridge.ts";
import "../styles/profile.css";
import { SETTINGS_ANCHOR } from "../core/owner-edit.ts";

/**
 * OwnerBar — the inline-end of the owner's one-row utility bar above their own `/[handle]` (Decision
 * #687, refining #439): the same 40px circular Settings button `/home` carries in its corner
 * (neutral, outlined, icon-only), opening the account-level settings that are not edited on the page
 * — Settings → Profile as the contextual modal, or a workspace's console Settings for a team or
 * business. The bar's inline-start is the Discovery Score's compact strip, a sibling island.
 *
 * The old line of explanation ("Visitors see this page without the edit buttons…") is gone: the
 * page shows the owner what is theirs to fill where it will be read. Only a real problem is said —
 * `note`, when the owner's editors could not be read.
 *
 * It also takes the one legacy address no block answers: `#privacy` (where `/[handle]/edit#privacy`
 * now lands) opens Settings → Profile, then leaves the address.
 */
export interface OwnerBarProps {
	/** A sentence for a real problem (the editors could not be read), else nothing. */
	note?: string | null;
	/** A team's or business's console Settings; absent, the person's own Settings → Profile. */
	consoleSettingsHref?: string | null;
	/** Whether this page is the person's own (Settings → Profile applies). */
	personal: boolean;
}

export default function OwnerBar(
	{ note, consoleSettingsHref, personal }: OwnerBarProps,
): JSX.Element | null {
	useEffect(() => {
		if (!personal || globalThis.location.hash !== `#${SETTINGS_ANCHOR}`) return;
		globalThis.history?.replaceState(
			globalThis.history.state,
			"",
			`${globalThis.location.pathname}${globalThis.location.search}`,
		);
		openSettings("profile");
	}, [personal]);

	const settings = personal
		? (
			<Button
				severity="neutral"
				variant="outlined"
				rounded
				iconOnly
				icon={<Icon name="settings" />}
				aria-label="Profile settings"
				title="Profile settings"
				aria-haspopup="dialog"
				onClick={() => openSettings("profile")}
			/>
		)
		: consoleSettingsHref
		? (
			<Button
				href={consoleSettingsHref}
				severity="neutral"
				variant="outlined"
				rounded
				iconOnly
				icon={<Icon name="settings" />}
				aria-label="Settings"
				title="Settings"
			/>
		)
		: null;
	if (!settings && !note) return null;
	return (
		<div class="pf-ownerbar__end">
			{note ? <p class="pf-ownerbar__note" role="status">{note}</p> : null}
			{settings}
		</div>
	);
}
