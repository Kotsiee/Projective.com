import "../styles/hero-search.css";
import { useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { Icon } from "@projective/ui/icons";
import { DISCOVERY_PROMPT_BATCH, DISCOVERY_PROMPTS_FALLBACK } from "@projective/types/explore";
import SearchSuggest from "@features/explore/islands/SearchSuggest.island.tsx";
import { ScopeSelect } from "@features/explore/components/ScopeSelect.tsx";
import { recordSearch } from "@features/explore/core/search-history.ts";
import { useSearchTarget } from "@features/shortcuts/hooks/useSearchTarget.ts";
import {
	DEFAULT_SEARCH_SCOPE,
	SEARCH_SCOPES,
	type SearchScope,
	searchScopeLabel,
} from "../core/landing-data.ts";
import { createPromptRotation } from "../core/prompt-rotation.ts";

/**
 * SearchBar — the single discovery search used across the app.
 *
 * Both surfaces render this one island (Confirmed Decision — one shared search): the marketing hero
 * (`variant="hero"`, centred and capped at 44rem) and the `/explore` header (`variant="bar"`, a
 * compact full-width bar). Both wear the site header's search anatomy and tokens — one hairline pill
 * on a `--surface-2` tint, a fused scope selector whose trailing edge is the divider, a plain field,
 * and a quiet icon-only magnifier in the pill's own ink (see `hero-search.css`; the Explore gateway
 * restyles the hero variant as an elevated command pill, `explore.css`). The placeholder types itself
 * out phrase-by-phrase with a blinking caret, cycling every few seconds; a row of discovery prompts
 * sits below. The glyphs are the registry's (§B.7), as on the results bar, rather
 * than the header's hand-authored ones. Submitting, or pressing one of the "Try" discovery prompts
 * (which first writes its words into the field's signal), navigates to `/explore` with `?category=` +
 * `?q=` — a real navigation, so the server re-renders the correct layout (Home ↔ Search Results).
 * Reduced-motion shows a static placeholder. The field is the shared `SearchSuggest` typeahead.
 * Without JavaScript it is still a search (`flows/LANDING.md`, the search bar): the form is
 * `action="/explore" method="get"`, the field is `q`, and `ScopeSelect` paints a native
 * `<select name="category">` until the island mounts.
 *
 * The "Try" row shows four prompts from `prompts` (the Home feed passes the catalogue's own skills and
 * categories; elsewhere the fixed fallback pool) and every {@link PROMPT_CYCLE_MS} swaps them for the
 * next non-repeating batch (`core/prompt-rotation.ts`): the four float up and out one after another,
 * the next four float up and in the same way, and the row's height is held so the hero below never
 * moves. It holds still while the pointer or focus is in the row, while the row is off screen or the
 * tab hidden, and for good under either reduced-motion channel.
 */

// #region Static config
/**
 * The typewriter phrases per search scope. Keyed by the shared {@link SearchScope} vocabulary so the
 * selector, the placeholder, and the `/explore?category=` navigation all stay in lockstep.
 */
const PHRASES: Record<SearchScope, string[]> = {
	all: ["anything you need", "a helper or a team", "your next big idea", "ready-made goodies"],
	freelancers: ["a motion designer", "a Deno engineer", "a 3D artist", "a product design lead"],
	users: ["a creative director", "a founder to back", "an advisor", "someone to collaborate with"],
	projects: [
		"a fintech MVP build",
		"a mobile app redesign",
		"a commerce migration",
		"a data dashboard",
	],
	services: [
		"a brand identity sprint",
		"a 5-day landing page",
		"a design-system foundation",
		"a launch film",
	],
	products: ["an Aurora UI kit", "Lightroom presets", "dashboard blocks", "a 640-icon set"],
	articles: [
		"growing a small team",
		"keeping payments safe",
		"paying step by step",
		"hiring a whole team",
	],
};

/** How long one batch of "Try" prompts rests before the next replaces it. */
const PROMPT_CYCLE_MS = 5500;

/** Either reduced-motion channel: the OS setting or the app's own override (`data-motion`). */
function motionReduced(): boolean {
	return document.documentElement.dataset.motion === "reduced" ||
		(globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false);
}

/** A CSS time token (`250ms`, `0.25s`) as milliseconds; 0 when unset. */
function msOf(value: string): number {
	const n = parseFloat(value);
	if (!Number.isFinite(n)) return 0;
	return value.trim().endsWith("ms") ? n : n * 1000;
}
// #endregion

export interface SearchBarProps {
	/** Visual treatment: the prominent hero bar (default) or the compact `/explore` header bar. */
	variant?: "hero" | "bar";
	/** Pre-selected category token (e.g. the current `/explore?category=`); unknown values → `all`. */
	initialCategory?: string;
	/** Pre-filled query (e.g. reflecting the current `/explore?q=`). */
	initialQuery?: string;
	/** Bind `/` to focus this bar — the one search a page owns (the Explore Home's). */
	slashFocus?: boolean;
	/**
	 * The "Try" pool, the strongest first (the Home feed's `prompts`, Decision #350's "a press never
	 * lands empty" kept by the catalogue's two-listing floor). Defaults to the fixed fallback pool.
	 */
	prompts?: readonly string[];
}

/**
 * Coerce an arbitrary category token to one of the selector scopes. Tokens the selector doesn't offer
 * (e.g. `teams`, `businesses`) fall back to the neutral default scope (`all`).
 */
function toScope(raw: string): SearchScope {
	return SEARCH_SCOPES.find((s) => s.value === raw)?.value ?? DEFAULT_SEARCH_SCOPE;
}

export default function SearchBar({
	variant = "hero",
	initialCategory = DEFAULT_SEARCH_SCOPE,
	initialQuery = "",
	slashFocus = false,
	prompts = DISCOVERY_PROMPTS_FALLBACK,
}: SearchBarProps) {
	const category = useSignal<SearchScope>(toScope(initialCategory));
	const query = useSignal(initialQuery);
	const typed = useSignal("");
	const formRef = useRef<HTMLFormElement>(null);
	const rotation = useMemo(() => createPromptRotation(prompts, DISCOVERY_PROMPT_BATCH), []);
	const batch = useSignal(rotation.first);
	const cycle = useSignal(0); // keys the pills, so each batch mounts fresh and plays its entrance
	const leaving = useSignal(false);
	const promptsRef = useRef<HTMLDivElement>(null);

	useSearchTarget({ role: "page", scopeRef: formRef, enabled: slashFocus });

	// #region "Try" rotation
	// One timer drives it. A tick that finds the row held (pointer or focus inside, off screen, tab
	// hidden) waits a whole cycle more; a reduced-motion reader never gets a tick at all. The swap is
	// leave → (all four have floated out) → mount the next batch, which floats in by itself.
	useEffect(() => {
		const row = promptsRef.current;
		if (!row || !rotation.rotates || motionReduced()) return;
		let held = false;
		let onScreen = true;
		let timer: ReturnType<typeof setTimeout> | undefined;

		// Hold the row at the tallest batch it has shown, so a shorter one never pulls the hero up
		// and a wrap never pushes it down twice.
		const lock = () => {
			const h = row.getBoundingClientRect().height;
			const locked = parseFloat(row.style.getPropertyValue("--prompts-lock")) || 0;
			if (h > locked) row.style.setProperty("--prompts-lock", `${Math.ceil(h)}px`);
		};
		const leaveMs = () => {
			const style = getComputedStyle(row);
			return msOf(style.getPropertyValue("--dur-medium")) +
				(DISCOVERY_PROMPT_BATCH - 1) * msOf(style.getPropertyValue("--dur-stagger"));
		};
		const schedule = (ms = PROMPT_CYCLE_MS) => {
			clearTimeout(timer);
			timer = setTimeout(tick, ms);
		};
		const tick = () => {
			if (held || !onScreen || document.hidden || motionReduced()) return schedule();
			lock();
			leaving.value = true;
			timer = setTimeout(() => {
				batch.value = rotation.next(batch.value);
				cycle.value++;
				leaving.value = false;
				requestAnimationFrame(lock);
				schedule();
			}, leaveMs());
		};

		const hold = () => (held = true);
		const release = () => (held = row.matches(":hover") || row.contains(document.activeElement));
		// Focus has not moved yet when `focusout` fires; read where it went on the next task.
		const releaseAfterFocus = () => setTimeout(release);
		const view = new IntersectionObserver(([entry]) => (onScreen = entry.isIntersecting));
		view.observe(row);
		row.addEventListener("pointerenter", hold);
		row.addEventListener("pointerleave", release);
		row.addEventListener("focusin", hold);
		row.addEventListener("focusout", releaseAfterFocus);
		lock();
		schedule();
		return () => {
			clearTimeout(timer);
			view.disconnect();
			row.removeEventListener("pointerenter", hold);
			row.removeEventListener("pointerleave", release);
			row.removeEventListener("focusin", hold);
			row.removeEventListener("focusout", releaseAfterFocus);
		};
	}, []);
	// #endregion

	// #region Typewriter placeholder
	// Retype/erase the phrases for the active category; restarts when the category flips.
	useEffect(() => {
		const reduce = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
		const phrases = PHRASES[category.value];
		if (reduce) {
			typed.value = phrases[0];
			return;
		}
		let i = 0;
		let ch = 0;
		let deleting = false;
		// `ReturnType<typeof setTimeout>`, not `number`: under Deno's node-compat typings `setTimeout`
		// returns a `Timeout` object, so a `number` handle fails to typecheck.
		let timer: ReturnType<typeof setTimeout> | undefined;
		const loop = () => {
			const word = phrases[i % phrases.length];
			ch += deleting ? -1 : 1;
			typed.value = word.slice(0, ch);
			if (!deleting && ch === word.length) {
				deleting = true;
				timer = setTimeout(loop, 1900);
				return;
			}
			if (deleting && ch === 0) {
				deleting = false;
				i++;
			}
			timer = setTimeout(loop, deleting ? 38 : 72);
		};
		loop();
		return () => clearTimeout(timer);
	}, [category.value]);
	// #endregion

	/** Navigate to `/explore` with the active scope + query (omitting the neutral `all` scope + empty query). */
	function go(q: string) {
		const params = new URLSearchParams();
		if (category.value !== "all") params.set("category", category.value);
		if (q) {
			params.set("q", q);
			recordSearch(q);
		}
		const qs = params.toString();
		globalThis.location.href = qs ? `/explore?${qs}` : "/explore";
	}

	return (
		<div class={`hero-search hero-search--${variant}`}>
			<form
				ref={formRef}
				class="hero-search__bar"
				role="search"
				action="/explore"
				method="get"
				onSubmit={(e) => {
					e.preventDefault();
					go(query.value.trim());
				}}
			>
				<ScopeSelect
					class="hero-search__entity"
					name="category"
					value={category.value}
					onPick={(next) => (category.value = next)}
				/>

				<div class="hero-search__field">
					<SearchSuggest
						value={query}
						scope={category.value}
						name="q"
						inputClass="hero-search__input"
						anchorRef={formRef}
						aria-label={`Search ${searchScopeLabel(category.value).toLowerCase()}`}
						onSearch={go}
					/>
					{query.value === "" && (
						<span class="hero-search__ghost" aria-hidden="true">
							<span class="hero-search__ghost-lead">Find</span>
							<span class="hero-search__typed">{typed.value}</span>
							<span class="hero-search__caret" />
						</span>
					)}
				</div>

				<button type="submit" class="hero-search__submit" aria-label="Search">
					<Icon name="search" size="sm" />
				</button>
			</form>

			<div
				ref={promptsRef}
				class={`hero-search__trending${leaving.value ? " is-leaving" : ""}${
					cycle.value > 0 ? " is-cycled" : ""
				}`}
				role="group"
				aria-label="Try a search"
			>
				<span class="hero-search__trending-label" aria-hidden="true">Try</span>
				{batch.value.map((t) => (
					<button
						key={`${cycle.value}-${t}`}
						type="button"
						class="hero-search__tag"
						onClick={() => {
							query.value = t;
							go(t);
						}}
					>
						{t}
					</button>
				))}
			</div>
		</div>
	);
}
