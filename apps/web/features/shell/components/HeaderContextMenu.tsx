import type { JSX } from "preact";
import type { ContextType } from "@projective/types/auth";
import { roleLabel as workspaceRoleLabel, type WorkspaceKind } from "@projective/types/workspace";
import { ActionMenu, composeMenu, linkOpenItem, type MenuItem } from "@projective/ui/navigation";
import { basketDrawerOpen } from "@web/features/checkout/core/basket-state.ts";
import { openFeedback } from "@web/features/feedback/core/feedback-bridge.ts";
import { notificationDrawerOpen } from "@web/features/notifications/core/notification-state.ts";
import type { CreateOption } from "@web/features/shell/core/actions-model.ts";
import { noteCopied } from "@web/features/shell/core/copy-note.ts";
import type { ActingContexts } from "@web/features/shell/hooks/useActingContexts.ts";
import type { ShellAccountView } from "@web/features/shell/hooks/useShellAccount.ts";

/** What in the header bar keeps the browser's own right-click menu: its links, buttons and fields. */
const HEADER_CONTROLS =
	"a[href], button, input, select, textarea, label, [role='button'], [role='link'], [role='combobox']";

/** Props for {@link HeaderContextMenu}. */
export interface HeaderContextMenuProps {
	account: ShellAccountView;
	contexts: ActingContexts;
	/** The Create rows, the same ones the `+` menu lists. */
	createOptions: readonly CreateOption[];
	/** The header bar the menu opens on. */
	surface: () => HTMLElement | null;
}

/** The Profile row's submenu: every context the viewer may switch to, the current one inert. */
function switchRows(account: ShellAccountView, contexts: ActingContexts): MenuItem[] {
	const { effCtx } = account;
	const row = (
		key: string,
		label: string,
		image: string | null,
		hint: string,
		current: boolean,
		run: () => void,
	): MenuItem => ({
		key,
		label,
		image,
		hint: current ? `${hint} · Acting now` : hint,
		disabled: current || contexts.switching,
		disabledReason: current
			? "You're acting as this now."
			: contexts.switching
			? "Switching…"
			: undefined,
		command: run,
	});
	const acting = (kind: ContextType, id: string) =>
		effCtx.contextType === kind && effCtx.contextId === id;
	const kindRows = (kind: WorkspaceKind): MenuItem[] => {
		const list = contexts.memberships[kind];
		if (list === null) {
			return [{
				key: `${kind}-loading`,
				label: contexts.error ?? `Loading your ${kind === "team" ? "teams" : "businesses"}…`,
				disabled: true,
			}];
		}
		return list.map((m) =>
			row(
				m.id,
				m.name,
				m.avatar || null,
				`${kind === "team" ? "Team" : "Business"} · ${workspaceRoleLabel(m.role)}`,
				acting(kind, m.id),
				() => contexts.switchTo(kind, m.id, m.handle),
			)
		);
	};
	return composeMenu(
		effCtx.contextType === "personal" ? [] : [
			row(
				"personal",
				account.displayName,
				account.avatarUrl,
				"Personal",
				false,
				contexts.exitToPersonal,
			),
		],
		contexts.hasTeams ? kindRows("team") : [],
		contexts.hasBusinesses ? kindRows("business") : [],
		(contexts.enterprises ?? []).map((o) =>
			row(
				o.id,
				o.name,
				null,
				`Enterprise · ${o.owner ? "Owner" : "Member"}`,
				acting("enterprise", o.id),
				() => contexts.switchTo("enterprise", o.id, o.handle),
			)
		),
	);
}

/**
 * HeaderContextMenu — a right-click on the header bar's empty space (Decision #370). Its links,
 * buttons and search keep the browser's own menu.
 *
 * It hangs off the BAR, never off a control in it: which controls the tray draws changes with the
 * width, and a menu anchored to one of them would go with it (Decision #802).
 *
 * Grouped by how often each is reached for: make something; what needs looking at (alerts, saved
 * things, the basket); who you are and how it is set up; then the page itself. Links run on a click
 * and open a new tab on a middle-click. Create's, Saved's and Settings' own Open · new tab · new
 * window · Copy link rows unfold only on a right-click, so moving down the menu never opens flyouts.
 * Profile opens the person's own profile and, when there is anyone else to be, unfolds the context
 * switcher on hover.
 */
export function HeaderContextMenu(
	{ account, contexts, createOptions, surface }: HeaderContextMenuProps,
): JSX.Element {
	const { links, personalHandle, restricted } = account;
	const model: MenuItem[] = composeMenu(
		[{
			key: "create",
			label: "Create",
			icon: "plus",
			items: createOptions.map((opt) =>
				linkOpenItem({
					key: opt.key,
					href: opt.href,
					label: opt.label,
					icon: "plus",
					submenuOn: "contextmenu",
					onCopied: noteCopied,
				})
			),
		}],
		[
			{
				key: "notifications",
				label: "Notifications",
				icon: "bell",
				command: () => (notificationDrawerOpen.value = true),
			},
			linkOpenItem({
				key: "saved",
				href: "/saved",
				label: "Saved",
				icon: "bookmark",
				submenuOn: "contextmenu",
				onCopied: noteCopied,
			}),
			...(restricted ? [] : [{
				key: "basket",
				label: "Basket",
				icon: "basket",
				command: () => (basketDrawerOpen.value = true),
			}]),
		],
		[
			{
				key: "profile",
				label: "Profile",
				icon: "user",
				url: personalHandle ? `/${personalHandle}` : links.viewProfile,
				items: contexts.hasContexts ? switchRows(account, contexts) : undefined,
			},
			linkOpenItem({
				key: "settings",
				href: links.settings,
				label: "Settings",
				icon: "settings",
				submenuOn: "contextmenu",
				onCopied: noteCopied,
			}),
		],
		[
			{ key: "feedback", label: "Submit feedback", icon: "message", command: () => openFeedback() },
			{
				key: "refresh",
				label: "Refresh page",
				icon: "refresh",
				command: () => globalThis.location.reload(),
			},
		],
	);

	return (
		<ActionMenu
			aria-label="Header menu"
			surface={surface}
			surfaceExclude={HEADER_CONTROLS}
			model={model}
			onOpenChange={(open) => open && contexts.loadForMenu()}
		/>
	);
}
