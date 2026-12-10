import "../styles/workspace.css";
import "@features/settings/styles/settings-home.css";
import { useComputed, useSignal } from "@preact/signals";
import { Icon } from "@projective/ui/icons";
import { LaneSearch, TreeNav, type TreeNavNode } from "@projective/ui/navigation";
import { sectionMatches } from "../core/console-settings.ts";

/**
 * ConsoleSettingsNav — the in-canvas rail of a team's or business's Settings (Decision #713): a
 * `LaneSearch` over the sections and a `TreeNav` of them, the hub first. Every row is an address
 * (`?view=`), so picking one loads that section; the search narrows the rows by their title and what
 * each section is for. An island for the search and the tree's keyboard model; it also carries the
 * stylesheets the server-rendered Settings frame and its hub draw with (`/settings`' own hub cards and
 * attention list, so the two hubs read as one family).
 */
export interface ConsoleSettingsNavRow {
	key: string;
	label: string;
	/** What the section is for — searched, never shown in the tree. */
	description: string;
	href: string;
}

export interface ConsoleSettingsNavProps {
	rows: ConsoleSettingsNavRow[];
	/** The section on screen. */
	active: string;
}

export default function ConsoleSettingsNav({ rows, active }: ConsoleSettingsNavProps) {
	const query = useSignal("");
	const shown = useComputed(() => rows.filter((row) => sectionMatches(row, query.value)));
	const nodes = useComputed<TreeNavNode[]>(() =>
		shown.value.map((row) => ({ key: row.key, label: row.label }))
	);
	return (
		<nav class="wsp-settings__nav" aria-label="Settings sections">
			<LaneSearch
				value={query.value}
				placeholder="Search settings"
				label="Search settings"
				icon={<Icon name="search" />}
				onInput={(value) => {
					query.value = value;
				}}
			/>
			{nodes.value.length > 0
				? (
					<TreeNav
						class="wsp-settings__tree"
						nodes={nodes.value}
						selectedKey={active}
						onSelect={(node) => {
							const row = rows.find((r) => r.key === node.key);
							if (row && node.key !== active) globalThis.location.assign(row.href);
						}}
					/>
				)
				: (
					<p class="wsp-settings__nomatch" role="status">
						No settings match “{query.value.trim()}”.
					</p>
				)}
		</nav>
	);
}
