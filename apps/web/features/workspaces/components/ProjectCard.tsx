import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { MetaLine, type MetaLineEntry, MoneyView, Tag } from "@projective/ui/display";
import { ProgressBar } from "@projective/ui/feedback";
import type { MenuItem } from "@projective/ui/navigation";
import type { EntityProject, WorkspaceKind } from "@projective/types/workspace";
import { UserAvatarStack } from "@web/components/UserAvatar.tsx";
import { projectMeta, stageProgress, statusTagOf } from "../core/entity-projects-model.ts";
import { ticketsInHand } from "../core/projects-model.ts";
import { MemberActionsMenu } from "./MemberCard.tsx";

/** Props for {@link ProjectCard}. */
export interface ProjectCardProps {
	project: EntityProject;
	kind: WorkspaceKind;
	/** Whether the viewer may see money — the escrow fact exists only then (Decision #233). */
	seesMoney: boolean;
	/** The peek stands open on this project. */
	selected: boolean;
	/** The card's menu (`projectMenu`). */
	menu: MenuItem[];
	/** Open the peek. */
	onOpen: () => void;
}

/**
 * ProjectCard — one project at card density (Decision #724): the title (the card's one press target,
 * which opens the peek, stretched over the card), its counterparty · last activity · due date as one
 * `MetaLine`, the stage burn on a ui `ProgressBar` with its tabular figure beside it, and a foot of the
 * lifecycle `Tag`, the tickets in hand (and, for a Finance holder, the escrow held) and the faces on it.
 * The kebab carries Open board · Open overview · Copy link, and a right-click on the card opens the
 * same rows.
 *
 * A `--surface-1` card on the canvas, never inside another; its size follows the Projects zoom
 * (`Grid`'s `minChildWidth`), and it lays its own facts out by its own width (`@container`).
 */
export function ProjectCard(props: ProjectCardProps): JSX.Element {
	const { project, kind, seesMoney } = props;
	const actionsRef = useRef<HTMLSpanElement>(null);
	const progress = stageProgress(project);
	const tag = statusTagOf(project);
	const facts: MetaLineEntry[] = [{ text: ticketsInHand(project.tickets), tabular: true }];
	if (seesMoney && project.held && project.held.minor > 0) {
		facts.push({
			text: `${project.held.display} held`,
			tabular: true,
			node: (
				<span class="wsp-pcard__money">
					<MoneyView
						value={project.held}
						displayCurrency={project.held.currency}
						size="micro"
						hideOrigin
					/>{" "}
					held
				</span>
			),
		});
	}

	return (
		<article
			class="wsp-pcard"
			data-project={project.slug}
			data-selected={props.selected || undefined}
		>
			<div class="wsp-pcard__head">
				<button
					type="button"
					class="wsp-pcard__open"
					aria-pressed={props.selected}
					onClick={props.onOpen}
				>
					<span class="wsp-pcard__title">{project.title}</span>
				</button>
				<span class="wsp-pcard__actions" ref={actionsRef}>
					<MemberActionsMenu
						member={{ name: project.title }}
						menu={props.menu}
						surface={() => actionsRef.current?.closest<HTMLElement>(".wsp-pcard") ?? null}
					/>
				</span>
			</div>
			<MetaLine as="p" size="xs" class="wsp-pcard__meta" items={projectMeta(project, kind)} />
			<div class="wsp-pcard__progress">
				{progress.total > 0 && (
					<ProgressBar
						class="wsp-pcard__bar"
						value={progress.percent}
						aria-label={progress.label}
					/>
				)}
				<span class="wsp-pcard__figure" aria-hidden={progress.total > 0 || undefined}>
					{progress.figure}
				</span>
			</div>
			<div class="wsp-pcard__foot">
				<Tag value={tag.label} severity={tag.severity} variant="subtle" rounded />
				<MetaLine as="span" size="xs" class="wsp-pcard__facts" items={facts} />
				{project.assignees.length > 0 && (
					<UserAvatarStack
						class="wsp-pcard__faces"
						people={project.assignees.map((a) => ({ name: a.name, avatar: a.avatar || null }))}
						max={3}
						size="sm"
						aria-label={`On it: ${project.assignees.map((a) => a.name).join(", ")}`}
					/>
				)}
			</div>
		</article>
	);
}
