import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import type { SettingsSectionKey } from "@projective/types/settings";
import type { AttentionTone } from "../core/attention-model.ts";
import { announceSettingsNav } from "../core/settings-nav.ts";

/**
 * SettingsNavSync — the page body's report to the console's persistent parts (Decision #699). It lives
 * inside the `settings-body` partial, keyed per request, so it mounts once on the first paint and again
 * after every swap; on mount it announces the section its body rendered and the attention marks the
 * server read for it. The lane follows that (it sits outside both partials and would otherwise keep
 * the section and marks it was first drawn with), and the swap host ends the swap on it.
 *
 * It draws nothing visible, but it renders a hidden element: an island that returns `null` has no node
 * to hydrate against, and never mounts.
 */

export interface SettingsNavSyncProps {
	/** The section the body shows, or `null` on the hub. */
	section: SettingsSectionKey | null;
	/** Each section's attention mark, read for this request. */
	marks: Partial<Record<SettingsSectionKey, AttentionTone>>;
	/** The name the arrival is announced by. */
	label: string;
}

export default function SettingsNavSync(props: SettingsNavSyncProps): JSX.Element {
	useEffect(() => {
		announceSettingsNav({ section: props.section, marks: props.marks, label: props.label });
	}, []);
	return <span hidden aria-hidden="true" data-settings-nav={props.section ?? "index"} />;
}
