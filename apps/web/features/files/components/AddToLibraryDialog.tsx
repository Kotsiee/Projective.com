import type { JSX } from "preact";
import type { Signal } from "@preact/signals";
import { sourceLabel } from "@projective/types/files";
import type { AssetItem } from "../types/file-types.ts";
import type { MoveTarget } from "../core/folder-inspector.ts";
import { FolderChooserDialog } from "./FolderChooserDialog.tsx";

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
	const { asset } = props;
	const provider = asset ? sourceLabel(asset.source) : "its drive";

	return (
		<FolderChooserDialog
			open={props.open}
			header="Add to Library"
			lede={`Choose a folder for ${
				asset?.name ?? "this file"
			}. It stays in ${provider}: nothing is copied, and your storage doesn't change.`}
			targets={props.targets}
			busy={props.busy}
			onChoose={props.onChoose}
		/>
	);
}
