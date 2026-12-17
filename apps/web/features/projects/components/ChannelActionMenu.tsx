import type { JSX, RefObject, VNode } from "preact";
import { ActionMenu, type MenuItem } from "@projective/ui/navigation";

// #region Props
/** Props for {@link ChannelActionMenu}. */
export interface ChannelActionMenuProps {
	/** The rows, in order; the host leaves out a row its viewer cannot use. */
	model: MenuItem[];
	/** Accessible name of the menu itself (e.g. "Channel actions", "Conversation actions"). */
	label: string;
	/** Accessible name of the kebab trigger. Default "More actions". */
	triggerLabel?: string;
	/** The kebab glyph, in the host's own glyph set. */
	glyph: VNode;
}
// #endregion

// #region Component
/**
 * The kebab menu at the trailing end of a chat header — a project channel, a Messages conversation and
 * a workspace channel draw the same one. It is the package ActionMenu, so the arrows, Home and End,
 * typeahead, Escape returning focus to the kebab and Tab leaving the menu are the package's; a row's
 * `command` runs after the menu has closed and given focus back to the trigger.
 */
export function ChannelActionMenu(props: ChannelActionMenuProps): JSX.Element {
	return (
		<ActionMenu
			model={props.model}
			aria-label={props.label}
			placement="bottom-end"
			trigger={(api) => (
				<button
					type="button"
					ref={api.ref as RefObject<HTMLButtonElement | null>}
					class="chan-action"
					data-on={api.expanded ? "true" : undefined}
					aria-haspopup="menu"
					aria-label={props.triggerLabel ?? "More actions"}
					aria-expanded={api.expanded}
					aria-controls={api.panelId}
					onClick={api.toggle}
				>
					{props.glyph}
				</button>
			)}
		/>
	);
}
// #endregion
