/**
 * home-render.testing — renders the `/home` interface for a unit test, which leaves out stylesheets.
 *
 * Every `@projective/ui` barrel imports a stylesheet, so the Home components cannot be imported as
 * they are. Each one is loaded from its own source instead (`sourceModule`; the
 * `WorkRoster.test.tsx` technique, applied recursively): its own CSS imports dropped, its
 * relative imports and any other feature's `.tsx` (`@features/…`) loaded the same way, and each
 * `@projective/ui` specifier swapped for a module that renders the primitive's markup without its
 * stylesheet.
 *
 * Three stand-ins are the REAL components — `MetaLine` (`MetaLineMarkup`), `MoneyView` (its CSS-free
 * core) and `Obscure` (`ObscureMarkup`) — because the tests are about them: inline metadata, money
 * that masks, and secrets that are omitted under screen sharing. Each reads the same
 * `ScreenShareContext` the test provides. Every other stand-in renders the class names the real
 * primitive renders (`ui-button--filled`, `ui-lane-create`, …), so a test reads the page as a
 * reviewer would.
 *
 * Test-only: nothing in a route, a slot or an island imports this file.
 */
import type { ComponentChildren, JSX } from "preact";
import { sourceModule } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region Stand-ins
const PREACT = import.meta.resolve("preact");
const META_LINE = import.meta.resolve("@ui/display/core/meta-line.tsx");
const MONEY_VIEW = import.meta.resolve("@ui/display/core/money-view.tsx");
const OBSCURE = import.meta.resolve("@ui/utils/core/obscure.tsx");

/** A stand-in module: plain JS over `h`, so it needs no JSX factory of its own. */
function stub(body: string): Promise<string> {
	return sourceModule(`import { h, Fragment } from "${PREACT}";\n${body}\n`, "js");
}

const BUTTON = `
export function Button(props) {
	const { href, label, children, icon, iconPos, iconOnly, variant = "filled", severity = "primary",
		structural, rounded, size, triggerRef, loading, fluid, raised, badge, class: cls, ...rest } = props;
	const classes = ["ui-button", "ui-button--" + variant, "ui-button--" + severity,
		structural ? "ui-button--structural" : "", rounded ? "ui-button--rounded" : "",
		iconOnly ? "ui-button--icon-only" : "", cls || ""].filter(Boolean).join(" ");
	const content = iconOnly ? null : h("span", { class: "ui-button__label" }, label ?? children);
	return h(href ? "a" : "button", { ...rest, href, class: classes }, iconPos === "right" ? [content, icon] : [icon, content]);
}`;

const SWAPS: Record<string, string> = {
	"@projective/ui/display": await stub(`
export { MetaLineMarkup as MetaLine } from "${META_LINE}";
export { MoneyView } from "${MONEY_VIEW}";
export function VerificationStampBadge({ stamp }) { return stamp === "none" ? null : h("i", { class: "ui-stamp", "data-stamp": stamp }); }
export function StatTileRow({ label, children, class: cls }) { return h("dl", { class: "ui-stat-row " + (cls || ""), "aria-label": label }, children); }
export function StatTile({ label, value, caption, control }) { return h("div", { class: "ui-stat-tile" }, [h("dt", null, label), h("dd", null, [value, control]), caption ? h("dd", { class: "ui-stat-tile__caption" }, caption) : null]); }
export function AreaChart({ caption }) { return h("figure", { class: "ui-chart", "data-chart": "area" }, h("figcaption", null, caption)); }
export function CashFlowChart({ title, points, totals, periods = [], period, emptyText }) {
	const quiet = points.every((p) => p.inMinor === 0 && p.outMinor === 0);
	return h("figure", { class: "ui-cashflow", "data-chart": "cash-flow", "data-period": period }, [
		h("figcaption", null, title),
		h("nav", { class: "ui-cashflow__periods" }, periods.map((p) => h("a", { href: p.href, "aria-current": p.key === period ? "true" : undefined }, p.label))),
		h("dl", { class: "ui-cashflow__totals" }, [h("dd", null, totals.in), h("dd", null, totals.out), h("dd", null, totals.net)]),
		quiet ? h("p", { class: "ui-cashflow__empty" }, emptyText) : null]);
}
export function StatusDot({ status }) { return h("span", { class: "ui-status-dot", "data-status": status, "aria-hidden": "true" }); }
export function Avatar({ label, shape, class: cls }) { return h("span", { class: "ui-avatar " + (cls || ""), "data-shape": shape ?? "circle", "aria-hidden": "true" }, label); }
export function AvatarStack({ people, total, "aria-label": label }) { return h("span", { class: "ui-avatar-stack", "aria-label": label, "data-total": total ?? people.length }, people.map((p) => h("span", { class: "ui-avatar" }, p.name))); }
`),
	"@projective/ui/fields": await stub(BUTTON + `
export function SelectButton({ options, value, "aria-label": label }) {
	return h("div", { role: "radiogroup", "aria-label": label, class: "ui-select-button" },
		options.map((o) => h("button", { type: "button", role: "radio", "aria-checked": o.value === value ? "true" : "false" }, o.label)));
}`),
	"@web/components/UserAvatar.tsx": await stub(
		`export function UserAvatar({ label }) { return h("span", { class: "ui-avatar", "data-shape": "circle", "aria-hidden": "true" }, label); }
export function kindFallbackImage() { return undefined; }`,
	),
	"@projective/ui/feedback": await stub(`
export function ProgressBar(props) { return h("div", { role: "progressbar", "aria-valuenow": props.value ?? 0, "aria-label": props["aria-label"], class: "ui-progress" }); }
export function ProgressRing(props) { return h("span", { role: "progressbar", "aria-valuenow": props.value ?? 0, "aria-label": props["aria-label"], class: "ui-progress-ring" }); }
export function InlineNotice({ text }) { return h("p", { class: "ui-inline-notice", role: "status" }, text); }
export function Skeleton({ shape = "rect", class: cls }) { return h("span", { class: "ui-skeleton ui-skeleton--" + shape + " " + (cls || ""), "aria-hidden": "true" }); }
export function SkeletonRegion({ class: cls, children }) { return h("div", { class: "ui-skeleton-region " + (cls || ""), "aria-busy": "true" }, h("div", { class: "ui-skeleton-region__body", "aria-hidden": "true" }, children)); }
export function Tooltip({ children }) { return h(Fragment, null, children); }
// The real HintPopover renders only its "?" trigger until opened (and the server never opens it).
export function HintPopover({ label }) { return h("button", { type: "button", class: "ui-hint-popover__trigger", "aria-label": label }); }
// The real Popover renders only its trigger until opened (and the server never opens it).
export function Popover({ trigger }) {
	const api = { ref: null, toggle() {}, open() {}, close() {}, expanded: false, panelId: "stub-popover" };
	return h(Fragment, null, trigger ? trigger(api) : null);
}
// The real Drawer mounts nothing while closed (and the server never opens it); open, it is a dialog.
export function Drawer({ visible, labelledBy, class: cls, children }) {
	const open = typeof visible === "object" && visible !== null ? visible.value : Boolean(visible);
	return open ? h("div", { role: "dialog", "aria-labelledby": labelledBy, class: "ui-drawer " + (cls || "") }, children) : null;
}
`),
	"@projective/ui/icons": await stub(
		`export function Icon({ name }) { return h("i", { class: "ui-icon", "data-icon": name, "aria-hidden": "true" }); }`,
	),
	"@projective/ui/layout": await stub(
		`export function ScrollRail({ label, children, class: cls }) { return h("ul", { class: "ui-scrollrail " + (cls || ""), "aria-label": label }, children); }`,
	),
	"@projective/ui/utils": await stub(`export { ObscureMarkup as Obscure } from "${OBSCURE}";
export function EmptyState({ title }) { return h("p", { class: "ui-empty" }, title); }`),
	"@projective/ui/navigation": await stub(`
import { MetaLineMarkup as MetaLine } from "${META_LINE}";
export function TabStrip({ label, items, activeKey, class: cls }) {
	return h("nav", { class: "ui-tabstrip " + (cls || ""), "aria-label": label },
		items.map((item) => h("a", { class: "ui-tabstrip__tab", href: item.href, "aria-current": item.key === activeKey ? "page" : undefined }, item.label)));
}
export function DockTabs({ items, activeKey, "aria-label": label, class: cls, end }) {
	return h("nav", { class: "ui-docktabs " + (cls || ""), "aria-label": label }, [
		...items.map((item) => h("a", { class: "ui-docktabs__tab", href: item.href, "aria-current": item.key === activeKey ? "page" : undefined }, [item.icon, item.label])),
		end ? h("div", { class: "ui-docktabs__end" }, end) : null,
	]);
}
export function LaneCreateButton({ label, href }) { return h(href ? "a" : "button", { class: "ui-lane-create", href }, label); }
// A step's leading mark: the hollow ring, or with an icon the 28px well and, once done, its check badge.
export function ChecklistMark({ icon, done, class: cls }) {
	const glyph = (name) => h("i", { class: "ui-icon", "data-icon": name, "aria-hidden": "true" });
	return icon
		? h("span", { class: ["ui-checklist-row__well", cls || ""].filter(Boolean).join(" "), "data-done": String(Boolean(done)), "aria-hidden": "true" },
			[glyph(icon), done ? h("span", { class: "ui-checklist-row__badge" }, glyph("check")) : null])
		: h("span", { class: ["ui-checklist-row__check", cls || ""].filter(Boolean).join(" "), "aria-hidden": "true" }, done ? glyph("check") : null);
}
export function ChecklistRow({ href, title, subtitle, done, meta, action, icon, id, class: cls }) {
	const done_ = done ? h("span", { class: "ui-visually-hidden" }, " (done)") : null;
	return h("li", { id, class: ["ui-checklist-row", href ? "" : "ui-checklist-row--static", icon ? "ui-checklist-row--icon" : "", cls || ""].filter(Boolean).join(" "), "data-done": String(Boolean(done)) }, [
		h(ChecklistMark, { icon, done }),
		h("span", { class: "ui-checklist-row__text" }, [
			href ? h("a", { class: "ui-checklist-row__link", href }, [title, done_]) : h("span", { class: "ui-checklist-row__label" }, [title, done_]),
			subtitle ? h("span", { class: "ui-checklist-row__subtitle" }, subtitle) : null]),
		meta || action ? h("span", { class: "ui-checklist-row__end" }, [
			meta ? h("span", { class: "ui-checklist-row__meta" }, meta) : null,
			action ? h("span", { class: "ui-checklist-row__action" }, action) : null]) : null,
		href ? h("i", { class: "ui-icon ui-checklist-row__chevron", "data-icon": "chevron-right", "aria-hidden": "true" }) : null]);
}
function NextText({ next }) {
	return h(Fragment, null, [
		h(MetaLine, { as: "span", class: "ui-progress-strip__next-text", items: [
			{ text: "Next: " + next.label, node: h("span", { class: "ui-progress-strip__next-label" }, [h("span", { class: "ui-progress-strip__next-lead" }, "Next:"), " ", next.label]) },
			next.meta ? { text: next.meta, tabular: true } : null] }),
		h("i", { class: "ui-icon", "data-icon": "arrow-right", "aria-hidden": "true" })]);
}
// The split layout (Decision #690): segment A, the measure, is one button that opens the breakdown;
// segment B is the next step's link.
function SplitStrip({ value, title, figure, facts, next, end, openLabel, expanded, density, id, class: cls }) {
	return h("div", { id, class: ["ui-progress-strip", "ui-progress-strip--split", density === "compact" ? "ui-progress-strip--compact" : "", cls || ""].filter(Boolean).join(" ") }, [
		h("button", { type: "button", class: "ui-progress-strip__segment ui-progress-strip__segment--open", "aria-haspopup": "dialog", "aria-expanded": expanded ? "true" : "false" }, [
			h("span", { class: "ui-progress-strip__ring", "aria-hidden": "true", "data-value": value }),
			h(MetaLine, { as: "span", class: "ui-progress-strip__measure", items: [
				{ text: title, node: h("span", { class: "ui-progress-strip__title" }, title) },
				figure ? { text: figure, node: h("span", { class: "ui-progress-strip__figure" }, figure) } : null,
				...facts] }),
			openLabel ? h("span", { class: "ui-visually-hidden" }, ". " + openLabel) : null]),
		next
			? h("a", { class: "ui-progress-strip__segment ui-progress-strip__segment--next", href: next.href }, h(NextText, { next }))
			: end ? h("span", { class: "ui-progress-strip__segment ui-progress-strip__segment--end" }, end) : null]);
}
export function ProgressStrip(props) {
	const { value, title, figure, meta = [], next, onOpen, openLabel, expanded, end, id, class: cls } = props;
	const facts = meta.filter((m) => typeof m === "string" && m.length > 0);
	if (props.layout === "split") return h(SplitStrip, { ...props, facts });
	const heading = [h("span", { class: "ui-progress-strip__title" }, title), figure ? h("span", { class: "ui-progress-strip__figure" }, figure) : null];
	return h("div", { id, class: ["ui-progress-strip", onOpen ? "" : "ui-progress-strip--static", cls || ""].filter(Boolean).join(" ") }, [
		h("span", { class: "ui-progress-strip__ring", "aria-hidden": "true", "data-value": value }),
		h("span", { class: "ui-progress-strip__head" }, [
			onOpen
				? h("button", { type: "button", class: "ui-progress-strip__open", "aria-haspopup": "dialog", "aria-expanded": expanded ? "true" : "false" },
					[...heading, openLabel ? h("span", { class: "ui-visually-hidden" }, ". " + openLabel) : null])
				: h("span", { class: "ui-progress-strip__label" }, heading),
			facts.length ? h(MetaLine, { as: "span", class: "ui-progress-strip__meta", items: facts }) : null]),
		next
			? h("a", { class: "ui-progress-strip__next", href: next.href }, h(NextText, { next }))
			: end ? h("span", { class: "ui-progress-strip__end" }, end) : null]);
}
export function ActionMenu({ trigger, model, "aria-label": label }) {
	const api = { ref: null, toggle() {}, open() {}, close() {}, expanded: false, panelId: "stub-menu" };
	return h(Fragment, null, [trigger ? trigger(api) : null,
		h("ul", { hidden: true, "data-menu": label }, model.map((item) => h("li", { "data-url": item.url ?? "" }, item.label)))]);
}`),
	"@web/features/shell/components/ProfileProgressAvatar.tsx": await stub(
		`export function ProfileProgressAvatar({ percent }) { return h("span", { class: "shell-ring", "data-percent": percent ?? "" }); }`,
	),
	"@web/features/shell/components/UserStatusPicker.tsx": await stub(
		`export function UserStatusPicker() { return null; }`,
	),
	"@features/workspaces/core/useContextSwitch.ts": await stub(
		`export function useContextSwitch() { return { switching: { value: false }, error: { value: null }, switchTo: async () => true, exitToPersonal: async () => true }; }`,
	),
	"@features/projects/islands/ProjectNoticeHost.island.tsx": await stub(
		`export default function ProjectNoticeHost() { return null; }`,
	),
	// `dev-seam.ts` reaches `dev.ts`, which reads Vite's `import.meta.env.DEV` at module scope —
	// undefined in a unit test (the `notification-state.test.ts` technique).
	"@web/utils/dev-seam.ts": await stub(
		`export function readDevSeam() { return null; }\nexport function subscribeDevSeam() { return () => {}; }`,
	),
};
// #endregion

// #region Loader
const loaded = new Map<string, Promise<string>>();

/** A Home module as a CSS-free `data:` URL, its imports resolved or swapped the same way. */
function cssFree(file: URL): Promise<string> {
	const hit = loaded.get(file.href);
	if (hit) return hit;
	const job = (async () => {
		let source = await readFile(file, "utf8");
		source = source.replace(/^import\s+"[^"]+\.css";\s*$/gm, "");
		const specs = new Set([...source.matchAll(/\bfrom\s+"([^"]+)"/g)].map((m) => m[1]));
		for (const spec of specs) {
			let target: string;
			if (SWAPS[spec]) target = SWAPS[spec];
			else if (spec.startsWith(".") && /\.(tsx)$/.test(spec)) {
				target = await cssFree(new URL(spec, file));
			} else if (spec.startsWith("@features/") && spec.endsWith(".tsx")) {
				// Another feature's component or island (the Discovery Score card): CSS-free too.
				target = await cssFree(new URL(import.meta.resolve(spec)));
			} else if (spec.startsWith(".")) target = new URL(spec, file).href;
			else target = import.meta.resolve(spec);
			source = source.replaceAll(`"${spec}"`, `"${target}"`);
		}
		const jsx = `/** @jsxRuntime classic */\n/** @jsx h */\n/** @jsxFrag Fragment */\n` +
			`import { Fragment, h } from "${PREACT}";\n`;
		return await sourceModule(jsx + source, "tsx");
	})();
	loaded.set(file.href, job);
	return job;
}
// #endregion

// #region Surfaces under test
/** `HomePage`'s signature, restated: naming the real type would pull the CSS back into the graph. */
export type HomePageFn = (props: { home: unknown }) => JSX.Element;

/** `ScreenShareContext`, from the CSS-free module the real `MoneyView` and `Obscure` read. */
export interface ScreenShareModule {
	ScreenShareContext: {
		Provider: (props: { value: { active: boolean }; children?: ComponentChildren }) => JSX.Element;
	};
}

/** The page component, loaded CSS-free. */
export async function loadHomePage(): Promise<HomePageFn> {
	const url = await cssFree(new URL("./HomePage.tsx", import.meta.url));
	const mod = await import(url) as { HomePage: HomePageFn };
	return mod.HomePage;
}

/**
 * A component that only ever renders inside a closed `Drawer` (the setup checklist, the Discovery
 * Score card), loaded CSS-free so a test can read what the drawer holds once it opens.
 */
export async function loadDrawerContent<T>(specifier: string, name: string): Promise<T> {
	const url = await cssFree(new URL(import.meta.resolve(specifier)));
	const mod = await import(url) as Record<string, T>;
	return mod[name];
}

/** The screen-share context every stand-in reads. */
export async function loadScreenShare(): Promise<ScreenShareModule> {
	return await import(import.meta.resolve("@ui/utils/core/screen-share.ts")) as ScreenShareModule;
}
// #endregion
