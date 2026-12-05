import type { JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { DndContext, DropIndicator, useSortable } from "@projective/ui/dnd";
import { Dialog } from "@projective/ui/feedback";
import {
	AutoComplete,
	Button,
	FormControl,
	InputText,
	Textarea,
	ToggleSwitch,
} from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { styleVars } from "@ui/core/style.ts";
import {
	PORTFOLIO_CATEGORIES,
	PORTFOLIO_LIMITS,
	SavePortfolioPieceSchema,
	type WorkPiece,
} from "@projective/types/profile";
import type { AssetItem } from "@projective/types/files";
import { MediaCropPicker } from "@web/features/files/components/media-crop/MediaCropPicker.tsx";
import AssetPicker from "@web/features/files/islands/AssetPicker.island.tsx";
import { errorsFromIssues } from "../../core/edit-model.ts";
import {
	categorySuggestions,
	type DraftItem,
	moveItem,
	newItemKey,
	pieceDirty,
	type PieceDraft,
	pieceDraftOf,
	pieceInput,
	roomFor,
	uploadError,
	uploading,
} from "../../core/owner-portfolio.ts";
import { sortDrop, uploadPortfolioFile } from "../../core/portfolio-upload.ts";
import { ProfileService } from "../../core/ProfileService.ts";

/**
 * PortfolioDialog — one portfolio piece, added or edited from the owner's Selected work (Decisions
 * #439, #688).
 *
 * **Media.** A piece is one to five items — pictures, videos and glTF 3D models, mixed — in a tray
 * the owner reorders by dragging an item's grip (or with the keyboard through the same grip), captions
 * one by one, and removes. Items come from the File Picker (a picture or a video, cropped or as
 * uploaded), from the library's 3D models, or as files dropped on the tray — or on Selected work
 * itself, which opens this dialog with them already uploading (`initialFiles`). The first item is the
 * tile unless the owner picks a still as the cover.
 *
 * **Facts.** A title, the client, a Category (a searchable list of disciplines that also takes the
 * owner's own words), what the piece is about, and whether visitors see it. A save answers with the
 * portfolio as now stored, which the grid redraws from.
 */
export interface PortfolioDialogProps {
	open: Signal<boolean>;
	handle: string;
	/** The owner's user id: a dropped file's library row is theirs. */
	ownerId: string;
	/** The piece being edited; `null` adds a new one. */
	piece: WorkPiece | null;
	/** Files dropped on Selected work: the editor opens with them uploading. */
	initialFiles?: readonly File[];
	onSaved: (pieces: WorkPiece[], added: boolean) => void;
}

const itemId = (i: number) => `pf-piece-item:${i}`;
const indexOf = (id: string | number) => Number(String(id).split(":")[1]);

export function PortfolioDialog(props: PortfolioDialogProps): JSX.Element {
	const { open, handle, piece, onSaved } = props;
	const initial = useRef<PieceDraft>(pieceDraftOf(piece)).current;
	const draft = useSignal<PieceDraft>(initial);
	const errors = useSignal<Record<string, string>>({});
	const message = useSignal("");
	const busy = useSignal(false);
	const coverOpen = useSignal(false);
	const mediaOpen = useSignal(false);
	const modelOpen = useSignal(false);
	const dropping = useSignal(false);
	const categories = useSignal<string[]>(PORTFOLIO_CATEGORIES.slice(0, 8));
	const dragIndex = useSignal<number | null>(null);
	const overIndex = useSignal<number | null>(null);
	const scope = useRef<HTMLDivElement>(null);
	const blobs = useRef<string[]>([]);
	const d = draft.value;
	const err = errors.value;
	const adding = piece === null;
	const room = roomFor(d);
	const pending = uploading(d);
	const dirty = pieceDirty(initial, d);
	const canSave = dirty && !pending && d.items.length > 0 && !busy.value;
	const set = (patch: Partial<PieceDraft>) => (draft.value = { ...draft.peek(), ...patch });
	const setItems = (items: DraftItem[]) => set({ items });
	const patchItem = (key: string, patch: Partial<DraftItem>) =>
		setItems(draft.peek().items.map((i) => (i.key === key ? { ...i, ...patch } : i)));
	const close = () => (open.value = false);

	useEffect(() => {
		if (props.initialFiles?.length) addFiles(props.initialFiles);
		return () => blobs.current.forEach((url) => URL.revokeObjectURL(url));
	}, []);

	function addFiles(files: readonly File[]): void {
		const { take, refused } = sortDrop(files, roomFor(draft.peek()));
		message.value = refused ?? "";
		if (!take.length) return;
		const added: DraftItem[] = take.map(({ file, kind }) => {
			const local = kind === "model" ? null : URL.createObjectURL(file);
			if (local) blobs.current.push(local);
			return {
				key: newItemKey(),
				kind,
				preview: kind === "image" ? local : null,
				videoSrc: kind === "video" ? local ?? undefined : undefined,
				label: file.name,
				caption: "",
				upload: { progress: 0 },
			};
		});
		setItems([...draft.peek().items, ...added]);
		take.forEach(({ file, kind }, i) => {
			const key = added[i].key;
			void uploadPortfolioFile(file, kind, props.ownerId, (progress) => {
				const item = draft.peek().items.find((x) => x.key === key);
				if (item?.upload && !item.upload.error) patchItem(key, { upload: { progress } });
			}).then((res) => {
				if (!draft.peek().items.some((x) => x.key === key)) return;
				if (res.ok) {
					patchItem(key, {
						source: { sourceAssetId: res.assetId },
						upload: undefined,
						...(res.preview && kind !== "image" ? { preview: res.preview } : {}),
					});
				} else {
					patchItem(key, { upload: { progress: 0, error: res.message } });
				}
			});
		});
	}

	function addModel(assets: AssetItem[]): void {
		const asset = assets[0];
		modelOpen.value = false;
		if (!asset) return;
		if (!/\.(glb|gltf)$/i.test(asset.name)) {
			message.value = "Choose a glTF model (.glb or .gltf).";
			return;
		}
		if (roomFor(draft.peek()) < 1) return;
		setItems([
			...draft.peek().items,
			{
				key: newItemKey(),
				kind: "model",
				source: { sourceAssetId: asset.assetId ?? asset.id },
				preview: null,
				label: asset.name,
				caption: "",
			},
		]);
	}

	async function save(): Promise<void> {
		if (!canSave) return;
		const parsed = SavePortfolioPieceSchema.safeParse(
			pieceInput(draft.peek(), piece?.id ?? null, piece ? initial : null),
		);
		if (!parsed.success) {
			errors.value = errorsFromIssues(parsed.error.issues);
			message.value = Object.values(errors.value)[0] ?? "Some details need fixing.";
			return;
		}
		busy.value = true;
		message.value = adding ? "Publishing your piece…" : "";
		const res = await ProfileService.savePortfolioPiece(handle, parsed.data);
		busy.value = false;
		if (!res.ok || !res.data) {
			errors.value = res.errors ?? {};
			message.value = res.message ?? "This piece couldn't be saved.";
			return;
		}
		close();
		onSaved(res.data.pieces, adding);
	}

	const from = dragIndex.value;
	const over = overIndex.value;
	const seamBefore = from !== null && over !== null && from > over ? over : null;
	const seamAfter = from !== null && over !== null && from < over ? over : null;
	const stopped = uploadError(d);
	const tileItem = d.items[0];

	return (
		<>
			<Dialog
				visible={open}
				header={adding ? "Add work" : "Edit this piece"}
				width="min(52rem, calc(100vw - var(--space-6)))"
				class="pf-piece-dialog"
				initialFocusRef={scope}
				footer={
					<div class="pf-modal__actions">
						<p class="pf-inline__status" role="status" aria-live="polite">
							{message.value || (pending ? "Uploading…" : stopped ?? "")}
						</p>
						<Button variant="text" class="pf-edit__ghost" onClick={close}>Cancel</Button>
						<Button
							class="pf-edit__save"
							aria-busy={busy.value ? "true" : undefined}
							disabled={!canSave}
							onClick={() => void save()}
						>
							{busy.value ? "Saving…" : adding ? "Add to portfolio" : "Save changes"}
						</Button>
					</div>
				}
			>
				<div
					ref={scope}
					tabIndex={-1}
					class="pf-piece-dialog__body"
					onKeyDown={(e) => {
						if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
							e.preventDefault();
							void save();
						}
					}}
				>
					<section class="pf-piece__media" aria-labelledby="pf-piece-media">
						<div class="pf-piece__mediahead">
							<p class="pf-edit__fieldname" id="pf-piece-media">Media</p>
							<p class="pf-edit__hint">
								Up to {PORTFOLIO_LIMITS.items}{" "}
								pictures, videos or 3D models (.glb). Drag to reorder.
							</p>
						</div>
						<div
							class="pf-piece__tray"
							data-dropping={dropping.value || undefined}
							onDragOver={(e) => {
								if (!e.dataTransfer?.types.includes("Files") || room < 1) return;
								e.preventDefault();
								dropping.value = true;
							}}
							onDragLeave={(e) => {
								if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
									dropping.value = false;
								}
							}}
							onDrop={(e) => {
								dropping.value = false;
								const files = [...(e.dataTransfer?.files ?? [])];
								if (!files.length) return;
								e.preventDefault();
								addFiles(files);
							}}
						>
							<DndContext
								onDragStart={(e) => (dragIndex.value = indexOf(e.active.id))}
								onDragOver={(e) => (overIndex.value = e.over === null ? null : indexOf(e.over))}
								onDragEnd={(e) => {
									const start = dragIndex.value;
									const target = e.over === null ? null : indexOf(e.over);
									dragIndex.value = null;
									overIndex.value = null;
									if (e.canceled || start === null || target === null) return;
									setItems(moveItem(draft.peek().items, start, target));
								}}
							>
								<ol class="pf-piece__items" aria-label="Items in this piece">
									{d.items.map((item, i) => (
										<li key={item.key} class="pf-piece__slot">
											<DropIndicator orientation="horizontal" active={seamBefore === i} />
											<TrayItem
												item={item}
												index={i}
												count={d.items.length}
												isTile={i === 0 && !d.coverPreview}
												onCaption={(caption) => patchItem(item.key, { caption })}
												onRemove={() =>
													setItems(draft.peek().items.filter((x) => x.key !== item.key))}
											/>
											<DropIndicator orientation="horizontal" active={seamAfter === i} />
										</li>
									))}
									{room > 0 && (
										<li class="pf-piece__slot pf-piece__slot--add">
											<div class="pf-piece__add">
												<Icon name="upload" size="md" aria-hidden />
												<span class="pf-piece__addtext">
													{d.items.length ? "Add more, or drop files here" : "Drop files here, or"}
												</span>
												<div class="pf-piece__addactions">
													<Button
														size="sm"
														variant="outlined"
														severity="neutral"
														aria-haspopup="dialog"
														icon={<Icon name="image" size="sm" />}
														onClick={() => (mediaOpen.value = true)}
													>
														Picture or video
													</Button>
													<Button
														size="sm"
														variant="outlined"
														severity="neutral"
														aria-haspopup="dialog"
														icon={<Icon name="cube-3d" size="sm" />}
														onClick={() => (modelOpen.value = true)}
													>
														3D model
													</Button>
												</div>
											</div>
										</li>
									)}
								</ol>
							</DndContext>
						</div>
						{err.media && <p class="pf-edit__error" role="alert">{err.media}</p>}
					</section>

					<div class="pf-piece__cover">
						<div class="pf-piece__coverframe" data-empty={d.coverPreview ? undefined : "true"}>
							{d.coverPreview
								? <img class="pf-piece__coverimg" src={d.coverPreview} alt="" />
								: tileItem?.preview
								? <img class="pf-piece__coverimg" src={tileItem.preview} alt="" />
								: (
									<Icon
										name={tileItem?.kind === "model" ? "cube-3d" : "image"}
										size="md"
										aria-hidden
									/>
								)}
						</div>
						<div class="pf-piece__covertext">
							<p class="pf-edit__fieldname">Tile cover</p>
							<p class="pf-edit__hint">
								{d.coverPreview
									? "This still shows on the tile."
									: "The first item shows on the tile. Choose a still to show instead."}
							</p>
							<div class="pf-piece__coveractions">
								<Button
									size="sm"
									severity="neutral"
									variant="outlined"
									aria-haspopup="dialog"
									icon={<Icon name="image" size="sm" />}
									onClick={() => (coverOpen.value = true)}
								>
									{d.coverPreview ? "Replace still" : "Choose a still"}
								</Button>
								{d.coverPreview && (
									<Button
										size="sm"
										variant="text"
										class="pf-edit__ghost"
										onClick={() =>
											set({
												cover: initial.coverPreview ? { mode: "clear" } : { mode: "keep" },
												coverPreview: null,
											})}
									>
										Use the first item
									</Button>
								)}
							</div>
							{err.cover && <p class="pf-edit__error" role="alert">{err.cover}</p>}
						</div>
					</div>

					<FormControl
						label="Title"
						required
						error={err.title}
						status={err.title ? "invalid" : "default"}
					>
						{({ id, describedBy, status, required }) => (
							<InputText
								id={id}
								aria-describedby={describedBy}
								status={status}
								required={required}
								value={d.title}
								maxLength={PORTFOLIO_LIMITS.title}
								fluid
								onValueChange={(v) => set({ title: v })}
							/>
						)}
					</FormControl>
					<div class="pf-edit__grid">
						<FormControl
							label="Client"
							error={err.client}
							status={err.client ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<InputText
									id={id}
									aria-describedby={describedBy}
									status={status}
									value={d.client}
									maxLength={PORTFOLIO_LIMITS.client}
									placeholder="Leave empty if undisclosed"
									fluid
									onValueChange={(v) => set({ client: v })}
								/>
							)}
						</FormControl>
						<FormControl
							label="Category"
							error={err.category}
							status={err.category ? "invalid" : "default"}
						>
							{({ id, describedBy, status }) => (
								<AutoComplete
									id={id}
									aria-describedby={describedBy}
									status={status}
									value={d.category}
									freeText
									dropdown
									openOnFocus
									minLength={0}
									delay={0}
									emptyMessage={null}
									suggestions={categories.value}
									placeholder="Product Design, or your own"
									fluid
									onComplete={(
										q,
									) => (categories.value = categorySuggestions(q, PORTFOLIO_CATEGORIES))}
									onValueChange={(v) =>
										set({
											category: (typeof v === "string" ? v : "").slice(
												0,
												PORTFOLIO_LIMITS.category,
											),
										})}
								/>
							)}
						</FormControl>
					</div>
					<FormControl
						label="About this piece"
						note={`${d.description.length} / ${PORTFOLIO_LIMITS.description}`}
						error={err.description}
						status={err.description ? "invalid" : "default"}
					>
						{({ id, describedBy, status }) => (
							<Textarea
								id={id}
								class="pf-prosefield"
								aria-describedby={describedBy}
								status={status}
								value={d.description}
								maxLength={PORTFOLIO_LIMITS.description}
								rows={3}
								autoResize
								maxRows={10}
								fluid
								onValueChange={(v) => set({ description: v })}
							/>
						)}
					</FormControl>
					<ToggleSwitch
						value={d.isPublic}
						label="Show this piece to visitors"
						onValueChange={(on) => set({ isPublic: on })}
					/>
				</div>
			</Dialog>
			<MediaCropPicker
				open={coverOpen}
				requesterId="profile-portfolio-cover"
				target="showcase"
				title="Choose a cover still"
				saveLabel="Use this still"
				onSave={(choices) => {
					const choice = choices[0];
					if (!choice) return Promise.resolve("Choose a picture first.");
					set({
						cover: {
							mode: "set",
							value: { sourceAssetId: choice.sourceAssetId, crop: choice.crop },
						},
						coverPreview: choice.previewUrl,
					});
					return Promise.resolve(null);
				}}
			/>
			<MediaCropPicker
				open={mediaOpen}
				requesterId="profile-portfolio-items"
				target="showcase"
				positions={Array.from({ length: Math.max(1, room) }, (_, i) => i + 2)}
				title="Add to this piece"
				saveLabel="Add to piece"
				onSave={(choices) => {
					const space = roomFor(draft.peek());
					if (!choices.length) return Promise.resolve("Choose a picture or a video first.");
					const added: DraftItem[] = choices.slice(0, space).map((choice) => {
						const still = choice.crop !== undefined;
						return {
							key: newItemKey(),
							kind: still ? "image" : "video",
							source: {
								sourceAssetId: choice.sourceAssetId,
								...(still ? { crop: choice.crop } : {}),
							},
							preview: still ? choice.previewUrl : null,
							videoSrc: still ? undefined : choice.previewUrl,
							label: choice.alt || (still ? "Picture" : "Video"),
							caption: "",
						};
					});
					setItems([...draft.peek().items, ...added]);
					return Promise.resolve(null);
				}}
			/>
			<AssetPicker
				requesterId="profile-portfolio-model"
				open={modelOpen.value}
				onClose={() => (modelOpen.value = false)}
				onPick={addModel}
				accept={["3D"]}
				mode="single"
				title="Choose a 3D model"
			/>
		</>
	);
}

interface TrayItemProps {
	item: DraftItem;
	index: number;
	count: number;
	/** The item the grid draws as the tile. */
	isTile: boolean;
	onCaption: (caption: string) => void;
	onRemove: () => void;
}

/** One item in the tray: its picture, a grip to reorder it, a remove control and its caption. */
function TrayItem({ item, index, count, isTile, onCaption, onRemove }: TrayItemProps): JSX.Element {
	const sortable = useSortable({
		id: itemId(index),
		data: { type: "portfolio-item", accepts: ["portfolio-item"] },
		roleDescription: "item",
	});
	const name = `item ${index + 1} of ${count}`;
	const upload = item.upload;
	return (
		<div
			// deno-lint-ignore no-explicit-any
			ref={sortable.setNodeRef as any}
			class="pf-piece__item"
			data-dragging={sortable.isDragging.value || undefined}
			data-failed={upload?.error ? "true" : undefined}
		>
			<div class="pf-piece__thumb">
				{item.preview
					? <img class="pf-piece__thumbimg" src={item.preview} alt="" draggable={false} />
					: item.videoSrc
					? (
						<video
							class="pf-piece__thumbimg"
							src={item.videoSrc}
							muted
							preload="metadata"
							aria-hidden="true"
						/>
					)
					: (
						<span class="pf-piece__glyph" aria-hidden="true">
							<Icon
								name={item.kind === "model" ? "cube-3d" : item.kind === "video" ? "video" : "image"}
								size="lg"
							/>
						</span>
					)}
				{item.kind !== "image" && item.preview && (
					<span class="pf-piece__kind" aria-hidden="true">
						<Icon name={item.kind === "model" ? "cube-3d" : "play"} size="xs" />
					</span>
				)}
				{upload && (
					<span class="pf-piece__upload" data-error={upload.error ? "true" : undefined}>
						{upload.error ? <Icon name="alert-circle" size="sm" aria-hidden /> : (
							<span
								class="pf-piece__progress"
								role="progressbar"
								aria-label={`Uploading ${item.label}`}
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={Math.round(upload.progress * 100)}
								style={styleVars({ "--pf-progress": `${Math.round(upload.progress * 100)}%` })}
							/>
						)}
					</span>
				)}
			</div>
			<div class="pf-piece__itembar">
				<button
					type="button"
					class="pf-piece__grip"
					aria-label={`Reorder ${name}`}
					aria-roledescription={sortable.attributes["aria-roledescription"]}
					tabIndex={sortable.attributes.tabIndex}
					onPointerDown={sortable.listeners.onPointerDown}
					onKeyDown={sortable.listeners.onKeyDown}
				>
					<Icon name="grip" size="xs" />
				</button>
				<span class="pf-piece__pos">
					{index + 1}
					{isTile ? " · Tile" : ""}
				</span>
				<button
					type="button"
					class="pf-piece__remove"
					aria-label={`Remove ${name}`}
					onClick={onRemove}
				>
					<Icon name="close" size="2xs" />
				</button>
			</div>
			{upload?.error
				? <p class="pf-edit__error pf-piece__err" role="alert">{upload.error}</p>
				: (
					<InputText
						size="sm"
						value={item.caption}
						maxLength={PORTFOLIO_LIMITS.caption}
						placeholder="Caption (optional)"
						aria-label={`Caption for ${name}`}
						fluid
						onValueChange={onCaption}
					/>
				)}
		</div>
	);
}
