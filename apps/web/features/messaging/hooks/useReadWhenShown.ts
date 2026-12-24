import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";
import { whenSeen } from "../core/read-marks.ts";

/**
 * useReadWhenShown — the read mark of a chat drawn inside something else: the floating window, a
 * profile's Message sheet, a client's drawer (Decision #803). The twin of {@link useReadWhenSeen}, which
 * a whole-page chat uses.
 *
 * A page's thread is on screen once it paints. One in a drawer can load below the fold, so this waits
 * until `foot` (the edge the newest message sits on) is in view, and then for a visible tab. One mark
 * per `chat`; `ready` is false while there is nothing to have read, and then nothing is sent. The
 * observer is a browser API, which is why this is an effect and not a signal.
 */
export function useReadWhenShown(
	foot: RefObject<Element | null>,
	chat: string,
	ready: boolean,
	mark: () => void,
): void {
	useEffect(() => {
		const el = foot.current;
		if (!ready || !el || !("IntersectionObserver" in globalThis)) return;
		let cancel: (() => void) | undefined;
		const observer = new IntersectionObserver((entries) => {
			if (!entries.some((entry) => entry.isIntersecting)) return;
			observer.disconnect();
			cancel = whenSeen(document, mark);
		});
		observer.observe(el);
		return () => {
			observer.disconnect();
			cancel?.();
		};
	}, [chat, ready]);
}
