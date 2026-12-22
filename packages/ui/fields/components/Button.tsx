import type { ComponentChildren, JSX, RefObject, VNode } from "preact";
import { useRef } from "preact/hooks";
import "../styles/button.css";
import { cx } from "../../core/cx.ts";
import type { LinkAttributes } from "../../types/mod.ts";
import { sameContent } from "../core/content-swap.ts";
import type { ButtonProps } from "../types/button.ts";
import { ButtonContentTransition } from "./ButtonContentTransition.tsx";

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

/** The changing parts of a Button: everything inside its shell but the badge. */
interface ButtonContentProps {
	content: ComponentChildren;
	reserve?: readonly string[];
	icon?: VNode;
	iconOnly?: boolean;
	iconPos: "left" | "right";
	loading?: boolean;
}

/**
 * The Button's icon and label slots, each swapping its own content.
 *
 * Loading takes the icon's place when there is an icon. Without one, and when the label keeps its
 * wording, the spinner stands over the label inside the label's own box, so the button does not widen
 * under the pointer; the label stays in the accessible name. A label that itself changes ("Saving…")
 * stays readable, with the spinner beside it.
 */
function ButtonContent(props: ButtonContentProps): JSX.Element {
	const { content, reserve, icon, iconOnly, iconPos, loading } = props;
	const resting = useRef<{ content: ComponentChildren } | null>(null);
	if (!loading) resting.current = { content };

	const labelled = !iconOnly && content !== undefined;
	const veiled = Boolean(
		loading && labelled && !icon && resting.current &&
			sameContent(resting.current.content, content),
	);
	const spinner = <span class="ui-button__spinner" aria-hidden="true" />;
	const mark = loading && !veiled ? spinner : icon;
	const slot = mark
		? <ButtonContentTransition glyph class="ui-button__icon">{mark}</ButtonContentTransition>
		: null;

	return (
		<>
			{(iconOnly || iconPos === "left") && slot}
			{labelled && (
				<ButtonContentTransition
					class={cx("ui-button__label", veiled && "ui-button__label--veiled")}
					reserve={reserve}
				>
					{content}
				</ButtonContentTransition>
			)}
			{veiled && <span class="ui-button__veil">{spinner}</span>}
			{!iconOnly && iconPos === "right" && slot}
		</>
	);
}

/**
 * Button — the primary action control. Covers every PrimeNG treatment: filled/outlined/text/link
 * variants across all seven severities, the filled-only amber `accent` commit tier, the filled-only
 * monochrome `structural` tier, the outlined-only `neutral` utility tier, raised/rounded
 * modifiers, icon (+ position) and icon-only forms, a corner badge, and a loading state that shows a
 * spinner and sets `aria-busy`. Fully keyboard-operable via the native `<button>`; disabled/loading
 * remove it from activation. A label or icon that changes blurs across to the new one
 * (`ButtonContentTransition`). `triggerRef` hands the native `<button>` to an overlay it opens.
 *
 * With `href` it renders the same control as an `<a href>` (the href mode): a navigation that is its
 * region's one commit keeps its tier without hand-dressing an anchor in the Button's classes. A
 * disabled or loading link drops its `href` and is announced `aria-disabled`.
 */
export function Button(props: ButtonProps): JSX.Element {
	const {
		label,
		reserveLabels,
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
			<ButtonContent
				content={label ?? children}
				reserve={reserveLabels}
				icon={icon}
				iconOnly={iconOnly}
				iconPos={iconPos}
				loading={loading}
			/>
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
