import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import "@web/features/shell/styles/user-shell.css";
import SearchSuggest from "@features/explore/islands/SearchSuggest.island.tsx";
import { ScopeSelect } from "@features/explore/components/ScopeSelect.tsx";
import { recordSearch } from "@features/explore/core/search-history.ts";
import { isReachable, searchFieldOf } from "@features/shortcuts/core/shortcut-host.ts";
import { useSearchTarget } from "@features/shortcuts/hooks/useSearchTarget.ts";
import { Icon } from "@projective/ui/icons";
import { DEFAULT_SEARCH_SCOPE, type SearchScope } from "@features/marketing/core/landing-data.ts";
import { NavIcon } from "@web/features/shell/core/nav-icons.tsx";

/**
 * NavSearchBar — the unified header's integrated discovery search (DESIGN_SYSTEM.md Part D.1), in
 * `AppShell`'s `search` slot. The guest header's pill (Decisions #347 and #348) set wider, lower and
 * on the bar's midline in the signed-in shell (Decision #369): a faint tint and one hairline at rest, a decorative glyph, the static "Search
 * Projective…" placeholder and the shared ghost `ScopeSelect` at its end; focused or holding a query
 * it widens and lifts onto the solid surface. The field is the shared `SearchSuggest` typeahead over
 * the picked scope, focused from anywhere by Ctrl+/ (Cmd+/ on macOS), and by `/` on a page with no
 * search of its own (Decision #418); Enter is a real navigation to
 * `/explore?q=` (+ `&category=` off "All"), so the server renders the results layout. Dumb island —
 * routes only, no data access.
 *
 * A phone has no room for the pill beside its controls (§D.3), so it gets a button that opens the SAME
 * form over the whole bar, focused, with a way back at its start. There is one form at every width, so a
 * query, its scope and its suggestions behave alike; CSS alone decides which shape is drawn.
 */
export default function NavSearchBar() {
	const query = useSignal("");
	const scope = useSignal<SearchScope>(DEFAULT_SEARCH_SCOPE);
	const formRef = useRef<HTMLFormElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	/** Whether the form covers a phone's bar. Every other width ignores it. */
	const expanded = useSignal(false);

	/**
	 * Uncover the form and focus its field, in the press itself: a phone raises its keyboard only for a
	 * focus made inside the gesture, which a render that lands later is not.
	 */
	function expand(): void {
		expanded.value = true;
		formRef.current?.setAttribute("data-expanded", "");
		searchFieldOf(formRef.current)?.focus();
	}

	/** Put the bar back, and focus on the button that covered it. */
	function collapse(): void {
		expanded.value = false;
		formRef.current?.removeAttribute("data-expanded");
		triggerRef.current?.focus();
	}

	useSearchTarget({
		role: "header",
		scopeRef: formRef,
		available: () => isReachable(searchFieldOf(formRef.current)) || isReachable(triggerRef.current),
		activate: () => {
			const field = searchFieldOf(formRef.current);
			if (!isReachable(field)) return expand();
			field?.focus();
			field?.select();
		},
	});

	/** Navigate to `/explore` with the query and scope (neither lands on the feed). */
	function go(q: string) {
		if (q) recordSearch(q);
		const params = new URLSearchParams();
		if (q) params.set("q", q);
		if (scope.value !== DEFAULT_SEARCH_SCOPE) params.set("category", scope.value);
		const search = params.toString();
		globalThis.location.href = search ? `/explore?${search}` : "/explore";
	}

	return (
		<>
			<button
				ref={triggerRef}
				type="button"
				class="shell-util__btn shell-search__trigger"
				aria-label="Search"
				aria-expanded={expanded.value}
				onClick={expand}
			>
				<NavIcon name="search" />
			</button>
			<form
				ref={formRef}
				class="shell-search"
				role="search"
				data-expanded={expanded.value ? "" : undefined}
				onSubmit={(e) => {
					e.preventDefault();
					go(query.value.trim());
				}}
				onKeyDown={(e) => {
					// The typeahead answers the first Escape (its list, then its text); this is the next one.
					if (e.key === "Escape" && !e.defaultPrevented && expanded.value) collapse();
				}}
			>
				<button
					type="button"
					class="shell-util__btn shell-search__back"
					aria-label="Close search"
					onClick={collapse}
				>
					<NavIcon name="arrowLeft" />
				</button>
				<Icon name="search" size="sm" class="shell-search__icon" />
				<SearchSuggest
					value={query}
					scope={scope.value}
					name="q"
					inputClass="shell-search__search-input"
					anchorRef={formRef}
					placeholder="Search Projective…"
					aria-label="Search Projective"
					onSearch={go}
				/>
				<ScopeSelect
					class="shell-search__scope"
					value={scope.value}
					onPick={(next) => (scope.value = next)}
				/>
			</form>
		</>
	);
}
