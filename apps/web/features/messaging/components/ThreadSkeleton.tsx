import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";

/**
 * ThreadSkeleton — the pop-out chat's placeholder while a thread's latest page is read
 * ({@link PopoutChat}).
 *
 * It is built from the REAL message chrome (`chat-feed.css`): a day divider, then `.msg-row`s with
 * their gutter, sender line, and `.msg-bubble` holding one `.msg-bubble__text` line box per line of
 * text. The bubble keeps its own padding, radius and neutral tone, and each line holds a `shimmer`
 * bar `1em` tall seated in the real line box, so a placeholder bubble is exactly as tall as a
 * message of that many lines. Own rows take the own row's alignment but not its `--primary` fill: a
 * block of brand colour is a loud thing to flash for a placeholder.
 *
 * The set sits in a {@link SkeletonRegion} (`aria-busy`) with its own announcement off — the
 * pop-out keeps a permanently mounted status for it, which is what gets announced on a re-open.
 */

// #region Shape
type RowPos = "single" | "first" | "middle" | "last";

interface PlaceholderMessage {
	own: boolean;
	pos: RowPos;
	/** One bar width per line of text. Fixed lengths: a bubble is content-sized, so a % has no base. */
	lines: readonly string[];
}

/** A short exchange: an opening pair from the other side, an answering pair, and a reply. */
const THREAD: readonly PlaceholderMessage[] = [
	{ own: false, pos: "first", lines: ["9rem", "5.5rem"] },
	{ own: false, pos: "last", lines: ["6.5rem"] },
	{ own: true, pos: "first", lines: ["7rem"] },
	{ own: true, pos: "last", lines: ["8.5rem", "4.5rem"] },
	{ own: false, pos: "single", lines: ["7.5rem"] },
];

/** One text bar: `1em` of its line's type, seated in that line box (`chat-popout.css`). */
function LineBar({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton
			shape="text"
			width={width}
			height="1em"
			radius="var(--radius-full)"
			animation="shimmer"
			class="pop-chat__bar"
		/>
	);
}

function PlaceholderRow({ message: m }: { message: PlaceholderMessage }): JSX.Element {
	const opensGroup = m.pos === "first" || m.pos === "single";
	return (
		<div class="pop-chat__row">
			<div class="msg-row" data-own={m.own ? "true" : undefined} data-pos={m.pos}>
				{!m.own && (
					<div class="msg-row__gutter">
						{opensGroup && <Skeleton shape="circle" width="30px" animation="shimmer" />}
					</div>
				)}
				<div class="msg-row__main">
					{!m.own && opensGroup && (
						<div class="msg-meta">
							<span class="msg-meta__name">
								<LineBar width="5rem" />
							</span>
						</div>
					)}
					<div class="msg-row__line">
						{/* Own bubbles skip `data-pos`: without `data-own` it would sharpen the far side. */}
						<div class="msg-bubble" data-pos={m.own ? undefined : m.pos}>
							{m.lines.map((width, i) => (
								<p class="msg-bubble__text" key={i}>
									<LineBar width={width} />
								</p>
							))}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
// #endregion

/** The thread placeholder: a day divider over a short, two-sided exchange. */
export function ThreadSkeleton(): JSX.Element {
	return (
		<SkeletonRegion class="pop-chat__placeholder" announce={false}>
			<div class="chat-day">
				<span class="chat-day__label">
					<LineBar width="3.5rem" />
				</span>
			</div>
			{THREAD.map((m, i) => <PlaceholderRow message={m} key={i} />)}
		</SkeletonRegion>
	);
}
