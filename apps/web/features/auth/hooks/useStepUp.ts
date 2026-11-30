import { type Signal, useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";

/**
 * useStepUp — the controller a `StepUpDialog` is driven by (Decision #336, ruling I3).
 *
 * `request()` opens the dialog and resolves `true` once a code verified (the session is `aal2` from
 * the next request on), or `false` when the person dismissed it. Pair it with
 * `runWithStepUp(action, stepUp.request)` (`core/two-step-client.ts`): the action runs, a `stepUp`
 * answer opens the dialog, and the action is retried once.
 */
export interface StepUpController {
	/** Whether the dialog is open. */
	open: Signal<boolean>;
	/** Open the dialog; resolves with whether a code verified. */
	request: () => Promise<boolean>;
	/** Close the dialog with an outcome (the dialog calls this). */
	settle: (verified: boolean) => void;
}

export function useStepUp(): StepUpController {
	const open = useSignal(false);
	const pending = useRef<((verified: boolean) => void) | null>(null);
	const controller = useRef<StepUpController | null>(null);
	controller.current ??= {
		open,
		request: () =>
			new Promise<boolean>((resolve) => {
				pending.current?.(false);
				pending.current = resolve;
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
