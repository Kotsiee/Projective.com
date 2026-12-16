import type { JSX } from "preact";
import { useMemo } from "preact/hooks";
import { computed } from "@preact/signals";
import { type DataColumn, DataTable, MetaLine, MoneyView, Tag } from "@projective/ui/display";
import type { MenuItem } from "@projective/ui/navigation";
import type { EntityProject, WorkspaceKind } from "@projective/types/workspace";
import { UserAvatarStack } from "@web/components/UserAvatar.tsx";
import {
	counterpartyFallback,
	counterpartyText,
	stageProgress,
	statusTagOf,
} from "../core/entity-projects-model.ts";
import { ticketsCell, ticketsInHand } from "../core/projects-model.ts";
import { projectsZoom } from "../core/view-state.ts";

/** Props for {@link ProjectsTable}. */
export interface ProjectsTableProps {
	kind: WorkspaceKind;
	/** The rows, already filtered and in the toolbar's order. */
	projects: readonly EntityProject[];
	/** Whether the viewer may see money — the Escrow held column exists only then (Decision #233). */
	seesMoney: boolean;
	/** The slug the peek stands open on, marked on its row. */
	selected: string | null;
	/** A row's menu (`projectMenu`). */
	menuFor: (project: EntityProject) => readonly MenuItem[];
	/** Open the peek. */
	onOpen: (project: EntityProject) => void;
}

/** The row height the Projects zoom's list half sets — a signal, so a zoom re-measures the table. */
const ROW_HEIGHT = computed(() => projectsZoom.listRowHeight(projectsZoom.displayZoom.value));

/** A figure cell: end-aligned, tabular, with optional meta under it. */
function Figure(props: { text: string; label?: string; meta?: string | null }): JSX.Element {
	return (
		<span class="wsp-ptable__figure">
			<span class="wsp-ptable__value" aria-label={props.label}>{props.text}</span>
			{props.meta && <MetaLine as="span" size="xs" items={[{ text: props.meta, tabular: true }]} />}
		</span>
	);
}

/**
 * ProjectsTable — the Projects module's default reading (Decision #724): the portfolio as a
 * `DataTable`, read for comparison. Project (the title over its counterparty and last activity, the
 * faces holding live tickets at its end) · Stage progress (delivered over planned, tabular, with the
 * next due date) · Tickets (how many are in hand) · Escrow held (a Finance holder only, in each
 * project's own currency) · Status (the lifecycle `Tag`, the row's one contained fact) — then the
 * row's menu on the table's own kebab and right-click (Open board · Open overview · Copy link).
 *
 * The order is the toolbar's sort, so the headers do not sort (one sort control, never two that
 * disagree). A row opens the peek on click or Enter, and the peek hands focus back to the row when it
 * closes. On a narrow table Tickets hides first, then Escrow held; Project and Status never hide.
 */
export function ProjectsTable(props: ProjectsTableProps): JSX.Element {
	const { kind, seesMoney, menuFor, onOpen } = props;

	const columns = useMemo<DataColumn<EntityProject>[]>(() => {
		const cols: DataColumn<EntityProject>[] = [
			{
				id: "project",
				header: "Project",
				type: "custom",
				fill: true,
				minWidth: 240,
				pinned: true,
				sortKey: null,
				render: (project) => (
					<span class="wsp-ptable__project">
						<span class="wsp-ptable__titles">
							<span class="wsp-ptable__title">{project.title}</span>
							<MetaLine
								as="span"
								size="xs"
								items={[
									counterpartyText(project) ?? counterpartyFallback(kind),
									project.lastActivityLabel ? `Updated ${project.lastActivityLabel}` : null,
								].filter((t): t is string => t !== null)}
							/>
						</span>
						{project.assignees.length > 0 && (
							<UserAvatarStack
								class="wsp-ptable__faces"
								people={project.assignees.map((a) => ({ name: a.name, avatar: a.avatar || null }))}
								max={3}
								size="sm"
								aria-label={`On it: ${project.assignees.map((a) => a.name).join(", ")}`}
							/>
						)}
					</span>
				),
				searchText: (project) => project.title,
			},
			{
				id: "stages",
				header: "Stage progress",
				type: "custom",
				width: 148,
				align: "end",
				sortKey: null,
				render: (project) => {
					const progress = stageProgress(project);
					return (
						<Figure
							text={progress.figure}
							label={progress.label}
							meta={project.dueLabel ? `Due ${project.dueLabel}` : null}
						/>
					);
				},
			},
			{
				id: "tickets",
				header: "Tickets",
				type: "custom",
				width: 112,
				align: "end",
				priority: 1,
				sortKey: null,
				render: (project) => (
					<Figure text={ticketsCell(project.tickets)} label={ticketsInHand(project.tickets)} />
				),
			},
		];
		if (seesMoney) {
			cols.push({
				id: "escrow",
				header: "Escrow held",
				type: "custom",
				width: 148,
				align: "end",
				priority: 2,
				sortKey: null,
				render: (project) =>
					project.held && project.held.minor > 0
						? (
							<span class="wsp-ptable__money">
								<MoneyView
									value={project.held}
									displayCurrency={project.held.currency}
									size="micro"
									hideOrigin
								/>
							</span>
						)
						: <span class="wsp-ptable__none">—</span>,
			});
		}
		cols.push({
			id: "status",
			header: "Status",
			type: "custom",
			width: 128,
			sortKey: null,
			render: (project) => {
				const tag = statusTagOf(project);
				return <Tag value={tag.label} severity={tag.severity} variant="subtle" rounded />;
			},
		});
		return cols;
	}, [kind, seesMoney]);

	return (
		<DataTable
			class="wsp-ptable"
			rows={props.projects}
			rowKey={(project) => project.slug}
			rowLabel={(project) => project.title}
			columns={columns}
			aria-label="Projects"
			onRowActivate={(project) => onOpen(project)}
			rowActions={menuFor}
			rowState={(project) => (project.slug === props.selected ? "peek" : null)}
			rowAttrs={(project) => ({ "data-project": project.slug })}
			rowHeight={ROW_HEIGHT}
			virtualize={false}
			columnChooser={false}
		/>
	);
}
