import { workspaceHref, type WorkspaceKind } from "@projective/types/workspace";
import { type ContextSwitchCopy, contextSwitchCopy } from "../core/lane-model.ts";
import { useContextSwitch } from "../core/useContextSwitch.ts";

/** The entity a control switches the session into, or out of. */
export interface ActingSwitchTarget {
	kind: WorkspaceKind;
	/** The entity's row id — what the session switch binds to. */
	id: string;
	/** Display name — the transition state names the DESTINATION, so this is load-bearing copy. */
	name: string;
	/** `@handle` without the `@`, cached as a chrome hint for the account popover's pre-paint. */
	handle: string;
	/**
	 * Whether the session is acting as this entity. Derive it from `isActingEntity` on a list, or from
	 * the single-entity `WorkspaceDetail.isActing` in a console — never from a raw per-row flag.
	 */
	acting: boolean;
	/** Where to land after switching in. Defaults to this entity's console. */
	destination?: string;
}

/** One acting switch, ready to draw. */
export interface ActingSwitch {
	copy: ContextSwitchCopy;
	/** The accessible name now: the action, or the destination while the switch is in flight. */
	name: string;
	busy: boolean;
	/** Why the last switch did not complete, or `null`. */
	error: string | null;
	press: () => void;
}

/**
 * useActingSwitch — the acting switch's behaviour, shared by the labelled button
 * (`ContextSwitchControl`) and the console lane's footer circle, so both say and do the same thing.
 * The sequence itself (switch → re-mint the token → hard navigation) is {@link useContextSwitch}'s.
 */
export function useActingSwitch(target: ActingSwitchTarget): ActingSwitch {
	const { switching, error, switchTo, exitToPersonal } = useContextSwitch();
	const copy = contextSwitchCopy(target.kind, target.name, target.acting);
	const busy = switching.value;
	return {
		copy,
		name: busy ? copy.busyLabel : copy.ariaLabel,
		busy,
		error: error.value,
		press: () => {
			// Leaving names no destination: the viewer is still a member and only their attribution
			// changed, so moving them to another page would be a non-sequitur.
			if (copy.action === "exit") {
				void exitToPersonal();
				return;
			}
			void switchTo(target.kind, target.id, {
				destination: target.destination ?? workspaceHref(target.kind, target.handle),
				handle: target.handle,
			});
		},
	};
}
