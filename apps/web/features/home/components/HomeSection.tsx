import type { ComponentChildren } from "preact";
import { Button } from "@projective/ui/fields";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";

/**
 * HomeSection — one unboxed region of `/home`: a section header in the label register (uppercase
 * `--text-xs`, `--fw-semibold`, `--text-secondary`) pulled toward its content and pushed `--space-7`
 * from the region above (§B.4.1), an optional aside (a fact or one link) at the inline end, then the
 * body. Never a box (§B.9): the canvas, space and the rows' own hairlines carry it.
 */
export interface HomeSectionProps {
	/** The heading's id stem; the section is labelled by it. */
	id: string;
	title: string;
	/** A fact beside the heading (a count, a MetaLine). */
	aside?: ComponentChildren;
	/** One way onward beside the heading, as a text link. */
	link?: { label: string; href: string };
	class?: string;
	children?: ComponentChildren;
}

export function HomeSection(props: HomeSectionProps) {
	const titleId = `${props.id}-title`;
	return (
		<section
			id={props.id}
			class={props.class ? `home-sec ${props.class}` : "home-sec"}
			aria-labelledby={titleId}
		>
			<header class="home-sec__head">
				<h2 id={titleId} class="home-sec__title">{props.title}</h2>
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
