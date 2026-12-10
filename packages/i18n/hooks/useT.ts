/**
 * useT — the viewer's language context for components and Fresh islands.
 *
 * The resolution order mirrors the currency store's (`@projective/ui/display` `useCurrencyView`),
 * for the same measured reasons (SYSTEM_ARCHITECTURE §Locale & currency resolution):
 *
 * 1. **{@link I18nContext}** — a provider above the component. Request-scoped by construction, so it
 *    is the right answer during a server render of the tree it wraps. It does NOT reach across an
 *    island boundary: on the client each island hydrates as its own root.
 * 2. **The ambient resolver** — the host's escape hatch for server rendering
 *    ({@link setAmbientI18nResolver}); the app answers it from its request-scoped
 *    `AsyncLocalStorage`. Never installed on the client.
 * 3. **The live client context** ({@link setI18n}) — a signal, so a language switch re-renders every
 *    hydrated island that read it, without a reload.
 * 4. **The page's payload** — `<script type="application/json" id="pj-i18n">`, written once per page
 *    by the server ({@link I18N_SCRIPT_ID}), read lazily by the first island that asks.
 * 5. **A key-echoing fallback** — nothing installed: `t(key)` returns the key, so missing wiring is
 *    visible on screen rather than silently English.
 */
import { type ComponentChildren, createContext, h, type VNode } from "preact";
import { useContext } from "preact/hooks";
import { signal } from "@preact/signals";
import { createI18n, type I18n, type I18nPayload } from "../core/i18n.ts";
import { isLocaleCode } from "../core/locales.ts";
import type { Translate } from "../types/mod.ts";

// #region Context
/** The request's language context, for the server-rendered tree below a provider. */
export const I18nContext = createContext<I18n | null>(null);

/** Props of {@link I18nProvider}. */
export interface I18nProviderProps {
	readonly value: I18n;
	readonly children?: ComponentChildren;
}

/** Provide a language context to the tree below. */
export function I18nProvider({ value, children }: I18nProviderProps): VNode<ProviderProps> {
	return h(I18nContext.Provider, { value }, children);
}

type ProviderProps = Parameters<typeof I18nContext.Provider>[0];
// #endregion

// #region Ambient (server)
let ambientResolver: (() => I18n | null) | null = null;

/**
 * Install (or clear, with `null`) the host's request-scoped resolver for server rendering. It is only
 * read during render, and never installed on the client, where the live context is reactive.
 */
export function setAmbientI18nResolver(resolver: (() => I18n | null) | null): void {
	ambientResolver = resolver;
}
// #endregion

// #region Client
/** The id of the `<script type="application/json">` the server writes the page's payload into. */
export const I18N_SCRIPT_ID = "pj-i18n";

const live = signal<I18n | null>(null);

/**
 * Replace the client's language context (a switch in Settings, a bootstrap island), or clear it with
 * `null`. Every hydrated island that read it re-renders in the new language.
 */
export function setI18n(payload: I18nPayload | null): void {
	live.value = payload ? createI18n(payload) : null;
}

/** The narrowest view of the document this module reads; `lib.dom` is not assumed. */
interface MinimalDocument {
	getElementById(id: string): { textContent: string | null } | null;
}

/**
 * The payload the server wrote into the page, or `null` without a document, without the script, or
 * when what it holds is not a payload. Never throws.
 */
export function readI18nPayloadFromDom(): I18nPayload | null {
	const document = (globalThis as { document?: MinimalDocument }).document;
	const text = document?.getElementById(I18N_SCRIPT_ID)?.textContent;
	if (!text) return null;
	try {
		const payload = JSON.parse(text) as I18nPayload;
		const catalog = payload?.catalog;
		const sound = isLocaleCode(catalog?.locale) && typeof catalog.messages === "object" &&
			catalog.messages !== null && Array.isArray(catalog.chain) &&
			typeof catalog.pluralSources === "object" && catalog.pluralSources !== null;
		return sound ? payload : null;
	} catch {
		return null;
	}
}

let fromDocument: I18n | null = null;

function documentI18n(): I18n | null {
	if (fromDocument) return fromDocument;
	const payload = readI18nPayloadFromDom();
	if (payload) fromDocument = createI18n(payload);
	return fromDocument;
}
// #endregion

// #region Hooks
const FALLBACK: I18n = createI18n({
	catalog: { locale: "en-GB", chain: ["en-GB"], messages: {}, pluralSources: {} },
});

/** The viewer's whole language context: `{ locale, formatLocale, dir, t, format }`. */
export function useI18n(): I18n {
	const context = useContext(I18nContext);
	if (context) return context;
	const ambient = ambientResolver?.();
	if (ambient) return ambient;
	return live.value ?? documentI18n() ?? FALLBACK;
}

/** The viewer's translate function: `const t = useT(); t("nav.home")`. */
export function useT(): Translate {
	return useI18n().t;
}
// #endregion
