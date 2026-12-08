import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";

// #region Stylesheet carrier
// The pilot's placeholder rules (`.stg-skel`, `.stg-ph`, `.stg-skel__line`), then this list's own.
import "../styles/settings-swap.css";
import "../styles/settings-list-skeleton.css";
// #endregion

/**
 * SettingsListSkeleton — the placeholder for a list a Settings section reads after first paint
 * (Decision #704 (D)): Billing's saved cards and Workspaces' teams, businesses and enterprises. It is
 * the real list's own `ul` and rows (`stg-cards` / `stg-ws`), with a `1em` shimmer line inside the
 * name and the meta (#697 (E)) and a slot for the row's action, so the swap to the answer moves
 * nothing. It draws two rows, as the console's swap placeholder draws two per block, so a swap's
 * skeleton hands off to this one in the same place.
 *
 * The section owns the gate (`useSkeletonGate`) and passes `shown`. While the read is younger than
 * the gate, the rows hold their space unseen and the status says nothing, so a quick answer never
 * flashes; once it opens, the rows shimmer and the status names the list. The region is `aria-busy`
 * throughout. A section that takes over from another Settings placeholder opens its gate at once
 * ({@link settingsPlaceholderShowing}). Its classes live in `settings-list-skeleton.css`.
 */

// #region Gate
/**
 * Whether another Settings placeholder is on screen as a section first renders on the client: the
 * console's swap placeholder (`SettingsPageSkeleton` / `SettingsHubSkeleton`) or the modal's blocks
 * (`SettingsBlocksSkeleton`), which are still in the document while the section that replaces them
 * renders. A section passes `delayMs: 0` to `useSkeletonGate` when it is, so its lists carry the shimmer on
 * rather than blanking for the gate between two placeholders. Always `false` on the server.
 */
export function settingsPlaceholderShowing(): boolean {
	if (typeof document === "undefined") return false;
	return document.querySelector(".stg-skel:not(.stg-skel--list)") !== null;
}
// #endregion

// #region Shapes
/** Rows a list placeholder draws: the swap placeholder's rows per block. */
const ROWS = 2;

/** Which list the placeholder stands in for: its BEM block and its rows' line and action widths. */
export type SettingsListKind = "cards" | "ws";

interface ListShape {
	block: string;
	/** The name line, then the meta line, per row. */
	lines: readonly (readonly [string, string])[];
	/** The action slot: "Make default" / "Remove" on a card, "Act as" on a workspace. */
	action: string;
}

const SHAPES: Readonly<Record<SettingsListKind, ListShape>> = {
	cards: { block: "stg-cards", lines: [["11em", "13em"], ["9em", "8em"]], action: "7rem" },
	ws: { block: "stg-ws", lines: [["10em", "9em"], ["7em", "6em"]], action: "4.5rem" },
};
// #endregion

// #region Parts
/** One line of text, `1em` tall, set on the middle of the line box of the element around it. */
function Ph({ width }: { width: string }): JSX.Element {
	return <Skeleton shape="text" animation="shimmer" width={width} height="1em" class="stg-ph" />;
}

/** One row of the list: its name and meta on the start side, the action's slot on the end. */
function RowSkeleton({ shape, index }: { shape: ListShape; index: number }): JSX.Element {
	const [name, meta] = shape.lines[index % shape.lines.length];
	return (
		<li class={`${shape.block}__item`}>
			<div class={`${shape.block}__main`}>
				<span class={`${shape.block}__name`}>
					<Ph width={name} />
				</span>
				<span class={`${shape.block}__meta`}>
					{/* `stg-cards__meta` is a flex row: a block of its own keeps the line's strut. */}
					<span class="stg-skel__line">
						<Ph width={meta} />
					</span>
				</span>
			</div>
			<div class="stg-emails__actions">
				<Skeleton
					shape="rect"
					animation="shimmer"
					width={shape.action}
					height="var(--fld-h-sm)"
					class="stg-skel__action"
				/>
			</div>
		</li>
	);
}
// #endregion

// #region List
/** Props for {@link SettingsListSkeleton}. */
export interface SettingsListSkeletonProps {
	/** The list it stands in for. */
	list: SettingsListKind;
	/** What the status says once the gate opens: "Loading your saved cards". */
	label: string;
	/** Whether the gate has opened. Until it does, the rows hold their space unseen. */
	shown: boolean;
}

/** A Settings list still loading: the real `ul` and two rows, in an `aria-busy` region. */
export function SettingsListSkeleton(props: SettingsListSkeletonProps): JSX.Element {
	const shape = SHAPES[props.list];
	return (
		<SkeletonRegion class="stg-skel stg-skel--list" label={props.shown ? props.label : ""}>
			<ul class={`${shape.block}${props.shown ? "" : " stg-skel__held"}`}>
				{Array.from({ length: ROWS }, (_, i) => <RowSkeleton key={i} shape={shape} index={i} />)}
			</ul>
		</SkeletonRegion>
	);
}
// #endregion
