import type { ComponentChildren, JSX } from "preact";
import { ProgressiveImage } from "@projective/ui/display/image";
import { Tooltip } from "@projective/ui/feedback";
import {
	assetMediaSrc,
	assetMediaSrcset,
	assetPlaceholder,
} from "@features/files/core/asset-media.ts";
import { fileDateLabel } from "../core/file-model.ts";
import { type AssetItem, sourceLabel } from "../types/projects-types.ts";
import { FileKindIcon, PlayIcon } from "./file-glyphs.tsx";
import { FileTypeIcon } from "./FileTypeIcon.tsx";
import { UserAvatar } from "@web/components/UserAvatar.tsx";

/**
 * FileCard — one grid cell. A forced rounded-SQUARE thumbnail frame (1:1, never the media's native
 * ratio) with the image/video preview fitted inside it, uncropped, or a centered type tile, with the filename, a
 * small sender avatar + name beneath, and the date/time revealed ONLY on hover (its space is always
 * reserved so the reveal can never clip or overlap adjacent cards). Transparent border + background at
 * rest; hover paints a subtle surface highlight (full border allowed — the card is interactive, §B.4).
 *
 * Takes the widened {@link AssetItem}, so the same cell serves a channel attachment (which has a
 * sender) and a `/files` hub or drive-mounted asset (which does not). When `sender` is null the
 * byline falls back to the storage SOURCE — the row is never dropped, because `.fx-card__meta` is
 * exactly 62px and the shared grid's `rowHeight` formula is written against that constant. A grid is a
 * dense surface (§B.14 1): while the screen is shared its picture swaps to a ground and never loads.
 */
export interface FileCardProps {
	file: AssetItem;
	onOpen: (file: AssetItem) => void;
	/** Fills the thumbnail frame instead of the picture or tile (the `/files` hub's lazy previews). */
	preview?: ComponentChildren;
}

const CARD_SIZES = "auto, 18rem";

export function FileCard({ file, onOpen, preview }: FileCardProps): JSX.Element {
	const thumbSrc = !preview && (file.kind === "image" || file.kind === "video")
		? assetMediaSrc(file, "sm")
		: null;
	const thumbSrcset = thumbSrc ? assetMediaSrcset(file) : null;

	return (
		<button
			type="button"
			class="fx-card"
			onClick={() => onOpen(file)}
			aria-label={`${file.name} — ${file.sizeLabel}, from ${
				file.sender?.name ?? sourceLabel(file.source)
			}`}
		>
			<span class="fx-card__thumb" data-kind={file.kind}>
				{preview ?? (thumbSrc
					? (
						<>
							<ProgressiveImage
								imgClass="fx-card__img"
								src={thumbSrc}
								srcset={thumbSrcset ?? undefined}
								sizes={CARD_SIZES}
								fit="contain"
								placeholder={assetPlaceholder(file)}
								loading="lazy"
								draggable={false}
								obscure="ground"
								fallback={<FileTypeIcon file={file} />}
							/>
							<FileTypeIcon file={file} size={22} class="fx-card__family" />
						</>
					)
					: (
						<span class="fx-card__glyph">
							<FileTypeIcon file={file} />
						</span>
					))}
				{file.kind === "video"
					? (
						<span class="fx-card__play" aria-hidden="true">
							<PlayIcon size={20} />
						</span>
					)
					: null}
				{file.durationLabel
					? <span class="fx-card__badge">{file.durationLabel}</span>
					: <span class="fx-card__badge fx-card__badge--ext">{file.ext.toUpperCase()}</span>}
			</span>

			<span class="fx-card__meta">
				<Tooltip content={file.name} whenTruncated>
					<span class="fx-card__name">{file.name}</span>
				</Tooltip>
				<span class="fx-card__by">
					{file.sender
						? (
							<>
								<UserAvatar
									image={file.sender.avatar ?? undefined}
									label={file.sender.name}
									size={16}
									alt=""
								/>
								<span class="fx-card__sender">{file.sender.name}</span>
							</>
						)
						: (
							<>
								<span class="fx-card__srcmark" aria-hidden="true">
									<FileKindIcon kind={file.kind} size={12} />
								</span>
								<span class="fx-card__sender">{sourceLabel(file.source)}</span>
							</>
						)}
				</span>
				<span class="fx-card__date">{fileDateLabel(file)}</span>
			</span>
		</button>
	);
}
