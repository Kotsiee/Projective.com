import type { JSX, RefObject } from "preact";
import { MetaLine } from "@projective/ui/display";
import { Icon, type IconName } from "@projective/ui/icons";

/**
 * OwnerEmptyBlock — an empty block on the owner's own `/[handle]` as an invitation to fill it
 * (Decision #687, replacing the one-line stub): a 36px `--surface-2` circle with the block's icon,
 * what to add (`Add your story`), one meta line — what visitors get, and what it adds to the
 * Discovery Score (`+4 pts`) — and a `+ Add` cue at the end.
 *
 * The WHOLE box is the one control (a `<button>` that opens the block's editor in place, or a link
 * for a block filled elsewhere, like Services), which is why it may carry a full border (§B.4): a
 * dashed `--hairline-strong` contour on `--surface-1` — the house empty-slot idiom — lifting to
 * `--surface-2` on hover and focus; the press is a `transform: scale()` only. The `+ Add` cue is part
 * of that control, not a second one. Owner-only: a visitor's page renders no empty block at all.
 */
export interface OwnerEmptyBlockProps {
	icon: IconName;
	/** What to add, as an imperative (`Add your story`). */
	title: string;
	/** What visitors get once it is filled, in a few words. */
	note: string;
	/** What it adds to the Discovery Score, when that is exact; omitted otherwise. */
	points?: number | null;
	/** Opens the editor in place. */
	onAdd?: () => void;
	/** The control's element, so a closed editor can hand focus back to it. */
	buttonRef?: RefObject<HTMLButtonElement | null>;
	/** Where the block is filled instead, for one edited off the page. */
	href?: string;
	/** `aria-controls` — the block the editor opens in. */
	controls?: string;
	class?: string;
}

export function OwnerEmptyBlock(props: OwnerEmptyBlockProps): JSX.Element {
	const points = props.points && props.points > 0 ? props.points : null;
	const className = props.class ? `pf-ownerempty ${props.class}` : "pf-ownerempty";
	const body = (
		<>
			<span class="pf-ownerempty__icon" aria-hidden="true">
				<Icon name={props.icon} size="sm" />
			</span>
			<span class="pf-ownerempty__text">
				<span class="pf-ownerempty__title">{props.title}</span>
				<MetaLine
					as="span"
					class="pf-ownerempty__meta"
					items={[
						props.note,
						points !== null && {
							text: `+${points} ${points === 1 ? "pt" : "pts"}`,
							tabular: true,
							node: (
								<span class="pf-ownerempty__pts">
									+{points} {points === 1 ? "pt" : "pts"}
									<span class="ui-visually-hidden">to your Discovery Score</span>
								</span>
							),
						},
					]}
				/>
			</span>
			<span class="pf-ownerempty__add" aria-hidden="true">
				<Icon name="plus" size="xs" />
				Add
			</span>
		</>
	);
	return props.href ? <a class={className} href={props.href}>{body}</a> : (
		<button
			type="button"
			ref={props.buttonRef}
			class={className}
			aria-controls={props.controls}
			onClick={props.onAdd}
		>
			{body}
		</button>
	);
}
