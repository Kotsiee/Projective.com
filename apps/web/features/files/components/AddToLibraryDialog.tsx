import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { Button } from "@projective/ui/fields";
import { Dialog } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import { sourceLabel } from "@projective/types/files";
import type { AssetItem } from "../types/file-types.ts";
import type { MoveTarget } from "../core/folder-inspector.ts";

/**
 * AddToLibraryDialog — where a connected drive's file goes in the library (Decision #568 (b)). The list
 * is the library's root, then every folder in tree order, the same list Move draws; focus starts on the
 * root, and one press adds the file there. The host opens it only when the library has a folder, so a
 * library with none adds straight to its root.
 *
 * Dumb: the host resolves the targets (`core/folder-inspector.ts` `addTargetsOf`) and runs the write.
 */

// #region Props
export interface AddToLibraryDialogProps {
	/** Whether the dialog is up. A Signal, as `Dialog` requires. */
	open: Signal<boolean>;
	/** The drive file being added; `null` draws an empty list. */
	asset: AssetItem | null;
	/** The library's root first, then its folders. */
	targets: readonly MoveTarget[];
	busy: boolean;
	onChoose: (target: MoveTarget) => void;
}
// #endregion

export function AddToLibraryDialog(props: AddToLibraryDialogProps): JSX.Element {
	const listRef = useRef<HTMLDivElement>(null);
	const { asset, targets, busy } = props;
	const provider = asset ? sourceLabel(asset.source) : "its drive";

	return (
		<Dialog
			visible={props.open}
			header="Add to Library"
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
				{`Choose a folder for ${
					asset?.name ?? "this file"
				}. It stays in ${provider}: nothing is copied, and your storage doesn't change.`}
			</p>
			<div ref={listRef} class="fh-addto__list" role="group" aria-label="Folders">
				{targets.map((target) => (
					<button
						key={target.folderId ?? "root"}
						type="button"
						class="fh-addto__row"
						style={styleVars({ "--fh-addto-depth": String(target.depth) })}
						disabled={busy}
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
