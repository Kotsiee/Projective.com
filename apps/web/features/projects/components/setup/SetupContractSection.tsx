import type { JSX, TargetedEvent } from "preact";
import { useSignal } from "@preact/signals";
import { Textarea } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { MEDIA_PROXY_ROUTE } from "@projective/types/files";
import AssetPicker from "@web/features/files/islands/AssetPicker.island.tsx";
import { openPicker } from "@web/features/files/core/files-state.ts";
import type { AssetItem } from "@web/features/files/types/file-types.ts";
import { CONTRACT_ADDENDUM_MAX } from "../../types/projects-types.ts";
import type {
	ContractSource,
	ProjectAttachment,
	ProjectSetup,
} from "../../types/projects-types.ts";
import { patchSetup } from "../../core/setup-state.ts";
import {
	acknowledgedOnLabel,
	CONTRACT_LEDE,
	CONTRACT_MAX_BYTES,
	CONTRACT_OPTIONS,
	contractFileOf,
	type ContractOption,
	ESCROW_GOVERNS_NOTE,
	fileSizeLabel,
	rememberContractFile,
} from "../../core/contract-terms.ts";
import { useAttachmentUpload } from "../../hooks/useAttachmentUpload.ts";
import { Field, FieldGroup, Note, Section } from "./setup-primitives.tsx";
import { DropZone, PendingFileRow } from "./SetupAttachmentsSection.tsx";
import { ContractPreviewDialog } from "./ContractPreviewDialog.tsx";
import { CustomTermsDialog, type PendingContract } from "./CustomTermsDialog.tsx";
import { SetupProtections } from "./SetupProtections.tsx";

/**
 * SetupContractSection — which agreement governs the work (Decision #671): Projective's standard
 * agreement, summarised from this configuration and previewable in a dialog, or the client's own PDF;
 * plus optional additional terms in the client's words. Stored in `projects.project_terms`, never on
 * the publicly readable project row.
 *
 * The agreements are one full-width list drawn from `CONTRACT_OPTIONS` (Decision #778): each row is a
 * real radio inside its label, so the whole row is the hit area and the list is one keyboard group
 * with the browser's own arrow keys, and the chosen row carries a tick rather than a radio dot. The
 * standard row's preview is an eye button beside the label, never inside it. The rows are controls
 * and carry the section's only borders (§B.4).
 *
 * A custom contract is a PDF of at most 10 MB, uploaded or picked from the library. Before one is
 * attached, the custom-terms statement says what the contract cannot override; confirming it attaches
 * the file and the save stores who confirmed and when. Choosing a custom contract and not attaching
 * one, or holding one whose statement was never confirmed, is a publish blocker
 * (`contractPublishBlocker`), stated here before the gate does. Whatever the contract says, escrow
 * holds, payouts and Fair Exit run on Projective's Escrow Terms, and the section says so as a fact.
 *
 * It closes on the protections the engagement runs under and the way to read the agreement
 * ({@link SetupProtections}, Decision #781), which the Publish dialog confirms in the same words.
 */

// #region Constants
/** The asset picker requester id the contract field opens the library under. */
export const CONTRACT_PICKER = "psu-contract";

const LEDE_ID = "psu-contract-lede";
// #endregion

// #region Option row
function OptionRow(
	props: {
		option: ContractOption;
		selected: boolean;
		onSelect: () => void;
		onPreview: () => void;
	},
): JSX.Element {
	const { option } = props;
	const id = `psu-contract-${option.source}`;
	return (
		<div
			class="psu-contract-row"
			data-selected={props.selected || undefined}
			data-previewable={option.previewable || undefined}
		>
			<label class="psu-contract-row__choice" for={id}>
				<input
					id={id}
					type="radio"
					name="psu-contract-source"
					class="psu-contract-row__input psu-visually-hidden"
					value={option.source}
					checked={props.selected}
					onChange={props.onSelect}
				/>
				<span class="psu-contract-row__glyph" aria-hidden="true">
					<Icon name={option.icon} />
				</span>
				<span class="psu-contract-row__text">
					<span class="psu-contract-row__title">{option.title}</span>
					<span class="psu-contract-row__body">{option.body}</span>
				</span>
				<span class="psu-contract-row__tick" aria-hidden="true">
					{props.selected && <Icon name="check" size="sm" />}
				</span>
			</label>
			{option.previewable && (
				<button
					type="button"
					class="psu-contract-row__preview"
					aria-label={`Preview the ${option.title}`}
					title="Preview"
					onClick={props.onPreview}
				>
					<Icon name="eye" />
				</button>
			)}
		</div>
	);
}
// #endregion

// #region Section
export function ContractSection({ setup }: { setup: ProjectSetup }): JSX.Element {
	const rules = setup.rules;
	const custom = rules.contractSource === "custom";
	const previewOpen = useSignal(false);
	// The statement dialog, and what confirming it attaches (or, for a held file, confirms).
	const statementOpen = useSignal(false);
	const pendingContract = useSignal<PendingContract | null>(null);
	// Open while there is text, or once the owner has asked for the box; "Remove" closes and clears it.
	// Seeded from the stored text, so emptying the box while typing does not snatch it away.
	const addendumAsked = useSignal(Boolean(rules.contractAddendum?.trim()));
	const status = useSignal<string | null>(null);
	const file = contractFileOf(setup);
	const held = custom && rules.contractDocumentId !== null;
	const confirmed = held && rules.contractAcknowledged === true;
	const confirmedOn = confirmed ? acknowledgedOnLabel(setup.contractAcknowledgedAt) : null;
	const addendumOpen = addendumAsked.value || Boolean(rules.contractAddendum?.trim());

	/** Attach a document the client has just confirmed the statement for. */
	const attach = (doc: ProjectAttachment) => {
		rememberContractFile(doc);
		status.value = null;
		patchSetup({
			rules: { contractSource: "custom", contractDocumentId: doc.id, contractAcknowledged: true },
		});
	};

	const uploads = useAttachmentUpload({
		room: () => (setup.rules.contractDocumentId ? 0 : 1),
		onLanded: (assets) => {
			const doc = assets[0];
			if (doc) attach({ id: doc.id, name: doc.name, sizeBytes: doc.sizeBytes });
		},
	});
	const pending = uploads.pending.value;

	/** Show the statement first; nothing is uploaded or attached until the client confirms it. */
	const askToConfirm = (next: PendingContract) => {
		pendingContract.value = next;
		statementOpen.value = true;
	};

	const onConfirmed = (confirmedContract: PendingContract) => {
		if (confirmedContract.kind === "upload") uploads.send([confirmedContract.file]);
		else if (confirmedContract.kind === "pick") attach(confirmedContract.doc);
		else patchSetup({ rules: { contractAcknowledged: true } });
	};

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
		askToConfirm({ kind: "upload", file: picked, name: picked.name });
	};

	const onFileInput = (event: TargetedEvent<HTMLInputElement>) => {
		const picked = event.currentTarget.files;
		if (picked && picked.length > 0) sendContract([picked[0]]);
		event.currentTarget.value = "";
	};

	const choose = (source: ContractSource) =>
		patchSetup({
			rules: {
				contractSource: source,
				// Back on the standard terms the document is dropped, as the save stores it
				// (`ck_project_terms_document`): a kept id would read on the next open as a contract in
				// force. Its confirmation goes with it, as the door clears the stamp.
				contractDocumentId: source === "custom" ? rules.contractDocumentId : null,
				...(source === "custom" ? {} : { contractAcknowledged: false }),
			},
		});

	const size = fileSizeLabel(file?.sizeBytes);

	return (
		<Section sectionKey="contract" title="Contract">
			<p class="psu-contract__lede" id={LEDE_ID}>{CONTRACT_LEDE}</p>

			<div
				class="psu-contract__list"
				role="radiogroup"
				aria-label="Agreement"
				aria-describedby={LEDE_ID}
			>
				{CONTRACT_OPTIONS.map((option) => (
					<OptionRow
						key={option.source}
						option={option}
						selected={(custom ? "custom" : "platform") === option.source}
						onSelect={() => choose(option.source)}
						onPreview={() => (previewOpen.value = true)}
					/>
				))}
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
									aria-label={`Preview ${file.name}`}
									title="Preview"
								>
									<Icon name="eye" size="sm" />
								</a>
								<button
									type="button"
									class="psu-stage__remove"
									aria-label={`Remove ${file.name}`}
									onClick={() =>
										patchSetup({
											rules: { contractDocumentId: null, contractAcknowledged: false },
										})}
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
					{held && !confirmed && (
						<div class="psu-contract__confirm">
							<Note>
								Confirm the custom-terms statement for this contract. The project cannot be
								published until you do.
							</Note>
							<button
								type="button"
								class="psu-add psu-add--sm"
								onClick={() =>
									askToConfirm({ kind: "held", name: file?.name ?? "Your contract (PDF)" })}
							>
								Review the statement
							</button>
						</div>
					)}
					{confirmed && (
						<p class="psu-contract__confirmed">
							<Icon name="check" size="sm" />
							{confirmedOn
								? `You confirmed the custom-terms statement on ${confirmedOn}.`
								: "You confirmed the custom-terms statement."}
						</p>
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

			<FieldGroup id="psu-contract-protections-head" label="Protections">
				<SetupProtections setup={setup} onViewTerms={() => (previewOpen.value = true)} />
			</FieldGroup>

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
					askToConfirm({
						kind: "pick",
						name: doc.name,
						doc: { id: doc.id, name: doc.name, sizeBytes: doc.sizeBytes ?? null },
					});
				}}
			/>
			<ContractPreviewDialog open={previewOpen} setup={setup} />
			<CustomTermsDialog
				open={statementOpen}
				pending={pendingContract}
				onConfirm={onConfirmed}
			/>
		</Section>
	);
}
// #endregion
