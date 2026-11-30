import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import {
	type DevReliabilityHistory,
	type DevSeamState,
	readDevSeam,
	subscribeDevSeam,
} from "@web/utils/dev-seam.ts";

/**
 * The Dev Context Switcher's `reliabilityHistory` position for a profile island (PM-WP5b, Decision #609):
 * a team's Standing factors as the server read them, at the baseline, or measured. Seeded `auto` so
 * hydration matches the server; inert in production, where the seam is absent.
 */
export function useReliabilityHistoryOverride(): DevReliabilityHistory {
	const state = useSignal<DevReliabilityHistory>("auto");
	useEffect(() => {
		const apply = (seam: DevSeamState | null): void => {
			state.value = seam?.reliabilityHistory ?? "auto";
		};
		apply(readDevSeam());
		return subscribeDevSeam(apply);
	}, []);
	return state.value;
}
