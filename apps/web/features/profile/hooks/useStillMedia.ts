import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { deviceHints, isLowSpecDevice } from "../core/work-motion.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/**
 * Whether Selected work's media must rest (Decision #688): the viewer asked for no motion through
 * either channel, or the device reports itself as low-spec (`work-motion.ts`). `true` on the server
 * and until hydration has read the device, so the first paint never starts anything moving that the
 * client would have to stop.
 */
export function useStillMedia(): boolean {
	const reduced = useReducedMotion();
	const lowSpec = useSignal<boolean | null>(null);
	useEffect(() => {
		lowSpec.value = isLowSpecDevice(deviceHints());
	}, []);
	return lowSpec.value === null || lowSpec.value || reduced;
}
