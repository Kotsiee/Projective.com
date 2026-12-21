import type { MenuItem } from "../../types/mod.ts";
import { copyLinkRow, openInNewTabRow, openInNewWindowRow, openRow } from "./link-actions.ts";

// #region Types
/** What every standard item verb takes beside what it does. */
export interface MenuActionOptions {
	/** The row's words, when the verb alone is not enough ("Delete rule"). */
	label?: string;
	/** The key hint. Pass it only for a shortcut the surface really binds. */
	shortcut?: string;
	/** Inert but readable; say why in {@link MenuActionOptions.disabledReason}. */
	disabled?: boolean;
	disabledReason?: string;
}

/** A verb the host runs. */
export interface MenuCommandInput extends MenuActionOptions {
	onSelect: () => void;
}

/** Edit goes to a page or runs in place, never both. */
export type MenuEditInput =
	& MenuActionOptions
	& ({ href: string; onSelect?: never } | { onSelect: () => void; href?: never });
// #endregion

function verb(key: string, label: string, icon: string, input: MenuActionOptions): MenuItem {
	return {
		key,
		label: input.label ?? label,
		icon,
		shortcut: input.shortcut,
		disabled: input.disabled,
		disabledReason: input.disabledReason,
	};
}

/**
 * The standard verbs of an item's menu, so every surface names, orders and draws them alike. Each
 * returns one row; stack them with {@link composeMenu} as navigation, edit, destructive:
 *
 * ```ts
 * composeMenu(
 *   [linkOpenItem({ href, copy: false }), menuActions.copyLink({ href, onCopied })],
 *   [menuActions.edit({ href: editHref }), menuActions.duplicate({ onSelect: duplicate })],
 *   [menuActions.archive({ onSelect: archive }), menuActions.delete({ onSelect: askDelete })],
 * )
 * ```
 *
 * A card or list item's open rows stay the one split {@link linkOpenItem} row (Decision #373); the three
 * separate ones are for a menu that has no such row. `delete` only draws the destructive row: its
 * `onSelect` opens the host's confirmation, and never deletes by itself.
 */
export const menuActions = {
	open: openRow,
	openInNewTab: openInNewTabRow,
	openInNewWindow: openInNewWindowRow,
	copyLink: copyLinkRow,
	edit: (input: MenuEditInput): MenuItem => ({
		...verb("edit", "Edit", "edit", input),
		...(input.href === undefined ? { command: input.onSelect } : { url: input.href }),
	}),
	duplicate: (input: MenuCommandInput): MenuItem => ({
		...verb("duplicate", "Duplicate", "copy", input),
		command: input.onSelect,
	}),
	archive: (input: MenuCommandInput): MenuItem => ({
		...verb("archive", "Archive", "archive-box", input),
		command: input.onSelect,
	}),
	delete: (input: MenuCommandInput): MenuItem => ({
		...verb("delete", "Delete", "trash", input),
		danger: true,
		command: input.onSelect,
	}),
};
