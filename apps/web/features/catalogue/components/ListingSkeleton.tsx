import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import {
	type EditSection,
	formArchetypeOf,
	type ListingDetail,
	sectionsFor,
} from "../types/catalogue-types.ts";
import { SECTION_LABELS } from "../core/workspace-model.ts";
import { intakeLocked, intakeNodes, PALETTE_KINDS } from "../core/intake-model.ts";
import { type ListingPage, listingPageLabel } from "../core/listing-nav.ts";

/**
 * ListingSkeleton — the listing editor's swap placeholders (Decision #704), drawn in each body's own
 * elements and classes so the swap to the answer moves nothing (#697 (E)): a text line is a `1em`
 * shimmer inside the element that carries the real line's type register, a field is its control's
 * slot at the control's height, and a block sits where the real block lands.
 *
 * What the frame already knows is drawn as text, not shimmer: the swap never leaves the listing, so its
 * live copy in the workspace store says which Edit sections it has (and their names), whether its
 * questions are fixed by publishing, and how many questions and sessions it holds. A sub-page's own
 * name is known from its address. Everything the read decides is shimmer.
 *
 * - {@link ListingEditSkeleton}: the workspace's Edit tab (the section rail and the first sections).
 * - {@link ListingQuestionsSkeleton}: `/questions` (the palette and the question cards).
 * - {@link ListingPlanSkeleton}: `/plan` (the summary, the switch and the session cards).
 *
 * Every set sits in a `SkeletonRegion` that announces nothing of its own (the swap host keeps a live
 * region that was in the tree first); its classes live in `listing-swap.css`.
 */

// #region Parts
/** The most sections, questions or sessions a placeholder draws: a screen, never a scroll of nothing. */
const MAX_BLOCKS = 3;

/** One line of text, `1em` tall, set on the middle of the line box of the element around it. */
function Ph({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton shape="text" animation="shimmer" width={width} height="1em" class="cat-skel__ph" />
	);
}

/** A line inside a flex box: its own block, so the strut keeps the real line's height. */
function PhLine({ width }: { width: string }): JSX.Element {
	return (
		<span class="cat-skel__line">
			<Ph width={width} />
		</span>
	);
}

/** A control's slot: a field, a text area or a button, at the control's own height. */
function Slot({ height, width }: { height: string; width?: string }): JSX.Element {
	return <Skeleton shape="rect" animation="shimmer" height={height} width={width} />;
}

/** A glyph's slot. */
function Glyph(): JSX.Element {
	return (
		<span class="cat-skel__glyph">
			<Skeleton shape="circle" animation="shimmer" width="100%" height="100%" />
		</span>
	);
}

/** One labelled field: its label in the label register, then its control. */
function FieldSkeleton({ index }: { index: number }): JSX.Element {
	return (
		<div class="cat-sec__field">
			<span class="cat-sec__label">
				<Ph width={index % 2 ? "6em" : "8em"} />
			</span>
			<Slot height="var(--fld-h-md)" />
		</div>
	);
}

/** A sub-page's head: the way back, the page's name, and what it decides. */
function SubHeadSkeleton({ page }: { page: ListingPage }): JSX.Element {
	return (
		<header class="cat-sub__head">
			<div class="cat-sub__back">
				<Slot height="var(--fld-h-sm)" width="10.5rem" />
			</div>
			<h2 class="cat-sec__title">{listingPageLabel(page)}</h2>
			<p class="cat-sec__lede">
				<PhLine width="100%" />
				<PhLine width="62%" />
			</p>
		</header>
	);
}

/** The listing's Edit sections, by its live archetype; the order every listing starts with otherwise. */
function sectionsOf(listing: ListingDetail | null): readonly EditSection[] {
	if (!listing) return ["basics", "offer", "pricing"];
	return sectionsFor(formArchetypeOf(listing.kind, listing.serviceType), listing.serviceType);
}

/** The canvas every body draws in: `.cat-ws` → the Edit tab's panel. */
function Canvas(props: { children: JSX.Element }): JSX.Element {
	return (
		<SkeletonRegion class="cat-ws cat-skel" announce={false}>
			<div class="cat-ws__canvas" data-tab="edit">{props.children}</div>
		</SkeletonRegion>
	);
}
// #endregion

// #region Edit
/** Props shared by the listing editor's placeholders. */
export interface ListingSkeletonProps {
	/** The listing's live copy (the workspace store's draft), or `null` before it is hydrated. */
	listing: ListingDetail | null;
}

/**
 * The workspace's Edit tab still loading: the section rail with the listing's own sections, then the
 * first sections, each with its real heading and two fields.
 */
export function ListingEditSkeleton(props: ListingSkeletonProps): JSX.Element {
	const sections = sectionsOf(props.listing);
	return (
		<Canvas>
			<div class="cat-edit">
				<nav class="cat-secnav" aria-hidden="true">
					<ul class="cat-secnav__list" role="list">
						{sections.map((section) => (
							<li class="cat-secnav__item" key={section}>
								<span class="cat-secnav__link">
									<span class="cat-secnav__mark" />
									<Glyph />
									<span class="cat-secnav__label">{SECTION_LABELS[section]}</span>
								</span>
							</li>
						))}
					</ul>
				</nav>
				<div class="cat-sec-stack">
					{sections.slice(0, MAX_BLOCKS).map((section, i) => (
						<section class="cat-sec" key={section}>
							<header class="cat-sec__head">
								<h2 class="cat-sec__title">{SECTION_LABELS[section]}</h2>
							</header>
							<div class="cat-sec__body">
								<FieldSkeleton index={i} />
								<FieldSkeleton index={i + 1} />
							</div>
						</section>
					))}
				</div>
			</div>
		</Canvas>
	);
}
// #endregion

// #region Questions
/** `/questions` still loading: the head, the palette while the questions may change, the cards. */
export function ListingQuestionsSkeleton(props: ListingSkeletonProps): JSX.Element {
	const locked = props.listing ? intakeLocked(props.listing) : false;
	const roots = props.listing
		? intakeNodes(props.listing.intake).filter((n) => n.parentId === null).length
		: 1;
	const cards = Math.min(MAX_BLOCKS, roots);
	return (
		<Canvas>
			<div class="cat-sub cat-sub--wide">
				<SubHeadSkeleton page="questions" />
				<div class="cat-qb" data-locked={locked || undefined}>
					{!locked && (
						<div class="cat-qb__palette">
							<p class="cat-qb__palette-head">
								<Ph width="8em" />
							</p>
							<ul class="cat-qb__tiles" role="list">
								{PALETTE_KINDS.map((kind, i) => (
									<li class="cat-qb__tile" key={kind}>
										<span class="cat-qb__tile-button">
											<Glyph />
											<span class="cat-qb__tile-label">
												<Ph width={i % 2 ? "4em" : "5.5em"} />
											</span>
										</span>
									</li>
								))}
							</ul>
						</div>
					)}
					<div class="cat-qb__canvas">
						{cards === 0
							? (
								<p class="cat-sec__hint">
									<PhLine width="90%" />
								</p>
							)
							: (
								<ol class="cat-qb__list">
									{Array.from({ length: cards }, (_, i) => (
										<li class="cat-qb__item" key={i}>
											<div class="cat-qb__question">
												<div class="cat-qb__head">
													<span class="cat-qb__lead">
														<Glyph />
														<span class="cat-qb__number">
															<Ph width="5.5em" />
														</span>
													</span>
												</div>
												<Slot height="var(--fld-h-md)" />
												<div class="cat-offer__row">
													<FieldSkeleton index={i} />
												</div>
											</div>
										</li>
									))}
								</ol>
							)}
					</div>
				</div>
			</div>
		</Canvas>
	);
}
// #endregion

// #region Plan
/** How many sessions the listing's plan holds, or `null` when it has none (an ongoing booking). */
function planCount(listing: ListingDetail | null): number | null {
	if (!listing) return 1;
	const offer = listing.offer;
	if (offer.archetype !== "session" && offer.archetype !== "cohort") return null;
	if (offer.archetype === "session" && offer.rolling) return null;
	return offer.count;
}

/** `/plan` still loading: the head, the plan's summary and switch, then the session cards. */
export function ListingPlanSkeleton(props: ListingSkeletonProps): JSX.Element {
	const count = planCount(props.listing);
	return (
		<Canvas>
			<div class="cat-sub">
				<SubHeadSkeleton page="plan" />
				{count === null
					? (
						<p class="cat-sec__hint">
							<PhLine width="90%" />
						</p>
					)
					: (
						<>
							<p class="cat-sec__value cat-offer__summary-line">
								<Ph width="14em" />
							</p>
							<p class="cat-sec__hint">
								<PhLine width="100%" />
								<PhLine width="70%" />
							</p>
							<div class="cat-plan__switchrow">
								<Slot height="var(--fld-h-sm)" />
							</div>
							<ol class="cat-plan__sessions">
								{Array.from(
									{ length: Math.min(MAX_BLOCKS, Math.max(1, count)) },
									(_, i) => (
										<li class="cat-plan__slot" key={i}>
											<div class="cat-plan__session">
												<div class="cat-plan__head">
													<Slot height="var(--fld-h-md)" />
												</div>
												<Slot height="calc(2 * var(--fld-h-sm))" />
											</div>
										</li>
									),
								)}
							</ol>
						</>
					)}
			</div>
		</Canvas>
	);
}
// #endregion
