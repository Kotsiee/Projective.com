import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Button } from "@projective/ui/fields";
import { Popover, Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { MetaLine } from "@projective/ui/display";
import { styleVars } from "@ui/core/style.ts";
import "../styles/files-hub.css";
import { countLabel, type MoveTarget } from "../core/folder-inspector.ts";

/**
 * BatchInspector — the inspector's body when several items are picked (Decision #723): how many,
 * what they weigh together, and the three actions a batch takes, Download, Move and Delete.
 *
 * Gated, never greyed: an action the viewer cannot take over any picked row is not rendered (the
 * `/wallet` rule, Decision #60). Move and Delete act on the rows the viewer may manage, the files they
 * uploaded; when that is fewer than were picked the panel says so, so nobody believes a file moved
 * that did not. Move and Delete are absent on a read-only place (an archived drive, a mount).
 *
 * Dumb: the host resolves the selection (`core/folder-inspector.ts`) and runs every action.
 */

// #region Props
export interface BatchInspectorProps {
	count: number;
	sizeLabel: string;
	/** Picked files with stored bytes; a link has none to hand over. */
	downloadCount: number;
	/** Picked rows the viewer may move or delete. */
	manageableCount: number;
	busy: boolean;
	onDownload?: () => void;
	/** Where the manageable rows may go; absent where nothing may move. */
	moveTargets?: readonly MoveTarget[];
	onMove?: (folderId: string | null) => void;
	onDelete?: () => void;
	/** Why nothing here may be moved or deleted (a read-only place's own sentence); drawn only then. */
	readOnlyNote?: string | null;
	onClose: () => void;
}
// #endregion

export function BatchInspector(props: BatchInspectorProps): JSX.Element {
	const { count, sizeLabel, downloadCount, manageableCount, busy, onClose } = props;
	const moveOpen = useSignal(false);
	const targets = props.moveTargets ?? [];
	const canMove = Boolean(props.onMove) && manageableCount > 0 && targets.length > 0;
	const canDelete = Boolean(props.onDelete) && manageableCount > 0;
	const partial = (canMove || canDelete) && manageableCount < count;
	const title = `${countLabel(count, "item", "items")} selected`;

	return (
		<aside class="fh-inspect fh-inspect--batch" aria-label={title}>
			<header class="fh-inspect__head">
				<h2 class="fh-inspect__title">{title}</h2>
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

			<MetaLine
				items={[
					{ text: countLabel(count, "item", "items"), tabular: true },
					{ text: sizeLabel, tabular: true },
				]}
			/>

			{partial
				? (
					<p class="fh-inspect__access">
						{`You can move or delete ${manageableCount} of these ${count}. Only a file's uploader can move or delete it.`}
					</p>
				)
				: !canMove && !canDelete && props.readOnlyNote
				? <p class="fh-inspect__access">{props.readOnlyNote}</p>
				: null}

			<div class="fh-inspect__actions">
				{props.onDownload && downloadCount > 0
					? (
						<Button
							variant="outlined"
							severity="neutral"
							size="sm"
							icon={<Icon name="download" />}
							label={downloadCount === count ? "Download" : `Download ${downloadCount}`}
							aria-label={`Download ${countLabel(downloadCount, "file", "files")}`}
							disabled={busy}
							onClick={props.onDownload}
						/>
					)
					: null}
				{canMove
					? (
						<Popover
							open={moveOpen}
							placement="bottom-start"
							label="Move to"
							trigger={(api) => (
								<Button
									triggerRef={api.ref}
									variant="outlined"
									severity="neutral"
									size="sm"
									icon={<Icon name="move" />}
									label="Move"
									aria-haspopup="dialog"
									aria-expanded={api.expanded}
									aria-controls={api.expanded ? api.panelId : undefined}
									disabled={busy}
									onClick={api.toggle}
								/>
							)}
						>
							<nav class="fh-inspect__moves" aria-label="Move to">
								{targets.map((target) => (
									<button
										key={target.folderId ?? "root"}
										type="button"
										class="fh-inspect__move"
										style={styleVars({ "--fh-move-depth": String(target.depth) })}
										onClick={() => {
											moveOpen.value = false;
											props.onMove?.(target.folderId);
										}}
									>
										<Icon name="folder" class="fh-inspect__moveglyph" />
										<span class="fh-inspect__movename">{target.label}</span>
									</button>
								))}
							</nav>
						</Popover>
					)
					: null}
				{canDelete
					? (
						<Button
							variant="text"
							severity="danger"
							size="sm"
							icon={<Icon name="trash" />}
							label={manageableCount === count ? "Delete" : `Delete ${manageableCount}`}
							disabled={busy}
							onClick={props.onDelete}
						/>
					)
					: null}
			</div>
		</aside>
	);
}
