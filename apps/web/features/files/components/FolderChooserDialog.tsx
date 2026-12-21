import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { Button } from "@projective/ui/fields";
import { Dialog } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import type { MoveTarget } from "../core/folder-inspector.ts";

/**
 * FolderChooserDialog — one folder picked from a library, pressed once: where a moved row goes, and
 * where a connected drive's file is added. The list is in tree order, indented by depth, and focus
 * starts on it.
 *
 * Dumb: the host resolves the targets (`core/folder-inspector.ts`) and runs the write.
 */

// #region Props
export interface FolderChooserDialogProps {
	/** Whether the dialog is up. A Signal, as `Dialog` requires. */
	open: Signal<boolean>;
	header: string;
	/** What is being placed, and what pressing a folder does. */
	lede: string;
	targets: readonly MoveTarget[];
	/** Said in the list's place when there is nowhere to choose. */
	emptyNote?: string;
	busy: boolean;
	onChoose: (target: MoveTarget) => void;
}
// #endregion

export function FolderChooserDialog(props: FolderChooserDialogProps): JSX.Element {
	const listRef = useRef<HTMLDivElement>(null);
	const { targets } = props;

	return (
		<Dialog
			visible={props.open}
			header={props.header}
			width="var(--overlay-w-sm)"
			class="fh-addto"
			initialFocusRef={listRef}
			footer={
				<div class="fh-addto__actions">
					<Button
						label="Cancel"
						variant="text"
						severity="secondary"
						onClick={() => (props.open.value = false)}
					/>
				</div>
			}
		>
			<p class="fh-addto__lede">
				{targets.length === 0 && props.emptyNote ? props.emptyNote : props.lede}
			</p>
			<div ref={listRef} class="fh-addto__list" role="group" aria-label="Folders">
				{targets.map((target) => (
					<button
						key={target.folderId ?? "root"}
						type="button"
						class="fh-addto__row"
						style={styleVars({ "--fh-addto-depth": String(target.depth) })}
						disabled={props.busy}
						onClick={() => props.onChoose(target)}
					>
						<Icon name="folder" class="fh-addto__glyph" />
						<span class="fh-addto__name">{target.label}</span>
					</button>
				))}
			</div>
		</Dialog>
	);
}
