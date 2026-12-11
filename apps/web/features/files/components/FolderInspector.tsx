import type { JSX } from "preact";
import { Button } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { MetaLine, type MetaLineEntry } from "@projective/ui/display";
import "../styles/files-hub.css";
import type { AssetNodeKind } from "../types/file-types.ts";
import { FolderMark } from "./FolderMark.tsx";
import { NodeMark } from "./file-hub-glyphs.tsx";

/**
 * FolderInspector — the inspector's body when no single file is picked (Decision #723): the folder
 * the person stands in, or the one folder they picked. It names the place, says what it holds, says
 * who may do what in it, and offers the two quick actions that act on a place rather than a file.
 *
 * A console drive's mounts (Project files, a project, Shared with {entity}) wear their tree glyph
 * instead of a folder, so the panel and the tree name a place the same way.
 *
 * Dumb: every figure and sentence arrives resolved (`core/folder-inspector.ts`), and every action is
 * the host's callback. An action the place does not allow is not passed, so it does not render.
 */

// #region Props
export interface FolderInspectorProps {
	name: string;
	/** A library folder's mark (its colour), or a mount's tree glyph. */
	mark:
		| { kind: "folder"; color: string | null; folderId: string | null }
		| { kind: "mount"; nodeKind: AssetNodeKind };
	/** Count · size, in the Meta register. */
	meta: ReadonlyArray<MetaLineEntry | null | false>;
	/** Who may do what here; `null` when the page cannot say it truthfully. */
	access: string | null;
	/** Open the picked folder. Passed only for a picked folder, not for the place itself. */
	onOpen?: () => void;
	/** New folder, here. Passed only where the viewer may add one. */
	onNewFolder?: (event: MouseEvent) => void;
	/** Copy the place's address. Passed once the body can route one. */
	onCopyLink?: () => void;
	onClose: () => void;
}
// #endregion

export function FolderInspector(props: FolderInspectorProps): JSX.Element {
	const { name, mark, meta, access, onOpen, onNewFolder, onCopyLink, onClose } = props;
	const hasActions = Boolean(onOpen || onNewFolder || onCopyLink);
	return (
		<aside class="fh-inspect fh-inspect--place" aria-label={`Details for ${name}`}>
			<header class="fh-inspect__head">
				<h2 class="fh-inspect__title">{name}</h2>
				<Tooltip content="Close details">
					<button
						type="button"
						class="fh-inspect__close"
						onClick={onClose}
						aria-label="Close details"
					>
						<Icon name="close" size="sm" />
					</button>
				</Tooltip>
			</header>

			<div class="fh-inspect__place">
				{mark.kind === "folder"
					? (
						<FolderMark
							color={mark.color}
							folderId={mark.folderId}
							size={64}
							class="fh-inspect__placemark"
						/>
					)
					: <NodeMark nodeKind={mark.nodeKind} class="fh-inspect__placeglyph" />}
				<MetaLine items={meta} />
			</div>

			{access ? <p class="fh-inspect__access">{access}</p> : null}

			{hasActions
				? (
					<div class="fh-inspect__actions">
						{onOpen
							? (
								<Button
									variant="outlined"
									severity="neutral"
									size="sm"
									icon={<Icon name="arrow-right" />}
									label="Open folder"
									onClick={onOpen}
								/>
							)
							: null}
						{onNewFolder
							? (
								<Button
									variant="outlined"
									severity="neutral"
									size="sm"
									icon={<Icon name="folder" />}
									label="New folder"
									onClick={(event: MouseEvent) => onNewFolder(event)}
								/>
							)
							: null}
						{onCopyLink
							? (
								<Button
									variant="outlined"
									severity="neutral"
									size="sm"
									icon={<Icon name="link" />}
									label="Copy folder link"
									onClick={onCopyLink}
								/>
							)
							: null}
					</div>
				)
				: null}
		</aside>
	);
}
