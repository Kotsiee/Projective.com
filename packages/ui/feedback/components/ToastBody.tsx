import type { JSX } from "preact";
import { maskSensitiveText, useScreenShareActive } from "../../utils/core/screen-share.ts";
import type { ToastAction } from "../types/mod.ts";

// #region Props
/** Props for {@link ToastBody}. */
export interface ToastBodyProps {
	/** The toast's first line. */
	summary?: string;
	/** The toast's second line. */
	detail?: string;
	/** The link under the text. */
	action?: ToastAction;
}
// #endregion

const identity = (text: string): string => text;

/**
 * The summary and detail lines of one toast, the only place a toast's text is drawn. While screen
 * sharing mode is on, both lines pass through `maskSensitiveText`, so a caller's pre-formatted amount,
 * email address or phone number is masked with no change at the call site (DESIGN_SYSTEM.md §B.14,
 * Decision #297 flag (f)). The mode is read from the store, so a live toggle redraws an open toast.
 * Kept free of the stylesheet import so the contract is unit-testable.
 */
export function ToastBody({ summary, detail, action }: ToastBodyProps): JSX.Element {
	const mask = useScreenShareActive() ? maskSensitiveText : identity;
	return (
		<span class="ui-toast__body">
			{summary && <span class="ui-toast__summary">{mask(summary)}</span>}
			{detail && <span class="ui-toast__detail">{mask(detail)}</span>}
			{action && <a class="ui-toast__action ui-hit" href={action.href}>{mask(action.label)}</a>}
		</span>
	);
}
