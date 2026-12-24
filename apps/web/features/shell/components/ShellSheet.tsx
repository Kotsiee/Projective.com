import type { JSX, VNode } from "preact";
import type { Signal } from "@preact/signals";
import "@web/features/shell/styles/shell-sheet.css";
import { Drawer } from "@projective/ui/feedback";
import { cx } from "@ui/core/cx.ts";
import { badgedName } from "@web/features/shell/core/nav-badges.ts";

// #region Model
/** One destination of a {@link ShellSheet}. */
export interface SheetRow {
	key: string;
	label: string;
	href: string;
	glyph: VNode;
	/** `page` on the page itself, `true` on the place it sits beneath. */
	current?: "page" | "true" | null;
	/** What waits there, said after the label and drawn as a dot; `null` draws none. */
	mark?: string | null;
}

/** One group of rows. A sheet with a single group needs no heading over it. */
export interface SheetGroup {
	key: string;
	label?: string;
	rows: SheetRow[];
}

/** Props for {@link ShellSheet}. */
export interface ShellSheetProps {
	/** Open state, owned by the control that opens it. */
	open: Signal<boolean>;
	/** The sheet's title, and the name of its list. */
	title: string;
	groups: readonly SheetGroup[];
}
// #endregion

/**
 * ShellSheet — the phone's one kind of sheet (DESIGN_SYSTEM.md §D.3): a bottom sheet of destinations,
 * drawn alike by the bar's Menu, the header's Create and a project's switcher. Every row is a real link,
 * so it opens in a new tab like any other; following one closes the sheet, or Back would restore the
 * page with it still open. Rows carry `shell-menu__item`, which `ShellHost` prefetches on intent.
 */
export function ShellSheet({ open, title, groups }: ShellSheetProps): JSX.Element {
	const row = (item: SheetRow): JSX.Element => (
		<li key={item.key}>
			<a
				class={cx(
					"ui-menu-item shell-menu__item shell-sheet__item",
					item.current && "shell-sheet__item--active",
				)}
				href={item.href}
				aria-label={badgedName(item.label, item.mark ?? null)}
				aria-current={item.current ?? undefined}
				onClick={() => (open.value = false)}
			>
				<span class="ui-menu-item__icon shell-menu__icon">{item.glyph}</span>
				<span class="shell-menu__label">{item.label}</span>
				{item.mark ? <span class="shell-sheet__dot" aria-hidden="true" /> : null}
			</a>
		</li>
	);

	return (
		<Drawer visible={open} position="bottom" size="auto" sheet header={title} class="shell-sheet">
			<nav class="shell-sheet__groups" aria-label={title}>
				{groups.map((group) => {
					const headingId = `shell-sheet-${group.key}`;
					const list = <ul class="shell-sheet__list">{group.rows.map(row)}</ul>;
					return group.label
						? (
							<section key={group.key} aria-labelledby={headingId}>
								<h3 class="shell-sheet__heading" id={headingId}>{group.label}</h3>
								{list}
							</section>
						)
						: <div key={group.key}>{list}</div>;
				})}
			</nav>
		</Drawer>
	);
}
