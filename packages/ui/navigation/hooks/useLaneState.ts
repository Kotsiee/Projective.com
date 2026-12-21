import type { RefObject } from "preact";
import { type ReadonlySignal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { LaneState } from "../core/lane-width.ts";

/**
 * The width state of the lane `ref` sits in, read off the splitter's `data-lane-state` and kept live.
 *
 * The splitter and a lane's content are separate hydration roots, so the attribute is the only thing
 * they share. **Layout must key off the attribute in CSS**, which is right in the server's first byte;
 * this signal starts at `open` and corrects itself after mount, so it is only for what a reader meets
 * later — which side a popover or tooltip opens on, a toggle's accessible name. Outside a lane (a
 * drawer that borrows its content) it stays `open`.
 */
export function useLaneState(ref: RefObject<Element | null>): ReadonlySignal<LaneState> {
	const state = useSignal<LaneState>("open");
	useEffect(() => {
		const lane = ref.current?.closest<HTMLElement>("[data-lane-state]");
		if (!lane) return;
		const read = () => (state.value = lane.dataset.laneState as LaneState);
		read();
		const observer = new MutationObserver(read);
		observer.observe(lane, { attributes: true, attributeFilter: ["data-lane-state"] });
		return () => observer.disconnect();
	}, []);
	return state;
}
