import { Fragment, type JSX, type VNode } from "preact";
import { effect, useComputed, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { UserContext } from "@projective/types/auth";
import { PERSONAL_MEMBER_CONTEXT } from "@projective/types/auth";
import {
	ActionMenu,
	composeMenu,
	linkActionItems,
	linkOpenItem,
	type MenuItem,
	NavItem,
	ShellSidebar,
	useTabletShell,
} from "@projective/ui/navigation";
import type { NavPreviewKind } from "@projective/types/user";
import { Tooltip } from "@projective/ui/feedback";
import { cx } from "@ui/core/cx.ts";
import { styleVars } from "@ui/core/style.ts";
// The shell's header styling lives in a server component (UserShell), whose CSS import is NOT in any
// island's client-bundle graph and so never ships. Riding it on this always-present island injects it
// (same pattern as the footer's NewsletterForm island — see storage/footer decisions).
import "@web/features/shell/styles/user-shell.css";
import "@web/features/shell/styles/nav-sections.css";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import { installLinkIntentPrefetch } from "@web/utils/link-prefetch.ts";
import { NavIcon, SidebarToggleIcon } from "@web/features/shell/core/nav-icons.tsx";
import {
	globalNav,
	isActive,
	type NavModelItem,
	type NavSublink,
} from "@web/features/shell/core/nav-model.ts";
import { navBadges } from "@web/features/shell/core/nav-badges.ts";
import { useEffectiveContext } from "@web/features/shell/core/effective-context.ts";
import { isEditableTarget, isToggleSidebarShortcut } from "@web/features/shell/core/shortcuts.ts";
import { navEntityActions } from "@web/features/shell/core/nav-entity-actions-lazy.ts";
import {
	DEFAULT_LINES,
	linesProperty,
	type NavEntity,
	type NavReadSection,
	type NavSectionKey,
	openAttribute,
	type OpenSections,
	parseOpenSections,
} from "@web/features/shell/core/nav-sections.ts";
import type { NavEntityMenu } from "@web/features/shell/components/NavEntityActions.tsx";
import {
	type NavSectionHandle,
	NavSectionRows,
} from "@web/features/shell/components/NavSectionRows.tsx";
import { useLivePath } from "@web/features/shell/hooks/useLivePath.ts";
import { useRailPane } from "@web/features/shell/hooks/useRailPane.ts";
import { loadNavPreview, navPreviews } from "@web/features/shell/core/nav-preview-state.ts";
import { PREVIEW_KIND, previewRows } from "@web/features/shell/core/nav-preview-menu.ts";
import { noteCopied } from "@web/features/shell/core/copy-note.ts";

/** The link a right-click on the rail landed on: the preview its destination lists, or its record. */
interface RailLink {
	href: string;
	label: string;
	kind?: NavPreviewKind;
	entity?: NavEntity;
}

/** The rail landmark — the right-click surface. */
const railEl = (): HTMLElement | null => document.querySelector<HTMLElement>(".ui-shell-sidebar");

export interface ShellSidebarIslandProps {
	/** Current pathname — drives active state (was resolved server-side; now re-gated live too). */
	path: string;
	/**
	 * The hydrated user context — the roster is derived from it (seller-only Services/Businesses/Teams,
	 * Analytics gating). Re-derived live from the DEV Context Switcher seam so a persona flip re-gates
	 * the rail with no reload; inert in production. Defaults to a personal member.
	 */
	context?: UserContext;
}

/**
 * ShellSidebar island — the interactive global rail for the desktop user shell (DESIGN_SYSTEM.md
 * Part D.1). Owns the cached collapse/expand preference (persisted via storage-keys.ts, mirrored to
 * `:root[data-sidebar]` so width paints pre-hydration with no flash), renders collapsed icons as
 * square blocks with real `Tooltip` labels (never native `title`), and gives Projects, Catalogue,
 * Teams, Businesses and Wallet a collapsible sub-menu in the expanded rail. The collapse/expand control
 * is a labelless custom morphing SVG pinned bottom-left. Composes the package's presentational
 * `ShellSidebar` frame.
 *
 * A row with a sub-menu has two targets: the link opens the destination, the chevron folds the list.
 * Each section starts closed and is remembered per device (`nav-sections.ts`); its rows are read when it
 * is first opened (`NavSectionRows`). `:root[data-nav-open]` is what draws a section open, as
 * `data-sidebar` draws the width, so both are right before this island hydrates.
 *
 * Ctrl+B / Cmd+B toggles the rail from anywhere except while typing (fields, editable regions, the
 * rich-text editor keep the chord).
 *
 * On a tablet (768–1023px) the rail is always the icon column: no toggle, no row for it on the empty
 * rail's menu, and the chord is left to the browser. The preference is kept and applies again from 1024px.
 * Where a fold gives the rail a pane of its own (`useRailPane`) it is always open, on the same terms.
 *
 * Right-click (or the ContextMenu key / Shift+F10) opens one menu (Decision #370): on Messages ·
 * Projects · Catalogue · Teams · Businesses, first the viewer's top three there, saved and starred
 * first, read only when that menu opens; then, on any rail link, its Open row (press to open; hover
 * for a new tab or a new window) and Copy link; on the empty rail, Expand / Collapse navigation. A
 * project, listing, team or business in a sub-menu opens the menu its card has (`NavEntityActions`).
 *
 * The roster is computed **in the island** via {@link globalNav} off a live {@link useEffectiveContext}
 * so it matches SSR on hydration (same inputs) yet re-gates instantly when the DEV Context Switcher
 * changes the simulated persona — the same seam every other role-aware surface consumes.
 */
export default function ShellSidebarIsland(
	{ path: initialPath, context = PERSONAL_MEMBER_CONTEXT }: ShellSidebarIslandProps,
): JSX.Element {
	// Live effective context (SSR base → dev-seam-overridden). `globalNav` is pure, so recomputing on
	// change is cheap and paints the correct roster with no reload.
	const effective = useEffectiveContext(context);
	const items = useComputed<NavModelItem[]>(() => globalNav(initialPath, effective.value.context));
	const path = useLivePath(initialPath);

	// The reader's own choice, which a tablet has no room for. SSR default = the slim rail (matches the
	// _app.tsx pre-paint script's default); reconciled to the cached preference on mount.
	const expanded = useSignal(false);
	const tablet = useTabletShell();
	const pane = useRailPane();
	const collapsed = useComputed(() => !pane.value && (tablet.value || !expanded.value));
	/** The rail has one width here, so there is nothing to toggle. */
	const held = useComputed(() => tablet.value || pane.value);
	const sections = useSignal<OpenSections>({});
	const handles = useRef(new Map<NavReadSection, NavSectionHandle>());

	useEffect(() => {
		expanded.value = readStored("local", LocalKeys.SIDEBAR_COLLAPSED) === "0";
		sections.value = parseOpenSections(readStored("local", LocalKeys.SIDEBAR_SECTIONS));
		return effect(() => {
			document.documentElement.dataset.sidebar = collapsed.value ? "collapsed" : "expanded";
		});
	}, []);

	const toggleCollapsed = () => {
		expanded.value = !expanded.value;
		writeStored("local", LocalKeys.SIDEBAR_COLLAPSED, expanded.value ? "0" : "1");
	};

	// #region Sections
	const writeSections = (next: OpenSections) => {
		sections.value = next;
		writeStored("local", LocalKeys.SIDEBAR_SECTIONS, JSON.stringify(next));
		document.documentElement.dataset.navOpen = openAttribute(next);
	};

	const toggleSection = (section: NavSectionKey) => {
		const { [section]: lines, ...rest } = sections.peek();
		writeSections(lines === undefined ? { ...rest, [section]: DEFAULT_LINES } : rest);
	};

	/** Keep how much room an open section needs, for the next page's first frame. */
	const holdLines = (section: NavReadSection, lines: number) => {
		const open = sections.peek();
		if (open[section] === undefined || open[section] === lines) return;
		writeSections({ ...open, [section]: lines });
	};
	// #endregion

	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (held.peek() || !isToggleSidebarShortcut(e)) return;
			if (isEditableTarget(e.target instanceof Element ? e.target : null)) return;
			e.preventDefault();
			toggleCollapsed();
		};
		globalThis.addEventListener("keydown", onKey);
		return () => globalThis.removeEventListener("keydown", onKey);
	}, []);

	// Link-intent prefetch: a rail link rested on (or focused) for ~80ms starts its next document and,
	// for a client-read page, its first data (`link-prefetch.ts`). One delegated listener set.
	useEffect(() => {
		const rail = railEl();
		return rail ? installLinkIntentPrefetch(rail) : undefined;
	}, []);

	// #region Right-click menu
	const railLink = useSignal<RailLink | null>(null);
	const entityMenu = useSignal<NavEntityMenu | null>(null);
	// Capture runs before the menu's own listener, so the rows are already for this link when it opens.
	useEffect(() => {
		const rail = railEl();
		if (!rail) return;
		const onContextMenu = (e: MouseEvent) => {
			const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
			const href = a?.getAttribute("href");
			if (!a || !href) {
				railLink.value = null;
				return;
			}
			const row = [...handles.current.values()].flatMap((h) => h.rows).find((r) => r.href === href);
			if (row) {
				railLink.value = { href, label: row.title, entity: row.entity };
				void navEntityActions.load();
				return;
			}
			const item = items.peek().find((i) => i.href === href);
			const page = items.peek().flatMap((i) => i.children ?? []).find((c) => c.href === href);
			const kind = item ? PREVIEW_KIND[item.key] : undefined;
			railLink.value = {
				href,
				label: item?.label ?? page?.label ?? a.textContent?.trim() ?? "",
				kind,
			};
			if (kind) void loadNavPreview(kind);
		};
		// Reaching a row by pointer or keyboard comes before asking for its menu.
		const onReach = (e: Event) => {
			const el = e.target instanceof Element ? e.target : null;
			if (el?.closest(".ui-sidebar-sublink")) void navEntityActions.load();
		};
		rail.addEventListener("contextmenu", onContextMenu, true);
		rail.addEventListener("pointerover", onReach, { passive: true });
		rail.addEventListener("focusin", onReach);
		return () => {
			rail.removeEventListener("contextmenu", onContextMenu, true);
			rail.removeEventListener("pointerover", onReach);
			rail.removeEventListener("focusin", onReach);
		};
	}, []);

	const railMenu = (): MenuItem[] => {
		const link = railLink.value;
		if (!link) {
			if (held.value) return [];
			const apple = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
			return [{
				key: "rail-toggle",
				label: collapsed.value ? "Expand navigation" : "Collapse navigation",
				icon: collapsed.value ? "expand" : "collapse",
				shortcut: apple ? "⌘ B" : "Ctrl B",
				command: toggleCollapsed,
			}];
		}
		if (link.entity) {
			return entityMenu.value?.(link.entity, link.href) ??
				[{
					key: "entity-loading",
					label: "Loading…",
					disabled: true,
					class: "shell-preview--loading",
				}];
		}
		// The destination's own rows first — what a right-click on it is for, as a jump list — then the
		// link itself: Open (hover for a new tab or window) with Copy link beside it.
		return composeMenu(
			link.kind
				? previewRows(
					link.kind,
					navPreviews.value[link.kind],
					Date.now(),
					effective.value.context.locale,
					noteCopied,
				)
				: [],
			[
				linkOpenItem({
					key: "rail-open",
					href: link.href,
					label: `Open ${link.label}`,
					copy: false,
				}),
				...linkActionItems({
					href: link.href,
					title: link.label,
					include: ["copy-link"],
					onCopied: noteCopied,
				}),
			],
		);
	};
	// #endregion

	// #region Renderers
	const renderLeaf = (
		item: NavModelItem,
		active: boolean | "true" | undefined = item.active,
	): VNode => {
		const badge = item.badge ? navBadges[item.badge].value : null;
		return (
			<Tooltip content={item.label} placement="right" delay="none">
				<NavItem
					href={item.href}
					label={item.label}
					icon={<NavIcon name={item.icon} />}
					active={active}
					dot={badge !== null}
					dotLabel={badge ?? undefined}
				/>
			</Tooltip>
		);
	};

	const renderPages = (pages: readonly NavSublink[]): VNode[] =>
		pages.map((page) => {
			const here = isActive(path.value, page.href);
			return (
				<li key={page.href}>
					<a
						href={page.href}
						class={cx("ui-sidebar-sublink", here && "ui-sidebar-sublink--active")}
						aria-current={here ? "page" : undefined}
					>
						<span class="ui-sidebar-sublink__text">{page.label}</span>
					</a>
				</li>
			);
		});

	const renderGroup = (item: NavModelItem, section: NavSectionKey): VNode => {
		const open = sections.value[section] !== undefined;
		const panelId = `nav-section-${section}`;
		// On a page beneath the destination the entry is the section the reader is in, not the page.
		const within = item.active && path.value !== item.href;
		return (
			<div
				class="ui-sidebar-group"
				data-section={section}
				style={styleVars({ "--ui-sidebar-group-lines": `var(${linesProperty(section)}, 0)` })}
			>
				<div class="ui-sidebar-group__row">
					{renderLeaf(item, within ? "true" : item.active)}
					<button
						type="button"
						class="ui-sidebar-group__caret"
						aria-expanded={open}
						aria-controls={panelId}
						aria-label={`${item.label} sub-menu`}
						onClick={() => toggleSection(section)}
					>
						<NavIcon name="chevron" />
					</button>
				</div>
				<div id={panelId} class="ui-sidebar-group__panel">
					<ul class="ui-sidebar-sublinks">
						{section === "wallet" ? renderPages(item.children ?? []) : (
							<NavSectionRows
								section={section}
								href={item.href}
								path={path.value}
								shown={open && !collapsed.value}
								lines={sections.value[section] ?? DEFAULT_LINES}
								onLines={(lines) => holdLines(section, lines)}
								handles={handles.current}
							/>
						)}
					</ul>
				</div>
			</div>
		);
	};

	const renderItem = (item: NavModelItem): VNode =>
		item.section ? renderGroup(item, item.section) : renderLeaf(item);
	// #endregion

	const EntityActions = navEntityActions.component.value;

	return (
		<>
			<ShellSidebar
				label="Global navigation"
				footer={
					<button
						type="button"
						class="ui-shell-sidebar__toggle"
						aria-expanded={!collapsed.value}
						aria-label={collapsed.value ? "Expand navigation" : "Collapse navigation"}
						onClick={toggleCollapsed}
					>
						<SidebarToggleIcon />
					</button>
				}
			>
				{items.value.map((item) => <Fragment key={item.key}>{renderItem(item)}</Fragment>)}
			</ShellSidebar>
			<ActionMenu
				aria-label={railLink.value ? `${railLink.value.label} menu` : "Navigation menu"}
				surface={railEl}
				model={railMenu}
			/>
			{EntityActions && (
				<EntityActions
					menu={entityMenu}
					onChanged={(section) => handles.current.get(section)?.refetch()}
				/>
			)}
		</>
	);
}
