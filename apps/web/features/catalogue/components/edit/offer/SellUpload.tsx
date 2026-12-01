import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { Button } from "@projective/ui/fields";
import { ProgressBar } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { FilesService } from "@web/features/files/core/FilesService.ts";
import {
	type CheckOutcome,
	finishAgain,
	type SellUploadOutcome,
	uploadToSell,
	waitForCheck,
} from "@web/features/files/core/resumable-upload.ts";
import type { AssetItem } from "@web/features/files/types/file-types.ts";
import { bytesLabel } from "../../../core/offer-model.ts";

/** Props for {@link SellUpload}. */
export interface SellUploadProps {
	/** The finished file, to attach. */
	onUploaded: (asset: AssetItem) => void;
}

/** Where one upload stands. */
type Phase =
	| { kind: "sending"; sent: number }
	| { kind: "checking"; assetId: string; message: string | null }
	| { kind: "interrupted"; sent: number; message: string }
	| { kind: "retry"; assetId: string; message: string }
	| { kind: "refused"; message: string };

interface Upload {
	file: File;
	phase: Phase;
}

/**
 * SellUpload — "Upload from your device" in a product's Files: a file of up to 2 GB, sent resumably
 * and checked for sale before it is attached (MARKETPLACE SC9 phase 2, Decision #659). One upload at
 * a time, shown as a row in the Files list: its name, how much has gone as meta text and a progress
 * bar, then "Checking" while a large file is checked in the background. An interrupted upload offers
 * Resume, which carries on from the last chunk storage holds (choosing the same file after a reload
 * does too). The finished file lands in the seller's library and is attached.
 */
export function SellUpload(props: SellUploadProps): JSX.Element {
	const upload = useSignal<Upload | null>(null);
	const input = useRef<HTMLInputElement>(null);
	const abort = useRef<AbortController | null>(null);
	const viewer = useRef<string>("");

	const set = (phase: Phase) => {
		if (upload.value) upload.value = { ...upload.value, phase };
	};

	async function viewerId(): Promise<string | null> {
		if (viewer.current) return viewer.current;
		const res = await FilesService.list({ scope: "hub", limit: 1 });
		if (res.ok && res.data?.viewerId) viewer.current = res.data.viewerId;
		return viewer.current || null;
	}

	function settleCheck(checked: CheckOutcome, assetId: string): void {
		switch (checked.kind) {
			case "done":
				upload.value = null;
				props.onUploaded(checked.asset);
				return;
			case "refused":
				return set({ kind: "refused", message: checked.message });
			case "retry":
				return set({ kind: "retry", assetId, message: checked.message });
			case "cancelled":
				return;
		}
	}

	async function settle(outcome: SellUploadOutcome): Promise<void> {
		switch (outcome.kind) {
			case "done":
				upload.value = null;
				props.onUploaded(outcome.asset);
				return;
			case "checking": {
				set({ kind: "checking", assetId: outcome.assetId, message: outcome.message });
				const controller = new AbortController();
				abort.current = controller;
				return await settleCheck(
					await waitForCheck(outcome.assetId, { signal: controller.signal }),
					outcome.assetId,
				);
			}
			case "failed": {
				const sent = upload.value?.phase.kind === "sending" ? upload.value.phase.sent : 0;
				return set(
					outcome.resumable
						? { kind: "interrupted", sent, message: outcome.message }
						: { kind: "refused", message: outcome.message },
				);
			}
			case "cancelled":
				upload.value = null;
				return;
		}
	}

	async function start(file: File): Promise<void> {
		upload.value = { file, phase: { kind: "sending", sent: 0 } };
		const ownerId = await viewerId();
		if (!ownerId) {
			return set({
				kind: "interrupted",
				sent: 0,
				message: "Your files are still loading. Try again in a moment.",
			});
		}
		const controller = new AbortController();
		abort.current = controller;
		await settle(
			await uploadToSell(file, {
				ownerType: "user",
				ownerId,
				signal: controller.signal,
				onProgress: ({ sent }) => {
					if (upload.value?.file === file) set({ kind: "sending", sent });
				},
			}),
		);
	}

	async function tryAgain(assetId: string): Promise<void> {
		set({ kind: "checking", assetId, message: null });
		await settle(await finishAgain(assetId));
	}

	function cancel(): void {
		abort.current?.abort();
		abort.current = null;
		upload.value = null;
	}

	const current = upload.value;
	const phase = current?.phase;
	const total = current?.file.size ?? 0;
	const percent = (sent: number) => (total > 0 ? Math.floor((sent / total) * 100) : 0);

	return (
		<>
			{current && phase && (
				<div class="cat-offer__upload" aria-live="polite">
					<div class="cat-offer__file">
						<Icon name="upload" size="xs" class="cat-offer__file-mark" />
						<span class="cat-offer__file-name">{current.file.name}</span>
						<span class="cat-offer__file-meta" role="status">
							{phase.kind === "sending" &&
								`${bytesLabel(phase.sent)} of ${bytesLabel(total)} · ${percent(phase.sent)}%`}
							{phase.kind === "checking" && `${bytesLabel(total)} · Checking for sale`}
							{phase.kind === "interrupted" &&
								`${bytesLabel(phase.sent)} of ${bytesLabel(total)} · Stopped`}
							{(phase.kind === "retry" || phase.kind === "refused") && bytesLabel(total)}
						</span>
						<button
							type="button"
							class="cat-offer__remove"
							aria-label={phase.kind === "sending" || phase.kind === "checking"
								? `Stop uploading ${current.file.name}`
								: `Dismiss ${current.file.name}`}
							onClick={cancel}
						>
							<Icon name="close" size="2xs" />
						</button>
					</div>
					{phase.kind === "sending" && (
						<ProgressBar
							value={percent(phase.sent)}
							aria-label={`Uploading ${current.file.name}`}
						/>
					)}
					{phase.kind === "checking" && (
						<ProgressBar mode="indeterminate" aria-label={`Checking ${current.file.name}`} />
					)}
					{phase.kind === "checking" && phase.message && (
						<p class="cat-sec__hint">{phase.message}</p>
					)}
					{phase.kind === "interrupted" && (
						<div class="cat-offer__upload-actions">
							<p class="cat-sec__hint">{phase.message}</p>
							<Button
								label="Resume"
								severity="primary"
								variant="outlined"
								size="sm"
								onClick={() => void start(current.file)}
							/>
						</div>
					)}
					{phase.kind === "retry" && (
						<div class="cat-offer__upload-actions">
							<p class="cat-sec__hint">{phase.message}</p>
							<Button
								label="Try again"
								severity="primary"
								variant="outlined"
								size="sm"
								onClick={() => void tryAgain(phase.assetId)}
							/>
						</div>
					)}
					{phase.kind === "refused" && <p class="cat-sec__error" role="alert">{phase.message}</p>}
				</div>
			)}
			{!current && (
				<Button
					label="Upload from your device"
					icon={<Icon name="upload" size="xs" />}
					severity="neutral"
					variant="outlined"
					size="sm"
					onClick={() => input.current?.click()}
				/>
			)}
			<input
				ref={input}
				type="file"
				class="cat-offer__upload-input"
				tabIndex={-1}
				aria-hidden="true"
				onChange={(event) => {
					const target = event.currentTarget;
					const file = target.files?.[0];
					target.value = "";
					if (file) void start(file);
				}}
			/>
		</>
	);
}
