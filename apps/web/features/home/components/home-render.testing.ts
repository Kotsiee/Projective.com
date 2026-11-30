/**
 * home-render.testing — renders the `/home` interface for `deno test`, which refuses CSS modules.
 *
 * Every `@projective/ui` barrel imports a stylesheet, so the Home components cannot be imported as
 * they are. Each one is loaded from its own source through a `data:` URL instead (the
 * `WorkRoster.test.tsx` technique, applied recursively): its own CSS imports dropped, its relative
 * imports loaded the same way, and each `@projective/ui` specifier swapped for a module that renders
 * the primitive's markup without its stylesheet.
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

// #region Stand-ins
function dataUrl(source: string, type: "text/tsx" | "application/javascript"): string {
	return `data:${type},${encodeURIComponent(source)}`;
}

const PREACT = import.meta.resolve("preact");
const META_LINE = import.meta.resolve("@ui/display/core/meta-line.tsx");
const MONEY_VIEW = import.meta.resolve("@ui/display/core/money-view.tsx");
const OBSCURE = import.meta.resolve("@ui/utils/core/obscure.tsx");

/** A stand-in module: plain JS over `h`, so it needs no JSX factory of its own. */
function stub(body: string): string {
	return dataUrl(`import { h, Fragment } from "${PREACT}";\n${body}\n`, "application/javascript");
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
	"@projective/ui/display": stub(`
export { MetaLineMarkup as MetaLine } from "${META_LINE}";
export { MoneyView } from "${MONEY_VIEW}";
export function VerificationStampBadge({ stamp }) { return stamp === "none" ? null : h("i", { class: "ui-stamp", "data-stamp": stamp }); }
export function StatTileRow({ label, children, class: cls }) { return h("dl", { class: "ui-stat-row " + (cls || ""), "aria-label": label }, children); }
export function StatTile({ label, value, caption }) { return h("div", { class: "ui-stat-tile" }, [h("dt", null, label), h("dd", null, value), caption ? h("dd", { class: "ui-stat-tile__caption" }, caption) : null]); }
export function AreaChart({ caption }) { return h("figure", { class: "ui-chart", "data-chart": "area" }, h("figcaption", null, caption)); }
`),
	"@projective/ui/fields": stub(BUTTON),
	"@projective/ui/feedback": stub(`
export function ProgressBar(props) { return h("div", { role: "progressbar", "aria-valuenow": props.value ?? 0, "aria-label": props["aria-label"], class: "ui-progress" }); }
export function InlineNotice({ text }) { return h("p", { class: "ui-inline-notice", role: "status" }, text); }
export function Tooltip({ children }) { return h(Fragment, null, children); }
`),
	"@projective/ui/icons": stub(
		`export function Icon({ name }) { return h("i", { class: "ui-icon", "data-icon": name, "aria-hidden": "true" }); }`,
	),
	"@projective/ui/layout": stub(
		`export function ScrollRail({ label, children, class: cls }) { return h("ul", { class: "ui-scrollrail " + (cls || ""), "aria-label": label }, children); }`,
	),
	"@projective/ui/utils": stub(`export { ObscureMarkup as Obscure } from "${OBSCURE}";
export function EmptyState({ title }) { return h("p", { class: "ui-empty" }, title); }`),
	"@projective/ui/navigation": stub(`
export function TabStrip({ label, items, activeKey, class: cls }) {
	return h("nav", { class: "ui-tabstrip " + (cls || ""), "aria-label": label },
		items.map((item) => h("a", { class: "ui-tabstrip__tab", href: item.href, "aria-current": item.key === activeKey ? "page" : undefined }, item.label)));
}
export function LaneCreateButton({ label, href }) { return h(href ? "a" : "button", { class: "ui-lane-create", href }, label); }
export function ActionMenu({ trigger, model, "aria-label": label }) {
	const api = { ref: null, toggle() {}, open() {}, close() {}, expanded: false, panelId: "stub-menu" };
	return h(Fragment, null, [trigger ? trigger(api) : null,
		h("ul", { hidden: true, "data-menu": label }, model.map((item) => h("li", { "data-url": item.url ?? "" }, item.label)))]);
}`),
	"@web/features/shell/components/ProfileProgressAvatar.tsx": stub(
		`export function ProfileProgressAvatar({ percent }) { return h("span", { class: "shell-ring", "data-percent": percent ?? "" }); }`,
	),
	"@features/workspaces/core/useContextSwitch.ts": stub(
		`export function useContextSwitch() { return { switching: { value: false }, error: { value: null }, switchTo: async () => true, exitToPersonal: async () => true }; }`,
	),
	"@features/projects/islands/ProjectNoticeHost.island.tsx": stub(
		`export default function ProjectNoticeHost() { return null; }`,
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
		let source = await Deno.readTextFile(file);
		source = source.replace(/^import\s+"[^"]+\.css";\s*$/gm, "");
		const specs = new Set([...source.matchAll(/\bfrom\s+"([^"]+)"/g)].map((m) => m[1]));
		for (const spec of specs) {
			let target: string;
			if (SWAPS[spec]) target = SWAPS[spec];
			else if (spec.startsWith(".") && /\.(tsx)$/.test(spec)) {
				target = await cssFree(new URL(spec, file));
			} else if (spec.startsWith(".")) target = new URL(spec, file).href;
			else target = import.meta.resolve(spec);
			source = source.replaceAll(`"${spec}"`, `"${target}"`);
		}
		const jsx = `/** @jsxRuntime classic */\n/** @jsx h */\n/** @jsxFrag Fragment */\n` +
			`import { Fragment, h } from "${PREACT}";\n`;
		return dataUrl(jsx + source, "text/tsx");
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

/** The screen-share context every stand-in reads. */
export async function loadScreenShare(): Promise<ScreenShareModule> {
	return await import(import.meta.resolve("@ui/utils/core/screen-share.ts")) as ScreenShareModule;
}
// #endregion
