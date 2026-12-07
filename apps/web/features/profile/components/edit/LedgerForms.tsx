import type { JSX } from "preact";
import { useMemo, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import {
	Button,
	Checkbox,
	EntityCombobox,
	FormControl,
	MonthPicker,
	parseMonthValue,
	Textarea,
	toMonthValue,
} from "@projective/ui/fields";
import { Icon, type IconName } from "@projective/ui/icons";
import type {
	CertificationEdit,
	DirectoryKind,
	DirectoryOption,
	EducationEdit,
	ExperienceEdit,
} from "@projective/types/profile";
import type { LedgerDraft } from "../../core/owner-experience.ts";
import { directorySearch } from "../../core/directory-search.ts";
import { CREDENTIAL_ACCEPT, uploadCredentialFile } from "../../core/credential-upload.ts";
import { Field } from "./ListEditors.tsx";

/**
 * LedgerForms — the fields of one Experience-section row (a role, a qualification, a certification),
 * shared by the row's inline editor and the Add dialog so both ask the same questions in the same
 * order. `errors` is keyed by the row's own field names (`owner-experience.ts` `rowErrors`).
 *
 * The school, employer, issuer and certification fields, and the word fields beside them, suggest
 * from the profile directories as the owner types (Decision #694). A pick is a MATCH — the row's logo
 * and a known name — never a verification; typing over a picked name drops the match, and anything
 * typed is as valid as anything picked.
 */
export interface LedgerFieldsProps<T> {
	row: T;
	errors: Readonly<Record<string, string>>;
	update: (patch: Partial<T>) => void;
	/** The profile owner's user id: the library a certificate file is filed in. */
	ownerId?: string;
}

// #region Directory fields

/** A labelled free-text field that suggests from one directory. */
function DirectoryField(
	props: {
		label: string;
		kind: DirectoryKind;
		value: string;
		onText: (text: string) => void;
		onPick: (option: DirectoryOption) => void;
		error?: string;
		placeholder?: string;
		required?: boolean;
		/** The logo stand-in; absent for a word list, which draws no pictures. */
		fallbackIcon?: IconName;
		/** Show the list on focus — a short, curated list worth browsing. */
		openOnFocus?: boolean;
		/** Narrows a certification search to the picked issuer, read on every search. */
		issuer?: () => string | null | undefined;
		class?: string;
	},
): JSX.Element {
	const issuer = useRef(props.issuer);
	issuer.current = props.issuer;
	const search = useMemo(() => directorySearch(props.kind, () => issuer.current?.()), [props.kind]);
	return (
		<FormControl
			label={props.label}
			error={props.error}
			status={props.error ? "invalid" : "default"}
			required={props.required}
			class={props.class}
		>
			{({ id, describedBy, status, required }) => (
				<EntityCombobox
					id={id}
					aria-describedby={describedBy}
					status={status}
					required={required}
					value={props.value}
					placeholder={props.placeholder}
					fluid
					size="sm"
					textOnly={!props.fallbackIcon}
					fallbackIcon={props.fallbackIcon}
					openOnFocus={props.openOnFocus}
					search={search}
					onTextChange={props.onText}
					onPick={(option) => props.onPick(option as DirectoryOption)}
				/>
			)}
		</FormControl>
	);
}

// #endregion

// #region Month fields

/** A row's stored year + month as the picker's value: `"2019-03"`, `"2019"`, or `""`. */
function monthValueOf(year: string | null | undefined, month: number | null | undefined): string {
	if (!year || !/^\d{4}$/.test(year)) return "";
	return toMonthValue({ year: Number(year), month: month ?? null });
}

/**
 * This month, the latest a role can start or end and a certificate can be issued: a career history
 * records what has happened. An expiry is not capped.
 */
function currentMonthValue(): string {
	const now = new Date();
	return toMonthValue({ year: now.getFullYear(), month: now.getMonth() + 1 });
}

/** How far ahead a qualification's dates may run: a place starts next autumn, a degree ends in 2030. */
const STUDY_YEARS_AHEAD = 7;

/** This month, {@link STUDY_YEARS_AHEAD} years on: the latest a qualification can start or end. */
function latestStudyMonthValue(): string {
	const now = new Date();
	return toMonthValue({ year: now.getFullYear() + STUDY_YEARS_AHEAD, month: now.getMonth() + 1 });
}

/** A labelled month-and-year field bound to one side of a ledger row's dates. */
function MonthField(
	props: {
		label: string;
		value: string;
		onValue: (parts: { year: string | null; month: number | null }) => void;
		error?: string;
		placeholder: string;
		min?: string;
		max?: string;
		required?: boolean;
	},
): JSX.Element {
	return (
		<FormControl
			label={props.label}
			error={props.error}
			status={props.error ? "invalid" : "default"}
			required={props.required}
		>
			{({ id, describedBy, status, required }) => (
				<MonthPicker
					id={id}
					aria-describedby={describedBy}
					status={status}
					required={required}
					value={props.value}
					min={props.min}
					max={props.max}
					placeholder={props.placeholder}
					fluid
					size="sm"
					onValueChange={(v) => {
						const parts = parseMonthValue(v);
						props.onValue({
							year: parts ? String(parts.year) : null,
							month: parts?.month ?? null,
						});
					}}
				/>
			)}
		</FormControl>
	);
}

// #endregion

/** A role. Its dates are a month and a year, as a qualification's and a certification's (#695). */
export function ExperienceFields(
	{ row, errors, update }: LedgerFieldsProps<ExperienceEdit>,
): JSX.Element {
	const start = monthValueOf(row.startYear, row.startMonth);
	const thisMonth = currentMonthValue();
	return (
		<div class="pf-rows__grid">
			<DirectoryField
				label="Role"
				kind="roles"
				required
				openOnFocus
				value={row.role}
				placeholder="Senior product designer"
				error={errors.role}
				onText={(v) => update({ role: v })}
				onPick={(o) => update({ role: o.label })}
			/>
			<DirectoryField
				label="Company or client"
				kind="organizations"
				required
				fallbackIcon="building"
				value={row.orgName}
				placeholder="The studio, company or client"
				error={errors.orgName}
				onText={(v) =>
					update({ orgName: v, organizationId: null, businessId: null, logo: undefined })}
				onPick={(o) =>
					update({
						orgName: o.label,
						organizationId: o.source === "business" ? null : o.id,
						businessId: o.source === "business" ? o.id : null,
						logo: o.logo,
					})}
			/>
			<MonthField
				label="From"
				required
				value={start}
				max={thisMonth}
				placeholder="Mar 2019"
				error={errors.startYear ?? errors.startMonth}
				onValue={({ year, month }) => update({ startYear: year ?? "", startMonth: month })}
			/>
			{!row.isCurrent && (
				<MonthField
					label="To"
					value={monthValueOf(row.endYear, row.endMonth)}
					min={start || undefined}
					max={thisMonth}
					placeholder="Jun 2023"
					error={errors.endYear ?? errors.endMonth}
					onValue={({ year, month }) => update({ endYear: year, endMonth: month })}
				/>
			)}
			<Checkbox
				class="pf-rows__check"
				value={row.isCurrent}
				label="I work here now"
				onValueChange={(v) =>
					update({
						isCurrent: v,
						endYear: v ? null : row.endYear,
						endMonth: v ? null : row.endMonth,
					})}
			/>
			<FormControl label="What you did" class="pf-rows__wide" error={errors.summary} collapseHint>
				{({ id, describedBy }) => (
					<Textarea
						id={id}
						aria-describedby={describedBy}
						value={row.summary}
						maxLength={600}
						rows={3}
						autoResize
						fluid
						size="sm"
						placeholder="What you owned, what you shipped, and what changed because of it."
						onValueChange={(v) => update({ summary: v })}
					/>
				)}
			</FormControl>
		</div>
	);
}

/**
 * A qualification. Its end may be one still to come (an expected graduation, up to
 * {@link STUDY_YEARS_AHEAD} years on), or none at all: "I'm still studying" hides To and stores no
 * end, which reads "Sep 2024 – Present", as a role's "I work here now" does. The box is not stored —
 * a qualification with no end IS one in progress — so an existing row with no end opens ticked, and
 * a new one opens unticked.
 */
export function EducationFields(
	{ row, errors, update }: LedgerFieldsProps<EducationEdit>,
): JSX.Element {
	const start = monthValueOf(row.startYear, row.startMonth);
	const latest = latestStudyMonthValue();
	const studying = useSignal(!!row.id && !row.endYear);
	return (
		<div class="pf-rows__grid">
			<DirectoryField
				label="School"
				kind="universities"
				required
				fallbackIcon="graduation-cap"
				class="pf-rows__wide"
				value={row.school}
				placeholder="University, college or school"
				error={errors.school}
				onText={(v) => update({ school: v, universityId: null, logo: undefined })}
				onPick={(o) => update({ school: o.label, universityId: o.id, logo: o.logo })}
			/>
			<DirectoryField
				label="Qualification"
				kind="qualifications"
				required
				openOnFocus
				value={row.credential}
				placeholder="BSc, Diploma…"
				error={errors.credential}
				onText={(v) => update({ credential: v })}
				onPick={(o) => update({ credential: o.label })}
			/>
			<DirectoryField
				label="Field of study"
				kind="fields"
				openOnFocus
				value={row.field}
				placeholder="Interaction design"
				error={errors.field}
				onText={(v) => update({ field: v })}
				onPick={(o) => update({ field: o.label })}
			/>
			<MonthField
				label="From"
				required
				value={start}
				max={latest}
				placeholder="Sep 2015"
				error={errors.startYear ?? errors.startMonth}
				onValue={({ year, month }) => update({ startYear: year ?? "", startMonth: month })}
			/>
			{!studying.value && (
				<MonthField
					label="To"
					value={monthValueOf(row.endYear, row.endMonth)}
					min={start || undefined}
					max={latest}
					placeholder="Jun 2018"
					error={errors.endYear ?? errors.endMonth}
					onValue={({ year, month }) => update({ endYear: year, endMonth: month })}
				/>
			)}
			<Checkbox
				class="pf-rows__check"
				value={studying.value}
				label="I'm still studying"
				onValueChange={(v) => {
					studying.value = v;
					if (v) update({ endYear: null, endMonth: null });
				}}
			/>
		</div>
	);
}

/**
 * A certification. The issuer comes first, so its catalogue can follow: picking "MongoDB" offers
 * MongoDB's own certifications, and picking a certification with no issuer yet fills both. Its
 * verified mark is the platform's, shown and never edited.
 */
export function CertificationFields(
	{ row, errors, update, ownerId }: LedgerFieldsProps<CertificationEdit>,
): JSX.Element {
	const issued = monthValueOf(row.issuedYear, row.issuedMonth);
	return (
		<div class="pf-rows__grid">
			<DirectoryField
				label="Issued by"
				kind="issuers"
				required
				openOnFocus
				fallbackIcon="award"
				value={row.issuer}
				placeholder="The body that awarded it"
				error={errors.issuer}
				onText={(v) => update({ issuer: v, issuerId: null, catalogId: null, logo: undefined })}
				onPick={(o) =>
					update({
						issuer: o.label,
						issuerId: o.id,
						logo: o.logo,
						// A catalogue pick belongs to one issuer; a different issuer drops it.
						catalogId: o.id === row.issuerId ? row.catalogId : null,
					})}
			/>
			<DirectoryField
				label="Certification"
				kind="certifications"
				required
				openOnFocus={!!row.issuerId}
				fallbackIcon="award"
				issuer={() => row.issuerId}
				value={row.name}
				placeholder="Its name, as the certificate gives it"
				error={errors.name}
				onText={(v) => update({ name: v, catalogId: null })}
				onPick={(o) =>
					update({
						name: o.label,
						catalogId: o.id,
						...(o.issuer
							? { issuer: o.issuer.name, issuerId: o.issuer.id, logo: o.issuer.logo }
							: {}),
					})}
			/>
			<MonthField
				label="Issued"
				required
				value={issued}
				max={currentMonthValue()}
				placeholder="Mar 2022"
				error={errors.issuedYear ?? errors.issuedMonth}
				onValue={({ year, month }) => update({ issuedYear: year ?? "", issuedMonth: month })}
			/>
			<MonthField
				label="Expires"
				value={monthValueOf(row.expiresYear, row.expiresMonth)}
				min={issued || undefined}
				placeholder="Leave empty if it doesn't expire"
				error={errors.expiresYear ?? errors.expiresMonth}
				onValue={({ year, month }) => update({ expiresYear: year, expiresMonth: month })}
			/>
			<Field
				label="Credential ID"
				value={row.credentialId ?? ""}
				maxLength={120}
				placeholder="As printed on the certificate"
				error={errors.credentialId}
				onValue={(v) => update({ credentialId: v.trim() ? v : null })}
			/>
			<Field
				label="Credential link"
				value={row.credentialUrl ?? ""}
				maxLength={500}
				placeholder="https://…"
				error={errors.credentialUrl}
				onValue={(v) => update({ credentialUrl: v.trim() || null })}
			/>
			{ownerId && (
				<CertificateFile
					ownerId={ownerId}
					proof={row.proofFileId
						? row.proof ?? { id: row.proofFileId, name: "Certificate", mimeType: "" }
						: null}
					error={errors.proofFileId}
					onChange={(proof) =>
						update({ proofFileId: proof?.id ?? null, proof: proof ?? undefined })}
				/>
			)}
			{row.verified && (
				<p class="pf-rows__verified">
					<Icon name="seal-check" size="xs" filled aria-hidden />{" "}
					Verified by Projective. Changing the name or issuer removes this until it's checked again.
				</p>
			)}
		</div>
	);
}

/** An attached certificate, as the editor shows it. */
interface ProofFile {
	id: string;
	name: string;
	mimeType: string;
}

/**
 * The certificate itself (Decision #694 (D)): one PDF or image, uploaded into the owner's private
 * library and kept with the row as their own proof. A visitor never sees it or learns it exists.
 */
function CertificateFile(
	props: {
		ownerId: string;
		proof: ProofFile | null;
		error?: string;
		onChange: (proof: ProofFile | null) => void;
	},
): JSX.Element {
	const input = useRef<HTMLInputElement>(null);
	const progress = useSignal<number | null>(null);
	const problem = useSignal<string | null>(null);
	const uploading = progress.value !== null;

	async function attach(file: File): Promise<void> {
		problem.value = null;
		progress.value = 0;
		const res = await uploadCredentialFile(file, props.ownerId, (f) => (progress.value = f));
		progress.value = null;
		if (!res.ok) {
			problem.value = res.message;
			return;
		}
		props.onChange({ id: res.fileId, name: res.name, mimeType: res.mimeType });
	}

	const error = problem.value ?? props.error;
	return (
		<FormControl
			label="Certificate file"
			hint="A PDF, PNG or JPG of the certificate, up to 10 MB. It stays in your private files: only you can see it."
			error={error ?? undefined}
			status={error ? "invalid" : "default"}
			class="pf-rows__wide"
		>
			{({ id, describedBy }) => (
				<div class="pf-cert-file">
					<input
						ref={input}
						id={id}
						type="file"
						accept={CREDENTIAL_ACCEPT}
						class="pf-cert-file__input"
						aria-describedby={describedBy}
						tabIndex={-1}
						onChange={(e) => {
							const file = e.currentTarget.files?.[0];
							e.currentTarget.value = "";
							if (file) void attach(file);
						}}
					/>
					{props.proof
						? (
							<span class="pf-cert-file__name">
								<Icon name="document" size="xs" aria-hidden />
								<span class="pf-cert-file__text">{props.proof.name}</span>
							</span>
						)
						: null}
					<Button
						variant="outlined"
						severity="neutral"
						size="sm"
						icon={<Icon name="upload" />}
						loading={uploading}
						onClick={() => input.current?.click()}
					>
						{uploading
							? `Uploading ${Math.round((progress.value ?? 0) * 100)}%`
							: props.proof
							? "Replace"
							: "Attach certificate"}
					</Button>
					{props.proof && !uploading
						? (
							<Button
								variant="text"
								size="sm"
								class="pf-edit__ghost"
								onClick={() => props.onChange(null)}
							>
								Remove
							</Button>
						)
						: null}
				</div>
			)}
		</FormControl>
	);
}

/** The fields for the draft's ledger; every change hands back the whole draft. */
export function LedgerDraftFields(
	{ draft, errors, onChange, ownerId }: {
		draft: LedgerDraft;
		errors: Readonly<Record<string, string>>;
		onChange: (next: LedgerDraft) => void;
		/** The profile owner's user id, for a certificate file's library. */
		ownerId?: string;
	},
): JSX.Element {
	switch (draft.ledger) {
		case "experience":
			return (
				<ExperienceFields
					row={draft.row}
					errors={errors}
					update={(patch) => onChange({ ledger: "experience", row: { ...draft.row, ...patch } })}
				/>
			);
		case "education":
			return (
				<EducationFields
					row={draft.row}
					errors={errors}
					update={(patch) => onChange({ ledger: "education", row: { ...draft.row, ...patch } })}
				/>
			);
		case "certifications":
			return (
				<CertificationFields
					row={draft.row}
					errors={errors}
					ownerId={ownerId}
					update={(patch) =>
						onChange({ ledger: "certifications", row: { ...draft.row, ...patch } })}
				/>
			);
	}
}
