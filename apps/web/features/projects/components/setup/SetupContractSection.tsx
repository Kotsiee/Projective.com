import type { JSX, TargetedEvent } from "preact";
import { useSignal } from "@preact/signals";
import { Textarea } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MEDIA_PROXY_ROUTE } from "@projective/types/files";
import AssetPicker from "@web/features/files/islands/AssetPicker.island.tsx";
import { openPicker } from "@web/features/files/core/files-state.ts";
import type { AssetItem } from "@web/features/files/types/file-types.ts";
import { CONTRACT_ADDENDUM_MAX } from "../../types/projects-types.ts";
import type { ProjectAttachment, ProjectSetup } from "../../types/projects-types.ts";
import { patchSetup } from "../../core/setup-state.ts";
import {
	CONTRACT_LABEL,
	CONTRACT_MAX_BYTES,
	contractFileOf,
	ESCROW_GOVERNS_NOTE,
	fileSizeLabel,
	rememberContractFile,
} from "../../core/contract-terms.ts";
import { useAttachmentUpload } from "../../hooks/useAttachmentUpload.ts";
import { Field, Note, Section } from "./setup-primitives.tsx";
import { DropZone, PendingFileRow } from "./SetupAttachmentsSection.tsx";
import { ContractPreviewDialog } from "./ContractPreviewDialog.tsx";

/**
 * SetupContractSection — which agreement governs the work (Decision #671): Projective's standard
 * agreement, summarised from this configuration and previewable in a dialog, or the client's own PDF;
 * plus optional additional terms in the client's words. Stored in `projects.project_terms`, never on
 * the publicly readable project row.
 *
 * Two option cards, each a real radio inside its label, so the pair is one keyboard group with the
 * browser's own arrow-key behaviour. The cards are controls and carry the only borders here (§B.4).
 *
 * A custom contract is a PDF of at most 10 MB, uploaded or picked from the library. Choosing it and
 * not attaching one is a publish blocker (`contractPublishBlocker`), stated here before the gate does.
 * Whatever the contract says, escrow holds, payouts and Fair Exit run on Projective's Escrow Terms, and
 * the section says so as a fact.
 */

// #region Constants
/** The asset picker requester id the contract field opens the library under. */
export const CONTRACT_PICKER = "psu-contract";

const SUBTITLE =
	"Protect both sides with clear deliverables, IP transfer, and Fair Exit escrow rules.";
// #endregion

// #region Option card
function OptionCard(
	props: {
		value: "platform" | "custom";
		selected: boolean;
		title: string;
		body: string;
		onSelect: () => void;
		action?: JSX.Element;
	},
): JSX.Element {
	const id = `psu-contract-${props.value}`;
	return (
		<div class="psu-contract-option" data-selected={props.selected || undefined}>
			<label class="psu-contract-option__choice" for={id}>
				<input
					id={id}
					type="radio"
					name="psu-contract-source"
					class="psu-contract-option__radio"
					value={props.value}
					checked={props.selected}
					onChange={props.onSelect}
				/>
				<span class="psu-contract-option__title">{props.title}</span>
				<span class="psu-contract-option__body">{props.body}</span>
			</label>
			{props.action}
		</div>
	);
}
// #endregion

// #region Section
export function ContractSection({ setup }: { setup: ProjectSetup }): JSX.Element {
	const rules = setup.rules;
	const custom = rules.contractSource === "custom";
	const previewOpen = useSignal(false);
	// Open while there is text, or once the owner has asked for the box; "Remove" closes and clears it.
	// Seeded from the stored text, so emptying the box while typing does not snatch it away.
	const addendumAsked = useSignal(Boolean(rules.contractAddendum?.trim()));
	const status = useSignal<string | null>(null);
	const file = contractFileOf(setup);
	const held = custom && rules.contractDocumentId !== null;
	const addendumOpen = addendumAsked.value || Boolean(rules.contractAddendum?.trim());

	const attach = (doc: ProjectAttachment) => {
		rememberContractFile(doc);
		status.value = null;
		patchSetup({ rules: { contractSource: "custom", contractDocumentId: doc.id } });
	};

	const uploads = useAttachmentUpload({
		room: () => (setup.rules.contractDocumentId ? 0 : 1),
		onLanded: (assets) => {
			const doc = assets[0];
			if (doc) attach({ id: doc.id, name: doc.name, sizeBytes: doc.sizeBytes });
		},
	});
	const pending = uploads.pending.value;

	/** Only a PDF of at most 10 MB goes up; anything else is refused with the reason, here. */
	const sendContract = (files: File[]) => {
		const picked = files[0];
		if (!picked) return;
		const pdf = picked.type === "application/pdf" || /\.pdf$/i.test(picked.name);
		if (!pdf) {
			status.value = `${picked.name} is not a PDF. Attach your contract as a PDF.`;
			return;
		}
		if (picked.size > CONTRACT_MAX_BYTES) {
			status.value = `${picked.name} is over 10 MB. Attach a smaller PDF.`;
			return;
		}
		status.value = null;
		uploads.send([picked]);
	};

	const onFileInput = (event: TargetedEvent<HTMLInputElement>) => {
		const picked = event.currentTarget.files;
		if (picked && picked.length > 0) sendContract([picked[0]]);
		event.currentTarget.value = "";
	};

	const choose = (source: "platform" | "custom") =>
		patchSetup({
			rules: {
				contractSource: source,
				// Back on the standard terms the document is dropped, as the save stores it
				// (`ck_project_terms_document`): a kept id would read on the next open as a contract in force.
				contractDocumentId: source === "custom" ? rules.contractDocumentId : null,
			},
		});

	const size = fileSizeLabel(file?.sizeBytes);

	return (
		<Section sectionKey="contract" title="Contract">
			<p class="psu-contract__lede">{SUBTITLE}</p>

			<div class="psu-contract__options" role="radiogroup" aria-label="Agreement">
				<OptionCard
					value="platform"
					selected={!custom}
					title={CONTRACT_LABEL.platform}
					body="Deliverables, payment, IP transfer and Fair Exit, drawn from this configuration under Projective's published terms."
					onSelect={() => choose("platform")}
					action={
						<button
							type="button"
							class="psu-contract-option__action"
							onClick={() => (previewOpen.value = true)}
						>
							<Icon name="page-single" size="sm" />
							Preview
						</button>
					}
				/>
				<OptionCard
					value="custom"
					selected={custom}
					title="Upload custom PDF"
					body="Your own contract for the work, as a PDF of up to 10 MB."
					onSelect={() => choose("custom")}
				/>
			</div>

			{custom && (
				<Field label="Contract PDF" hint="PDF only, up to 10 MB.">
					<DropZone label="your contract" disabled={held} onFiles={sendContract}>
						{held && file && (
							<div class="psu-file psu-contract__file">
								<span class="psu-file__thumb">
									<Icon name="document" size="sm" />
								</span>
								<span class="psu-file__body">
									<span class="psu-file__name">{file.name}</span>
									{size && <span class="psu-file__meta">{size}</span>}
								</span>
								<a
									class="psu-contract__file-action"
									href={`${MEDIA_PROXY_ROUTE}/${encodeURIComponent(file.id)}`}
									target="_blank"
									rel="noopener noreferrer"
								>
									Preview
								</a>
								<button
									type="button"
									class="psu-stage__remove"
									aria-label={`Remove ${file.name}`}
									onClick={() => patchSetup({ rules: { contractDocumentId: null } })}
								>
									<Icon name="trash" />
								</button>
							</div>
						)}

						{pending.length > 0 && (
							<ul class="psu-rows" role="list" aria-busy={uploads.busy.value || undefined}>
								{pending.map((row) => (
									<PendingFileRow
										key={row.key}
										row={row}
										onDismiss={() => uploads.dismiss(row.key)}
									/>
								))}
							</ul>
						)}

						{!held && (
							<div class="psu-actions" data-scale={pending.length > 0 ? "compact" : "lead"}>
								<button
									type="button"
									class="psu-add"
									onClick={() =>
										openPicker({
											requesterId: CONTRACT_PICKER,
											title: "Choose your contract",
											// The library classifies a PDF as a Document (kind `doc`), not kind `pdf`, so this
											// lists every document and a non-PDF one is refused on pick, below.
											kinds: ["doc"],
											multiple: false,
										})}
								>
									<Icon name="document" />
									Choose a PDF
								</button>
								<label class="psu-add">
									<Icon name="upload" />
									Upload
									<input
										type="file"
										class="psu-visually-hidden"
										accept=".pdf,application/pdf"
										onChange={onFileInput}
									/>
								</label>
							</div>
						)}
					</DropZone>

					<p class="psu-contract__status" role="status" aria-live="polite">{status.value ?? ""}</p>

					{!held && (
						<Note>
							You have chosen your own contract and not attached it yet. The project cannot be
							published until you do.
						</Note>
					)}
					<Note>{ESCROW_GOVERNS_NOTE}</Note>
				</Field>
			)}

			{addendumOpen
				? (
					<Field
						label="Additional terms (optional)"
						htmlFor="psu-contract-addendum"
						hint="Anything both sides should agree to on top of the agreement above."
					>
						<Textarea
							id="psu-contract-addendum"
							value={rules.contractAddendum ?? ""}
							onValueChange={(text: string) => patchSetup({ rules: { contractAddendum: text } })}
							rows={4}
							autoResize
							maxRows={12}
							maxLength={CONTRACT_ADDENDUM_MAX}
							fluid
							placeholder="For example: source files are delivered in Figma, and a weekly check-in is held on Mondays."
						/>
						<button
							type="button"
							class="psu-contract__remove"
							onClick={() => {
								addendumAsked.value = false;
								patchSetup({ rules: { contractAddendum: null } });
							}}
						>
							Remove additional terms
						</button>
					</Field>
				)
				: (
					<button
						type="button"
						class="psu-add psu-add--sm"
						onClick={() => (addendumAsked.value = true)}
					>
						<Icon name="plus" size="sm" />
						Additional terms (optional)
					</button>
				)}

			<AssetPicker
				requesterId={CONTRACT_PICKER}
				onPick={(assets: AssetItem[]) => {
					const doc = assets[0];
					if (!doc) return;
					if (doc.ext.toLowerCase() !== "pdf") {
						status.value = `${doc.name} is not a PDF. Attach your contract as a PDF.`;
						return;
					}
					if (doc.sizeBytes > CONTRACT_MAX_BYTES) {
						status.value = `${doc.name} is over 10 MB. Attach a smaller PDF.`;
						return;
					}
					attach({ id: doc.id, name: doc.name, sizeBytes: doc.sizeBytes ?? null });
				}}
			/>
			<ContractPreviewDialog open={previewOpen} setup={setup} />
		</Section>
	);
}
// #endregion
