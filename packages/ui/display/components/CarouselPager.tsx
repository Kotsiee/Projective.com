import type { JSX } from "preact";
import "../styles/snap-carousel.css";
import { cx } from "../../core/cx.ts";
import { Tooltip } from "../../feedback/islands/Tooltip.tsx";
import { Icon } from "../../icons/mod.ts";

/**
 * CarouselPager — the pagination rail of the ONE horizontal media carousel engine
 * (`useSnapCarousel`, DESIGN_SYSTEM.md §C.1 / §D.8.0): `‹ • • • ›` — previous, one dot per slide
 * (the active dot swells into a pill), next — on a glass pill over the media, centred along the
 * stage's bottom edge (`placement="overlay"`, the default; the host stage is the containing block).
 *
 * # A labelled `group` of buttons, not a `tablist`
 *
 * A `role="tab"` carries an implicit `aria-selected="false"`, the slide is no `tabpanel`, and the
 * pattern owes a roving-tabindex model whose arrows move focus without selecting. A labelled group of
 * ordinary buttons with `aria-current` on the active dot owes none of that and announces honestly; the
 * arrow keys belong to the carousel as a whole (`useSnapCarousel` steps it while focus is anywhere
 * inside), not to this rail. Every dot is a ≥ 24px target; the chevrons carry an `aria-label` and a
 * portal `Tooltip` (icon-only controls, §B.6). The pager renders nothing for fewer than two slides —
 * a rail for one slide is a control that does nothing (root CLAUDE.md §3 gate 11).
 *
 * A visually hidden polite status names the active slide when `live` is on; a host that advances on
 * its own turns it off for those moves, so an autoplay does not talk over the page every few seconds.
 */
export interface CarouselPagerProps {
	/** How many slides there are. */
	count: number;
	/** The active slide (the engine's `index`). */
	active: number;
	/** Jump to a slide (a dot press). */
	onSelect: (index: number) => void;
	/** Step back (the `‹` chevron). */
	onPrev: () => void;
	/** Step forward (the `›` chevron). */
	onNext: () => void;
	/** The group's accessible name (default `"Slides"`). */
	label?: string;
	/** A dot's accessible name, and the status line (default `Slide {i + 1} of {count}`). */
	itemLabel?: (index: number, count: number) => string;
	/** The `‹` chevron's accessible name (default `"Previous slide"`); its tooltip is `"Previous"`. */
	prevLabel?: string;
	/** The `›` chevron's accessible name (default `"Next slide"`); its tooltip is `"Next"`. */
	nextLabel?: string;
	/** Disable `‹` (a non-looping carousel on its first slide). Default `false`. */
	atStart?: boolean;
	/** Disable `›` (a non-looping carousel on its last slide). Default `false`. */
	atEnd?: boolean;
	/** The id of the track every button scrolls (`aria-controls`). */
	controls?: string;
	/** Announce the active slide through the polite status (default `true`). */
	live?: boolean;
	/** `overlay` (default) pins it over the stage's bottom edge; `inline` leaves it in flow. */
	placement?: "overlay" | "inline";
	class?: string;
}

/** Default dot name and status line. */
function slideLabel(index: number, count: number): string {
	return `Slide ${index + 1} of ${count}`;
}

/** The carousel's `‹ • • • ›` pagination rail. See the module comment for the contract. */
export function CarouselPager(props: CarouselPagerProps): JSX.Element | null {
	const {
		count,
		active,
		onSelect,
		onPrev,
		onNext,
		label = "Slides",
		itemLabel = slideLabel,
		prevLabel = "Previous slide",
		nextLabel = "Next slide",
		atStart = false,
		atEnd = false,
		controls,
		live = true,
		placement = "overlay",
	} = props;
	if (count < 2) return null;

	return (
		<div
			class={cx(
				"ui-carousel-pager",
				placement === "overlay" && "ui-carousel-pager--overlay",
				props.class,
			)}
			role="group"
			aria-label={label}
		>
			<Tooltip content="Previous" placement="top">
				<button
					type="button"
					class="ui-carousel-pager__nav ui-carousel-pager__nav--prev"
					aria-label={prevLabel}
					aria-controls={controls}
					disabled={atStart}
					onClick={onPrev}
				>
					<Icon name="chevron-left" size="xs" optical="left" />
				</button>
			</Tooltip>
			<div class="ui-carousel-pager__dots">
				{Array.from({ length: count }, (_, i) => (
					<button
						key={i}
						type="button"
						class="ui-carousel-pager__dot"
						aria-label={itemLabel(i, count)}
						aria-current={i === active ? "true" : undefined}
						aria-controls={controls}
						onClick={() => onSelect(i)}
					/>
				))}
			</div>
			<Tooltip content="Next" placement="top">
				<button
					type="button"
					class="ui-carousel-pager__nav ui-carousel-pager__nav--next"
					aria-label={nextLabel}
					aria-controls={controls}
					disabled={atEnd}
					onClick={onNext}
				>
					<Icon name="chevron-right" size="xs" optical="right" />
				</button>
			</Tooltip>
			<p class="ui-visually-hidden" role="status" aria-live="polite" aria-atomic="true">
				{live ? itemLabel(Math.min(Math.max(0, active), count - 1), count) : ""}
			</p>
		</div>
	);
}
