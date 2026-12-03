import type { JSX } from "preact";
import SearchBar from "@features/marketing/islands/SearchBar.island.tsx";
import { SEARCH_HANDOFF_ATTR } from "@features/landing/core/header.ts";
import HeroPatternGlow from "../islands/HeroPatternGlow.island.tsx";
import HeroWeave from "../islands/HeroWeave.island.tsx";

/**
 * ExploreHomeHeader — the discovery hero (Decisions #350, #351, #353).
 *
 * No band and no card: the hero is the page canvas itself, so it runs straight into the rails below
 * with no edge between them. It stacks three layers, bottom to top:
 *
 *   1. {@link HeroPatternGlow} — the teal underlay light, canvases that paint only where the weave's
 *      straps run (every audience: the guest's `/` and the signed-in `/explore` alike);
 *   2. the stencil ({@link HeroWeave}) — interlaced eight-point star strapwork (a khatam lattice) in
 *      translucent strokes (lighter than the canvas in dark mode, darker in light), so the light
 *      beneath shines up through them, under a static radial mask that lets the pattern fade into
 *      the negative space;
 *   3. the content — the h1 (display register, `--fw-medium`, its last words a tonal italic accent),
 *      on the gateway one sentence of positioning, then the shared `SearchBar`, an elevated command
 *      pill whose own prompt row ("Try") runs a search for a real query in one press — four at a
 *      time from `prompts`, the catalogue's own skills and categories (`HomeFeed.prompts`), cycling.
 *
 * `gateway` (the guest's front page `/`) makes it the fold: the full width, `68svh` tall, with the
 * sentence, and its pill is the header's search-hand-off anchor (`SEARCH_HANDOFF_ATTR`). Without it
 * (the signed-in hub) the hero keeps its content height and says nothing a member already knows, but
 * carries the same pattern and light.
 */
export function ExploreHomeHeader(
	{ gateway = false, prompts }: { gateway?: boolean; prompts?: readonly string[] },
): JSX.Element {
	return (
		<section class={`ex-hero${gateway ? " ex-hero--gateway" : ""}`}>
			<HeroPatternGlow />
			<div class="ex-hero__stencil" aria-hidden="true">
				<HeroWeave />
			</div>
			<div class="ex-hero__content">
				<h1 class="ex-hero__title">
					Find the people who <em class="ex-hero__accent">make it real.</em>
				</h1>
				{gateway && (
					<p class="ex-hero__lede">
						The marketplace for collaborative talent and modular teams.
					</p>
				)}
				{/* On the gateway the header's pill search steps aside while this one is on screen. */}
				<div
					class="ex-hero__search"
					{...(gateway ? { [SEARCH_HANDOFF_ATTR]: "" } : {})}
				>
					<SearchBar variant="hero" slashFocus prompts={prompts} />
				</div>
			</div>
		</section>
	);
}
