import type { JSX, RefObject } from "preact";
import "../styles/button.css";
import { cx } from "../../core/cx.ts";
import type { LinkAttributes } from "../../types/mod.ts";
import type { ButtonProps } from "../types/button.ts";

export type {
	ButtonAccentTone,
	ButtonBaseProps,
	ButtonNeutralTone,
	ButtonProps,
	ButtonSemanticTone,
	ButtonSeverity,
	ButtonStructuralTone,
	ButtonVariant,
} from "../types/button.ts";

/**
 * Button — the primary action control. Covers every PrimeNG treatment: filled/outlined/text/link
 * variants across all seven severities, the filled-only amber `accent` commit tier, the filled-only
 * monochrome `structural` tier, the outlined-only `neutral` utility tier, raised/rounded
 * modifiers, icon (+ position) and icon-only forms, a corner badge, and a loading state that shows a
 * spinner and sets `aria-busy`. Fully keyboard-operable via the native `<button>`; disabled/loading
 * remove it from activation. `triggerRef` hands the native `<button>` to an overlay it opens.
 *
 * With `href` it renders the same control as an `<a href>` (the href mode): a navigation that is its
 * region's one commit keeps its tier without hand-dressing an anchor in the Button's classes. A
 * disabled or loading link drops its `href` and is announced `aria-disabled`.
 */
export function Button(props: ButtonProps): JSX.Element {
	const {
		label,
		severity = "primary",
		variant = "filled",
		structural,
		size = "md",
		raised,
		rounded,
		iconOnly,
		icon,
		iconPos = "left",
		loading,
		badge,
		fluid,
		disabled,
		type = "button",
		class: className,
		triggerRef,
		href,
		children,
		...rest
	} = props;

	const content = label ?? children;
	const showIcon = loading
		? <span class="ui-button__spinner" aria-hidden="true" />
		: icon
		? <span class="ui-button__icon">{icon}</span>
		: null;
	const classes = cx(
		"ui-button",
		`ui-button--${severity}`,
		`ui-button--${variant}`,
		`ui-button--size-${size}`,
		structural && "ui-button--structural",
		raised && "ui-button--raised",
		rounded && "ui-button--rounded",
		iconOnly && "ui-button--icon-only",
		fluid && "ui-button--fluid",
		loading && "ui-button--loading",
		className as string,
	);
	const inner = (
		<>
			{(iconOnly || iconPos === "left") && showIcon}
			{!iconOnly && content !== undefined && <span class="ui-button__label">{content}</span>}
			{!iconOnly && iconPos === "right" && showIcon}
			{badge !== undefined && <span class="ui-button__badge">{badge}</span>}
		</>
	);

	if (href !== undefined) {
		const inert = disabled || loading;
		return (
			<a
				href={(inert ? undefined : href) as string}
				class={classes}
				aria-disabled={inert || undefined}
				aria-busy={loading || undefined}
				data-icon-pos={iconPos}
				{...(rest as LinkAttributes)}
			>
				{inner}
			</a>
		);
	}

	return (
		<button
			type={type as "button"}
			ref={triggerRef as RefObject<HTMLButtonElement | null> | undefined}
			class={classes}
			disabled={disabled || loading}
			aria-busy={loading || undefined}
			data-icon-pos={iconPos}
			{...rest}
		>
			{inner}
		</button>
	);
}
