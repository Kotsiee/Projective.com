import type { ComponentChildren } from "preact";
import { Button } from "@projective/ui/fields";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon, type IconName } from "@projective/ui/icons";
import HomeHint from "../islands/HomeHint.island.tsx";

/**
 * HomeSection — one region of `/home`: a section header in the label register (uppercase
 * `--text-xs`, `--fw-semibold`, `--text-secondary`) pulled toward its content, an optional aside (a
 * fact or one link) at the inline end, then the body.
 *
 * On the canvas it is unboxed (§B.9): space and the rows' own hairlines carry it. As a bento `tile`
 * (Decision #680) it is one solid `--surface-1` step with the card tokens' padding and radius and no
 * border (§B.4: tint OR one hairline) — and so it never holds a card of its own (§B.9.7): a region of
 * cards, like Active work, stays on the canvas.
 */
export interface HomeSectionProps {
	/** The heading's id stem; the section is labelled by it. */
	id: string;
	title: string;
	/** A fact beside the heading (a count, a MetaLine). */
	aside?: ComponentChildren;
	/** One way onward beside the heading, as a text link. */
	link?: { label: string; href: string };
	/** Draw the region as a bento tile: a solid tonal step, never a bordered box. */
	tile?: boolean;
	/**
	 * What the section is for and how it works, as plain text: a `?` `HintPopover` beside the heading
	 * (Decision #715), the same text kept in the DOM as the section's description.
	 */
	hint?: string;
	class?: string;
	children?: ComponentChildren;
}

export function HomeSection(props: HomeSectionProps) {
	const titleId = `${props.id}-title`;
	const hintId = props.hint ? `${props.id}-hint` : undefined;
	return (
		<section
			id={props.id}
			class={["home-sec", props.tile ? "home-sec--tile" : null, props.class].filter(Boolean).join(
				" ",
			)}
			aria-labelledby={titleId}
			aria-describedby={hintId}
		>
			<header class="home-sec__head">
				{props.hint
					? (
						<div class="home-sec__heading">
							<h2 id={titleId} class="home-sec__title">{props.title}</h2>
							<HomeHint label={`About ${props.title}`} text={props.hint} />
							<span id={hintId} class="ui-visually-hidden">{props.hint}</span>
						</div>
					)
					: <h2 id={titleId} class="home-sec__title">{props.title}</h2>}
				{props.aside || props.link
					? (
						<div class="home-sec__aside">
							{props.aside}
							{props.link
								? (
									<Button
										href={props.link.href}
										variant="text"
										size="sm"
										label={props.link.label}
										icon={<Icon name="arrow-right" />}
										iconPos="right"
										class="home-sec__link"
									/>
								)
								: null}
						</div>
					)
					: null}
			</header>
			{props.children}
		</section>
	);
}

/** A section's read that failed: its own sentence, in its own place. */
export function HomeNotice({ text }: { text: string }) {
	return <InlineNotice align="start" text={text} />;
}

/** Props for {@link HomeEmpty}. */
export interface HomeEmptyProps {
	icon: IconName;
	/** One line: what is (not) here. */
	title: string;
	/**
	 * At most one short line. Explanations belong in the section's `hint` (Decision #715), so most
	 * empty states are the icon and the title alone.
	 */
	text?: string | null;
	/** The one way onward, as a text link. */
	action?: { label: string; href: string } | null;
}

/**
 * HomeEmpty — a region with nothing in it yet (Decision #680): a 36px circular `--surface-2` badge
 * holding the region's glyph, a one-line title, one sentence, and at most one text link onward. Calm,
 * not an error: a failed read is a {@link HomeNotice} instead.
 */
export function HomeEmpty(props: HomeEmptyProps) {
	return (
		<div class="home-empty">
			<span class="home-empty__badge" aria-hidden="true">
				<Icon name={props.icon} size="sm" />
			</span>
			<div class="home-empty__body">
				<p class="home-empty__title">{props.title}</p>
				{props.text ? <p class="home-empty__text">{props.text}</p> : null}
				{props.action
					? (
						<Button
							href={props.action.href}
							variant="text"
							size="sm"
							label={props.action.label}
							icon={<Icon name="arrow-right" />}
							iconPos="right"
							class="home-empty__action"
						/>
					)
					: null}
			</div>
		</div>
	);
}
