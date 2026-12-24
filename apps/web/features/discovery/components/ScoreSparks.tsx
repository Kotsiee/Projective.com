import type { JSX } from "preact";
import { BodyPortal } from "@projective/ui/overlay";
import { styleVars } from "@ui/core/style.ts";

/**
 * ScoreSparks — the celebration's brief burst (Decision #687): twelve small sparks in the brand teal
 * (`--primary`) and a warm gold (`--warning`) that fly out from one point and fade, once. The point is
 * the score's own ring when one is on screen (the `/home` strip, the `/[handle]` utility bar), else
 * the inner edge of the toast stack. Purely decorative (`aria-hidden`); the toast carries the words.
 *
 * Body-portalled, so no transformed or blurred ancestor (the top bar's glass) can capture its fixed
 * position. Never rendered under reduced motion — the host checks both channels before mounting it,
 * and the sheet hides it under both as well.
 */
export interface ScoreSparksProps {
	/** The burst's centre in viewport pixels. */
	x: number;
	y: number;
	/** Changes per burst, so a second rise replays the animation. */
	seq: number;
}

const SPARKS = 12;

export function ScoreSparks({ x, y, seq }: ScoreSparksProps): JSX.Element {
	return (
		<BodyPortal>
			<span
				key={seq}
				class="score-sparks"
				aria-hidden="true"
				style={styleVars({ "--spark-x": `${Math.round(x)}px`, "--spark-y": `${Math.round(y)}px` })}
			>
				{Array.from({ length: SPARKS }, (_, i) => (
					<span
						key={i}
						class={`score-sparks__spark score-sparks__spark--${i % 2 === 0 ? "teal" : "gold"}`}
						style={styleVars({
							"--spark-angle": `${Math.round((360 / SPARKS) * i + (i % 3) * 7)}deg`,
							"--spark-dist": `${28 + (i % 4) * 9}px`,
							"--spark-wave": String(i % 3),
						})}
					/>
				))}
			</span>
		</BodyPortal>
	);
}

/** Where a burst should start: the score ring on screen, else the side of the toast stack with room. */
export function sparkOrigin(): { x: number; y: number } {
	const vw = globalThis.innerWidth || 0;
	const vh = globalThis.innerHeight || 0;
	const rings = Array.from(
		document.querySelectorAll<HTMLElement>(".discovery-strip .ui-progress-strip__ring"),
	);
	for (const ring of rings) {
		const r = ring.getBoundingClientRect();
		if (r.width > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) {
			return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
		}
	}
	const stack = document.querySelector<HTMLElement>(".ui-toast");
	if (stack) {
		const r = stack.getBoundingClientRect();
		// A phone's stack is at the top of the screen (`toast.css`), so its free side is below it.
		if (r.width > 0) return { x: r.left + r.width / 2, y: r.top < vh / 2 ? r.bottom : r.top };
	}
	return { x: vw / 2, y: vh - 96 };
}
