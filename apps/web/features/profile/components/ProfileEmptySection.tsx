import type { JSX } from "preact";
import { TAB_LABEL } from "../core/profile-model.ts";
import { tabIcon } from "./profile-glyphs.tsx";
import type { ProfileKind, ProfileTab } from "../types/profile-types.ts";

/**
 * ProfileEmptySection — a profile section with nothing in it, as a VISITOR reads it (Decision #96):
 * the section's glyph, "No experience yet", and the one sentence that says what the section is for.
 * Shared by the server dispatcher (`ProfileTabContent`) and the owner's islands, which draw it in
 * Visitor preview (Decision #689) so the owner sees exactly what a visitor would.
 */

/** What the section is FOR, in the visitor's terms — the one sentence the empty state teaches. */
const EMPTY_NOTE: Record<ProfileTab, string> = {
	work: "Completed projects and selected work — what this profile has shipped.",
	experience: "Roles held, qualifications earned, and the certifications behind them.",
	reviews: "Reviews arrive once an engagement completes — on both sides of it.",
	posts: "Written pieces — process notes, case studies, guides.",
};

/**
 * A business's own sentences where the generic one would mislead (Decision #244): it ships nothing
 * itself — it commissions — and it is reviewed from one side only.
 */
const BUSINESS_EMPTY_NOTE: Partial<Record<ProfileTab, string>> = {
	work: "Projects it commissioned and the people behind it.",
	reviews: "Freelancers review a business once an engagement completes.",
};

/**
 * A team's own sentence for its Reviews (Teams P1): it is reviewed as a whole, by its clients, and
 * its members' personal reviews live on their own pages.
 */
const TEAM_EMPTY_NOTE: Partial<Record<ProfileTab, string>> = {
	reviews: "Clients review the team as a whole once an engagement completes.",
};

/** The empty state's sentence for a section on a profile of `kind`. */
export function emptyNoteFor(tab: ProfileTab, kind: ProfileKind): string {
	const own = kind === "business"
		? BUSINESS_EMPTY_NOTE[tab]
		: kind === "team"
		? TEAM_EMPTY_NOTE[tab]
		: undefined;
	return own ?? EMPTY_NOTE[tab];
}

export function ProfileEmptySection(
	{ tab, kind, class: className }: { tab: ProfileTab; kind: ProfileKind; class?: string },
): JSX.Element {
	return (
		<div class={className ? `pf-empty ${className}` : "pf-empty"}>
			<span class="pf-empty__mark" aria-hidden="true">{tabIcon(tab)}</span>
			<span class="pf-empty__title">No {TAB_LABEL[tab].toLowerCase()} yet</span>
			<p class="pf-empty__note">{emptyNoteFor(tab, kind)}</p>
		</div>
	);
}
