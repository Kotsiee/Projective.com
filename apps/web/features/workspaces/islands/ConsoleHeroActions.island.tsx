import "../styles/workspace.css";
import type { RefObject } from "preact";
import type { WorkspaceKind } from "@projective/types/workspace";
import { Button } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { ActionMenu } from "@projective/ui/navigation";
import { ContextSwitchControl } from "../components/ContextSwitchControl.tsx";
import type { HeroMenuRow } from "../core/console-overview-model.ts";

/**
 * ConsoleHeroActions — the console hero's top bar cells (Decision #718, refining #713): Act as (or Stop
 * acting) true-centred, and the `···` kebab flush to the inline end. The kebab holds the entity's
 * public page, its Profile and its settings (`heroMenuRows`). Neither control is a fill: acting is a
 * mode, not a commitment (§B.8.1 tier 4, as the lane footer's switch).
 *
 * Both cells sit in a box-less pair, so they land in the hero's own `1fr auto 1fr` grid, the same top
 * bar `/home` draws. An island for the switch's sequence and the menu; it also carries the workspace
 * stylesheet the server-rendered hero needs.
 */
export interface ConsoleHeroActionsProps {
	kind: WorkspaceKind;
	id: string;
	name: string;
	handle: string;
	acting: boolean;
	/** The kebab's rows; none draws no kebab. */
	menu: HeroMenuRow[];
}

export default function ConsoleHeroActions(props: ConsoleHeroActionsProps) {
	const model = props.menu.map((row) => ({
		key: row.key,
		label: row.label,
		icon: row.icon,
		url: row.href,
	}));
	return (
		<div class="home-acts__pair">
			<div class="home-acts__switch wsp-home__switch">
				<ContextSwitchControl
					kind={props.kind}
					id={props.id}
					name={props.name}
					handle={props.handle}
					acting={props.acting}
				/>
			</div>
			{model.length > 0
				? (
					<div class="home-acts__end">
						<ActionMenu
							model={model}
							placement="bottom-end"
							aria-label={`${props.name} actions`}
							trigger={(api) => (
								<Tooltip content={api.expanded ? "" : "More actions"} placement="bottom">
									<Button
										triggerRef={api.ref as RefObject<HTMLButtonElement | null>}
										severity="neutral"
										variant="outlined"
										rounded
										iconOnly
										icon={<Icon name="kebab-horizontal" />}
										aria-label="More actions"
										aria-haspopup="menu"
										aria-expanded={api.expanded}
										aria-controls={api.panelId}
										onClick={api.toggle}
									/>
								</Tooltip>
							)}
						/>
					</div>
				)
				: null}
		</div>
	);
}
