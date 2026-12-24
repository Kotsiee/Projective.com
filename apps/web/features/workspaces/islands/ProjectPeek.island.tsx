import type { JSX } from "preact";
import { useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/workspace.css";
import { MetaLine, MoneyView, Tag } from "@projective/ui/display";
import { Drawer, ProgressBar } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { useMediaQuery } from "@projective/ui/navigation";
import type { EntityProject, WorkspaceKind } from "@projective/types/workspace";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextPanelInflow,
	selectionPanelOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import { PEEK_SHEET_CLASS, type PeekModel, peekModel } from "../core/entity-projects-model.ts";
import {
	adoptAddressedProject,
	clearSelectedProject,
	liveProjects,
	projectSheetOpen,
	representProjectSelection,
	selectedProject,
} from "../core/project-peek-state.ts";

/** Props for {@link ProjectPeek}. */
export interface ProjectPeekProps {
	kind: WorkspaceKind;
	/** The entity's `@handle` — the key the body's published read is matched on. */
	handle: string;
	/** Whether the viewer may see money (the read's own answer). */
	seesMoney: boolean;
	/** The project `?project=` named, from the same request's read, or `null`. */
	initial: EntityProject | null;
	/** The slug `?project=` named, or `null`. */
	addressed: string | null;
}

/**
 * ProjectPeek — one project of a team's or business's portfolio, peeked at beside the Projects body
 * (Decision #724). The middle-nav PANEL body on the Projects module: from 1280px it docks in the frame
 * with no scrim (`MiddleNavPanel`, a `selection` dock), the canvas giving it its width; below that the
 * same body slides over in a right-hand `Drawer` with its backdrop. A pick in the table or the cards
 * opens it (`selectedProject`); Close, Escape, the drawer's dismissal and dragging the docked panel shut
 * all clear that one selection and hand focus back to what opened it — the member inspector's contract
 * (Decision #322), for projects.
 *
 * It answers the questions a row cannot: how far each stage has come, who holds the tickets (and, for a
 * team, how many they hold overall), what escrow holds (a Finance holder only — the section is absent,
 * never a zero, for anyone else), and the one way in — Open workspace, the peek's one filled control.
 * Every fact is `peekModel`'s, pinned by its unit test.
 */
export default function ProjectPeek(props: ProjectPeekProps): JSX.Element {
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const mounted = useSignal(false);
	const live = liveProjects.value?.handle === props.handle ? liveProjects.value.read : null;
	const seesMoney = live?.seesMoney ?? props.seesMoney;
	const slug = mounted.value ? selectedProject.value : props.addressed;
	const project = slug
		? live?.projects.find((p) => p.slug === slug) ??
			(props.initial?.slug === slug ? props.initial : null)
		: null;
	const docked = !mounted.value || inflow;
	/** The last project shown — the sheet keeps it while it slides out. */
	const shown = useRef<EntityProject | null>(project);
	if (project) shown.current = project;

	useEffect(() => {
		if (props.addressed && props.initial) adoptAddressedProject(props.addressed);
		else if (props.addressed) clearSelectedProject(false);
		mounted.value = true;
	}, []);

	useEffect(() => {
		if (mounted.peek()) representProjectSelection(contextPanelInflow());
	}, [inflow]);

	// A selection the body's rows no longer hold (a stale link) closes.
	useEffect(() => {
		if (mounted.peek() && live && selectedProject.peek() !== null && !project) {
			clearSelectedProject();
		}
	}, [project?.slug ?? null, live]);

	// Dragging the docked panel shut is a close like any other.
	const wasDocked = useRef(false);
	useSignalEffect(() => {
		const open = selectionPanelOpen.value;
		const before = wasDocked.current;
		wasDocked.current = open;
		if (before && !open && selectedProject.peek() !== null && contextPanelInflow()) {
			clearSelectedProject();
		}
	});

	const model = project ? peekModel(project, props.kind, seesMoney) : null;
	const sheetModel = shown.current ? peekModel(shown.current, props.kind, seesMoney) : null;

	return (
		<>
			<aside
				class="wsp-inspector wsp-peek"
				aria-label={model ? `Project: ${model.title}` : "Project"}
				onKeyDown={(event) => {
					if (event.key === "Escape" && model && !event.defaultPrevented) {
						event.preventDefault();
						clearSelectedProject();
					}
				}}
			>
				{docked && model && (
					<>
						<div class="wsp-inspector__bar">
							<span class="wsp-inspector__bar-title">Project</span>
							<Button
								variant="text"
								size="sm"
								iconOnly
								icon={<Icon name="close" />}
								label="Close project details"
								aria-label="Close project details"
								onClick={() => clearSelectedProject()}
							/>
						</div>
						<PeekBody key={model.slug} model={model} idBase="wsp-peek-docked" />
					</>
				)}
			</aside>
			{!docked && sheetModel && (
				<Drawer
					visible={projectSheetOpen}
					position="right"
					header={sheetModel.title}
					class={PEEK_SHEET_CLASS}
					onVisibleChange={(open) => {
						if (!open && selectedProject.peek() !== null) clearSelectedProject();
					}}
				>
					<PeekBody model={model ?? sheetModel} idBase="wsp-peek-sheet" sheet />
				</Drawer>
			)}
		</>
	);
}

// #region Body
/**
 * The peek's body: the head (title, lifecycle tag, meta), Stages (the burn, then each stage), People
 * (each person's tickets here, whoever holds the most first, and a team member's overall), Escrow held
 * (a Finance holder only), and Open workspace. Sections are separated by space and a section header register — never boxed.
 */
function PeekBody(
	{ model, idBase, sheet = false }: { model: PeekModel; idBase: string; sheet?: boolean },
): JSX.Element {
	const stagesId = `${idBase}-stages`;
	const peopleId = `${idBase}-people`;
	const escrowId = `${idBase}-escrow`;
	return (
		<div class="wsp-peek__body">
			<header class="wsp-peek__head">
				{!sheet && <h3 class="wsp-peek__title">{model.title}</h3>}
				<div class="wsp-peek__status">
					<Tag value={model.tag.label} severity={model.tag.severity} variant="subtle" rounded />
				</div>
				<MetaLine as="p" size="xs" class="wsp-peek__meta" items={model.meta} />
			</header>

			<section class="wsp-peek__section" aria-labelledby={stagesId}>
				<div class="wsp-peek__sectionhead">
					<h4 class="wsp-peek__label" id={stagesId}>Stages</h4>
					<span class="wsp-peek__figure" aria-hidden="true">{model.progress.figure}</span>
				</div>
				{model.progress.total > 0 && (
					<ProgressBar
						class="wsp-peek__bar"
						value={model.progress.percent}
						aria-label={model.progress.label}
					/>
				)}
				{model.stages.length > 0 && (
					<ol class="wsp-peek__stages">
						{model.stages.map((stage) => (
							<li key={stage.slug} class="wsp-peek__stage" data-done={stage.done || undefined}>
								<span class="wsp-peek__marker" aria-hidden="true">
									<Icon name={stage.done ? "check" : "circle"} size="xs" />
								</span>
								<span class="wsp-peek__stagetext">
									<span class="wsp-peek__stagename">{stage.name}</span>
									<MetaLine
										as="span"
										size="xs"
										items={[stage.status, ...stage.facts]}
									/>
								</span>
								{stage.held && (
									<span class="wsp-peek__money">
										<MoneyView
											value={stage.held}
											displayCurrency={stage.held.currency}
											size="micro"
											hideOrigin
										/>
									</span>
								)}
							</li>
						))}
					</ol>
				)}
			</section>

			<section class="wsp-peek__section" aria-labelledby={peopleId}>
				<div class="wsp-peek__sectionhead">
					<h4 class="wsp-peek__label" id={peopleId}>People</h4>
				</div>
				{model.people.length === 0
					? <p class="wsp-peek__empty">{model.peopleEmpty}</p>
					: (
						<ul class="wsp-peek__people">
							{model.people.map((person) => (
								<li key={person.handle} class="wsp-peek__person">
									<UserAvatar
										shape="circle"
										size="sm"
										image={person.avatar || undefined}
										label={person.name}
										alt=""
									/>
									<span class="wsp-peek__persontext">
										<a class="wsp-peek__personname ui-hit-line" href={`/@${person.handle}`}>
											{person.name}
										</a>
										<MetaLine
											as="span"
											size="xs"
											items={[
												{ text: person.here, tabular: true },
												...(person.overall ? [{ text: person.overall, tabular: true }] : []),
											]}
										/>
									</span>
								</li>
							))}
						</ul>
					)}
			</section>

			{model.escrow && (
				<section class="wsp-peek__section" aria-labelledby={escrowId}>
					<div class="wsp-peek__sectionhead">
						<h4 class="wsp-peek__label" id={escrowId}>Escrow held</h4>
					</div>
					<p class="wsp-peek__total">
						{model.escrow.total
							? (
								<MoneyView
									value={model.escrow.total}
									displayCurrency={model.escrow.total.currency}
									size="body"
									hideOrigin
								/>
							)
							: <span class="wsp-peek__none">—</span>}
					</p>
					<MetaLine as="p" size="xs" items={[model.escrow.note]} />
				</section>
			)}

			<div class="wsp-peek__foot">
				<Button href={model.href} size="sm" rounded label="Open workspace" />
			</div>
		</div>
	);
}
// #endregion
