import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { pageAllowsEngines } from "@features/inspector/core/page-engines.ts";
import { Button, InlineEdit, SelectButton } from "@projective/ui/fields";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { MetaLine } from "@projective/ui/display";
import { Obscure } from "@projective/ui/utils";
import "../styles/files-hub.css";
import {
	type AssetItem,
	type AssetVisibility,
	CATEGORY_META,
	inspectable,
	sanitisedNoteOf,
	sourceLabel,
	visibilityChoices,
	visibilityLabel,
} from "../types/file-types.ts";
import { profileHref } from "@web/features/projects/core/routing.ts";
import { FileTypeIcon } from "@web/features/projects/components/FileTypeIcon.tsx";
import { assetMediaSrc } from "../core/asset-media.ts";
import { removalMessage } from "../core/removal-copy.ts";
import { thumbPlan } from "../core/thumbs/thumb-plan.ts";
import { usePictureFallback } from "../hooks/use-picture-fallback.ts";
import { AssetThumb } from "./AssetThumb.tsx";
import { ScanMark, StatusMark, VisibilityMark } from "./file-hub-glyphs.tsx";
import { fileDateLabel } from "@web/features/projects/core/file-model.ts";

/**
 * InspectPanel — the right-hand detail pane, revealed only when an asset is selected.
 *
 * ## Why it is hidden by default
 *
 * The hub's body is for viewing and selecting (the region contract): a permanently-open pane would
 * spend a fifth of the workspace describing nothing, and an empty state that says "select a file to
 * see its details" teaches a person a rule the interface could simply follow. So it is absent until a
 * selection makes it about something, and it closes when the selection is cleared.
 *
 * ## Facts, then actions — in that order and never merged
 *
 * The panel lists what the asset IS before what can be done to it: one Meta line under the title
 * (type · size · uploader · date, Decision #723), then the facts that need a label (where · privacy ·
 * status · digest). The two everyday actions are icon-only ghost controls in the corners — Open in
 * inspector (`/inspect/[slug]`; a link or drive file opens at its own address) beside Close, Download
 * on the preview's top-left — and only the manage block below speaks in labelled buttons, because a
 * destructive action must never be a bare icon. The title renames in place (`InlineEdit`) for a stored
 * file the viewer manages, where the host allows it; elsewhere it is text. Every figure but the
 * date is the SERVER's — `sizeLabel` and the digest are pre-formatted on the row — so nothing here
 * divides bytes or re-derives a state the server already resolved. The date alone is written here,
 * because only the browser knows the viewer's clock.
 *
 * ## Two gates behave differently, on purpose
 *
 * **Capability → absence.** `canManage` is a server decision; when it is false the privacy control
 * and Delete are NOT RENDERED. A disabled control advertises a capability and then refuses it, which
 * is worse than never offering it — the `/wallet` rule (Decision #60), applied here.
 *
 * **A read-only LOCATION is a different fact from a read-only ASSET**, and the hub deliberately keeps
 * them apart: a mounted drive's file cannot be renamed here even though you own it, so when the asset
 * is not stored by the platform the panel says where its system of record is and offers the provider's
 * own link rather than a control that would half-work.
 *
 * Delete is a two-step in place rather than a modal: nothing is hard-deleted (root CLAUDE.md §5), the
 * pane is already the focused context, and pushing an overlay in front of a panel that is itself a
 * detail view adds a layer without adding a decision.
 *
 * Dumb: no data access, no fetching. Every action is the host's callback.
 */

// #region Props
export interface InspectPanelProps {
	/** The asset being described. `null` renders nothing — the host collapses the pane. */
	asset: AssetItem | null;
	/** Dismiss the pane (clears `inspectId`). */
	onClose: () => void;
	/** Download the asset (the host runs the guard + ledger write). */
	onDownload: (asset: AssetItem) => void;
	/** Open the raw asset in a new tab. */
	onOpenRaw: (asset: AssetItem) => void;
	/** Open the full, interactive preview. A host without one shows no button. */
	onPreview?: (asset: AssetItem) => void;
	/** Change the privacy scope. Only reachable when `asset.canManage`. */
	onSetVisibility: (asset: AssetItem, visibility: AssetVisibility) => void;
	/** Soft-delete the asset. Only reachable when `asset.canManage`. */
	onDelete: (asset: AssetItem) => void;
	/**
	 * Take a connected drive's file out of the library (Decision #568 (c)). Only reachable when
	 * `asset.canUnmount`; a host that offers no removal (a picker) omits it.
	 */
	onUnmount?: (asset: AssetItem) => void;
	/** Report the file (T&S R2): passed only when the viewer may (`canReportFile`). */
	onReport?: (asset: AssetItem) => void;
	/**
	 * Rename the file in place. The host withholds it where the place is read-only (a mount, an
	 * archived drive); the title stays text for a file the viewer does not manage or the platform does
	 * not store.
	 */
	onRename?: (asset: AssetItem, name: string) => void;
	/** A mutation is in flight — the controls stay visible and report it rather than vanishing. */
	busy?: boolean;
	/**
	 * The message the file was sent in, when the host found one (Decision #400): `label` names the
	 * room ("#general") or the DM, `href` opens the message.
	 */
	provenance?: { label: string; href: string } | null;
}
// #endregion

// #region Vocabulary
/** The privacy scopes the file may move between, phrased from the reader's point of view. */
function visibilityOptions(current: AssetVisibility): { value: AssetVisibility; label: string }[] {
	return visibilityChoices(current, "asset").map((value) => ({
		value,
		label: visibilityLabel(value),
	}));
}

/** The stored-bytes lifecycle, in words. Only shown when it is not the unremarkable `uploaded`. */
function statusLabel(status: AssetItem["status"]): string {
	switch (status) {
		case "pending_upload":
			return "Still uploading";
		case "scanning":
			return "Being checked";
		case "uploaded":
			return "Stored";
		case "quarantined":
			return "Quarantined";
		case "error":
			return "Upload failed";
	}
}

/**
 * A digest as a readable fragment.
 *
 * Truncated because the whole point of showing it is recognition, not transcription — and the full
 * value stays in the `title` for anyone who does need to compare it character by character.
 */
function shortHash(hash: string): string {
	return hash.length <= 20 ? hash : `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}
// #endregion

// #region Rows
interface FactProps {
	label: string;
	children: JSX.Element | string | null;
	/** A leading glyph for a fact whose state is iconographic (privacy, source, status). */
	mark?: JSX.Element | null;
}

/** One label/value pair. A `<dl>` row, so the pairing is structural rather than only visual. */
function Fact({ label, children, mark }: FactProps): JSX.Element | null {
	if (children === null) return null;
	return (
		<div class="fh-inspect__fact">
			<dt class="fh-inspect__factlabel">{label}</dt>
			<dd class="fh-inspect__factvalue">
				{mark ? <span class="fh-inspect__factmark" aria-hidden="true">{mark}</span> : null}
				<span class="fh-inspect__facttext">{children}</span>
			</dd>
		</div>
	);
}
// #endregion

/** The panel's picture: the card's preview, larger, or a link's share image. */
function PanelPreview({ asset }: { asset: AssetItem }): JSX.Element {
	const linkImage = asset.link?.imageUrl ?? null;
	const picture = usePictureFallback(
		linkImage ?? (asset.kind === "image" ? assetMediaSrc(asset, "md") : null) ??
			(asset.kind === "video" ? asset.thumbnailUrl : null),
	);
	if (picture.src) {
		return (
			<img
				ref={picture.ref}
				class="fh-inspect__thumb"
				src={picture.src}
				alt=""
				loading="lazy"
				draggable={false}
				onError={picture.onError}
			/>
		);
	}
	const plan = thumbPlan(asset, pageAllowsEngines());
	if (plan.kind !== "none") return <AssetThumb key={asset.id} asset={asset} plan={plan} />;
	return <FileTypeIcon file={asset} />;
}

export function InspectPanel(props: InspectPanelProps): JSX.Element | null {
	const { asset, onClose, onDownload, onOpenRaw, onPreview, onSetVisibility, onDelete } = props;
	const { busy = false, provenance = null } = props;

	// Local to the panel and reset by its own actions: a pending confirmation is a state of this pane,
	// not of the library, so it has no business in `files-state`.
	const confirmingDelete = useSignal(false);

	if (!asset) return null;

	const meta = CATEGORY_META[asset.category];
	const stored = asset.source === "supabase";
	const isLink = asset.source === "link";
	const fileType = asset.ext ? `${meta.label} · ${asset.ext.toUpperCase()}` : meta.label;
	const typeLabel = isLink ? "Web link" : fileType;
	const where = asset.folderPath.length > 0 ? asset.folderPath.join(" / ") : "Library root";
	const sanitised = sanitisedNoteOf(asset.metadata);
	// A stored file opens on its own inspector page (`/inspect/[slug]`); anything else at its address.
	const openLabel = inspectable(asset) && asset.slug ? "Open in inspector" : "Open in new tab";
	const renamable = Boolean(props.onRename) && asset.canManage && stored;

	return (
		<aside class="fh-inspect" aria-label={`Details for ${asset.name}`}>
			<header class="fh-inspect__head">
				<InlineEdit
					key={asset.id}
					value={asset.name}
					editable={renamable}
					displayAs="h2"
					maxLength={200}
					label="Rename file"
					class="fh-inspect__title"
					onCommit={(name) => props.onRename?.(asset, name)}
				/>
				<Tooltip content={openLabel}>
					<Button
						iconOnly
						rounded
						size="sm"
						variant="text"
						severity="secondary"
						class="fh-inspect__iconbtn ui-hit"
						icon={<Icon name="external-link" size="sm" />}
						aria-label={openLabel}
						onClick={() => onOpenRaw(asset)}
					/>
				</Tooltip>
				{props.onReport && (
					<Tooltip content="Report file">
						<Button
							iconOnly
							rounded
							size="sm"
							variant="text"
							severity="secondary"
							class="fh-inspect__iconbtn ui-hit"
							icon={<Icon name="flag" size="sm" />}
							aria-label="Report file"
							onClick={() => props.onReport?.(asset)}
						/>
					</Tooltip>
				)}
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
				class="fh-inspect__meta"
				items={[
					typeLabel,
					{ text: isLink ? "Link" : asset.sizeLabel, tabular: true },
					asset.sender
						? {
							text: asset.sender.name,
							node: asset.sender.handle
								? (
									<a
										class="fh-inspect__personlink ui-hit-line"
										href={profileHref(asset.sender.handle)}
									>
										{asset.sender.name}
									</a>
								)
								: undefined,
						}
						: sourceLabel(asset.source),
					{ text: fileDateLabel(asset), tabular: true },
				]}
			/>

			<div class="fh-inspect__preview" data-kind={asset.kind}>
				<Tooltip content="Download">
					<Button
						iconOnly
						rounded
						size="sm"
						variant="text"
						severity="secondary"
						class="fh-inspect__iconbtn fh-inspect__download ui-hit"
						icon={<Icon name="download" size="sm" />}
						aria-label={`Download ${asset.name}`}
						disabled={busy}
						onClick={() => onDownload(asset)}
					/>
				</Tooltip>
				{onPreview
					? (
						<Tooltip content="Open preview">
							<Button
								iconOnly
								rounded
								size="sm"
								variant="text"
								severity="secondary"
								class="fh-inspect__iconbtn fh-inspect__open ui-hit"
								icon={<Icon name="eye" size="sm" />}
								aria-label={`Open preview of ${asset.name}`}
								onClick={() => onPreview(asset)}
							/>
						</Tooltip>
					)
					: null}
				{/* Tier C (§B.14): the picture blurs while screen sharing; the frame clips its bleed. */}
				<Obscure tier="blur">
					<PanelPreview asset={asset} />
				</Obscure>
			</div>

			<dl class="fh-inspect__facts">
				<Fact label="Where">{where}</Fact>

				{provenance
					? (
						<Fact label="Shared in" mark={<Icon name="message" size="2xs" />}>
							<a class="fh-inspect__personlink ui-hit-line" href={provenance.href}>
								{provenance.label}
							</a>
						</Fact>
					)
					: null}

				<Fact
					label="Privacy"
					mark={<VisibilityMark visibility={asset.visibility} />}
				>
					{visibilityLabel(asset.visibility)}
				</Fact>

				{asset.status !== "uploaded"
					? (
						<Fact label="Status" mark={<StatusMark status={asset.status} />}>
							{statusLabel(asset.status)}
						</Fact>
					)
					: null}

				{isLink && asset.link
					? (
						<Fact label="Link safety" mark={<ScanMark status={asset.link.scanStatus} />}>
							{asset.link.domain}
						</Fact>
					)
					: null}

				{asset.downloadCount > 0
					? (
						<Fact label="Downloads">
							{`${asset.downloadCount} ${asset.downloadCount === 1 ? "copy" : "copies"} taken`}
						</Fact>
					)
					: null}

				{asset.contentHash
					? (
						<Fact label="Content hash">
							<Tooltip content={asset.contentHash}>
								<code class="fh-inspect__hash">
									{shortHash(asset.contentHash)}
									{asset.hashSampled ? <span class="fh-inspect__hashnote">sampled</span> : null}
								</code>
							</Tooltip>
						</Fact>
					)
					: null}
			</dl>

			{sanitised ? <p class="fh-inspect__note">{sanitised}</p> : null}

			{!stored
				? (
					<p class="fh-inspect__note">
						{isLink
							? "This is a stored link. The page itself lives on its own site."
							: `This file lives in ${
								sourceLabel(asset.source)
							} — it is browsable here, and changed there.`}
					</p>
				)
				: null}

			{asset.canManage
				? (
					<div class="fh-inspect__manage">
						{
							/* The accessible name repeats the visible heading VERBATIM rather than paraphrasing
							   it: `BaseFieldProps` carries no `aria-labelledby`, and a name that does not contain
							   the visible label breaks "label in name" (WCAG 2.5.3) for voice control. */
						}
						<p class="fh-inspect__managetitle">Who can see this</p>
						<SelectButton
							size="sm"
							options={visibilityOptions(asset.visibility)}
							value={asset.visibility}
							disabled={busy}
							aria-label="Who can see this"
							onValueChange={(next) => onSetVisibility(asset, next as AssetVisibility)}
						/>

						{confirmingDelete.value
							? (
								<div class="fh-inspect__confirm" role="group" aria-label="Confirm delete">
									<p class="fh-inspect__confirmnote">
										Move this file to deleted? Anyone holding a share link loses access.
									</p>
									<div class="fh-inspect__confirmrow">
										<Button
											severity="danger"
											variant="text"
											size="sm"
											label="Delete"
											loading={busy}
											onClick={() => {
												confirmingDelete.value = false;
												onDelete(asset);
											}}
										/>
										<Button
											variant="text"
											size="sm"
											label="Keep"
											onClick={() => (confirmingDelete.value = false)}
										/>
									</div>
								</div>
							)
							: (
								<Button
									severity="danger"
									variant="text"
									size="sm"
									icon={<Icon name="trash" />}
									label="Delete"
									disabled={busy}
									onClick={() => (confirmingDelete.value = true)}
								/>
							)}
					</div>
				)
				: null}

			{props.onUnmount && asset.canUnmount
				? (
					<div class="fh-inspect__manage">
						{confirmingDelete.value
							? (
								<div class="fh-inspect__confirm" role="group" aria-label="Confirm remove">
									<p class="fh-inspect__confirmnote">
										{removalMessage({
											assetIds: [asset.id],
											folderIds: [],
											name: asset.name,
											unmountFrom: sourceLabel(asset.source),
										})}
									</p>
									<div class="fh-inspect__confirmrow">
										<Button
											severity="danger"
											variant="text"
											size="sm"
											label="Remove"
											loading={busy}
											onClick={() => {
												confirmingDelete.value = false;
												props.onUnmount?.(asset);
											}}
										/>
										<Button
											variant="text"
											size="sm"
											label="Keep"
											onClick={() => (confirmingDelete.value = false)}
										/>
									</div>
								</div>
							)
							: (
								<Button
									severity="danger"
									variant="text"
									size="sm"
									icon={<Icon name="trash" />}
									label="Remove from Library"
									disabled={busy}
									onClick={() => (confirmingDelete.value = true)}
								/>
							)}
					</div>
				)
				: null}
		</aside>
	);
}
