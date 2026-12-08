import type { JSX } from "preact";
import "../styles/status-dot.css";
import { cx } from "../../core/cx.ts";

/**
 * The availability vocabulary a dot can draw — a calendar entry's (Busy · Tentative · Available · Not
 * working) and a person's status (those, Focus, and `away`, outside working hours).
 */
export type StatusDotStatus = "available" | "busy" | "tentative" | "focus" | "not_working" | "away";

/** Props for {@link StatusDot}. */
export interface StatusDotProps {
	status: StatusDotStatus;
	/** `sm` (8px) beside a line of text; `md` (12px) on a larger avatar. */
	size?: "sm" | "md";
	/** Ring the dot in its ground, for a dot laid over an avatar or a picture. */
	cutout?: boolean;
	/**
	 * The spoken status. Absent, the dot is decorative (`aria-hidden`) and the text beside it — a label,
	 * a control's name — must say the status, because a dot alone is sight-only.
	 */
	label?: string;
	class?: string;
}

/**
 * StatusDot — an availability status as a small dot that reads by hue AND shape (DESIGN_SYSTEM §C.1,
 * Decision #701): solid green available, a red no-entry disc busy, a half-filled amber disc tentative,
 * a purple ring around a dot for focus, a hollow ring for not working and away. Token-only; the cut
 * shapes take their ground from `--sdot-cut`, which a host sets to the tone it sits on.
 */
export function StatusDot(props: StatusDotProps): JSX.Element {
	const { status, size = "sm", cutout, label, class: className } = props;
	return (
		<span
			class={cx(
				"ui-status-dot",
				`ui-status-dot--size-${size}`,
				cutout && "ui-status-dot--cutout",
				className,
			)}
			data-status={status}
			role={label ? "img" : undefined}
			aria-label={label}
			aria-hidden={label ? undefined : "true"}
		/>
	);
}
