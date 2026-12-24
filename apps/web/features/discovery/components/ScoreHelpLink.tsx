import type { JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import { SCORE_HELP_LABEL } from "../core/score-help.ts";

/**
 * ScoreHelpLink — the score modals' footer link (Decision #716, replacing #690's inline
 * `How scoring works` disclosure): "How scoring & optimization work", then the registry's
 * `external-link` glyph. It goes to `/help/discovery-score`, or to the team's or business's own
 * section of it.
 *
 * The help page opens in a new tab, so the owner keeps their place in setup. The glyph says so, and
 * so does a visually hidden "(opens in a new tab)". It is a text link in the meta register, never a
 * button, because it leaves the surface rather than acting on it.
 */
export interface ScoreHelpLinkProps {
	/** `scoreHelpHref(subject)`: the page, or its `#teams` / `#businesses` section. */
	href: string;
	class?: string;
}

export function ScoreHelpLink({ href, class: className }: ScoreHelpLinkProps): JSX.Element {
	return (
		<a
			class={className ? `score-help-link ui-hit ${className}` : "score-help-link ui-hit"}
			href={href}
			target="_blank"
			rel="noopener"
		>
			<span>{SCORE_HELP_LABEL}</span>
			<Icon name="external-link" size="xs" class="score-help-link__glyph" />
			<span class="ui-visually-hidden">(opens in a new tab)</span>
		</a>
	);
}
