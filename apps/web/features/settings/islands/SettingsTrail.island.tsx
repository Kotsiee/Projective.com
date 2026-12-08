import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Breadcrumb } from "@projective/ui/navigation";
import type { SettingsSectionKey } from "@projective/types/settings";
import { sectionMeta } from "../core/settings-registry.ts";
import { onSettingsNav, onSettingsNavStart, type SettingsNavTarget } from "../core/settings-nav.ts";

// #region Stylesheet carrier
import "../styles/settings.css";
// #endregion

/**
 * SettingsTrail — the header band's breadcrumb (Decision #691): `Settings` on the console root and
 * `Settings / <section>` below it, the first crumb linking to `/settings`.
 *
 * An island only so a swap can move it first (Decision #699): when a swap starts, the swap host says
 * where it is going (`pj:settings-nav-start`) and the trail names the destination at once, as the lane
 * does; when the new body arrives (`pj:settings-nav`) it drops that and draws its own props again,
 * which the band's partial has by then replaced. It keeps no copy of its props in a signal, so it is
 * right whether Fresh revives it in place or mounts it anew (#51).
 */

export interface SettingsTrailProps {
	/** The section the page shows, or `null` on the console root. */
	section: SettingsSectionKey | null;
}

/** The trail's crumbs for a section, or for the root. */
function trailFor(section: SettingsSectionKey | null) {
	return section
		? [{ label: "Settings", url: "/settings" }, { label: sectionMeta(section).label }]
		: [{ label: "Settings" }];
}

export default function SettingsTrail(props: SettingsTrailProps): JSX.Element {
	/** Where a running swap is going; `null` when the page shows its own section. */
	const pending = useSignal<SettingsNavTarget | null>(null);

	useEffect(() => {
		const offStart = onSettingsNavStart((target) => {
			pending.value = target;
		});
		const offNav = onSettingsNav(() => {
			pending.value = null;
		});
		return () => {
			offStart();
			offNav();
		};
	}, []);

	const going = pending.value;
	const section = going ? going.section : props.section;
	return <Breadcrumb class="stg-crumbs" model={trailFor(section)} aria-label="Settings location" />;
}
