import type { JSX, RefObject } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { denseCells, MediaSlotAction, MediaSlotGrid } from "@projective/ui/display";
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
import type { AssetItem } from "@projective/types/files";
import {
	PORTFOLIO_CATEGORIES,
	PORTFOLIO_LIMITS,
	SavePortfolioPieceSchema,
	type WorkPiece,
} from "@projective/types/profile";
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
import { sortDrop, sortPicks, uploadPortfolioFile } from "../../core/portfolio-upload.ts";
import { ProfileService } from "../../core/ProfileService.ts";
import AssetPicker from "@web/features/files/islands/AssetPicker.island.tsx";

/**
 * PortfolioDialog — one portfolio piece, added or edited from the owner's Selected work (Decisions
 * #439, #688, #693).
 *
 * **Media.** A piece is one to five items — pictures, videos and glTF 3D models, mixed — laid out as
 * five equal 4:3 cards, three over two, centred (`MediaSlotGrid`). Slot 1 is ALWAYS the tile: there
 * is no separate cover still, so whatever sits in slot 1 — a picture, a video, a model — is what the
 * grid shows, and dragging any card into slot 1 makes it the cover the moment it lands. Cards reorder
 * by the Kanban drag every media grid shares (or from the keyboard through a card's grip), each takes
 * a caption, and Remove sits in its corner. As on the showcase, an empty slot opens the File Picker —
 * ONE picker for every kind, never one per kind — where the owner picks from their library or uploads
 * into it; desktop files dropped anywhere on the grid, or on Selected work itself (which opens this
 * dialog with them already uploading, `initialFiles`), go straight into the library on the way. Either
 * way they fill the next empty slots in order. A piece that still carries a cover still from before
 * opens set to retire it.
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

/** The sentence a piece with a stored cover still opens on (Decision #693). */
const COVER_NOTE = "Slot 1 is this piece's cover now. Save to show it on the tile.";

const KIND_WORD: Record<DraftItem["kind"], string> = {
	image: "Picture",
	video: "Video",
	model: "3D model",
};

export function PortfolioDialog(props: PortfolioDialogProps): JSX.Element {
	const { open, handle, piece, onSaved } = props;
	const initial = useRef<PieceDraft>(pieceDraftOf(piece)).current;
	const draft = useSignal<PieceDraft>(initial);
	const errors = useSignal<Record<string, string>>({});
	const message = useSignal(initial.clearCover ? COVER_NOTE : "");
	const busy = useSignal(false);
	const categories = useSignal<string[]>(PORTFOLIO_CATEGORIES.slice(0, 8));
	const scope = useRef<HTMLDivElement>(null);
	const libraryOpen = useSignal(false);
	/** Where the last pick's items begin, for the focus the picker gives back. */
	const firstPicked = useRef<number | null>(null);
	/**
	 * Where the picker hands focus back, resolved as its trap lets go: by then the pick has rendered
	 * and the dialog is no longer inert. The slot that opened the picker has just been filled, so focus
	 * goes to the next empty slot, to keep adding, or with the piece full to the first picked card's
	 * caption. With nothing picked it resolves to nothing, and the opener keeps the focus.
	 */
	const libraryReturn = useMemo<RefObject<HTMLElement | null>>(() => ({
		get current() {
			const body = scope.current;
			const picked = firstPicked.current;
			if (!body || picked === null) return null;
			return body.querySelector<HTMLElement>(".ui-mediagrid__empty:not(:disabled)") ??
				body.querySelector<HTMLElement>(
					`input[aria-label="Caption for item ${picked + 1} of ${draft.peek().items.length}"]`,
				);
		},
	}), []);
	const blobs = useRef<string[]>([]);
	const d = draft.value;
	const err = errors.value;
	const adding = piece === null;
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

	/** Rows picked in the File Picker: already in the library, into the next empty slots in order. */
	function addPicks(assets: readonly AssetItem[]): void {
		const { take, refused } = sortPicks(assets, roomFor(draft.peek()));
		message.value = refused ?? "";
		if (!take.length) return;
		firstPicked.current = draft.peek().items.length;
		setItems([
			...draft.peek().items,
			...take.map((pick): DraftItem => ({
				key: newItemKey(),
				kind: pick.kind,
				source: { sourceAssetId: pick.sourceAssetId },
				preview: pick.preview,
				videoSrc: pick.videoSrc,
				label: pick.label,
				caption: "",
			})),
		]);
	}

	function openLibrary(): void {
		firstPicked.current = null;
		libraryOpen.value = true;
	}

	/** Files dropped from the desktop: into the next empty slots, each uploading into the library. */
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

	const stopped = uploadError(d);
	const count = d.items.length;
	const nameOf = (index: number) => `item ${index + 1} of ${count}`;

	return (
		<>
			<Dialog
				visible={open}
				header={adding ? "Add work" : "Edit this piece"}
				width="min(52rem, calc(100vw - var(--space-6)))"
				class="pf-piece-dialog"
				initialFocusRef={scope}
				initialFocus={adding ? "first" : "title"}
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
								pictures, videos or 3D models (.glb or .gltf) from your library, or drop files here.
								Slot 1 is the cover — drag any card there.
							</p>
						</div>
						<MediaSlotGrid
							cells={denseCells(d.items, PORTFOLIO_LIMITS.items)}
							layout="centered"
							ratio="4:3"
							coverTitle="Cover"
							class="pf-piece__grid"
							aria-label="Media in this piece"
							disabled={busy.value}
							kindLabel={(item) => KIND_WORD[item.kind]}
							addLabel={(i) =>
								i === 0
									? "Add the cover from your library"
									: `Add to slot ${i + 1} from your library`}
							onAdd={openLibrary}
							onFiles={(files) => addFiles(files)}
							onMove={(from, to) => setItems(moveItem(draft.peek().items, from, to))}
							renderMedia={(item, ctx) => <PieceMedia item={item} overlay={ctx.overlay} />}
							renderActions={(item, index) => (
								<MediaSlotAction
									icon="close"
									label={`Remove ${nameOf(index)}`}
									tip="Remove"
									onClick={() => setItems(draft.peek().items.filter((x) => x.key !== item.key))}
								/>
							)}
							renderFooter={(item, index) =>
								item.upload?.error
									? <p class="pf-edit__error pf-piece__err" role="alert">{item.upload.error}</p>
									: (
										<InputText
											size="sm"
											value={item.caption}
											maxLength={PORTFOLIO_LIMITS.caption}
											placeholder="Caption (optional)"
											aria-label={`Caption for ${nameOf(index)}`}
											fluid
											onValueChange={(caption) => patchItem(item.key, { caption })}
										/>
									)}
						/>
						{err.media && <p class="pf-edit__error" role="alert">{err.media}</p>}
						{err.cover && <p class="pf-edit__error" role="alert">{err.cover}</p>}
					</section>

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
								placeholder="Checkout redesign for a fintech app"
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
								placeholder="The brief, your part in it, and what it changed."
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
			<AssetPicker
				requesterId="profile-portfolio-media"
				open={libraryOpen.value}
				onClose={() => (libraryOpen.value = false)}
				returnFocusRef={libraryReturn}
				onPick={addPicks}
				mode="multi"
				max={Math.max(1, roomFor(d))}
				accept={["Image", "Video", "3D"]}
				title="Add to this piece"
				confirmLabel="Add to piece"
			/>
		</>
	);
}

/**
 * One card's media: a picture, a video's first frame (muted, never playing here), or a model's
 * glyph until its poster is cut; an upload's progress, or its failure, over the foot. The kind is
 * said in the card's label, so only a video carries a mark on the picture.
 */
function PieceMedia({ item, overlay }: { item: DraftItem; overlay: boolean }): JSX.Element {
	const upload = overlay ? undefined : item.upload;
	return (
		<span class="pf-piece__thumb" data-failed={upload?.error ? "true" : undefined}>
			{item.preview
				? <img class="pf-piece__thumbimg" src={item.preview} alt="" draggable={false} />
				: item.videoSrc
				? (
					<video
						class="pf-piece__thumbimg"
						src={item.videoSrc}
						muted
						playsInline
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
			{item.kind === "video" && (item.preview || item.videoSrc) && (
				<span class="pf-piece__kind" aria-hidden="true">
					<Icon name="play" size="xs" filled />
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
		</span>
	);
}
