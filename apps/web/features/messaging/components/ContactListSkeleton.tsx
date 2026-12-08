import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";

/**
 * ContactListSkeleton — the people picker's loading placeholder (Decision #704 (D)), drawn in the
 * {@link ContactList} row's own parts so the swap to real people moves nothing (#697 (E)): each row
 * is a `.msg-picker__row` holding the 34px avatar's disc, the `__row-head` name and handle, the
 * `__row-context` reason line and, on some rows, the `__row-when` recency. A text line is a `1em`
 * shimmer inside the element that carries the real line's type register.
 *
 * The rows are inert `<button>`s, like the live rows: the picker inherits the button's own font
 * metrics (no global reset), so a `div` would sit on a different line box. They are `disabled` and
 * out of the tab order, inside the region's `aria-hidden` body. The suggestions view also draws its
 * tier heading's line; a search result is flat, as the live one is.
 *
 * The region announces nothing of its own: {@link ContactList} keeps a live region that was in the
 * tree first. Its rules live in `contact-picker.css`.
 */

// #region Shape
const ROWS = 5;
const NAME_WIDTHS = ["8em", "6em", "9.5em", "7em"] as const;
const HANDLE_WIDTHS = ["5em", "6.5em", "4.5em"] as const;
const CONTEXT_WIDTHS = ["62%", "48%", "70%", "54%"] as const;

/** The `i`th entry of a width cycle, so neighbouring rows read as different people. */
function cycle(widths: readonly string[], i: number): string {
	return widths[i % widths.length];
}

/** One line of text, `1em` tall, on the middle of the line box of the element around it. */
function Ph({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton
			shape="text"
			width={width}
			height="1em"
			radius="var(--radius-full)"
			animation="shimmer"
			class="msg-picker__ph"
		/>
	);
}
// #endregion

/** One placeholder row: the live row's parts, a shimmer in each. */
function Row({ index: i }: { index: number }): JSX.Element {
	return (
		<button
			type="button"
			class="msg-picker__row msg-picker__row--placeholder"
			tabIndex={-1}
			disabled
		>
			<Skeleton shape="circle" width="34px" animation="shimmer" class="msg-picker__disc" />
			<span class="msg-picker__row-text">
				<span class="msg-picker__row-head">
					<span class="msg-picker__row-name">
						<Ph width={cycle(NAME_WIDTHS, i)} />
					</span>
					<span class="msg-picker__row-handle">
						<Ph width={cycle(HANDLE_WIDTHS, i)} />
					</span>
				</span>
				<span class="msg-picker__row-context">
					<Ph width={cycle(CONTEXT_WIDTHS, i)} />
				</span>
			</span>
			{i % 2 === 0 && (
				<span class="msg-picker__row-when">
					<Ph width="3em" />
				</span>
			)}
			<span class="msg-picker__row-check" />
		</button>
	);
}

/** Props for {@link ContactListSkeleton}. */
export interface ContactListSkeletonProps {
	/** The suggestions view (a tier group under its heading) rather than a flat search result. */
	grouped: boolean;
}

/** The picker's rows still loading, inside its `listbox`, laid out as one tier group. */
export function ContactListSkeleton(props: ContactListSkeletonProps): JSX.Element {
	return (
		<SkeletonRegion class="msg-picker__group" announce={false}>
			{props.grouped && (
				<div class="msg-picker__group-label">
					<Ph width="11em" />
				</div>
			)}
			{Array.from({ length: ROWS }, (_, i) => <Row key={i} index={i} />)}
		</SkeletonRegion>
	);
}
