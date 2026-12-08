import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";

/**
 * ConversationContextSkeleton — the conversation context panel's loading placeholder (Decision #704
 * (D)), drawn in {@link ConversationContextDrawer}'s own elements and classes so the swap to the
 * answer moves nothing (#697 (E)). It stands in for the sections a one-to-one thread almost always
 * shows: the counterpart (`.msg-ctx__who`: the 48px avatar's disc, the name and the handle line), the
 * current request (`.msg-ctx__section`: its heading beside the status tag's real box, the project, the
 * terms and the sent line) and its scope (a heading over three body lines). A text line is a `1em`
 * shimmer inside the element that carries the real line's type register; the sections keep the
 * scroll column's own hairlines between them.
 *
 * The region announces nothing of its own: `ConversationContextPanel` keeps a live region that was in
 * the tree first. Its rules live in `conversation-context.css`.
 */

// #region Parts
const SHIMMER = "shimmer" as const;

/** One line of text, `1em` tall, on the middle of the line box of the element around it. */
function Ph({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton shape="text" animation={SHIMMER} width={width} height="1em" class="msg-ctx__ph" />
	);
}

/** One line of a multi-line block: a block of its own, so each line keeps the real line box. */
function PhLine({ width }: { width: string }): JSX.Element {
	return (
		<span class="msg-ctx__ph-line">
			<Ph width={width} />
		</span>
	);
}

/**
 * The request's status `Tag`: the real tag's box (its padding, border and label line) with the
 * shimmer filling it, so the head row keeps the height the tag gives it.
 */
function TagPh(): JSX.Element {
	return (
		<span class="ui-tag ui-tag--rounded msg-ctx__tag-ph">
			<Skeleton animation={SHIMMER} class="msg-ctx__tag-fill" />
			<span class="ui-tag__label msg-ctx__tag-room">&nbsp;</span>
		</span>
	);
}
// #endregion

/** The context panel's sections still loading, in the panel's own scroll column. */
export function ConversationContextSkeleton(): JSX.Element {
	return (
		<SkeletonRegion class="msg-ctx msg-ctx-skel" announce={false}>
			<div class="msg-ctx__scroll">
				<div class="msg-ctx__who">
					<Skeleton shape="circle" width="48px" animation={SHIMMER} class="msg-ctx__disc" />
					<div class="msg-ctx__identity">
						<p class="msg-ctx__name">
							<Ph width="9em" />
						</p>
						<p class="msg-ctx__meta">
							<PhLine width="11em" />
						</p>
					</div>
				</div>
				<div class="msg-ctx__section">
					<div class="msg-ctx__head">
						<div class="msg-ctx__heading">
							<Ph width="9em" />
						</div>
						<TagPh />
					</div>
					<p class="msg-ctx__project">
						<Ph width="70%" />
					</p>
					<p class="msg-ctx__meta">
						<PhLine width="62%" />
					</p>
					<p class="msg-ctx__meta">
						<PhLine width="44%" />
					</p>
				</div>
				<div class="msg-ctx__section">
					<div class="msg-ctx__heading">
						<Ph width="4em" />
					</div>
					<p class="msg-ctx__body">
						<PhLine width="100%" />
						<PhLine width="92%" />
						<PhLine width="58%" />
					</p>
				</div>
			</div>
		</SkeletonRegion>
	);
}
