import type { ComponentChildren, JSX, RefObject } from "preact";
import { useRef } from "preact/hooks";
import { ActionMenu, type MenuItem } from "@projective/ui/navigation";
import { Icon } from "@projective/ui/icons";
import "./styles/lane-row-menu.css";

/** The site sidebar, which a menu opened from the narrow lane must not cover. */
const SHELL_AVOID = [".ui-app-shell__sidebar"] as const;

/** Props for {@link LaneRowMenu}. */
export interface LaneRowMenuProps {
	/** The row's name, for the menu's accessible label. */
	label: string;
	/** The rows, read each time the menu opens. */
	model: () => MenuItem[];
	/** The row itself: the link that opens it. */
	children: ComponentChildren;
}

/**
 * LaneRowMenu — a middle-lane row and its menu: the row as drawn, a kebab at its end that shows on hover
 * and keyboard focus (always, on a touch screen), and a right-click anywhere on the row for the same
 * menu. Whatever the row draws at its own end carries `data-lane-row-end`, and steps aside while the
 * kebab is up.
 */
export function LaneRowMenu({ label, model, children }: LaneRowMenuProps): JSX.Element {
	const rowRef = useRef<HTMLDivElement>(null);
	return (
		<div ref={rowRef} class="lane-rowmenu">
			{children}
			<ActionMenu
				model={model}
				surface={rowRef}
				placement="bottom-end"
				avoid={SHELL_AVOID}
				aria-label={`Actions for ${label}`}
				trigger={(api) => (
					<button
						type="button"
						ref={api.ref as RefObject<HTMLButtonElement | null>}
						class="lane-rowmenu__trigger ui-hit"
						aria-label={`Actions for ${label}`}
						aria-haspopup="menu"
						aria-expanded={api.expanded}
						aria-controls={api.expanded ? api.panelId : undefined}
						onClick={api.toggle}
					>
						<Icon name="kebab" size="sm" />
					</button>
				)}
			/>
		</div>
	);
}
