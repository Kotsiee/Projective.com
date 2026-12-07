import type { JSX } from "preact";
import type { ProfileVisibility } from "@projective/types/profile";
import { HelpTip } from "./HelpTip.tsx";

/**
 * VisibilityHelp — the profile-visibility `?` (Decision #690): what Public, Unlisted and Private
 * mean, in one place, wherever the choice is offered — the Phase 2 completion modal, the Profile
 * Settings modal and `/settings/profile`. The copy is {@link VISIBILITY_DEFINITIONS}, so the three
 * never drift.
 */

/** Each visibility in one sentence. */
export const VISIBILITY_DEFINITIONS: Readonly<Record<ProfileVisibility, string>> = {
	public: "Listed in Explore and search. Anyone can open it.",
	unlisted: "Hidden from Explore and search; anyone with your link can open it.",
	private: "Only you can see your profile.",
};

const ORDER: readonly { value: ProfileVisibility; label: string }[] = [
	{ value: "public", label: "Public" },
	{ value: "unlisted", label: "Unlisted" },
	{ value: "private", label: "Private" },
];

export function VisibilityHelp(props: { class?: string }): JSX.Element {
	return (
		<HelpTip label="About profile visibility" class={props.class}>
			<dl class="help-tip__defs">
				{ORDER.map((o) => (
					<div key={o.value}>
						<dt>{o.label}</dt>
						<dd>{VISIBILITY_DEFINITIONS[o.value]}</dd>
					</div>
				))}
			</dl>
		</HelpTip>
	);
}
