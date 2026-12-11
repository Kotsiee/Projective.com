import { type Signal, useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import type { StepUpAskReason } from "@projective/types/auth";

/**
 * useStepUp — the controller a `StepUpDialog` is driven by (Decision #336, ruling I3; #729).
 *
 * `request(reason)` opens the dialog and resolves `true` once a code verified (the session is `aal2`
 * from the next request on), or `false` when the person dismissed it. `two_step_required` opens the
 * dialog's "turn two-step on first" state, which only ever resolves `false`. Pair it with
 * `runWithStepUp(action, stepUp.request)` (`core/two-step-client.ts`): the action runs, a `stepUp`
 * answer opens the dialog, and the action is retried once.
 */
export interface StepUpController {
	/** Whether the dialog is open. */
	open: Signal<boolean>;
	/** What the dialog was opened for: a code (the default), or turning two-step on first. */
	reason: Signal<StepUpAskReason>;
	/** Open the dialog; resolves with whether a code verified. */
	request: (reason?: StepUpAskReason) => Promise<boolean>;
	/** Close the dialog with an outcome (the dialog calls this). */
	settle: (verified: boolean) => void;
}

/** One {@link StepUpController} for the life of the calling island. */
export function useStepUp(): StepUpController {
	const open = useSignal(false);
	const reason = useSignal<StepUpAskReason>("step_up_required");
	const pending = useRef<((verified: boolean) => void) | null>(null);
	const controller = useRef<StepUpController | null>(null);
	controller.current ??= {
		open,
		reason,
		request: (why = "step_up_required") =>
			new Promise<boolean>((resolve) => {
				pending.current?.(false);
				pending.current = resolve;
				reason.value = why;
				open.value = true;
			}),
		settle: (verified) => {
			open.value = false;
			const resolve = pending.current;
			pending.current = null;
			resolve?.(verified);
		},
	};
	return controller.current;
}
