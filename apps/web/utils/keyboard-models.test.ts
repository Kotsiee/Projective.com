import { assert } from "@std/assert";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

/**
 * Pins RED WP4 (audit SC-1, SC-2; U-02, U-03, U-05–U-08, U-10, U-13–U-16): every money-path choice and
 * every menu in these files is a `@projective/ui` control with its keyboard model — `ActionMenu`, the
 * package `Menu`, `SelectButton`, `Select`, `CurrencySelect`, `TabStrip`, `AutoComplete`, `Textarea` —
 * never a hand-built `role="menu"`, `role="radio"`, `role="listbox"`, `role="tab"`, raw
 * `type="number"` input, raw `<textarea>` or a document-level key listener outside the escape stack.
 *
 * A control that carries an ARIA role inside a package host (a reaction strip in an `ActionMenu`
 * `content` row) is the host's, so the gate reads the roles a file draws on its own, not a host's.
 */

const features = new URL("../features/", import.meta.url);

async function read(path: string): Promise<string> {
	return (await readFile(new URL(path, features), "utf8")).replace(/\r\n/g, "\n");
}

/** What no file in a group may contain, with the reason the gate names when one does. */
interface Ban {
	pattern: RegExp;
	why: string;
}

const MENU: Ban = {
	pattern: /role="menu"/,
	why: 'a hand-built role="menu" (use ActionMenu or Menu)',
};
/** A menu row drawn by hand: the ticket menu wore these inside a `Popover` dialog with no menu role. */
const ROWS: Ban = {
	pattern: /class="ui-menu-item/,
	why: "a hand-drawn menu row (ActionMenu draws its own)",
};
const RADIO: Ban = {
	pattern: /role="radio(group)?"/,
	why: "a hand-built radio group (use SelectButton or RadioGroup)",
};
const NUMBER: Ban = { pattern: /type="number"/, why: "a raw number input (use NumberStepper)" };
const LISTBOX: Ban = {
	pattern: /role="listbox"/,
	why: "a hand-built listbox (use Select or AutoComplete)",
};
const TAB: Ban = { pattern: /role="tab(list)?"/, why: "a hand-built tab set (use TabStrip)" };
const TEXTAREA: Ban = { pattern: /<textarea\b/, why: "a raw textarea (use Textarea)" };
const DOC_KEYS: Ban = {
	pattern: /document\.addEventListener\("keydown"/,
	why: "a document-level key listener outside the escape stack",
};

const GATES: ReadonlyArray<readonly [string, readonly Ban[]]> = [
	// SC-1 — the menus, money first.
	["wallet/components/WalletHero.tsx", [MENU, ROWS]],
	["projects/islands/ChannelHeader.island.tsx", [MENU, ROWS]],
	["messaging/islands/ConversationHeader.island.tsx", [MENU, ROWS]],
	["workspaces/islands/WorkspaceChannelHeader.island.tsx", [MENU, ROWS]],
	["projects/components/MessageActions.tsx", [MENU, ROWS]],
	["projects/components/composer/ComposerActions.tsx", [MENU, ROWS]],
	["projects/components/SidebarHeader.tsx", [MENU, ROWS]],
	["shell/islands/HeaderTray.island.tsx", [MENU, ROWS]],
	["shell/components/AccountPanel.tsx", [MENU]],
	["shell/components/HeaderContextMenu.tsx", [MENU, ROWS]],
	["shell/components/MenuSheet.tsx", [MENU]],
	["projects/components/ticket/TicketView.tsx", [MENU, ROWS]],
	["view/islands/ContactPopover.island.tsx", [MENU]],
	// SC-2 — the money choices, the selects and the header's megamenu.
	["view/islands/ScopeBriefModal.island.tsx", [RADIO, TEXTAREA]],
	["view/components/SessionBookingDialog.tsx", [RADIO, NUMBER]],
	["profile/components/hire/ConsultationModal.tsx", [RADIO]],
	["profile/components/hire/ServiceDetailModal.tsx", [NUMBER]],
	["projects/components/ServiceModifier.tsx", [LISTBOX, DOC_KEYS]],
	["marketing/islands/SiteHeader.island.tsx", [DOC_KEYS]],
	["projects/components/ticket/StageInspector.tsx", [TAB]],
	["wallet/components/WalletTools.tsx", [RADIO]],
	["workspaces/components/ChannelEditDialog.tsx", [RADIO]],
	// U-10, U-16.
	["invites/components/InviteBar.tsx", [LISTBOX]],
	["projects/components/SubmissionReviewModal.tsx", [TEXTAREA]],
];

for (const [path, bans] of GATES) {
	test(`${path} draws its choices through @projective/ui`, async () => {
		const source = await read(path);
		for (const ban of bans) {
			const at = source.search(ban.pattern);
			const line = at < 0 ? 0 : source.slice(0, at).split("\n").length;
			assert(at < 0, `${path}:${line} has ${ban.why}`);
		}
	});
}
