import type { JSX } from "preact";
import type { DiscoveryScore } from "@projective/types/explore";
import DiscoveryScoreStrip from "@features/discovery/islands/DiscoveryScoreStrip.island.tsx";
import type { SettingsSectionKey } from "../core/settings-registry.ts";
import SettingsTrail from "../islands/SettingsTrail.island.tsx";

// #region Stylesheet carrier
import "../styles/settings.css";
// #endregion

/** Props for {@link SettingsHeaderBand}. */
export interface SettingsHeaderBandProps {
	/** The section the page shows, or `null` on the `/settings` root. */
	section: SettingsSectionKey | null;
	/**
	 * The person's own Discovery Score for the band's strip, when they are a seller with one to show
	 * (an answer, or a failed read's sentence); `null` draws no strip.
	 */
	discovery: { score: DiscoveryScore | null; note: string | null; handle: string } | null;
}

/**
 * SettingsHeaderBand — the middle-nav HEADER band on every `/settings*` page (Decision #691): an
 * interactive Breadcrumb on the start side — `Settings` on the root, `Settings / <section>` below it,
 * the first crumb linking to `/settings` — and the compact Discovery Score strip on the end side
 * (`DiscoveryScoreStrip` `compact` `context="settings"`, whose next-step segment offers the identity or
 * payout step first). It replaces the trail every section page used to draw above its title (#346).
 *
 * The band contract (`.cal-band`, `/wallet`, `/files`): exactly `--shell-midnav-header-h` tall,
 * `--space-4` inline padding, transparent over the shell band's solid `--surface-1`. A height the band
 * cannot keep is not an option — the frame's seam is offset by exactly that token — so where the band
 * is too narrow for both, the strip steps out (the score stays one press away in the account
 * popover) and the trail keeps the row. The band itself is zero-JS; the trail (`SettingsTrail`) and
 * the strip hydrate as their own islands.
 *
 * The trail's one link (`Settings`) stays in the console, so its side opts into client navigation
 * (Decision #699): the crumb swaps the body in place, and the trail names a swap's destination as soon
 * as it starts. The strip's side does not — its links leave.
 */
export function SettingsHeaderBand(props: SettingsHeaderBandProps): JSX.Element {
	return (
		<div class="stg-band">
			<div class="stg-band__start" f-client-nav>
				<SettingsTrail section={props.section} />
			</div>
			{props.discovery && (
				<div class="stg-band__end">
					<DiscoveryScoreStrip
						score={props.discovery.score}
						note={props.discovery.note}
						subjectType="freelancer"
						handle={props.discovery.handle}
						compact
						context="settings"
					/>
				</div>
			)}
		</div>
	);
}
