import { type ReadonlySignal, useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { TABLET_QUERY } from "../core/shell-tier.ts";

/**
 * Whether the shell is in its tablet tier (`core/shell-tier.ts`), kept live as the window is resized, a
 * tablet is turned or a phone is unfolded.
 *
 * The first render in a browser already has the answer, so a component whose markup depends on it never
 * draws the desktop's for a frame. The server, which cannot know, answers `false`; whatever a tablet must
 * not paint from that answer is a stylesheet's or a pre-paint script's to correct.
 */
export function useTabletShell(): ReadonlySignal<boolean> {
	const tablet = useSignal(
		typeof matchMedia === "function" && matchMedia(TABLET_QUERY).matches,
	);
	useEffect(() => {
		const query = matchMedia(TABLET_QUERY);
		const read = () => (tablet.value = query.matches);
		read();
		query.addEventListener("change", read);
		return () => query.removeEventListener("change", read);
	}, []);
	return tablet;
}
