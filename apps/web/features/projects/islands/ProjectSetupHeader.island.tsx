import type { JSX } from "preact";
import "../styles/project-showcase.css";
import "../styles/project-setup.css";
import { ProgressRing, Tooltip } from "@projective/ui/feedback";
import { Tag } from "@projective/ui/display";
import type { Severity } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { TabStrip, type TabStripLinkItem, useMediaQuery } from "@projective/ui/navigation";
import { outstandingSteps } from "../types/projects-types.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import { pricedStages, type ProjectStatus } from "@projective/types/projects";
import { statusLabelFor } from "../core/portfolio-model.ts";
import { VISIBILITY_LABEL } from "../components/setup/setup-format.ts";
import { currentSetup, setupDraft } from "../core/setup-state.ts";
import { jumpToStep, nextSetupStep, remainingSteps, stepHref } from "../core/setup-progress.ts";
import { LIVE_PANEL_ID } from "../core/escrow-preview-model.ts";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
	contextPanelDocked,
	toggleContextPanel,
} from "@web/features/shell/core/context-panel-state.ts";

/**
 * ProjectSetupHeader — the owner's middle-nav header band on `/projects/[slug]/details` and its
 * `/preview` sibling (Decision #144): identity on the left, the Details ⇄ Preview tabs centred, and on
 * the far right the setup progress ring — or, once the engagement is published, the outstanding fixes
 * in words ("3 stages need a price"), because a running engagement is not a percentage of anything.
 *
 * It reads the shared draft, so the ring moves as the owner types in the body island — the two are
 * separate hydration roots and never exchange props. Before the body seeds the store the ring renders
 * the SSR percentage, which is the same number, so the band never paints an empty ring beside a
 * project that is nearly configured.
 *
 * **The ring's arc is set directly from `completeness`, never transitioned into place.** A
 * backgrounded or non-compositing tab freezes the animation clock, and geometry that only arrives via
 * a transition renders at whatever the start value was. Motion on this surface decorates
 * `transform`/`opacity` and nothing that encodes a fact.
 *
 * **The ring is a control.** Hovering or focusing it lists what still stands between the owner and
 * 100%; pressing it scrolls to the first outstanding field (required rows first), rings it briefly and
 * moves focus onto it. On `/preview`, where the form is not rendered, it navigates to the Details
 * surface at the matching section instead. At 100% it has nothing left to do and says so, so it is
 * `aria-disabled` rather than a press that silently does nothing (root CLAUDE.md §3 gate 11).
 *
 * **Preview always opens** (Decision #777, replacing #144's lock on a draft), as the listing
 * workspace's does: an owner learns more from their half-written brief as applicants would read it than
 * from a locked tab. What is still missing is stated, never enforced: the ring beside it, the tab's
 * accessible name ("3 required steps left") and the preview page's own notice, which links back here.
 * Publish is the step that waits on the required ones (`ProjectSetupRig`).
 *
 * **The identity block states where the project stands** (Decision #776): the live title over its
 * lifecycle status — a permitted status container, "Personal" for a personal draft — and, for a
 * project with a listing, where that listing sits today (`liveVisibility`, "Unlisted") as plain meta
 * text. That line replaced the note the Terms section used to carry ("Right now this project is
 * unlisted…"): the fact belongs to the whole project, not to one section of its form.
 *
 * **On Details, the band ends with the live preview's toggle** (`SetupLivePanel`, the frame's right
 * panel). From 1280px it docks and undocks the panel and the choice is remembered (the shell's one
 * docked state); below that it opens the same preview in a drawer. Preview stays a tab: it is the
 * listing as applicants read it, which the money panel does not replace.
 */
export interface ProjectSetupHeaderProps {
	/** The engagement slug — both toggle hrefs hang off `/projects/[slug]`. */
	slug: string;
	/** Which surface is showing, driving the URL-matched underline. */
	active: "details" | "preview";
	/** The server-resolved configuration; the live draft supersedes it once the body has hydrated. */
	setup: ProjectSetup;
}

/** The visually-hidden summary the ring's `aria-describedby` points at — present whether or not the tip is open. */
const REMAINING_ID = "psu-progress-remaining";

/** A lifecycle status's tone — the listing header's mapping, on a project's statuses. */
const STATUS_SEVERITY: Readonly<Record<ProjectStatus, Severity>> = {
	draft: "secondary",
	active: "success",
	on_hold: "warning",
	completed: "info",
	cancelled: "secondary",
	archived: "secondary",
};

export default function ProjectSetupHeader(
	{ slug, active, setup }: ProjectSetupHeaderProps,
): JSX.Element {
	// Touch the signal so the band re-renders on every keystroke in the body island.
	const live = setupDraft.value ?? currentSetup(setup);
	const pct = live.completeness;
	const base = `/projects/${slug}`;
	const detailsHref = `${base}/details`;
	const outstanding = outstandingSteps(live.steps);
	const remaining = remainingSteps(live.steps);
	const next = nextSetupStep(live.steps);
	const complete = next === null;
	// Preview opens at any time (Decision #777); on a draft the tab's name says what is still open.
	const previewHint = live.status === "draft" && outstanding.length > 0
		? `${outstanding.length} required ${outstanding.length === 1 ? "step" : "steps"} left`
		: undefined;
	// Once published, completeness stops being a percentage and becomes the list of what to fix.
	const published = live.status !== "draft";
	const fixes = published ? outstandingFixes(live) : [];
	// Where the listing sits today, in its short form ("Unlisted"); a personal project has none.
	const visibility = live.personal ? null : VISIBILITY_LABEL[live.liveVisibility].split(" — ")[0];
	// A personal project has no listing to preview, so Details stands alone and the strip shows nothing.
	const tabs: TabStripLinkItem<ProjectSetupHeaderProps["active"]>[] = [
		{ key: "details", label: "Details", href: detailsHref, icon: <Icon name="square-pen" /> },
		...(live.personal ? [] : [{
			key: "preview" as const,
			label: "Preview",
			href: `${base}/preview`,
			icon: <Icon name="eye" />,
			hint: previewHint,
		}]),
	];

	const remainingText = complete
		? "All setup steps are complete."
		: `Remaining: ${
			remaining.map((s) => (s.required ? `${s.label} (required)` : s.label)).join(", ")
		}. Press to go to ${next.label}.`;

	const onProgressPress = () => {
		if (!next) return;
		if (jumpToStep(next, live)) return;
		globalThis.location.assign(stepHref(detailsHref, next, live));
	};

	// The live preview exists on Details only, and never on a personal project (nothing to preview).
	const docks = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const hasPanel = active === "details" && !live.personal;
	const panelOpen = docks ? contextPanelDocked.value : contextDrawerOpen.value;

	const onFixPress = () => {
		const first = outstanding[0];
		if (!first) return;
		if (jumpToStep(first, live)) return;
		globalThis.location.assign(stepHref(detailsHref, first, live));
	};

	const tip = (
		<div class="psu-progress-tip">
			{complete ? <p class="psu-progress-tip__head">All setup steps complete</p> : (
				<>
					<p class="psu-progress-tip__head">
						{remaining.length === 1 ? "1 step" : `${remaining.length} steps`} to 100%
					</p>
					<ul class="psu-progress-tip__list">
						{remaining.map((step) => (
							<li class="psu-progress-tip__item" key={step.key}>
								<span>{step.label}</span>
								{step.required && <span class="psu-progress-tip__meta">· Required</span>}
							</li>
						))}
					</ul>
					<p class="psu-progress-tip__foot">Click to go to {next.label}</p>
				</>
			)}
		</div>
	);

	return (
		<header class="proj-pvhead">
			<div class="proj-pvhead__id">
				<span class="proj-pvhead__title">{live.title || "Untitled project"}</span>
				<span class="psu-band-meta">
					<Tag
						class="psu-band-meta__status"
						value={statusLabelFor(live.status, live.personal)}
						severity={STATUS_SEVERITY[live.status]}
						variant="subtle"
					/>
					{visibility && <span class="psu-band-meta__visibility">{visibility}</span>}
				</span>
			</div>

			<TabStrip label="Project view" activeKey={active} items={tabs} />

			<div class="psu-band-end">
				{published
					? (
						/*
						 * A live engagement is not "86% complete" — it is running, with a stage or two still to
						 * finish. So the ring gives way to the fixes in words, as a control that jumps to the
						 * first of them; with nothing outstanding the band says nothing at all.
						 */
						fixes.length > 0 && (
							<div class="psu-progress">
								<button type="button" class="psu-fixes" onClick={onFixPress}>
									<span class="psu-fixes__icon" aria-hidden="true">
										<Icon name="warning" size="sm" />
									</span>
									<span class="psu-fixes__label">{fixes.join(" · ")}</span>
								</button>
							</div>
						)
					)
					: (
						<div class="psu-progress">
							<Tooltip content={tip} placement="bottom-end" class="psu-progress-tip__panel">
								<button
									type="button"
									class="psu-progress__button"
									data-complete={complete ? "true" : undefined}
									aria-disabled={complete ? "true" : undefined}
									aria-label={`Project setup ${pct}% complete`}
									aria-describedby={REMAINING_ID}
									onClick={onProgressPress}
								>
									{
										/*
										 * The ring's own `progressbar` role is presentational inside a button, so the
										 * button's label carries the figure and the hidden summary carries the list.
										 */
									}
									<ProgressRing
										class="psu-progress__ring"
										value={pct}
										size={20}
										strokeWidth={3}
										severity={complete ? "success" : "primary"}
										aria-label="Project setup progress"
									/>
									<span class="psu-progress__value" aria-hidden="true">{pct}%</span>
								</button>
							</Tooltip>
							<span id={REMAINING_ID} class="psu-visually-hidden">{remainingText}</span>
						</div>
					)}
				{hasPanel && (
					<Tooltip
						content={panelOpen ? "Hide live preview" : "Show live preview"}
						placement="bottom-end"
					>
						<button
							type="button"
							class="psu-panel-toggle"
							data-on={panelOpen ? "true" : undefined}
							aria-label="Live preview"
							aria-expanded={panelOpen}
							aria-controls={docks ? LIVE_PANEL_ID : undefined}
							onClick={toggleContextPanel}
						>
							<Icon name="panel-right" />
						</button>
					</Tooltip>
				)}
			</div>
		</header>
	);
}

/**
 * What a published engagement still needs, in words — "3 stages need a price", then any other
 * required step by name. The unpriced stages are counted with the ladder's own rule
 * (`pricedStages`), so the band and the ladder cannot disagree about which stages are meant.
 */
function outstandingFixes(setup: ProjectSetup): string[] {
	const out: string[] = [];
	for (const step of outstandingSteps(setup.steps)) {
		if (step.key === "pricing") {
			const unpriced = pricedStages(setup.structure, setup.stages)
				.filter((stage) => stage.unitPriceCents === null).length;
			out.push(
				unpriced === 0
					? "The project needs a price"
					: unpriced === 1
					? "1 stage needs a price"
					: `${unpriced} stages need a price`,
			);
		} else {
			out.push(`${step.label} needs attention`);
		}
	}
	return out;
}
