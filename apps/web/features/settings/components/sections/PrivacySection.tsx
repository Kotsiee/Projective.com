import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { ToggleSwitch } from "@projective/ui/fields";
import { Kbd } from "@projective/ui/utils";
import { useScreenShareActive } from "@projective/ui/utils/screen-share";
import type { SettingsSectionDataOf } from "@projective/types/settings";
import { setScreenShareMode } from "@features/shell/core/screen-share-request.ts";
import { screenShareChordOff } from "@features/shell/core/screen-share-state.ts";
import { isAppleDevice } from "@features/shell/core/shortcuts.ts";
import { BlockedPeopleList } from "@features/blocks/components/BlockedPeopleList.tsx";
import { SectionHead, SettingsBlock, SettingsRow, useSynced } from "../SettingsParts.tsx";
import { sectionMeta } from "../../core/settings-registry.ts";
import { PromotionsBlock } from "./privacy/PromotionsBlock.tsx";

/**
 * Settings → Privacy & screen sharing (Decision #297): the one switch for screen sharing mode,
 * with a plain account of what it hides and what it cannot, and Blocked people (Decision #749):
 * everyone the viewer has blocked, each with Unblock, read from the account when the block first
 * renders, and Promoted listings (Decision #770), whose choice saves to the account. The screen sharing
 * mode is per device and saves nowhere: the switch asks the
 * bridge (`setScreenShareMode`), which applies it to every tab at once, and reads the device's
 * store back, so the chord, the account menu and another tab move it too. The server render reads
 * the request's own value ({@link PrivacySectionProps.data}), which the store agrees with once
 * hydrated.
 */

export interface PrivacySectionProps {
	data: SettingsSectionDataOf<"privacy">;
}

/** The chord's keys as `Kbd` chips, per platform (one hint string, Decision #297 (E)(a)). */
function chordKeys(apple: boolean): string[] {
	return apple ? ["⌘", "⇧", "S"] : ["Ctrl", "Shift", "S"];
}

export function PrivacySection(props: PrivacySectionProps): JSX.Element {
	const meta = sectionMeta("privacy");
	const live = useScreenShareActive();
	// The server paints the request's own reading; the browser follows the device's store.
	const on = useSynced(typeof document === "undefined" ? props.data.screenShare : live);
	const keys = useSignal<string[] | null>(null);

	// The hint is read once hydrated: the server cannot tell an Apple device, and the reader may
	// have switched the chord off under Keyboard shortcuts.
	useEffect(() => {
		if (screenShareChordOff()) return;
		const nav = globalThis.navigator;
		keys.value = chordKeys(isAppleDevice(nav.platform || nav.userAgent));
	}, []);

	return (
		<div class="stg-section">
			<SectionHead title={meta.label} description={meta.description} />

			<SettingsBlock
				anchor="screen-share"
				title="Screen sharing mode"
				description="For streams, demos and client calls. It changes what this screen shows, never what you can do."
			>
				<SettingsRow
					label="Screen sharing mode"
					descId="stg-share-desc"
					description={
						<>
							Amounts show as dots. Email addresses and phone numbers are blocked out, thumbnails
							blur, and client names and meeting links are left out. It stays on in every tab on
							this device until you turn it off, and is never saved to your account.
							{keys.value
								? (
									<>
										{" "}Press <Kbd keys={keys.value} size="sm" />{" "}
										anywhere to switch it, even while you type.
									</>
								)
								: null}
						</>
					}
					control={
						<ToggleSwitch
							value={on}
							aria-label="Screen sharing mode"
							aria-describedby="stg-share-desc"
							onValueChange={(next) => setScreenShareMode(next)}
						/>
					}
				/>
				<p class="stg-note">
					It can't tell when you start sharing, so turn it on first. It doesn't cover your
					computer's own notifications: turn on Do Not Disturb (Focus on a Mac) while you share. You
					can still check an amount before you pay: press and hold Show beside it.
				</p>
			</SettingsBlock>

			<SettingsBlock
				anchor="blocked"
				title="Blocked people"
				description="They can't message you, share files with you, invite you or follow you, and you can't do those things with them. Projects, teams and businesses you're both in carry on. They're never told."
			>
				<BlockedPeopleList />
			</SettingsBlock>

			<PromotionsBlock />
		</div>
	);
}
