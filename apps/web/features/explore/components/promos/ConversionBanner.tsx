import type { JSX } from "preact";
import { AvatarStack, MetaLine, ProgressiveImage } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { KhatamField } from "../KhatamField.tsx";
import type { CtaAction, CtaPromo, CtaProofStage, CtaTrack } from "../../types/explore-types.ts";

/**
 * ConversionBanner — the Explore Home's conversion slots, in three formats (Decision #669), each
 * addressed to one reader and placed after the rail that reader has just scrolled through:
 *
 * - **`proof`** (buyers, after Services): a charcoal panel lit from its upper corner in the brand
 *   teal, the khatam lattice faint across its right half, copy on the left and, on the right, a
 *   picture of a project whose first stage is held in escrow — the "no hold, no work" rule shown
 *   rather than stated.
 * - **`photo`** (someone who could sell, after Freelancers): copy on solid `--surface-1`, a
 *   photograph across the right ~45% masked into that same tone, so the edge between them is a
 *   gradient of the picture, not a line.
 * - **`split`** (everyone, after Articles, the fork before the footer): two tracks side by side — a
 *   `--surface-2` one for forming a micro-agency and a charcoal one for briefing a pipeline.
 *
 * Each is a region with its own ground, `overflow: hidden` on the `--card-radius`, so every gradient
 * and mask ends at its edge. The one fill in a banner (or a track) is its tier-1 conversion pill
 * (`severity="accent" rounded`, §B.8.1), which on a charcoal ground is re-pointed to that ground's own
 * inversion — light pill, charcoal label — so it stays the monochrome inversion in both modes. Value
 * points are a `MetaLine` (§B.11), never pills. Server components: the stylesheet
 * (`explore-banners.css`) is carried by the `PromoGate` island every banner renders inside.
 *
 * `authed` picks each action's destination: a signed-in reader goes to `memberHref` where it has one
 * (`/become-partner`, `/projects?create=1`) instead of the guest's road through `/join`.
 */
export function ConversionBanner(
	{ slot, authed = false }: { slot: CtaPromo; authed?: boolean },
): JSX.Element {
	switch (slot.format) {
		case "proof":
			return <ProofBanner slot={slot} authed={authed} />;
		case "photo":
			return <PhotoBanner slot={slot} authed={authed} />;
		case "split":
			return <SplitBanner slot={slot} authed={authed} />;
	}
}

/** Where an action sends this reader. */
function destination(action: CtaAction, authed: boolean): string {
	return authed && action.memberHref ? action.memberHref : action.href;
}

/** The banner's one tier-1 pill. */
function Commit({ action, authed }: { action: CtaAction; authed: boolean }): JSX.Element {
	return (
		<Button
			href={destination(action, authed)}
			severity="accent"
			rounded
			class="ex-banner__commit"
		>
			{action.label}
		</Button>
	);
}

// #region proof
type ProofPromo = Extract<CtaPromo, { format: "proof" }>;

function ProofBanner({ slot, authed }: { slot: ProofPromo; authed: boolean }): JSX.Element {
	const titleId = `ex-${slot.id}-title`;
	return (
		<section class="ex-banner ex-banner--ink ex-banner--proof" aria-labelledby={titleId}>
			<KhatamField id={`ex-${slot.id}-khatam`} class="ex-banner__khatam" x={-24} y={-40} />
			<div class="ex-banner__copy">
				<p class="ex-banner__eyebrow">{slot.eyebrow}</p>
				<h2 class="ex-banner__title" id={titleId}>{slot.title}</h2>
				<MetaLine items={slot.points} class="ex-banner__points" />
				<div class="ex-banner__actions">
					<Commit action={slot.action} authed={authed} />
					{slot.secondary && (
						<a class="ex-banner__link ui-hit" href={destination(slot.secondary, authed)}>
							<span>{slot.secondary.label}</span>
							<Icon name="arrow-right" size="sm" aria-hidden />
						</a>
					)}
				</div>
			</div>
			<EscrowProof caption={slot.proof.caption} stages={slot.proof.stages} />
		</section>
	);
}

/**
 * The product proof: a picture of the stage rail a client sees, the first stage held in escrow. An
 * illustration, so it takes no pointer and offers nothing to act on — one solid tonal step off the
 * banner's ground, no border and no shadow, which keeps it a picture of a card rather than a card
 * inside one (§B.9.2). Its list still reads in order to assistive tech, introduced as an example.
 */
function EscrowProof(
	{ caption, stages }: { caption: string; stages: CtaProofStage[] },
): JSX.Element {
	// An example's figures are masked too while screen sharing: the frame shows no amount at all.
	const mask = useMaskFigures();
	return (
		<figure class="ex-proof">
			<figcaption class="ex-proof__caption">
				<span class="ui-visually-hidden">Example project:</span> {caption}
			</figcaption>
			<ol class="ex-proof__stages">
				{stages.map((stage) => (
					<li class="ex-proof__stage" data-state={stage.state} key={stage.label}>
						<span class="ex-proof__node" aria-hidden="true">
							{stage.state === "held" ? <Icon name="lock" size="xs" /> : null}
						</span>
						<span class="ex-proof__what">
							<span class="ex-proof__label">{stage.label}</span>
							<span class="ex-proof__name">{stage.name}</span>
						</span>
						{stage.note
							? (
								<span class={`ex-proof__note ex-proof__note--${stage.state}`}>
									{mask(stage.note)}
								</span>
							)
							: null}
					</li>
				))}
			</ol>
		</figure>
	);
}
// #endregion

// #region photo
type PhotoPromo = Extract<CtaPromo, { format: "photo" }>;

function PhotoBanner({ slot, authed }: { slot: PhotoPromo; authed: boolean }): JSX.Element {
	const titleId = `ex-${slot.id}-title`;
	const lattice = (
		<KhatamField id={`ex-${slot.id}-khatam`} class="ex-banner__khatam" x={-40} y={-12} />
	);
	return (
		<section class="ex-banner ex-banner--photo" aria-labelledby={titleId}>
			<div class="ex-banner__media" data-has-photo={slot.media ? "true" : "false"}>
				{slot.media
					? (
						<ProgressiveImage
							src={slot.media}
							alt={slot.mediaAlt ?? ""}
							loading="lazy"
							fallback={lattice}
						/>
					)
					: lattice}
			</div>
			<div class="ex-banner__copy">
				<p class="ex-banner__eyebrow">{slot.eyebrow}</p>
				<h2 class="ex-banner__title" id={titleId}>{slot.title}</h2>
				<p class="ex-banner__text">{slot.body}</p>
				<MetaLine items={slot.points} class="ex-banner__points" />
				<div class="ex-banner__actions">
					<Commit action={slot.action} authed={authed} />
				</div>
			</div>
		</section>
	);
}
// #endregion

// #region split
type SplitPromo = Extract<CtaPromo, { format: "split" }>;

function SplitBanner({ slot, authed }: { slot: SplitPromo; authed: boolean }): JSX.Element {
	const titleId = `ex-${slot.id}-title`;
	return (
		<section class="ex-banner-split" aria-labelledby={titleId}>
			<h2 class="ui-visually-hidden" id={titleId}>{slot.title}</h2>
			{slot.tracks.map((track) => (
				<Track key={track.id} slotId={slot.id} track={track} authed={authed} />
			))}
		</section>
	);
}

function Track(
	{ slotId, track, authed }: { slotId: string; track: CtaTrack; authed: boolean },
): JSX.Element {
	const titleId = `ex-${slotId}-${track.id}-title`;
	const roster = track.roster ?? [];
	return (
		<div
			class={`ex-banner ex-banner--track ex-banner--${track.tone}`}
			role="group"
			aria-labelledby={titleId}
		>
			{roster.length > 0 && (
				<div class="ex-banner__roster">
					<AvatarStack
						people={roster.map((m) => ({ name: m.name, avatar: m.avatar }))}
						size="md"
						ringColor="var(--ex-banner-ground)"
						aria-label={`A sample team: ${roster.map((m) => m.name).join(", ")}`}
					/>
					<MetaLine items={roster.map((m) => m.role)} size="xs" class="ex-banner__roles" />
				</div>
			)}
			<p class="ex-banner__eyebrow">{track.eyebrow}</p>
			<h3 class="ex-banner__title ex-banner__title--track" id={titleId}>{track.title}</h3>
			<p class="ex-banner__text">{track.body}</p>
			<div class="ex-banner__actions">
				<Commit action={track.action} authed={authed} />
			</div>
		</div>
	);
}
// #endregion
