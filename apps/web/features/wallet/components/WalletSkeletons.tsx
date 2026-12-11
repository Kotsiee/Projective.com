import type { JSX } from "preact";
import { Skeleton } from "@projective/ui/feedback";
import { MetaLine } from "@projective/ui/display";
import type { MoneySize } from "@projective/ui/display/money";

/**
 * WalletSkeletons — the wallet's placeholders, each drawn in the real part's own elements and classes
 * so the swap to the answer moves nothing (CLS 0): a text line sits inside the element that carries the
 * real line's type register, a figure inside `MoneyView`'s own amount element, and a row is the real
 * row's grid. Every block shimmers; reduced motion is the Skeleton's own. Wrap a set in
 * `SkeletonRegion`, which supplies the `aria-busy` frame and the "Loading…" status.
 */

// #region Parts
/**
 * One line of text, `1em` tall and set on the real line's middle (`.wlt-ph`), so it sits in the line
 * box of the element around it rather than replacing it.
 */
export function PhLine({ width }: { width: string }): JSX.Element {
	return <Skeleton shape="text" animation="shimmer" width={width} height="1em" class="wlt-ph" />;
}

/**
 * A money figure's placeholder, inside the markup `MoneyView` draws (`ui-money` → amount → major run),
 * so the figure's size step, its leading and its tabular digits set the line box exactly as the
 * figure will. `width` is in `em` of the figure: a figure shrinks to fit, so a percentage has nothing
 * to resolve against.
 */
export function PhMoney(
	{ size, width, class: className }: { size: MoneySize; width: string; class?: string },
): JSX.Element {
	return (
		<span
			class={`ui-money ui-money--${size} ui-money--default${className ? ` ${className}` : ""}`}
			aria-hidden="true"
		>
			<span class="ui-money__amount ui-money__num">
				<span class="ui-money__major">
					<PhLine width={width} />
				</span>
			</span>
		</span>
	);
}
// #endregion

// #region Ledger
/**
 * One ledger line still loading, in `LedgerRow`'s own grid at its fixed 4.5rem rhythm: the round mark
 * (the tile-aware `.wlt-lrow__mark` disc), the title and the meta line in their registers, and the
 * signed amount in its trailing column. It takes no pointer, so it never lifts or presses.
 */
export function LedgerRowSkeleton({ index }: { index: number }): JSX.Element {
	return (
		<div class="wlt-lrow wlt-lrow--skeleton" aria-hidden="true">
			<span class="wlt-lrow__lead">
				<span class="wlt-lrow__mark">
					<Skeleton shape="circle" animation="shimmer" width="100%" height="100%" />
				</span>
			</span>
			<span class="wlt-lrow__body">
				<span class="wlt-lrow__title">
					<PhLine width={index % 2 ? "44%" : "58%"} />
				</span>
				<MetaLine
					as="span"
					class="wlt-lrow__meta"
					items={[{ text: "…", node: <PhLine width={index % 3 ? "11em" : "8em"} /> }]}
				/>
			</span>
			<span class="wlt-lrow__trail">
				<PhMoney size="body" width="4.5em" class="wlt-lrow__amount" />
			</span>
		</div>
	);
}

/** A day heading still loading, in the feed's own heading slot and register. */
export function LedgerGroupSkeleton(): JSX.Element {
	return (
		<span class="wlt-feed__heading">
			<PhLine width="4.5em" />
		</span>
	);
}
// #endregion
