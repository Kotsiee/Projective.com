import type { ComponentChildren, JSX } from "preact";
// Aliased: the bare name would shadow TypeScript's `Partial<T>`, which the props below use.
import { Partial as SwapPartial } from "@projective/render/runtime";
import type { UserContext } from "@projective/types/auth";
import type { SettingsSectionKey } from "@projective/types/settings";
import type { AttentionTone } from "../core/attention-model.ts";
import { SETTINGS_BODY_PARTIAL, settingsViewLabel } from "../core/settings-nav.ts";
import SettingsSwap from "../islands/SettingsSwap.island.tsx";
import SettingsNavSync from "../islands/SettingsNavSync.island.tsx";

/**
 * SettingsBody — the frame every `/settings*` page body renders in (Decision #699): the hub, a
 * section's console and Verification & payouts alike, so a swap between any two of them finds the same
 * partial in the same place.
 *
 * - `.stg-frame` draws no box (`display: contents`): the body lays out exactly as it did unframed.
 * - `SettingsSwap` sits first, OUTSIDE the partial, so it persists across swaps and can hold the
 *   skeleton while one is in flight.
 * - The `settings-body` partial holds the body and its `SettingsNavSync`. The runtime reconciles a
 *   swapped partial's islands by position, so every island inside it must carry the request's
 *   `stamp` as its key (Decision #51): a new stamp forces a clean mount, never a re-used island
 *   holding the last section's signals. The page keys its own island with the bare stamp; the sync
 *   takes the stamp with a suffix, because two siblings may never share a key.
 */

/** A fresh key for one render of a console page; the islands inside its body carry it. */
export function settingsStamp(): string {
	return crypto.randomUUID();
}

export interface SettingsBodyProps {
	/** This render's {@link settingsStamp}. */
	stamp: string;
	/** The section the body shows, or `null` on the hub. */
	section: SettingsSectionKey | null;
	/** Each section's attention mark, read for this request — the lane follows them. */
	marks: Partial<Record<SettingsSectionKey, AttentionTone>>;
	context: UserContext;
	/** The page's own island, keyed with {@link SettingsBodyProps.stamp}. */
	children: ComponentChildren;
}

export function SettingsBody(props: SettingsBodyProps): JSX.Element {
	return (
		<div class="stg-frame">
			<SettingsSwap context={props.context} />
			<SwapPartial name={SETTINGS_BODY_PARTIAL}>
				<SettingsNavSync
					key={`${props.stamp}:nav`}
					section={props.section}
					marks={props.marks}
					label={settingsViewLabel(props.section)}
				/>
				{props.children}
			</SwapPartial>
		</div>
	);
}
