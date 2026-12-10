import type { ComponentChildren, JSX } from "preact";
import "../styles/checklist-row.css";
import { cx } from "../../core/cx.ts";
import { Icon, type IconName } from "../../icons/mod.ts";

// #region Props
export interface ChecklistRowProps {
	/**
	 * What the step is about, as a registry glyph (`image` for a photo, `shield-check` for an identity
	 * check). Given, the ring becomes a 28px `--surface-2` icon well; once `done`, the well steps back
	 * and a `--primary` check badge sits on its corner. Omitted, the row keeps the 20px ring.
	 */
	icon?: IconName | null;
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
 * With an `icon`, the ring gives way to {@link ChecklistMark}'s icon well (Decision #716).
 */
export function ChecklistRow(props: ChecklistRowProps): JSX.Element {
	const {
		icon = null,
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
			class={cx(
				"ui-checklist-row",
				!href && "ui-checklist-row--static",
				icon && "ui-checklist-row--icon",
				className,
			)}
			data-done={String(done)}
		>
			<ChecklistMark icon={icon} done={done} />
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

// #region The mark
/** Props for {@link ChecklistMark}. */
export interface ChecklistMarkProps {
	/** The step's glyph; `null` draws the plain 20px ring. */
	icon?: IconName | null;
	done: boolean;
	class?: string;
}

/**
 * ChecklistMark — a checklist step's leading mark, shared by `ChecklistRow` and any row that wears
 * its surface (an accordion step's header and its parts). Without an icon it is the 20px ring: hollow
 * while open, filled `--primary` with a check once done. With one it is a 28px `--surface-2` well
 * holding the glyph; done, the glyph steps back to `--text-secondary` and a 16px `--primary` badge
 * with an `--on-primary` check sits on the well's lower corner (Decision #716). Always decorative:
 * the row's own text says what the step is and whether it is done.
 */
export function ChecklistMark(
	{ icon = null, done, class: className }: ChecklistMarkProps,
): JSX.Element {
	if (!icon) {
		return (
			<span class={cx("ui-checklist-row__check", className)} aria-hidden="true">
				{done ? <Icon name="check" size="xs" /> : null}
			</span>
		);
	}
	return (
		<span
			class={cx("ui-checklist-row__well", className)}
			data-done={String(done)}
			aria-hidden="true"
		>
			<Icon name={icon} size="sm" />
			{done
				? (
					<span class="ui-checklist-row__badge">
						<Icon name="check" size="2xs" />
					</span>
				)
				: null}
		</span>
	);
}
// #endregion
