import { cloneElement, type JSX } from "preact";
import { useEffect } from "preact/hooks";
import { Message, type ToastApi, useToast } from "@projective/ui/feedback";
import { MicOffIcon } from "../composer-glyphs.tsx";
import type { AudioRecorderApi } from "../../hooks/useAudioRecorder.ts";
import type { RecorderError } from "../../types/composer-types.ts";
import type { SendFailure } from "./composer-send.ts";

/** Failures about microphone *access* rather than the take itself — these carry the struck-mic mark. */
const PERMISSION_KINDS: ReadonlySet<RecorderError["kind"]> = new Set([
	"blocked",
	"denied",
	"unsupported",
	"no_device",
	"in_use",
	"device_lost",
]);

// #region Inline notices
/** Props for {@link ComposerCaptureNotice}. */
export interface ComposerCaptureNoticeProps {
	/** The composer's recorder; its structured `error` is what renders. */
	rec: AudioRecorderApi;
}

/**
 * Capture failures, inline beside the control that produced them. Recovery steps appear only for a
 * persisted block, where pressing the mic again would do nothing at all.
 */
export function ComposerCaptureNotice({ rec }: ComposerCaptureNoticeProps): JSX.Element | null {
	const err = rec.error.value;
	if (!err) return null;
	return (
		<div class="chat-composer__notice">
			<Message
				severity={err.kind === "too_large" || err.kind === "failed" ? "danger" : "warning"}
				variant="subtle"
				size="sm"
				icon={PERMISSION_KINDS.has(err.kind) ? MicOffIcon : undefined}
				closable
				onClose={() => rec.clearError()}
			>
				<span class="chat-composer__notice-body">
					<span class="chat-composer__notice-title">{err.title}</span>
					{err.detail && <span class="chat-composer__notice-detail">{err.detail}</span>}
					{err.help && <span class="chat-composer__notice-help">{err.help}</span>}
				</span>
			</Message>
		</div>
	);
}

// #endregion

// #region Send refusals
/** How long a refusal toast stays: two short lines read, gone before the next attempt needs the space. */
export const REFUSAL_TOAST_MS = 4500;

/**
 * Report a send that did not land — every kind: a contact-detail refusal, a failed upload, the
 * attachment cap, a rate limit, a network error. Never inline under the field: a paragraph there
 * grows the footer band and shoves the feed up at the moment the person is about to edit, and the
 * pill's own shake and border already say where the problem is (`ChatComposer`). One composer
 * reports under ONE toast id, so pressing Enter again on the same draft renews that toast
 * (`upsertToast`) rather than stacking copies. `danger` and `warning` toasts are `role="alert"`.
 */
export function showSendFailure(toast: ToastApi, id: string, failure: SendFailure): void {
	toast.show({
		id,
		severity: failure.tone,
		summary: failure.title,
		detail: failure.detail,
		life: REFUSAL_TOAST_MS,
	});
}
// #endregion

// #region Toast-mode capture notices
/**
 * In `toast` mode a capture failure is handed to the shared stack and then cleared here, so the
 * inline notice never renders for it. The recorder's structured error is passed on whole — title,
 * cause and the browser-specific recovery steps — and a permission-class failure carries the same
 * struck-mic mark the inline notice would. Cleared AFTER it is shown, not instead: the hook keeps
 * the mic control's `data-blocked` state from `permission`, which this does not touch.
 */
export function useComposerToasts(notices: "inline" | "toast", rec: AudioRecorderApi): void {
	const toast = useToast();

	const capture = rec.error.value;
	useEffect(() => {
		if (notices !== "toast" || !capture) return;
		toast.show({
			severity: capture.kind === "too_large" || capture.kind === "failed" ? "danger" : "warning",
			summary: capture.title,
			detail: [capture.detail, capture.help].filter(Boolean).join(" "),
			// A CLONE, never the module constant: the mic button may be drawing the same struck-mic
			// VNode at this moment, and one VNode mounted in two trees is the Preact reuse hazard.
			icon: PERMISSION_KINDS.has(capture.kind) ? cloneElement(MicOffIcon) : undefined,
			life: capture.help ? 9000 : 5000,
		});
		rec.clearError();
	}, [capture]);
}
// #endregion
