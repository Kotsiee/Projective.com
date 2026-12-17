import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Message } from "@projective/ui/feedback";
import { Button, ToggleSwitch } from "@projective/ui/fields";
import type { PromotionPreference } from "@projective/types/explore";
import {
	IDLE,
	type SaveState,
	SaveStatus,
	SettingsBlock,
	SettingsRow,
} from "../../SettingsParts.tsx";
import { SettingsService } from "../../../core/SettingsService.ts";

/**
 * PromotionsBlock — Settings → Privacy's Promoted listings (Decision #770): how a promoted listing is
 * chosen, and the switch that stops the viewer's own activity choosing any on their Explore home. Read from
 * the account when the block first renders. The switch exists only while activity is used for anybody; until
 * then the block says plainly that it is not.
 */
export function PromotionsBlock(): JSX.Element {
	const preference = useSignal<PromotionPreference | null>(null);
	const refused = useSignal<string | null>(null);
	const status = useSignal<SaveState>(IDLE);

	async function load(): Promise<void> {
		refused.value = null;
		const res = await SettingsService.promotionPreference();
		if (res.ok) preference.value = res.data;
		else refused.value = res.message;
	}

	useEffect(() => {
		void load();
	}, []);

	async function save(next: boolean): Promise<void> {
		const before = preference.peek();
		if (!before) return;
		preference.value = { ...before, personalised: next };
		status.value = { tone: "busy", text: "Saving…" };
		const res = await SettingsService.savePromotionPreference(next);
		if (!res.ok) {
			preference.value = before;
			status.value = { tone: "error", text: res.message };
			return;
		}
		preference.value = res.data;
		status.value = { tone: "saved", text: "Saved." };
	}

	const now = preference.value;
	let body: JSX.Element;
	if (refused.value) {
		body = (
			<>
				<Message severity="danger" variant="subtle" size="sm">{refused.value}</Message>
				<Button
					label="Try again"
					severity="secondary"
					variant="text"
					size="sm"
					onClick={() => void load()}
				/>
			</>
		);
	} else if (!now) {
		body = <p class="stg-note" aria-busy="true">Loading your choice…</p>;
	} else if (!now.offered) {
		body = (
			<p class="stg-note">
				They're chosen by your search, not by what you've looked at or bought, so there's nothing to
				turn off.
			</p>
		);
	} else {
		body = (
			<>
				<SettingsRow
					label="Use my activity"
					descId="stg-promo-desc"
					description="Your Explore home can promote listings like the ones you've opened, saved or bought. Searches never use this."
					control={
						<ToggleSwitch
							value={now.personalised}
							aria-label="Use my activity to choose promoted listings"
							aria-describedby="stg-promo-desc"
							onValueChange={(next) => void save(next)}
						/>
					}
				/>
				<SaveStatus state={status.value} />
			</>
		);
	}

	return (
		<SettingsBlock
			anchor="promotions"
			title="Promoted listings"
			description="Sellers can promote a listing beside searches it matches. It's always labelled Promoted, and it never changes the order of the other results. Choose Hide on one and you won't see it promoted for 90 days."
		>
			{body}
		</SettingsBlock>
	);
}
