import type { JSX } from "preact";
import { Avatar, ProgressiveImage, RatingStars } from "@projective/ui/display";
import { vars } from "@features/marketing/core/style.ts";
import { CardLink } from "../CardLink.tsx";
import { StatusChip } from "../StatusChip.tsx";
import { VerifiedBadge } from "../VerifiedBadge.tsx";
import CardActions from "../../islands/CardActions.island.tsx";
import { cardAccent } from "../../core/accent.ts";
import { coverArt, coverPatternId } from "../../core/cover-art.ts";
import { KhatamField } from "../KhatamField.tsx";
import { CardReveal, NewFact } from "../CardReveal.tsx";
import {
	isNew,
	languageSummary,
	lateDeliveryNote,
	profileMetrics,
	profileSignals,
} from "../../core/card-signals.ts";
import { cardMenuFacts } from "../../core/card-menu.ts";
import type { HrefContext } from "../../core/routing.ts";
import type { ExploreItem, ProfileItem } from "../../types/explore-types.ts";
import { kindFallbackImage } from "@web/components/UserAvatar.tsx";

/**
 * ProfileCard — the single card for every profile-shaped entity: individuals, freelancers, teams and
 * businesses.
 *
 * This replaces the former `FreelancerCard` / `ProfileBannerCard` pair. The two rendered the same
 * object with two anatomies (one avatar left-aligned over a cover, one a wide horizontal banner with
 * reputation tracks), so the same seller looked like two different kinds of result depending on which
 * section of `/explore` surfaced them. A card's job is to make results comparable; two layouts for one
 * entity class is the opposite. What genuinely varies by kind — the avatar's shape, and whether the
 * footer counts a catalogue or a headcount — varies inside ONE composition.
 *
 * Anatomy, top to bottom: a cover banner that fades out into the card at its lower edge; a large
 * circular avatar centred on that seam and overlapping it by about half; the centred display name and
 * `@handle`; then a LEFT-aligned two-line headline, a quiet location + languages line, a line saying by how
 * much they would likely miss the date the client gave, only when they would (Decision #769), and a foot
 * splitting the star rating from the stacked key metrics.
 *
 * The centre-then-left break is deliberate: identity is a single focal object and centres under the
 * avatar, while the headline and metadata are running text that a reader scans down a shared left
 * edge. Centring those too would give the card no anchor line at all.
 *
 * The hover HIGHLIGHTS strip — four thumbnails of recent work, revealed on hover for freelancers and
 * teams — has been removed. It was `aria-hidden` decoration, so it said nothing to assistive tech; it
 * changed the card's height mid-hover inside a row of equalised cards; and it spent four image
 * requests per card on pictures with no caption, no link, and no way for the reader to tell what they
 * were looking at. The card's job is to make one profile comparable with the next, and the strip was
 * the only part of it that appeared on some cards and not others.
 */
export function ProfileCard(
	{ item, ctx = { scope: "explore" }, onSelect, authed = false }: {
		item: ProfileItem;
		ctx?: HrefContext;
		onSelect?: (item: ExploreItem) => void;
		authed?: boolean;
	},
): JSX.Element {
	const helper = item.rating?.asHelper ?? item.rating?.asClient;
	const signals = profileSignals(item);
	const metrics = profileMetrics(item);
	const languages = languageSummary(item.languages);
	// One line, two facts, one separator — and the separator only appears when both sides exist, so a
	// profile missing a location never renders a leading bullet. The separator is an `aria-hidden`
	// middot span (the profile hero's own `@handle · kind` idiom), so a screen reader hears two facts
	// rather than a bullet character read aloud between them.
	const meta = [item.location, languages].filter((s): s is string => !!s);
	const fresh = isNew(item.createdAt);
	const late = lateDeliveryNote(item.forecast);

	return (
		<article
			class="ex-card ex-card--profile"
			data-item-id={item.id}
			data-item-type={item.type}
			data-ambient-src={item.cover}
			style={vars({ "--ex-accent": cardAccent(item.id) })}
		>
			<CardLink item={item} ctx={ctx} onSelect={onSelect} label={`${item.title} — ${item.craft}`} />
			<CardActions facts={cardMenuFacts(item, ctx)} authed={authed} />

			<div class="ex-pcard__banner">
				<ProgressiveImage
					class="ex-pcard__cover"
					src={item.cover}
					placeholder={item.coverPlaceholder}
					loading="lazy"
					fallback={<CoverFallback id={item.id} seed={item.owner.handle || item.id} />}
				/>
				{signals.length > 0 && (
					<span class="ex-signals">
						{signals.map((s) => <StatusChip signal={s} key={s.id} />)}
					</span>
				)}
			</div>

			<div class="ex-pcard__body">
				<div class="ex-pcard__identity">
					<Avatar
						image={item.owner.avatar}
						fallbackImage={kindFallbackImage(item.owner.kind)}
						placeholder={item.owner.avatarPlaceholder}
						label={item.title}
						alt=""
						size="xl"
						shape={item.type === "businesses" ? "square" : "circle"}
						class="ex-pcard__avatar"
					/>
					<span class="ex-pcard__name">
						<span class="ex-pcard__nametext">{item.title}</span>
						<VerifiedBadge owner={item.owner} size="md" />
					</span>
					<span class="ex-pcard__handle">{item.owner.handle}</span>
				</div>

				<p class="ex-pcard__headline">{item.craft}</p>

				{(meta.length > 0 || fresh) && (
					<p class="ex-pcard__meta">
						{meta.map((fact, i) => (
							<span class="ex-pcard__metaitem" key={`${i}:${fact}`}>
								{i > 0 && (
									<>
										{" "}
										<span class="ex-pcard__dot" aria-hidden="true">·</span>
										{" "}
									</>
								)}
								{fact}
							</span>
						))}
						{fresh && <NewFact separated={meta.length > 0} />}
					</p>
				)}

				{late && <p class="ex-card__late">{late}</p>}

				<div class="ex-pcard__foot">
					{helper
						? (
							<RatingStars
								value={helper.value}
								count={helper.count}
								size="sm"
								compact
								label={`Rated ${helper.value.toFixed(1)} out of 5 from ${helper.count} reviews`}
							/>
						)
						: item.delivered > 0
						? <span class="ex-muted">{item.delivered} delivered</span>
						: <span />}

					{metrics.length > 0 && (
						<ul class="ex-pcard__metrics" role="list">
							{metrics.map((m) => (
								<li class="ex-pcard__metric" key={m.label}>
									<span class="ex-pcard__metric-value">{m.value}</span>{" "}
									<span class="ex-pcard__metric-label">{m.label}</span>
								</li>
							))}
						</ul>
					)}
				</div>
			</div>
			{/* The live catalogue fills `summary` with the headline already shown above; never reveal it twice. */}
			{item.summary.trim() !== item.craft.trim() && <CardReveal text={item.summary} />}
		</article>
	);
}

/**
 * The cover a profile shows when it has no photo, or its photo fails (Decision #669): the gateway's
 * khatam lattice over a tonal wash of the card's own accent, each knob derived from the handle
 * ({@link coverArt}) so a seller keeps one cover everywhere and a rail of new sellers never repeats in
 * step. It replaces the image glyph on grey that read as a broken page rather than a new profile.
 */
function CoverFallback({ id, seed }: { id: string; seed: string }): JSX.Element {
	const art = coverArt(seed);
	return (
		<span
			class="ex-pcard__coverart"
			style={vars({ "--ex-cover-angle": `${art.angle}deg`, "--ex-cover-mix": `${art.mix}%` })}
		>
			<KhatamField
				id={coverPatternId(id)}
				class="ex-pcard__coverweave"
				scale={art.scale}
				rotate={art.rotate}
				x={art.x}
				y={art.y}
			/>
		</span>
	);
}
