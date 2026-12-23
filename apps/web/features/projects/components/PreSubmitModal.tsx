import type { JSX } from "preact";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { ActionButton, Button } from "@projective/ui/fields";
import { Splitter, SplitterPanel } from "@projective/ui/layout";
import { Backdrop, createModalStack, useAppModal, useFrameState } from "@projective/ui/overlay";
import { styleVars } from "@ui/core/style.ts";
import { ProgressiveImage } from "@projective/ui/display/image";
import { assetMediaSrc, assetPlaceholder } from "@features/files/core/asset-media.ts";
import type { AssetItem } from "@web/features/files/types/file-types.ts";
import type { TaskChecklist } from "../core/submission-tasks.ts";
import { checklistProgress } from "../core/submission-tasks.ts";
import { kindLabel } from "../core/file-model.ts";
import { type TileFrame, useFileTriggerFocus } from "../hooks/useFileTiles.ts";
import { FilePreview } from "./FilePreview.tsx";
import { TaskChecklistView } from "./TaskChecklistView.tsx";
import { CloseIcon, FileKindIcon } from "./file-glyphs.tsx";
import { SendGlyph } from "./submission-glyphs.tsx";

/**
 * PreSubmitModal — the freelancer's self-review before submitting to the client (root task §5). It
 * mirrors the client's {@link SubmissionReviewModal} layout — a `.ui-splitter` with a small LEFT context
 * (a file summary + the interactive stage/ticket **Task Checklist** the freelancer ticks off) and a large
 * RIGHT preview (the selectable file rail + `FilePreview`) — but is tailored for self-review: the footer's
 * single primary CTA **Confirm & Submit to Client** transitions the submission from draft to published.
 *
 * The checklist is the SAME state the Tasks panel binds (owned by the explorer island), so ticks agree
 * across both. Assembled by `useAppModal`, whose `BodyPortal` root beats the glass-blur
 * `position: fixed` trap.
 */

/** The focus-return trigger a framed pre-submit review resolves to its "Add from your files" control. */
export const PRESUBMIT_LIBRARY_TRIGGER = "control:library";

const SELECTED_KEY = "selectedFileId";

export interface PreSubmitModalProps {
	open: boolean;
	/** The submission being sent (its name / title). */
	submissionName: string;
	/**
	 * The files that will be submitted — the right pane's rail + preview.
	 *
	 * Typed as the WIDE {@link AssetItem} rather than the channel-attachment `FileItem` so a deliverable
	 * picked from the freelancer's own library sits in the same list as one uploaded into the
	 * submission. `FileItem` is a narrowing of this shape, so every existing caller still passes.
	 */
	files: AssetItem[];
	checklist: TaskChecklist;
	onToggle: (id: string) => void;
	onClose: () => void;
	onConfirm: () => void;
	/**
	 * Open the Asset Picker to add deliverables the freelancer already has.
	 *
	 * Optional, and the control only appears when it is supplied. The HOST opens the picker (as a
	 * frame that replaces this one) and stages the picks, because it owns what will be submitted.
	 */
	onOpenLibrary?: () => void;
	/** "This stage accepts Images · .pdf", or `null` when it accepts any file. */
	accepts?: string | null;
	/**
	 * The files staged here and not yet part of the submission. Only these can be taken out again:
	 * a file already filed with the submission is not this dialog's to detach.
	 */
	staged?: readonly AssetItem[];
	/** Take one staged file out. */
	onRemove?: (id: string) => void;
	/** Why the stage would refuse a staged file, or `null`. A refused one holds the submission back. */
	refusalOf?: (file: AssetItem) => string | null;
	/**
	 * When rendered as a frame of a modal stack: the selected file lives in the frame cache, and focus
	 * returns to "Add from your files" when the picker frame over it is popped.
	 */
	frame?: TileFrame;
}

export function PreSubmitModal(props: PreSubmitModalProps): JSX.Element | null {
	const {
		open,
		submissionName,
		files,
		checklist,
		onToggle,
		onClose,
		onConfirm,
		onOpenLibrary,
		accepts,
		staged = [],
		onRemove,
		refusalOf,
		frame,
	} = props;

	const modal = useAppModal({ open, onClose, label: `Submit for review: ${submissionName}` });
	const { state } = modal;

	const local = useMemo(() => createModalStack<string, unknown>(), []);
	const cache = frame?.stack ?? local;
	const uid = frame?.uid ?? 0;
	const restored = useRef(frame ? cache.has(uid, SELECTED_KEY) : false);
	const selectedFileId = useFrameState<string | null>(
		cache,
		uid,
		SELECTED_KEY,
		files[0]?.id ?? null,
	);
	useEffect(() => {
		if (restored.current) {
			restored.current = false;
			return;
		}
		if (open) selectedFileId.value = files[0]?.id ?? null;
	}, [open, files.length]);

	const libraryRef = useRef<HTMLButtonElement>(null);
	useFileTriggerFocus(
		frame ?? null,
		(trigger) => trigger === PRESUBMIT_LIBRARY_TRIGGER ? libraryRef.current : null,
	);

	if (!modal.mounted) return null;

	const selected = files.find((f) => f.id === selectedFileId.value) ?? files[0] ?? null;
	const { total, done } = checklistProgress(checklist);
	const allDone = total > 0 && done === total;
	const refusals = new Map(
		staged.flatMap((f) => {
			const reason = refusalOf?.(f) ?? null;
			return reason ? [[f.id, reason] as const] : [];
		}),
	);
	const refused = selected ? refusals.get(selected.id) ?? null : null;
	const removable = selected !== null && onRemove !== undefined &&
		staged.some((f) => f.id === selected.id);

	/** Take the shown file out, and hand focus to a control that will still be there. */
	function removeSelected(): void {
		if (!selected) return;
		onRemove?.(selected.id);
		libraryRef.current?.focus();
	}

	return (
		<modal.Portal>
			<div
				class="subm-review"
				data-state={state}
				style={styleVars({ "--z-portal": String(modal.stack.zIndex) })}
			>
				<Backdrop {...modal.backdrop} />
				<div {...modal.panel} class="subm-review__panel" data-state={state}>
					{/* Top bar */}
					<header class="subm-review__top">
						<div class="subm-review__ident">
							<span class="subm-review__unitname">{submissionName}</span>
							<span class="subm-review__statuschip" data-tone="muted">Pre-submit review</span>
						</div>
						<button
							type="button"
							class="subm-review__close"
							aria-label="Close"
							onClick={onClose}
						>
							<CloseIcon size={18} />
						</button>
					</header>

					<div class="subm-review__split">
						<Splitter layout="horizontal" stateKey="submission-presubmit">
							{/* LEFT — summary + task checklist */}
							<SplitterPanel size={34} minSize={26} maxSize={46} class="subm-review__aside">
								<div class="subm-ctx">
									<div class="subm-ctx__card">
										<p class="subm-ctx__meta">
											{files.length} {files.length === 1 ? "file" : "files"} ready to submit
										</p>
										{accepts ? <p class="subm-ctx__meta">{accepts}</p> : null}
										{onOpenLibrary
											? (
												<ActionButton
													triggerRef={libraryRef}
													label="Add from your files"
													icon="attachment"
													onClick={onOpenLibrary}
												/>
											)
											: null}
									</div>
									<div class="subm-presubmit__checklist">
										<h3 class="subm-presubmit__h">Before you submit</h3>
										<TaskChecklistView checklist={checklist} onToggle={onToggle} compact />
									</div>
								</div>
							</SplitterPanel>

							{/* RIGHT — file preview */}
							<SplitterPanel size={66} minSize={54} maxSize={74} class="subm-review__work">
								<div class="subm-work">
									<div class="subm-work__bar">
										<span class="subm-work__crumb">{selected?.name ?? "No files yet"}</span>
									</div>
									<div class="subm-work__file">
										{files.length > 1
											? (
												<div class="subm-work__rail" aria-label="Files in this submission">
													{files.map((f) => {
														const thumb = f.kind === "image" || f.kind === "video"
															? assetMediaSrc(f, "sm")
															: null;
														return (
															<button
																key={f.id}
																type="button"
																class="subm-work__railitem"
																data-file-id={f.id}
																data-active={f.id === selected?.id ? "true" : undefined}
																aria-label={f.name}
																onClick={() => (selectedFileId.value = f.id)}
															>
																{thumb
																	? (
																		<ProgressiveImage
																			src={thumb}
																			placeholder={assetPlaceholder(f)}
																			loading="lazy"
																			draggable={false}
																			fallback={<FileKindIcon kind={f.kind} size={16} />}
																		/>
																	)
																	: (
																		<span class="subm-work__railglyph" aria-hidden="true">
																			<FileKindIcon kind={f.kind} size={16} />
																		</span>
																	)}
															</button>
														);
													})}
												</div>
											)
											: null}
										<div class="subm-work__stage">
											{selected
												? <FilePreview file={selected} active />
												: (
													<div class="subm-work__empty">
														No files attached yet — add files, then submit.
													</div>
												)}
										</div>
										{selected
											? (
												<div class="subm-work__feedback">
													<dl class="subm-work__facts">
														<div class="subm-work__fact">
															<dt>Type</dt>
															<dd>{kindLabel(selected.kind)} · {selected.ext.toUpperCase()}</dd>
														</div>
														<div class="subm-work__fact">
															<dt>Size</dt>
															<dd>{selected.sizeLabel}</dd>
														</div>
													</dl>
													{removable
														? (
															<div class="subm-work__take">
																{refused
																	? <p class="subm-work__refused" role="alert">{refused}</p>
																	: null}
																<Button
																	variant="text"
																	severity="secondary"
																	size="sm"
																	label="Take out of this submission"
																	onClick={removeSelected}
																/>
															</div>
														)
														: null}
												</div>
											)
											: null}
									</div>
								</div>
							</SplitterPanel>
						</Splitter>
					</div>

					{/* Footer — confirm & submit */}
					<footer class="subm-review__foot">
						<p class="subm-review__hint" role="status">
							{refusals.size > 0
								? `${refusals.size} ${
									refusals.size === 1 ? "file is" : "files are"
								} not a type this stage accepts. Take ${
									refusals.size === 1 ? "it" : "them"
								} out to submit.`
								: total === 0
								? "Review your files, then submit them to the client."
								: allDone
								? "All tasks checked — ready to submit."
								: `${done} of ${total} tasks checked — you can still submit.`}
						</p>
						<div class="subm-review__actions">
							<button type="button" class="subm-btn subm-btn--soft" onClick={onClose}>
								Keep editing
							</button>
							<button
								type="button"
								class="subm-btn subm-btn--primary"
								disabled={files.length === 0 || refusals.size > 0}
								onClick={onConfirm}
							>
								<span class="subm-btn__icon" aria-hidden="true">
									<SendGlyph size={16} />
								</span>
								Confirm &amp; Submit to Client
							</button>
						</div>
					</footer>
				</div>
			</div>
		</modal.Portal>
	);
}
