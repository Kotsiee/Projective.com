/**
 * Skeleton — a content placeholder shown while real content loads. Purely decorative (`aria-hidden`)
 * — wrap a set of them in {@link SkeletonRegion}, which supplies the `aria-busy` container and the
 * visually-hidden "Loading…" status. `lines` renders a stack of `text`-shape rows with the last one
 * narrower, mimicking a paragraph's ragged final line.
 */
import type { ComponentChildren, JSX } from "preact";
import "../styles/skeleton.css";
import { cx } from "../../core/cx.ts";
import { styleVars } from "../../core/style.ts";

// #region Props
export type SkeletonShape = "rect" | "circle" | "text";
export type SkeletonAnimation = "pulse" | "wave" | "shimmer" | "none";

export interface SkeletonProps {
	/** Placeholder shape (default `rect`). `circle` forces a 1:1 aspect ratio. */
	shape?: SkeletonShape;
	/** Inline size — a CSS length (default `100%`). */
	width?: string;
	/** Block size — a CSS length (default `1rem` for `text`, `100%`/aspect-derived otherwise). */
	height?: string;
	/** Corner radius override (defaults from `shape`: `text`→sm, `rect`→base, `circle`→pill). */
	radius?: string;
	/** Number of stacked rows for `shape="text"` (default `1`). */
	lines?: number;
	/**
	 * Loading treatment (default `pulse`). `shimmer` sweeps a `--surface-2` band across a `--surface-1`
	 * block. Every treatment is static under either reduced-motion channel.
	 */
	animation?: SkeletonAnimation;
	id?: string;
	class?: string;
}
// #endregion

function block(
	shape: SkeletonShape,
	width: string | undefined,
	height: string | undefined,
	radius: string | undefined,
	animation: SkeletonAnimation,
	opts: { id?: string; class?: string; key?: string | number } = {},
): JSX.Element {
	return (
		<span
			key={opts.key}
			id={opts.id}
			aria-hidden="true"
			class={cx(
				"ui-skeleton",
				`ui-skeleton--${shape}`,
				animation !== "none" && `ui-skeleton--${animation}`,
				opts.class,
			)}
			style={styleVars({
				"--skeleton-width": width,
				"--skeleton-height": height,
				"--skeleton-radius": radius,
			})}
		/>
	);
}

/** Renders one placeholder block, or (for `shape="text"` with `lines > 1`) a stacked paragraph. */
export function Skeleton(props: SkeletonProps): JSX.Element {
	const {
		shape = "rect",
		width,
		height,
		radius,
		lines = 1,
		animation = "pulse",
		id,
		class: className,
	} = props;

	if (shape === "text" && lines > 1) {
		return (
			<span id={id} class={cx("ui-skeleton-group", className)} aria-hidden="true">
				{Array.from({ length: lines }, (_, i) => {
					const isLast = i === lines - 1;
					return block(
						"text",
						isLast ? width ?? "70%" : width,
						height,
						radius,
						animation,
						{ class: "ui-skeleton-group__row", key: i },
					);
				})}
			</span>
		);
	}

	return block(shape, width, height, radius, animation, { id, class: className });
}

// #region Region
/** Props for {@link SkeletonRegion}. */
export interface SkeletonRegionProps {
	/** What is loading, announced to assistive tech (default `Loading…`). Name the surface. */
	label?: string;
	/**
	 * Render the region's own `role="status"` announcement (default `true`). Pass `false` when the
	 * surface keeps a permanently mounted live region of its own: a region mounted with its text already
	 * set is often not announced on a client-side swap, so a surface that swaps placeholders in after
	 * load should announce through one that was in the tree first.
	 */
	announce?: boolean;
	/** Layout class for the region — the placeholders are laid out as its direct children. */
	class?: string;
	id?: string;
	/** The geometry-matched placeholders (`Skeleton` blocks in the populated surface's own layout). */
	children: ComponentChildren;
}

/**
 * SkeletonRegion — the accessible frame around a set of placeholders: an `aria-busy="true"`
 * container, a visually-hidden `role="status"` "Loading…" announcement, and the placeholders in an
 * `aria-hidden` body that lays out as if it were the region itself (`display: contents`), so a
 * surface's own grid or list class on `class` places them exactly where the real rows will land.
 */
export function SkeletonRegion(props: SkeletonRegionProps): JSX.Element {
	const { label = "Loading…", announce = true, id, class: className, children } = props;
	return (
		<div id={id} class={cx("ui-skeleton-region", className)} aria-busy="true">
			{announce && <span class="ui-visually-hidden" role="status">{label}</span>}
			<div class="ui-skeleton-region__body" aria-hidden="true">{children}</div>
		</div>
	);
}
// #endregion
