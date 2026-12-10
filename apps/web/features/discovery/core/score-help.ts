/**
 * score-help — where the score modals' footer link goes (Decision #716): one help page,
 * `/help/discovery-score`, for all three scores. It opens on a person's score at the top, a team's at
 * `#teams` and a business's at `#businesses`.
 *
 * The page's section ids come from here too, so the link and its targets cannot drift apart.
 */

// #region Address
/** The help page that explains every score. */
export const SCORE_HELP_PATH = "/help/discovery-score";

/** Whose score a link explains. */
export type ScoreHelpSubject = "freelancer" | "team" | "business";

/** Each subject's section on the help page. */
export const SCORE_HELP_ANCHOR: Readonly<Record<ScoreHelpSubject, string>> = {
	freelancer: "personal",
	team: "teams",
	business: "businesses",
};

/** The footer link's address: a person's score lands at the top, a team's or business's on its own section. */
export function scoreHelpHref(subject: ScoreHelpSubject): string {
	return subject === "freelancer"
		? SCORE_HELP_PATH
		: `${SCORE_HELP_PATH}#${SCORE_HELP_ANCHOR[subject]}`;
}

/** The footer link's words. */
export const SCORE_HELP_LABEL = "How scoring & optimization work";
// #endregion
