import type { ComponentChildren, JSX } from "preact";
import "../styles/checklist-row.css";
import { cx } from "../../core/cx.ts";
import { Icon } from "../../icons/mod.ts";

// #region Props
export interface ChecklistRowProps {
	/**
	 * Where the row goes: the whole surface is this one link. Omit it for a step the viewer cannot act
	 * on (someone else's to do, or nothing to open): the row is then static — no border, no lift, no
	 * chevron — because only interactive surfaces carry a full border (§B.4).
	 */
	href?: string | null;
	/** The step, in the body register. */
	title: string;
	/** One line under the title (meta register), e.g. what is still missing. */
	subtitle?: string | null;
	/** Whether the step is complete: a filled `--primary` ring with a check, and a muted title. */
	done: boolean;
	/** Trailing meta beside the chevron (e.g. a `MetaLine` with the step's points). */
	meta?: ComponentChildren;
	/**
	 * An optional control (e.g. a small `Button`) that sits above the row's link, so pressing it does
	 * its own thing and pressing anywhere else follows `href`.
	 */
	action?: ComponentChildren;
	/** Spoken after the title when `done` (default `(done)`). */
	doneLabel?: string;
	/** Called when the row's link is followed (e.g. to close the surface hosting the list). */
	onNavigate?: () => void;
	id?: string;
	class?: string;
}
// #endregion

/**
 * ChecklistRow — one step of an action checklist as a full-surface link (DESIGN_SYSTEM §C.1,
 * Decision #675). A `<li>`: place rows in an `<ol class="ui-checklist">` (or `<ul>`), which spaces
 * them and is never boxed.
 *
 * The row is interactive, so it carries the full hairline border an interactive surface may
 * (§B.4): `--card-radius`, `--surface-1`, `--hairline`, lifting to `--surface-2` and
 * `--hairline-strong` on hover and keyboard focus. The title's anchor stretches over the whole row
 * (`::after`), so there is one link per row and no nested interactive content; an `action` is
 * stacked above that overlay and keeps its own behaviour. On the left, a 20px ring: hollow
 * (`--hairline-strong`) while open, filled `--primary` with an `--on-primary` check once `done`.
 * The press is a `transform: scale()` only, removed under both reduced-motion channels. Without an
 * `href` the row is static: no border, no fill, no lift, no chevron — static content is never boxed.
 */
export function ChecklistRow(props: ChecklistRowProps): JSX.Element {
	const {
		href = null,
		title,
		subtitle = null,
		done,
		meta,
		action,
		doneLabel = "(done)",
		onNavigate,
		id,
		class: className,
	} = props;
	const doneText = done ? <span class="ui-visually-hidden">{` ${doneLabel}`}</span> : null;
	return (
		<li
			id={id}
			class={cx("ui-checklist-row", !href && "ui-checklist-row--static", className)}
			data-done={String(done)}
		>
			<span class="ui-checklist-row__check" aria-hidden="true">
				{done ? <Icon name="check" size="xs" /> : null}
			</span>
			<span class="ui-checklist-row__text">
				{href
					? (
						<a class="ui-checklist-row__link" href={href} onClick={onNavigate}>
							{title}
							{doneText}
						</a>
					)
					: <span class="ui-checklist-row__label">{title}{doneText}</span>}
				{subtitle ? <span class="ui-checklist-row__subtitle">{subtitle}</span> : null}
			</span>
			{meta || action
				? (
					<span class="ui-checklist-row__end">
						{meta ? <span class="ui-checklist-row__meta">{meta}</span> : null}
						{action ? <span class="ui-checklist-row__action">{action}</span> : null}
					</span>
				)
				: null}
			{href
				? (
					<Icon
						name="chevron-right"
						size="xs"
						class="ui-checklist-row__chevron"
						aria-hidden="true"
					/>
				)
				: null}
		</li>
	);
}
