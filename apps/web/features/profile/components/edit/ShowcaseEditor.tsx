import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { moveSlots } from "@projective/ui/display";
import { ConfirmDialog } from "@projective/ui/feedback";
import { INITIAL_CROP } from "@projective/types/files";
import type { ShowcaseSlot } from "@projective/types/profile";
import { ShowcaseSlots } from "@web/features/files/components/showcase/ShowcaseSlots.tsx";
import type { MediaCropChoice } from "@web/features/files/core/media/media-pick.ts";
import { type ProfileMediaState, ProfileService } from "../../core/ProfileService.ts";
import { applyProfileMedia } from "../../core/media-apply.ts";
import { uploadLibraryMedia } from "../../core/portfolio-upload.ts";
import { planShowcaseDrop, slotUnder } from "../../core/showcase-drop.ts";

/**
 * ShowcaseEditor — the six-slot showcase, managed in place in the hero's showcase column (Decisions
 * #439, #688). In Edit mode it simply STANDS there — the 3×2 grid is the owner's showcase, with no
 * pencil to press first: every slot opens the File Picker in media mode, slots reorder by drag or
 * keyboard, a filled slot is replaced through the picker or emptied after a confirm, and pictures or
 * videos dragged from the desktop onto a slot fill it (and then the empty slots, in order —
 * `showcase-drop.ts`), going into the owner's library on the way.
 *
 * Each change is IMMEDIATE — applying a picture already cuts a public rendition on the server — so
 * there is no draft and no Save; the grid redraws from what the server says is stored, and
 * `onChanged` lets the hero re-read its showcase. Slot 1 is the thumbnail every card of this profile
 * leads with, so it only ever takes a still.
 */
export interface ShowcaseEditorProps {
	handle: string;
	initial: readonly ShowcaseSlot[];
	/** A write landed: the stored slots, for the page to redraw from. */
	onChanged: (slots: ShowcaseSlot[]) => void;
}

export function ShowcaseEditor(props: ShowcaseEditorProps): JSX.Element {
	const { handle } = props;
	const slots = useSignal<ShowcaseSlot[]>([...props.initial]);
	const notice = useSignal("");
	const removing = useSignal<number | null>(null);
	const confirmOpen = useSignal(false);
	const busy = useSignal(false);
	const dropSlot = useSignal<number | null>(null);
	const dragging = useSignal(false);
	const depth = useRef(0);

	function adopt(state: ProfileMediaState): void {
		slots.value = state.showcase;
		props.onChanged(state.showcase);
	}

	async function apply(choices: MediaCropChoice[]): Promise<string | null> {
		const done: number[] = [];
		for (const choice of choices) {
			const res = await applyProfileMedia(
				{ handle, target: "showcase", position: choice.position },
				choice,
			);
			if (!res.ok) {
				if (done.length > 0) notice.value = `Showcase slots ${done.join(", ")} updated.`;
				return res.message;
			}
			adopt(res.state);
			if (choice.position) done.push(choice.position);
		}
		notice.value = done.length === 1
			? `Showcase slot ${done[0]} updated.`
			: `Showcase slots ${done.join(", ")} updated.`;
		return null;
	}

	/** Files dropped from the desktop: each into the library, then onto its slot, one at a time. */
	async function dropFiles(files: readonly File[], target: number | null): Promise<void> {
		const { drops, refused } = planShowcaseDrop(
			files,
			target,
			slots.peek().map((s) => s.position),
		);
		if (!drops.length) {
			notice.value = refused ?? "Drop pictures or videos onto a slot.";
			return;
		}
		busy.value = true;
		const done: number[] = [];
		let failed: string | null = null;
		for (const [i, drop] of drops.entries()) {
			const of = drops.length > 1 ? ` (${i + 1} of ${drops.length})` : "";
			notice.value = `Uploading ${drop.file.name}${of}…`;
			const up = await uploadLibraryMedia(drop.file, () => undefined);
			if (!up.ok) {
				failed = up.message;
				break;
			}
			notice.value = `Adding ${drop.file.name} to slot ${drop.position}${of}…`;
			const res = await applyProfileMedia(
				{ handle, target: "showcase", position: drop.position },
				{
					sourceAssetId: up.assetId,
					crop: drop.kind === "image" ? INITIAL_CROP : undefined,
					previewUrl: up.preview ?? "",
					position: drop.position,
				},
			);
			if (!res.ok) {
				failed = res.message;
				break;
			}
			adopt(res.state);
			done.push(drop.position);
		}
		busy.value = false;
		const landed = done.length
			? `Showcase ${done.length === 1 ? "slot" : "slots"} ${done.join(", ")} updated.`
			: "";
		notice.value = [landed, failed, refused].filter(Boolean).join(" ");
	}

	async function store(
		next: readonly ShowcaseSlot[],
		success: string,
		failure: string,
	): Promise<void> {
		if (busy.peek()) return;
		busy.value = true;
		const res = await ProfileService.saveShowcase(handle, {
			slots: next.map((s) => ({ position: s.position, fileId: s.fileId, alt: s.alt })),
		});
		busy.value = false;
		if (!res.ok || !res.data) {
			notice.value = res.message ?? failure;
			return;
		}
		adopt(res.data);
		notice.value = success;
	}

	function remove(): void {
		const position = removing.peek();
		removing.value = null;
		if (position === null) return;
		void store(
			slots.peek().filter((s) => s.position !== position),
			`Showcase slot ${position} emptied.`,
			"That slot couldn't be emptied.",
		);
	}

	/** A drag from the desktop carrying files (a slot's own reorder drag carries none). */
	const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
	const endDrag = () => {
		depth.current = 0;
		dragging.value = false;
		dropSlot.value = null;
	};

	return (
		<div
			class="pf-showcase-edit"
			role="group"
			aria-label="Edit your showcase"
			aria-busy={busy.value ? "true" : undefined}
			data-dropping={dragging.value || undefined}
			data-drop-slot={dropSlot.value ?? undefined}
			onDragEnter={(e) => {
				if (!carriesFiles(e) || busy.peek()) return;
				e.preventDefault();
				depth.current += 1;
				dragging.value = true;
			}}
			onDragOver={(e) => {
				if (!carriesFiles(e) || busy.peek()) return;
				e.preventDefault();
				if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
				dropSlot.value = slotUnder(e.target);
			}}
			onDragLeave={(e) => {
				if (!carriesFiles(e)) return;
				depth.current = Math.max(0, depth.current - 1);
				if (depth.current === 0) endDrag();
			}}
			onDrop={(e) => {
				if (!carriesFiles(e)) return;
				e.preventDefault();
				const target = slotUnder(e.target);
				endDrag();
				if (busy.peek()) return;
				void dropFiles([...(e.dataTransfer?.files ?? [])], target);
			}}
		>
			<div class="pf-showcase-edit__head">
				<p class="pf-edit__hint">
					Up to six pictures or videos — pick from your library, or drop files onto a slot. The
					first is your thumbnail on cards and in search, so it's always a picture.
				</p>
			</div>
			<ShowcaseSlots
				requesterId="profile-showcase"
				slots={slots.value}
				coverLabel="1 · Thumbnail"
				coverName="thumbnail"
				disabled={busy.value}
				onSave={apply}
				onRemove={(position) => {
					removing.value = position;
					confirmOpen.value = true;
				}}
				onReorder={(from, to) =>
					void store(
						moveSlots(slots.peek(), from, to),
						`Showcase slot ${from} moved to slot ${to}.`,
						"That move couldn't be saved.",
					)}
			/>
			<p class="pf-inline__status" role="status" aria-live="polite">{notice.value}</p>
			<ConfirmDialog
				visible={confirmOpen}
				header="Empty this slot?"
				message="The picture leaves your profile. It stays in your library, so you can put it back."
				acceptLabel="Remove"
				rejectLabel="Keep"
				acceptSeverity="danger"
				onAccept={remove}
				onReject={() => (removing.value = null)}
			/>
		</div>
	);
}
