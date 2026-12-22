import type { ComponentChildren, JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { cx } from "@ui/core/cx.ts";
import { Avatar } from "@projective/ui/display";
import { Skeleton } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { kindFallbackImage } from "@web/components/UserAvatar.tsx";
import { readCache, useCachedQuery } from "@web/utils/query-cache.ts";
import { onCreated } from "../core/create-bridge.ts";
import type { CreatedRecord } from "../core/created-record.ts";
import { NavIcon } from "../core/nav-icons.tsx";
import { isActive } from "../core/nav-model.ts";
import {
	linesOf,
	NAV_SECTION_EMPTY,
	type NavReadSection,
	type NavSectionList,
	type NavSectionRow,
} from "../core/nav-sections.ts";

/** How long a section's rows are painted without a background re-read. */
const TTL_MS = 45_000;

/** Each section's entry, under the prefix its own surface drops after a write. */
const CACHE_KEY: Readonly<Record<NavReadSection, string>> = {
	projects: "projects:rail",
	catalogue: "catalogue:rail",
	teams: "workspaces:rail:team",
	business: "workspaces:rail:business",
};

/** The section that lists what a create modal made. */
const SECTION_OF: Readonly<Record<CreatedRecord["entity"], NavReadSection>> = {
	project: "projects",
	listing: "catalogue",
	team: "teams",
	business: "business",
};

/** A section on the page: what it lists now, and reading it again. */
export interface NavSectionHandle {
	rows: readonly NavSectionRow[];
	refetch: () => void;
}

/** Props for {@link NavSectionRows}. */
export interface NavSectionRowsProps {
	section: NavReadSection;
	/** The destination, which Show more opens. */
	href: string;
	/** The page the reader is on. */
	path: string;
	/** The section is on screen: open, in an expanded rail. Nothing is read before it first is. */
	shown: boolean;
	/** Placeholder lines to draw until the first answer. */
	lines: number;
	/** Told how many lines the answer draws, so the next page can hold them. */
	onLines: (lines: number) => void;
	/** Where the rail's right-click menu finds this section. */
	handles: Map<NavReadSection, NavSectionHandle>;
}

/**
 * NavSectionRows — the entities one rail section lists, and everything it says instead: placeholders
 * while the first answer travels, one quiet line when there is nothing, and one that tries again after a
 * failed read. The last answer is painted at once on the next page (`query-cache`).
 */
export function NavSectionRows(props: NavSectionRowsProps): ComponentChildren {
	const { section, href, path, shown, lines, onLines, handles } = props;
	const key = CACHE_KEY[section];

	// Once read, the rows stay while the section folds, or it would empty before it closed.
	const started = useRef(false);
	const reopened = started.current;
	if (shown) started.current = true;

	const query = useCachedQuery<NavSectionList>({
		key: started.current ? key : null,
		ttlMs: TTL_MS,
		fetcher: () => import("../core/nav-section-reads.ts").then((m) => m.readNavSection(section)),
	});
	const list = query.data;

	useEffect(() => {
		if (shown && reopened && readCache(key)?.stale !== false) void query.refetch();
	}, [shown]);

	useEffect(() =>
		onCreated((record) => {
			if (started.current && SECTION_OF[record.entity] === section) handles.get(section)?.refetch();
		}), [section, handles]);

	const drawn = list ? linesOf(list) : null;
	useEffect(() => {
		if (drawn !== null) onLines(drawn);
	}, [drawn]);

	handles.set(section, { rows: list?.rows ?? [], refetch: () => void query.refetch() });

	if (!list) {
		if (query.error) {
			return (
				<li>
					<button
						type="button"
						class="ui-sidebar-sublink ui-sidebar-sublink--quiet"
						onClick={() => void query.refetch()}
					>
						<span class="ui-sidebar-sublink__text">Couldn't load. Try again</span>
					</button>
				</li>
			);
		}
		if (!started.current) return null;
		return (
			<>
				{Array.from(
					{ length: lines },
					(_, i) => (
						<li key={i} class="ui-sidebar-sublinks__placeholder" aria-hidden="true">
							<Skeleton shape="text" />
						</li>
					),
				)}
			</>
		);
	}

	return (
		<>
			{list.rows.map((row) => {
				const here = isActive(path, row.href);
				return (
					<li key={row.key}>
						<a
							href={row.href}
							class={cx("ui-sidebar-sublink", here && "ui-sidebar-sublink--active")}
							aria-current={here ? (path === row.href ? "page" : "true") : undefined}
						>
							<RowMark row={row} />
							<span class="ui-sidebar-sublink__text">{row.title}</span>
							{row.dot && (
								<>
									<span class="ui-sidebar-sublink__dot" aria-hidden="true" />
									<span class="ui-visually-hidden">, has updates</span>
								</>
							)}
						</a>
					</li>
				);
			})}
			{list.rows.length === 0 && (
				<li class="ui-sidebar-sublinks__empty">{NAV_SECTION_EMPTY[section]}</li>
			)}
			{list.more && (
				<li>
					<a href={href} class="ui-sidebar-sublink ui-sidebar-sublink--quiet">
						<span class="ui-sidebar-sublink__mark">
							<Icon name="chevron-right" />
						</span>
						<span class="ui-sidebar-sublink__text">Show more</span>
					</a>
				</li>
			)}
		</>
	);
}

/** The picture at a row's start: round for a project's owner and a team, square for a listing and a business. */
function RowMark({ row }: { row: NavSectionRow }): JSX.Element {
	const { entity } = row;
	if (entity.section === "catalogue" && !row.image) {
		return (
			<span class="ui-sidebar-sublink__mark">
				<NavIcon name={entity.listing.kind === "product" ? "product" : "services"} />
			</span>
		);
	}
	const label = entity.section === "projects" ? entity.project.owner.name : row.title;
	const kind = entity.section === "projects"
		? "user"
		: entity.section === "catalogue"
		? null
		: entity.workspace.kind;
	return (
		<span class="ui-sidebar-sublink__mark">
			<Avatar
				image={row.image}
				label={label}
				fallbackImage={kindFallbackImage(kind)}
				shape={entity.section === "projects" || entity.section === "teams" ? "circle" : "square"}
				size={20}
			/>
		</span>
	);
}
