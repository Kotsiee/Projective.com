import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { SelectButton, ToggleSwitch } from "@projective/ui/fields";
import { InlineNotice } from "@projective/ui/feedback";
import type {
	ProfileSavePatch,
	ProfileSettings,
	ProfileVisibility,
} from "@projective/types/profile";
import type { SettingsSectionDataOf } from "@projective/types/settings";
import { ProfileService } from "@features/profile/core/ProfileService.ts";
import {
	VISIBILITY_DEFINITIONS,
	VisibilityHelp,
} from "@features/profile/components/VisibilityHelp.tsx";
import {
	IDLE,
	OutLink,
	type SaveState,
	SaveStatus,
	SectionHead,
	SettingsBlock,
	SettingsRow,
	useSynced,
} from "../SettingsParts.tsx";
import { sectionMeta } from "../../core/settings-registry.ts";
import { UserStatusPicker } from "@web/features/shell/components/UserStatusPicker.tsx";
import { seedPresence } from "@web/features/shell/core/presence-state.ts";

/**
 * Settings → Profile (Decision #150): who can find the profile and what its public page shows — the
 * one home of these four settings since the profile is edited in place (Decision #439), saved through
 * the profile's own route (`POST /api/profile/[handle]/save`, `org.save_profile`), so there is one
 * write path. Everything else about the profile (story, skills, showcase) is edited on the profile
 * page itself, which this section links to and which opens it as the contextual modal.
 *
 * Its Status block (Decision #701) is the status picker at page density: the status, its note, when it
 * clears, and "Show status publicly". It writes through the shared presence store
 * (`PUT /api/user/presence`), so the header's dot agrees the moment it changes.
 */

const VISIBILITY_OPTIONS = [
	{ label: "Public", value: "public" },
	{ label: "Unlisted", value: "unlisted" },
	{ label: "Private", value: "private" },
];

/** What each visibility means: the same sentences its `?` explains (Decision #690). */
const VISIBILITY_COPY = VISIBILITY_DEFINITIONS;

function Switch(
	props: {
		label: string;
		value: boolean;
		disabled: boolean;
		onChange: (on: boolean) => void;
		descId: string;
	},
): JSX.Element {
	const sig = useSynced(props.value);
	return (
		<ToggleSwitch
			value={sig}
			disabled={props.disabled}
			aria-label={props.label}
			aria-describedby={props.descId}
			onValueChange={props.onChange}
		/>
	);
}

export interface ProfileSectionProps {
	data: SettingsSectionDataOf<"profile">;
	/** An under-18 account: its profile stays unlisted or private, so "Public" is not offered (Decision #208). */
	restricted: boolean;
}

export function ProfileSection(props: ProfileSectionProps): JSX.Element {
	const meta = sectionMeta("profile");
	const visibility = useSignal<ProfileVisibility | null>(props.data.visibility);
	const settings = useSignal<ProfileSettings | null>(props.data.settings);
	const status = useSignal<SaveState>(IDLE);
	const handle = props.data.handle;
	const visibilityBound = useSynced<string>(visibility.value ?? "public");
	useSignalEffect(() => {
		seedPresence(props.data.presence);
	});

	if (!handle || !visibility.value || !settings.value) {
		return (
			<div class="stg-section">
				<SectionHead title={meta.label} description={meta.description} />
				<InlineNotice align="start" text="Your profile settings couldn't be loaded just now." />
				{handle ? <OutLink href={`/${handle}`}>Open your profile</OutLink> : null}
			</div>
		);
	}

	async function save(patch: ProfileSavePatch, revert: () => void): Promise<void> {
		status.value = { tone: "busy", text: "Saving…" };
		const res = await ProfileService.save(handle!, patch);
		if (res.ok && res.data) {
			visibility.value = res.data.model.visibility;
			settings.value = res.data.model.settings;
			status.value = { tone: "saved", text: "Saved." };
		} else {
			revert();
			status.value = { tone: "error", text: res.message ?? "Your profile couldn't be saved." };
		}
	}

	function setVisibility(next: ProfileVisibility): void {
		const before = visibility.peek();
		visibility.value = next;
		save({ visibility: next }, () => (visibility.value = before));
	}

	function setSwitch(key: keyof ProfileSettings, on: boolean): void {
		const before = settings.peek();
		settings.value = { ...before!, [key]: on };
		save({ settings: { [key]: on } }, () => (settings.value = before));
	}

	const s = settings.value;
	const busy = status.value.tone === "busy";

	return (
		<div class="stg-section">
			<SectionHead title={meta.label} description={meta.description} />

			<SettingsBlock anchor="visibility" title="Discovery visibility">
				<SettingsRow
					label="Who can find you"
					descId="stg-visibility-desc"
					description={
						<>
							{VISIBILITY_COPY[visibility.value]} <VisibilityHelp />
						</>
					}
					control={
						<SelectButton
							options={props.restricted
								? VISIBILITY_OPTIONS.filter((o) => o.value !== "public")
								: VISIBILITY_OPTIONS}
							value={visibilityBound}
							disabled={busy}
							aria-label="Profile visibility"
							aria-describedby="stg-visibility-desc"
							onValueChange={(next) => setVisibility(next as ProfileVisibility)}
						/>
					}
				/>
			</SettingsBlock>

			<SettingsBlock
				anchor="status"
				title="Status & availability visibility"
				description="Whether your status follows your calendar and working hours, what it says now, and whether people who open your profile see it."
			>
				<UserStatusPicker
					density="page"
					idPrefix="stg-status"
					hours={props.data.presenceHours ?? null}
					load={props.data.presenceLoad ?? null}
				/>
			</SettingsBlock>

			<SettingsBlock anchor="local-time" title="Local time & location">
				<SettingsRow
					label="Show my local time"
					descId="stg-localtime-desc"
					description="A live clock beside your availability, so clients know if it's a good time."
					control={
						<Switch
							label="Show my local time"
							descId="stg-localtime-desc"
							value={s.showLocalTime}
							disabled={busy}
							onChange={(on) => setSwitch("showLocalTime", on)}
						/>
					}
				/>
				<SettingsRow
					label="Show my city"
					descId="stg-location-desc"
					description="Your city and country under your name."
					control={
						<Switch
							label="Show my city"
							descId="stg-location-desc"
							value={s.showLocation}
							disabled={busy}
							onChange={(on) => setSwitch("showLocation", on)}
						/>
					}
				/>
			</SettingsBlock>

			<SettingsBlock anchor="photo" title="Photo zoom">
				<SettingsRow
					label="Let visitors open my photo full size"
					descId="stg-photo-desc"
					description="Off keeps your photo at the size it's shown on the page."
					control={
						<Switch
							label="Let visitors open my photo full size"
							descId="stg-photo-desc"
							value={s.allowAvatarExpand}
							disabled={busy}
							onChange={(on) => setSwitch("allowAvatarExpand", on)}
						/>
					}
				/>
			</SettingsBlock>

			<OutLink href={`/${handle}`}>Edit your public profile on the page</OutLink>
			<SaveStatus state={status.value} />
		</div>
	);
}
