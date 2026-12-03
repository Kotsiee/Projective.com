import type { JSX } from "preact";
import { WEAVE_PATH, WEAVE_STROKE, WEAVE_TILE } from "../core/hero-weave.ts";

/**
 * KhatamField — the Explore gateway's khatam lattice (`core/hero-weave.ts`, Decision #353) as a static
 * SVG pattern, for a server-rendered surface that wants the motif without the `HeroWeave` canvas
 * island: the `proof` banner's right half, the `photo` banner's stand-in for its photograph and a
 * profile card's missing cover (Decision #669).
 *
 * It draws the same one-tile path the hero rasterises, so the three read as the hero's own strapwork,
 * never a second ornament. The strokes are `currentColor`: the host sets `color` (and any opacity or
 * mask) in its sheet, so the field carries no colour of its own and stays token-only.
 *
 * `id` names the `<pattern>` and must be unique on the page. A repeated field costs little on the
 * wire: the path is ~2.4 KB and every copy compresses against the first.
 */
export function KhatamField(
	{ id, class: className, scale = 1, x = 0, y = 0, rotate = 0 }: {
		/** The pattern's document id — unique per field. */
		id: string;
		class?: string;
		/** The tile's scale against the hero's 128px. */
		scale?: number;
		/** The tile's offset in px, so two fields side by side do not repeat in step. */
		x?: number;
		y?: number;
		/** The lattice's rotation in degrees. */
		rotate?: number;
	},
): JSX.Element {
	return (
		<svg
			class={className ? `ex-khatam ${className}` : "ex-khatam"}
			aria-hidden="true"
			focusable="false"
			width="100%"
			height="100%"
		>
			<defs>
				<pattern
					id={id}
					width={WEAVE_TILE}
					height={WEAVE_TILE}
					patternUnits="userSpaceOnUse"
					patternTransform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}
				>
					<path d={WEAVE_PATH} fill="none" stroke="currentColor" stroke-width={WEAVE_STROKE} />
				</pattern>
			</defs>
			<rect width="100%" height="100%" fill={`url(#${id})`} />
		</svg>
	);
}
