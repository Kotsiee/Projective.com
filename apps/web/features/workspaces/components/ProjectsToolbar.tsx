import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { InputText, Select, SortControl } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { useSearchTarget } from "@features/shortcuts/hooks/useSearchTarget.ts";
import type { EntityProjectStatus } from "@projective/types/workspace";
import type { ProjectsSort, SortDir } from "../core/entity-projects-model.ts";

/** Props for {@link ProjectsToolbar}. */
export interface ProjectsToolbarProps {
	query: Signal<string>;
	status: Signal<EntityProjectStatus | "">;
	sort: Signal<ProjectsSort>;
	dir: Signal<SortDir>;
	/** The status filter's choices (`statusOptions`) — the filter is drawn only with two or more statuses. */
	statusOptions: ReadonlyArray<{ value: EntityProjectStatus | ""; label: string }>;
	/** The sorts the viewer is offered (`sortOptions`) — Value only for a Finance holder. */
	sortOptions: ReadonlyArray<{ value: ProjectsSort; label: string }>;
}

/**
 * ProjectsToolbar — the Projects module's control bar (Decision #724), drawn as the SHARED `.fx-toolbar`
 * the File Explorer, the Submissions explorer and the Members roster draw (borderless search · bare
 * filter fields · `SortControl`), so the console's collections read as one system: a bare search with
 * the canonical search glyph, the status filter (only where the view holds two statuses or more) and the
 * sort — Last activity · Due date · Value. Every control writes a signal the screen also mirrors into
 * the address (`?q=` · `?status=` · `?sort=` · `?dir=`).
 */
export function ProjectsToolbar(props: ProjectsToolbarProps): JSX.Element {
	const searchRef = useRef<HTMLDivElement>(null);
	useSearchTarget({ role: "page", scopeRef: searchRef });
	return (
		<div class="fx-toolbar">
			<div class="fx-toolbar__search" ref={searchRef}>
				<InputText
					type="search"
					variant="bare"
					size="sm"
					block
					placeholder="Search projects, clients or people…"
					aria-label="Search projects, clients or people"
					value={props.query}
					start={
						<span class="fx-toolbar__searchicon" aria-hidden="true">
							<Icon name="search" size="sm" />
						</span>
					}
				/>
			</div>
			<span class="fx-toolbar__spacer" />
			{props.statusOptions.length > 1 && (
				<Select
					class="ui-field--bare"
					size="sm"
					placeholder="All statuses"
					aria-label="Filter by status"
					options={[...props.statusOptions]}
					value={props.status as Signal<string>}
				/>
			)}
			<SortControl
				size="sm"
				aria-label="Sort projects"
				options={[...props.sortOptions]}
				value={props.sort as Signal<string>}
				direction={props.dir}
			/>
		</div>
	);
}
