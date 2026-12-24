import type { ComponentChildren, JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/hint-sheet.css";
import { Drawer } from "./Drawer.tsx";

// #region Props
/** Props for {@link HintSheet}. */
export interface HintSheetProps {
	/** Open state, owned by the hint that opens it. */
	open: Signal<boolean>;
	/** What the words are about; `null` when they stand alone, and are then the sheet's own name. */
	title: string | null;
	/** The hint: a sentence, or prose with a link in it. */
	children: ComponentChildren;
}
// #endregion

/**
 * HintSheet — a hint on a phone (DESIGN_SYSTEM.md §B.10.3): the shell's small bottom sheet holding one
 * explanation. {@link Tooltip} and {@link HintPopover} mount it the first time it is asked for, so a page
 * of labels nobody holds costs nothing; it is not used by itself.
 *
 * It is a dialog like every other sheet, so Escape, the scrim and Close all dismiss it and focus goes back
 * to the control it explains. Focus starts on the words, so a screen reader reads them out; where the words
 * are the title, they are the dialog's name and are read as it opens.
 */
export function HintSheet({ open, title, children }: HintSheetProps): JSX.Element {
	// Closed on its first render, whatever `open` says: a drawer mounted open has nowhere to slide in from.
	const shown = useSignal(false);
	const words = useRef<HTMLDivElement>(null);
	useEffect(() => {
		shown.value = open.value;
	}, [open.value]);

	return (
		<Drawer
			visible={shown}
			onVisibleChange={(next) => (open.value = next)}
			position="bottom"
			size="auto"
			sheet
			class="ui-hint-sheet"
			header={title ?? <span class="ui-hint-sheet__line">{children}</span>}
			initialFocusRef={title === null ? undefined : words}
		>
			{title === null
				? null
				: <div ref={words} class="ui-hint-sheet__words" tabIndex={-1}>{children}</div>}
		</Drawer>
	);
}
