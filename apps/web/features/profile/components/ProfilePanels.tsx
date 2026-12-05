import type { JSX } from "preact";
import { type ReviewStance, tabsFor } from "../core/profile-model.ts";
import type { OwnerContext } from "../core/owner-ssr.ts";
import type { ProfilePanels as Panels } from "../core/profile-ssr.ts";
import { ProfileTabContent } from "./ProfileTabContent.tsx";
import type { ProfileTab, ProfileView } from "../types/profile-types.ts";

/**
 * ProfilePanels — every section of a profile, server-rendered beneath the tab bar (Decision #689):
 * one `[data-pf-panel]` per section the profile's kind has, all but the active one `hidden`, so the
 * {@link ProfileTabs} island switches sections in place — no document load, no flicker, no jump. A
 * section whose read failed says so in its own panel; the others are unaffected.
 *
 * `hidden` removes an inactive panel from the accessibility tree and the tab order as well as from
 * view, so a reader meets one section at a time, exactly as with one route per section.
 */
export interface ProfilePanelsProps {
	profile: ProfileView;
	/** The section the address names — the one panel shown on the first paint. */
	active: ProfileTab;
	panels: Panels;
	authed: boolean;
	/** Reviews only — the stance the URL asked for (`?as=`). */
	reviewStance?: ReviewStance;
	/** The owner's rights and stored model; `null` for a visitor. */
	owner?: OwnerContext | null;
}

export function ProfilePanels(props: ProfilePanelsProps): JSX.Element {
	const { profile, active, panels } = props;
	return (
		<>
			{tabsFor(profile.kind).filter((tab) => tab in panels).map((tab) => {
				const payload = panels[tab] ?? null;
				return (
					<div key={tab} class="pf-tabpanel__pane" data-pf-panel={tab} hidden={tab !== active}>
						{payload
							? (
								<ProfileTabContent
									profile={profile}
									tab={tab}
									payload={payload}
									authed={props.authed}
									reviewStance={tab === "reviews" ? props.reviewStance : undefined}
									owner={props.owner}
								/>
							)
							: (
								<p class="pf-empty__note" role="status">
									This section can't be loaded right now. Try again in a moment.
								</p>
							)}
					</div>
				);
			})}
		</>
	);
}
