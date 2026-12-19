import type { JSX } from "preact";
import { EmptyState } from "@projective/ui/utils";
import "@features/explore/styles/explore.css";
import "@features/explore/styles/explore-results.css";
import "../styles/entity-view.css";
import type { EntityView } from "@projective/types/explore";
import type { ServiceBookingOffer } from "@projective/types/services";
import type { HrefContext } from "@features/explore/core/routing.ts";
import EntityCanvas from "../islands/EntityCanvas.island.tsx";
import EntityBuyBar from "../islands/EntityBuyBar.island.tsx";
import EntityLane from "../islands/EntityLane.island.tsx";
import ProjectLane from "../islands/ProjectLane.island.tsx";
import ProjectApplyBar from "../islands/ProjectApplyBar.island.tsx";
import ProjectApplyModal from "../islands/ProjectApplyModal.island.tsx";
import EntityHeroProbe from "../islands/EntityHeroProbe.island.tsx";
import EntityFrameProbe from "../islands/EntityFrameProbe.island.tsx";
import ReviewsPanel from "../islands/ReviewsPanel.island.tsx";
import ViewStyleAnchor from "../islands/ViewStyleAnchor.island.tsx";
import ViewIntentHost from "../islands/ViewIntentHost.island.tsx";
import ListingViewBeacon from "../islands/ListingViewBeacon.island.tsx";
import { honouredIntent, type ViewIntent } from "../core/view-intent.ts";
import { RelatedSection } from "./RelatedRail.tsx";
import { offerSummaryFor } from "../core/offer-summary.ts";
import { sessionShapeRow } from "../core/lane-terms.ts";
import { ArticleViewScreen } from "./ArticleViewScreen.tsx";
import { StageProgressLedger } from "./StageProgressLedger.tsx";
import { SessionPlanTrack } from "./SessionPlanTrack.tsx";
import { PreviewNotice, ProjectBody, ProjectHero } from "./project-view-parts.tsx";
import { BackLink } from "./BackLink.tsx";
import { RestrictedLaneNotice } from "./RestrictedLaneNotice.tsx";
import { SimulationBanner } from "./SimulationNotices.tsx";
import ReportButton from "@features/reports/islands/ReportButton.island.tsx";
import type { ReportSubject } from "@features/reports/core/report-form.ts";
import { simulationFactsFor } from "../core/simulation.ts";
import {
	MetaLine,
	PermissionLedger,
	ScopeChecklist,
	Section,
	SellerLine,
	SpecLedger,
} from "./entity-view-parts.tsx";
import { headlinePriceFor } from "../core/view-pricing.ts";
import {
	type EntityArchetype,
	inlineMetaFor,
	ownerShortName,
	resolveArchetype,
	scopeHeadingFor,
	seatCapacityFor,
	sessionBookingNoteFor,
	sessionTrackFor,
	showsCommercialRails,
	showsProductLedger,
	showsScheduler,
	showsStageLedger,
} from "../core/entity-archetype.ts";

/**
 * EntityViewPage — the polymorphic controller for `/view/[entity]` and `/[handle]/view/[item]`.
 *
 * It resolves the archetype ONCE (`resolveArchetype`) and renders one two-track frame for it:
 *
 *   the editorial column (back · header · media · body) · the purchase card
 *
 * # One frame, six bodies
 *
 * Every commerce archetype AND a project render through this frame. What differs between a brief and
 * a service is the DATA each shows; the containers, registers, rhythm and gates are shared. A project
 * has no media and its card is `ProjectLane`; a Session or Group Session wears the Pipeline / One-Off
 * body with one track node per sitting (Decision #411), and books in the dialog its card opens.
 *
 * # A spanning header, then two columns (Decisions #424, #673)
 *
 * The top line (back link · category and format) and the hero (display-register title · the one-line
 * byline — the ONLY place the creator is named · the summary) run across the whole frame. Under them
 * the frame splits: the bounded 16:10 media stage and its fixed thumbnail strip start the editorial
 * column level with the top of the purchase card beside it, so the work and its price are on screen
 * together above the fold; the body sections (What you get · Stages & scope) follow in the column, each
 * prose block capped at the reading measure. The page — frame, rails and reviews — is bounded at the
 * stage + gutter + card width and centred, so the stage always sits one gutter from the card.
 *
 * # The purchase card is IN the page
 *
 * It is the frame's END column for everyone — a signed-in buyer and a guest see one card in one
 * place — sticky beside the column and bounded so it never scrolls on its own. It carries the price,
 * the stage or seat summary, the key terms and the one action stack, and no identity.
 *
 * # The canvas carries no price and no purchase control on desktop (§D.7.3)
 *
 * The offer has exactly one home. Below 1024px of content the card is not rendered and the
 * transaction is re-homed into the body-side buy bar — moved, never duplicated (§D.7.4).
 *
 * Articles keep their own editorial template (Decision #43): an editorial read is not a purchase,
 * and its lane is a table of contents rather than a transaction.
 */
export interface EntityViewPageProps {
	view: EntityView | undefined;
	ctx?: HrefContext;
	authed?: boolean;
	/**
	 * The booking offer, resolved by the ROUTE (`resolveEntityCommerce`) — `null` for a project, which
	 * is applied to rather than bought, and for a listing whose offer could not be resolved.
	 */
	offer?: ServiceBookingOffer | null;
	/**
	 * The item's Report entry for this viewer, resolved by the ROUTE (`reportTargetFor`, T&S R2): the
	 * subject alone, `null` for a guest, an article or the viewer's own item. A quiet line at the end
	 * of the item's own content, at every width; never in a preview or a simulation.
	 */
	report?: ReportSubject | null;
	/**
	 * The listing could not be READ (the marketplace was unreachable), as opposed to not existing.
	 * The two are different pages for a reader: one says the link is dead, the other says try again.
	 */
	unavailable?: boolean;
	/**
	 * `public` — the page a reader evaluates and converts on (`/view/[id]`).
	 * `preview` — the project owner's View Mode 2 of 2 (`/projects/[slug]/preview`): the same frame,
	 * hero, body and lane, minus everything that is not about evaluating the brief itself — no
	 * recommendation rails, no reviews, no back link (the dashboard's own header band carries the
	 * Details ⁄ Preview switch), and a lane whose footer states what an applicant would press rather
	 * than offering the owner a control that would apply them to their own project.
	 */
	mode?: "public" | "preview";
	/** The owner's Details page — where the preview notice sends them to change what they see. */
	editHref?: string;
	/**
	 * A draft's required setup steps still open, by label (Decision #777). Preview opens at any time, so
	 * the notice says what the page is still missing and the brief is never held back by it; empty or
	 * absent once nothing is outstanding.
	 */
	previewGaps?: readonly string[];
	/**
	 * The viewer is a restricted (13–17) account (Decision #192): the lane and its body block say why
	 * there is nothing to buy, book or apply for, instead of offering it.
	 */
	restricted?: boolean;
	/**
	 * The owner's buyer simulation (`/catalogue/[id]/simulate`, Decision #217 (j)). The page is the
	 * one a buyer meets — lane, archetype, CTA and modals all real — led by a banner saying it is a
	 * preview, and every commit resolves locally with its would-be outcome instead of booking or
	 * charging anything (`core/simulation.ts`). The recommendation rails are left out: they are other
	 * listings, and a card pressed inside the framed preview would navigate the frame away from it.
	 */
	simulation?: boolean;
	/**
	 * The `?intent=` the route read (Decision #422). The page opens it only where it renders that
	 * control enabled (`honouredIntent`).
	 */
	intent?: ViewIntent | null;
}

export function EntityViewPage(
	{
		view,
		ctx = { scope: "explore" },
		authed = false,
		offer = null,
		report = null,
		unavailable = false,
		mode = "public",
		editHref,
		previewGaps,
		restricted = false,
		simulation = false,
		intent = null,
	}: EntityViewPageProps,
): JSX.Element {
	if (!view) return <NotFound ctx={ctx} unavailable={unavailable} simulation={simulation} />;

	const archetype = resolveArchetype(view);

	// The one non-frame format: an editorial read owns its own reading measure and TOC lane.
	if (archetype === "article" && view.article) {
		return <ArticleViewScreen view={view} article={view.article} ctx={ctx} authed={authed} />;
	}

	const { item, gallery, deliverables, moreByOwner, similar, reviews } = view;
	const ownerName = ownerShortName(item.owner);
	const project = archetype === "project" ? view.project : undefined;
	const isProject = !!project;
	const meta = inlineMetaFor(view, archetype);
	const rating = item.rating?.asHelper ?? item.rating?.asClient ?? null;
	const price = headlinePriceFor(view);
	/*
	 * A frame with no media row. Only a project has no gallery —
	 * its identity is the client's banner strip inside the hero.
	 */
	const noMedia = isProject;
	const preview = mode === "preview";
	// A restricted viewer's lane explains instead of transacting; an owner's preview shows applicants.
	// A simulation shows what a buyer meets, and that buyer is an adult whatever the owner's age.
	const blocked = restricted && !preview && !simulation && (!!project || !!offer);
	/*
	 * The rails and reviews, decided once. The archetype says whether this KIND of page carries them;
	 * the mode says whether this RENDERING does — the owner's preview never does, whatever the archetype.
	 */
	const rails = !preview && !simulation && showsCommercialRails(archetype);
	// A service or product page a reader evaluates reports one view (the seller's analytics, SC5): not
	// the owner's preview or simulation, and not a restricted account, which is never profiled (#208).
	const viewed = !preview && !simulation && !restricted &&
			(item.type === "services" || item.type === "products")
		? item.type
		: null;
	// The simulation's facts, resolved once and handed to every transactional island, which seed the
	// commit gate from them (they are separate hydration roots and cannot share a prop).
	const sim = simulation ? simulationFactsFor(view, offer) : undefined;
	const opening = honouredIntent(intent, {
		archetype,
		offer,
		authed,
		blocked,
		inert: preview || simulation,
	});

	return (
		<div
			class="evp"
			data-archetype={archetype}
			data-mode={preview ? "preview" : undefined}
			data-simulation={simulation ? "true" : undefined}
		>
			<ViewStyleAnchor />
			{intent && <ViewIntentHost intent={opening} />}
			{viewed && <ListingViewBeacon itemId={item.id} itemType={viewed} />}

			<div class={noMedia ? "evp-frame evp-frame--nomedia" : "evp-frame"}>
				{
					/*
				  ---- The way out: ONE back control ----

				  A single labelled anchor at the top of the frame, above the fold, in the frame's own
				  first row. It is the ONLY back control on the page: the migrated sticky header renders
				  the same `BackLink` once the hero scrolls away, and this copy withdraws at that moment
				  (`:root[data-header-condensed="true"]`, written by the shell's shared probe through
				  `EntityHeroProbe`), so the control moves into the band rather than being duplicated
				  beside it (§D.7.4) — the same hand-over the profile makes. The start strip that used to
				  carry a circular glyph in its own sticky column is gone — one control with two homes is
				  one control that can drift.
				*/
				}
				{
					/*
				  The top line carries the listing's category and format beside the way out (Decision #673):
				  one row instead of two, so the stage and the card start higher. A project's hero states its
				  own meta under its banner, so its top line is the link alone.
				*/
				}
				<div class="evp-topline">
					{simulation
						? <SimulationBanner />
						: preview
						? <PreviewNotice editHref={editHref} gaps={previewGaps} />
						: <BackLink ctx={ctx} placement="page" />}
					{!project && <MetaLine items={meta} />}
				</div>

				{
					/*
				  ---- The HERO: the structured overview ----

				  It spans the frame above both columns, in the DOM and on screen: title, byline, summary.
				*/
				}
				<div class="evp-hero">
					{project
						? (
							<ProjectHero
								view={view}
								project={project}
								reviewsHref={rails ? "#evp-reviews" : undefined}
							/>
						)
						: (
							<div class="evp-overview">
								{
									/*
								  The editorial header (Decisions #424, #673): the title in the display
								  register, then the byline on ONE line — the ONLY place on the page the
								  creator is named, so the purchase card never repeats it — then the summary.
								  The category and format line moved up beside the back link (§B.11.2 —
								  still one muted middot line, never pills). The header spans both tracks.
								*/
								}
								<h1 class="evp-overview__title">{item.title}</h1>

								<SellerLine
									item={item}
									seller={view.seller}
									rating={rating}
									responseMinutes={view.responseMinutes}
									reviewsHref={rails ? "#evp-reviews" : undefined}
								/>

								<p class="evp-overview__summary">{item.summary}</p>
							</div>
						)}

					{/* Zero-UI sentinel driving the migrated sticky header (§D.7.6). */}
					<EntityHeroProbe />
				</div>

				{
					/*
				  ---- The MEDIA stage — the editorial column's first block, level with the card ----

				  Every commerce archetype has one. A project has none: `--nomedia` collapses the track
				  and its card stands beside the hero instead.
				*/
				}
				{!noMedia && (
					<div class="evp-media">
						<EntityCanvas
							gallery={gallery}
							title={item.title}
							preview={view.product?.preview}
						/>
					</div>
				)}

				{
					/*
				  ---- The END column: the purchase card ----

				  Rendered here rather than resolved into the shell, so both shells show one panel in one
				  place. It is `display: none` below 1024px of content, where the archetype's
				  body-side block takes the duty.
				*/
				}
				{blocked && (
					<aside class="evp-laneslot" aria-label={`Why ${item.title} is unavailable to you`}>
						<RestrictedLaneNotice placement="lane" />
					</aside>
				)}
				{project && !blocked && (
					<aside
						class="evp-laneslot"
						aria-label={preview ? `How applicants see ${item.title}` : `Apply to ${item.title}`}
					>
						<ProjectLane
							view={view}
							project={project}
							authed={authed}
							ctx={ctx}
							preview={preview}
						/>
					</aside>
				)}
				{offer && !blocked && (
					<aside class="evp-laneslot" aria-label={`Purchase ${item.title}`}>
						<EntityLane
							view={view}
							archetype={archetype}
							amount={price.amount}
							fee={price.fee}
							fallback={price.fallback}
							unit={price.unit}
							isFloor={price.isFloor}
							authed={authed}
							ctx={ctx}
							offer={offer}
							simulation={sim}
							stages={view.service?.showcaseStages ? view.service.stages : undefined}
						/>
					</aside>
				)}

				<div class="evp-main">
					{
						/*
					  The below-breakpoint transactional block, and the booking overlay layer with it.

					  `offer` is the SAME object the lane receives, so the two regions describe one offer
					  rather than two independently-derived ones — §D.7.4's rule applied to the data and
					  not only to the layout. It is `null` only for an id that resolves to nothing, which
					  this branch has already returned for.
					*/
					}
					{blocked && <RestrictedLaneNotice placement="body" />}
					{project && !blocked && (
						<ProjectApplyBar
							view={view}
							project={project}
							authed={authed}
							ctx={ctx}
							preview={preview}
						/>
					)}
					{
						/*
					  The apply dialog, mounted ONCE for the page — not inside the lane or the bar, which hide
					  each other by `display` and would otherwise both host it. Both regions open it through
					  `applyOpen`. A guest's Apply bounces to sign-in, and the owner's preview applies to
					  nothing, so neither mounts it.
					*/
					}
					{project && authed && !preview && !blocked && (
						<ProjectApplyModal
							projectSlug={item.id}
							title={item.title}
							stages={project.stages}
							summary={offerSummaryFor(view)}
							currency={project.finance.currency ?? "USD"}
							questions={project.screeningQuestions ?? []}
						/>
					)}
					{offer && !blocked && (
						<EntityBuyBar
							view={view}
							archetype={archetype}
							price={price}
							authed={authed}
							ctx={ctx}
							offer={offer}
							simulation={sim}
						/>
					)}

					{/* ---- Archetype body ---- */}
					{project ? <ProjectBody view={view} project={project} /> : (
						<ArchetypeBody
							view={view}
							archetype={archetype}
							deliverables={deliverables}
							offer={offer}
						/>
					)}
					{report && !preview && !simulation && (
						<ReportButton
							subjectType={report.subjectType}
							subjectId={report.subjectId}
							placement="foot"
						/>
					)}
				</div>
				{!preview && !simulation && <EntityFrameProbe />}
			</div>

			{rails && (
				<div class="evp-body evp-railsrow">
					<RelatedSection
						id="more-by"
						title={`More by ${item.owner.name}`}
						subtitle={isProject
							? `Other projects ${ownerName} is staffing, and the stage each is on`
							: `More work from ${ownerName}`}
						items={moreByOwner}
						ctx={ctx}
						authed={authed}
						seeAllHref={`/${item.owner.handle}`}
					/>
					<RelatedSection
						id="similar"
						title="Similar & recommended"
						subtitle={isProject
							? "Briefs hiring for the same skills"
							: "Comparable options other clients considered"}
						items={similar}
						ctx={ctx}
						authed={authed}
					/>
				</div>
			)}

			{
				/*
			  ---- Reviews: OUTSIDE the frame, and that placement is doing two jobs ----

			  It is a sibling of `.evp-frame`, not a row inside it, so the review list gets the page's
			  composition width instead of the 820px editorial column.

			  It is also what bounds the lane. A sticky box is constrained by its containing block, and
			  MEASURED in Chrome that is the grid CONTAINER's content box for a grid item — not the item's
			  own grid area, which is what a `"reviews reviews reviews reviews"` row was tried first and
			  found not to do (the lane rode 386px past its own area's foot). Ending the frame where the
			  reviews begin makes the constraint and the intent the same edge, so the lane comes to rest on
			  the reviews' top with no scroll listener, no sentinel and nothing to keep in sync.

			  `.evp` is a flex column gapped at `--evp-gap-section`, which is the same 48px step this
			  boundary carried while the reviews were the last child of `.evp-body` — the rhythm is
			  preserved by the new context rather than reconstructed on top of it.

			  The `id` stays on this wrapper: it is what the lane's review count and the sticky header's
			  rating both jump to (`scrollToId`), and it has to exist in the first byte so the jump lands
			  whether or not the panel has hydrated.

			  A project's reviews are its OWNER's, as a client (Decision #142): what freelancers said
			  about being paid and briefed by them. The owner's preview renders none.
			*/
			}
			{rails && (
				<div class="evp-reviewsrow" id="evp-reviews">
					{isProject
						? (
							<ReviewsPanel
								summary={reviews.summary}
								list={reviews.list}
								title={`${item.owner.name} as a client`}
								subtitle="What freelancers said about working for this client: payment, briefing and communication"
								emptyText={`No freelancer has reviewed ${ownerName} as a client yet.`}
							/>
						)
						: <ReviewsPanel summary={reviews.summary} list={reviews.list} />}
				</div>
			)}
		</div>
	);
}

// #region Archetype bodies
/**
 * The per-archetype evaluation body. Each branch is short on purpose: the shared primitives already
 * enforce the anti-card and anti-tag rules, so an archetype only has to say WHICH facts it shows and
 * in what order.
 */
function ArchetypeBody(
	{ view, archetype, deliverables, offer }: {
		view: EntityView;
		archetype: EntityArchetype;
		deliverables: readonly string[];
		/** The resolved offer — a Group Session's cohort sittings are dated from it. */
		offer: ServiceBookingOffer | null;
	},
): JSX.Element | null {
	const heading = scopeHeadingFor(archetype);
	const currency = view.item.type === "services" || view.item.type === "products"
		? view.item.currency
		: undefined;

	// ---- Pipeline / One-Off: what you get, then the continuous timeline track (§D.8.1 / §D.8.2) ----
	if (showsStageLedger(archetype, view)) {
		const stages = view.service!.stages;
		return (
			<>
				{deliverables.length > 0 && (
					<Section title="What you get">
						<ScopeChecklist items={deliverables} />
					</Section>
				)}
				<Section title="Stages & scope" id="evp-stages">
					<StageProgressLedger
						stages={stages}
						hideOrdinals={archetype === "one_off" && stages.length === 1}
						showSeats={false}
						currency={currency}
					/>
				</Section>
				<TeamRoles view={view} />
			</>
		);
	}

	// ---- One-Off with no stage showcase: the unboxed scope checklist (§D.8.2) ----
	if (archetype === "one_off") {
		return (
			<>
				<Section title={heading}>
					<ScopeChecklist items={deliverables} />
				</Section>
				<TeamRoles view={view} />
			</>
		);
	}

	// ---- Session / Cohort: the same timeline track, one node per sitting (§D.8.3 / §D.8.4) ----
	if (showsScheduler(archetype)) {
		const service = view.service;
		const capacity = seatCapacityFor(view, archetype, offer);
		// One fact, one row — the card's own shape row (`core/lane-terms.ts`), never a free-text Delivery
		// line restating a composed Format line in different words.
		const shape = sessionShapeRow(service);
		const rows: { label: string; value: string }[] = [];
		if (shape) rows.push({ label: shape.label, value: shape.value });
		else if (service?.bookingSummary) rows.push({ label: "Format", value: service.bookingSummary });
		else if (view.item.type === "services" && view.item.delivery) {
			rows.push({ label: "Delivery", value: view.item.delivery });
		}
		if (capacity) rows.push({ label: "Capacity", value: capacity.sentence });
		const sittings = archetype === "cohort" ? offer?.cohort?.sittings : undefined;
		return (
			<>
				<Section title={service?.sessionRolling ? "Ongoing sessions" : heading}>
					<p class="evp-prose">{sessionBookingNoteFor(view, archetype)}</p>
					<SessionPlanTrack
						items={sessionTrackFor(view, sittings?.length ?? 0)}
						minutes={service?.sessionMinutes}
						sittings={sittings}
					/>
					<SpecLedger rows={rows} />
				</Section>
				{deliverables.length > 0 && (
					<Section
						title={archetype === "cohort" ? "What the cohort covers" : "What every session covers"}
					>
						<ScopeChecklist items={deliverables} />
					</Section>
				)}
			</>
		);
	}

	// ---- Digital product: the specification ledger (§D.8.5) ----
	if (showsProductLedger(archetype, view)) {
		const p = view.product!;
		return (
			<>
				<Section title={heading}>
					<SpecLedger
						rows={[
							{
								label: "Files",
								value: `${p.files.length} files · ${p.payloadLabel} uncompressed`,
								emphasis: true,
							},
							...p.files.map((f) => ({
								label: f.extension,
								value: `${f.label} · ${f.sizeLabel}`,
							})),
						]}
					/>
				</Section>

				<Section title="Specifications">
					<SpecLedger
						rows={p.specs.map((s) => ({ label: s.label, value: s.value }))}
						columns
					/>
				</Section>

				{p.compatibility.length > 0 && (
					<Section title="Compatibility">
						<SpecLedger
							rows={p.compatibility.map((c) => ({ label: c.app, value: c.versions }))}
							columns
						/>
					</Section>
				)}

				<Section
					title="Licence"
					aside={<span>{p.licence.name}</span>}
				>
					<p class="evp-overview__summary">{p.licence.summary}</p>
					<PermissionLedger permissions={p.licence.permissions} />
				</Section>
			</>
		);
	}

	// ---- Fallback: whatever deliverables resolved ----
	if (deliverables.length > 0) {
		return (
			<Section title={heading}>
				<ScopeChecklist items={deliverables} />
			</Section>
		);
	}
	return null;
}

/** A Direct Deliverable's project-team roles. Skills are a middot line, never a tag cluster. */
function TeamRoles({ view }: { view: EntityView }): JSX.Element | null {
	const roles = view.service?.roles;
	if (!roles?.length) return null;
	return (
		<Section title="Project team">
			<SpecLedger
				rows={roles.map((role) => ({
					label: role.count > 1 ? `${role.name} ×${role.count}` : role.name,
					value: (
						<span class="evp-ledger__stack">
							<span>{role.summary}</span>
							<MetaLine items={role.skills.map((s) => s.label)} />
						</span>
					),
				}))}
			/>
		</Section>
	);
}
// #endregion

// #region Not found
/**
 * The unresolved-id branch. `ViewStyleAnchor` is REQUIRED here, not decorative: every app-local sheet
 * on this surface is delivered by an island, and this branch mounts none of the others — so without
 * it the one state that most needs a working next action would ship with zero rules in the CSSOM for
 * its own call to action.
 */
function NotFound(
	{ ctx, unavailable, simulation }: { ctx: HrefContext; unavailable: boolean; simulation: boolean },
): JSX.Element {
	// Inside the workspace's Preview frame the way back is the workspace itself, so the simulation's
	// empty state says what happened and offers no exit that would navigate the frame away.
	if (simulation) {
		return (
			<div class="evp evp--empty">
				<ViewStyleAnchor />
				<EmptyState
					title={unavailable ? "We couldn't build this preview" : "Nothing to preview"}
					description={unavailable
						? "The marketplace didn't respond just now. Your listing is safe — the preview reloads after your next save."
						: "This listing isn't one of yours, or it has gone. Open it from your catalogue to preview it."}
				/>
			</div>
		);
	}
	return (
		<div class="evp evp--empty">
			<ViewStyleAnchor />
			<BackLink ctx={ctx} placement="page" />
			<EmptyState
				title={unavailable ? "We couldn't load this listing" : "Item not found"}
				description={unavailable
					? "The marketplace didn't respond just now. Your link is fine — try again in a moment."
					: "This item may have been removed, or the link is out of date. Explore live work to find something similar."}
				actions={
					<a
						class="ui-button ui-button--primary ui-button--filled ui-button--size-md ui-button--rounded"
						href={unavailable ? "" : "/explore"}
					>
						<span class="ui-button__label">{unavailable ? "Try again" : "Explore Projective"}</span>
					</a>
				}
			/>
		</div>
	);
}
// #endregion
