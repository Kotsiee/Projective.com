import type { JSX } from "preact";
import { type Signal, useComputed, useSignal } from "@preact/signals";
import "../../styles/intake-fields.css";
import {
	Checkbox,
	FileUpload,
	FormControl,
	InputText,
	NumberInput,
	MultiSelect,
	type Option,
	RadioGroup,
	Select,
	SelectButton,
	Slider,
	Textarea,
	ToggleSwitch,
	type UploadFile,
} from "@projective/ui/fields";
import type {
	IntakeAnswer,
	IntakeAnswers,
	IntakeField,
	IntakeFileAnswer,
	IntakeRefusal,
} from "@projective/types/services";
import {
	INTAKE_FILE_ACCEPT,
	INTAKE_FILE_MAX_BYTES,
	INTAKE_FILES_MAX,
	INTAKE_TEXT_MAX,
	isMultiChoice,
	visibleIntakeFields,
} from "@projective/types/services";
import { uploadIntakeFile } from "../../core/intake-upload.ts";

/**
 * IntakeFields — the dynamic renderer for a seller's own requirements: one `@projective/ui`
 * control per {@link IntakeField.kind}, wired to one answers signal.
 *
 * It is a RENDERER, not a form. The field list is seller-authored data and arrives on the listing
 * (`ServiceView.intake`) or the profile (`ProfileView.hireIntake`); this component maps each kind
 * onto the control that already exists for it and reads the answer back into the record the write
 * payload carries. The rule for whether an answer is acceptable lives in the SSOT
 * (`intakeRefusal`) and is called by the MODAL, which passes the one refusal down as `refusal` so
 * the offending control paints invalid and its sentence appears beneath it — never the whole form
 * lit red at once.
 *
 * Kind → control:
 *  - `text` → `InputText` · `textarea` → `Textarea`
 *  - `number` → `NumberInput` (hold +/- to ramp, wheel to step), plus a `Slider` when the seller set
 *    both bounds and asked for one — one compound control on ONE value, so dragging the track moves the
 *    figure and typing moves the track (Decisions #424, #522); the bounds print under the track, the
 *    track rests on the seller's starting value, and an empty field shows a placeholder
 *  - `boolean` → `ToggleSwitch`
 *  - `select` → `Select` · `multiselect` → `MultiSelect`
 *  - `radio` → `RadioGroup` · `pills` → `SelectButton` (single or `multiple`) · `checkboxes` → a
 *    labelled group of `Checkbox`es
 *  - `file` → `FileUpload`: each file goes to the buyer's own library at the Link tier as it is
 *    dropped (`uploadIntakeFile`) and joins the answer once it is in; the seller is granted it only
 *    when the answer reaches them (MARKETPLACE SC13, Decisions #639, #648)
 *
 * Every control is labelled through `FormControl`, so "label in name" (WCAG 2.5.3) holds for all
 * ten kinds, and a required field carries the asterisk the wrapper draws rather than one typed
 * into the label.
 *
 * Only the questions the buyer is asked now render (`visibleIntakeFields`, Decision #522): a follow-up
 * appears under the answer that reveals it and closes again when that answer changes.
 */
export interface IntakeFieldsProps {
	fields: readonly IntakeField[];
	/** The answers, keyed by field id. Written in place on every change. */
	answers: Signal<IntakeAnswers>;
	/** The one refusal to paint, or `null`. Produced by the modal from the SSOT's own rule. */
	refusal: IntakeRefusal | null;
	disabled?: boolean;
	/** A prefix for control ids, so two intake forms on one page cannot collide. */
	idPrefix: string;
}

/**
 * Move focus to the first control a refusal painted, so a keyboard user whose attempt was refused
 * lands ON the problem rather than staying on the primary they pressed. The modal calls it from an
 * effect keyed on the refused attempt — never from the click handler, because the controls write
 * `aria-invalid` on the NEXT render and a query run inside the handler finds nothing (the Decision
 * #105 ordering). A group control (radios, pills, checkboxes) carries the mark on a wrapper that is
 * not itself focusable, so the first focusable descendant takes it. Returns `false` when nothing
 * is marked — a refusal that names no field (a stage set, a server sentence) leaves focus alone
 * and lets the notice's live region carry it.
 */
export function focusFirstRefused(root: ParentNode | null | undefined): boolean {
	const marked = root?.querySelector<HTMLElement>(
		'[aria-invalid="true"], [data-refused="true"], .ui-field--invalid',
	);
	if (!marked) return false;
	const focusable =
		'input:not([type="hidden"]), textarea, select, button, [tabindex]:not([tabindex="-1"])';
	const target = marked.matches(focusable) ? marked : marked.querySelector<HTMLElement>(focusable);
	if (!target) return false;
	target.focus();
	try {
		target.scrollIntoView({ block: "nearest" });
	} catch { /* an engine without options-form scrollIntoView — focus alone is enough */ }
	return true;
}

/**
 * Once a flow has succeeded, the primary that was pressed is gone and focus would otherwise fall
 * to `<body>` — the Decision #68 defect, where a dialog restored focus to a control that no longer
 * existed. Move it onto the success state's own action (its Done button), found from the success
 * region upward so it is the SAME dialog and never a sibling overlay's.
 */
export function focusSuccessAction(region: HTMLElement | null | undefined): void {
	const dialog = region?.closest<HTMLElement>('[role="dialog"]');
	dialog?.querySelector<HTMLElement>(".pf-split__actions button, .pf-consult__actions button")
		?.focus();
}

export function IntakeFields(
	{ fields, answers, refusal, disabled, idPrefix }: IntakeFieldsProps,
): JSX.Element | null {
	if (fields.length === 0) return null;

	function set(id: string, value: IntakeAnswer): void {
		answers.value = { ...answers.value, [id]: value };
	}

	return (
		<div class="pf-intake">
			{visibleIntakeFields(fields, answers.value).map((field) => (
				<IntakeControl
					key={field.id}
					field={field}
					answer={answers.value[field.id] ?? null}
					read={() => answers.peek()[field.id] ?? null}
					refused={refusal?.fieldId === field.id ? refusal.message : null}
					disabled={disabled}
					id={`${idPrefix}-${field.id}`}
					onChange={(value) => set(field.id, value)}
				/>
			))}
		</div>
	);
}

// #region One control
/** A placeholder that is nothing but a figure or a range of figures ("12", "1–10", "0.50"). */
const FIGURE = /^[\d\s.,–-]+$/;

/**
 * The placeholder an empty number shows — always a figure (Decision #776): the seller's own when it is
 * one, else the range, else the starting value, the lower bound or zero. The unit is the field's
 * suffix, so it is never repeated here, and a word ("or more", "e.g.") never is.
 */
export function numberPlaceholder(field: IntakeField): string {
	if (field.placeholder && FIGURE.test(field.placeholder.trim())) return field.placeholder.trim();
	if (field.min !== undefined && field.max !== undefined) return `${field.min}–${field.max}`;
	return String(field.defaultValue ?? field.min ?? 0);
}

interface IntakeControlProps {
	field: IntakeField;
	answer: IntakeAnswer;
	/** The answer as it stands now, for a control that writes after an await (a file upload). */
	read: () => IntakeAnswer;
	refused: string | null;
	disabled?: boolean;
	id: string;
	onChange: (value: IntakeAnswer) => void;
}

function optionsOf(field: IntakeField): Option[] {
	return field.options.map((o) => ({ value: o.value, label: o.label }));
}

/** A choice answer's values; a list of anything else reads as none. */
function chosenOf(answer: IntakeAnswer): string[] {
	return Array.isArray(answer) ? answer.filter((v): v is string => typeof v === "string") : [];
}

/** A file answer's files. */
function filesOf(answer: IntakeAnswer): IntakeFileAnswer[] {
	return Array.isArray(answer)
		? answer.filter((v): v is IntakeFileAnswer =>
			typeof v === "object" && v !== null && "fileId" in v
		)
		: [];
}

/** "10 MB" for the size line. */
function megabytes(bytes: number): string {
	return `${Math.round(bytes / (1024 * 1024))} MB`;
}

/**
 * One file question (MARKETPLACE SC13, Decisions #639 (1), #648): a drop zone and the queue of the
 * buyer's files. Each file uploads as it is chosen and joins the answer once it is in; one that fails
 * stays in the queue with its reason and never joins. Removing a file from the queue takes it off the
 * answer; the file itself stays in the buyer's library. The cap is the question's (`maxFiles`), and a
 * file past it is refused by the SSOT's rule like any answer.
 */
function FileIntake(
	{ field, read, refused, disabled, id, onChange }: IntakeControlProps,
): JSX.Element {
	const cap = Math.min(field.maxFiles ?? 1, INTAKE_FILES_MAX);
	// Which queued entry became which library file, so a removal finds its answer.
	const uploaded = useSignal<Record<string, string>>({});
	const limits = `${
		cap === 1 ? "One file" : `Up to ${cap} files`
	} · pictures, PDF, text, Office or ZIP · ${megabytes(INTAKE_FILE_MAX_BYTES)} each`;

	async function upload(item: UploadFile): Promise<void> {
		const done = await uploadIntakeFile(item.file);
		// FileUpload shows a thrown message on the file's own row.
		if (!done.ok) throw new Error(done.message);
		uploaded.value = { ...uploaded.value, [item.id]: done.fileId };
		const kept = filesOf(read()).filter((f) => f.fileId !== done.fileId);
		onChange([...kept, { fileId: done.fileId, name: done.name }]);
	}

	function remove(item: UploadFile): void {
		const fileId = uploaded.value[item.id];
		if (!fileId) return;
		onChange(filesOf(read()).filter((f) => f.fileId !== fileId));
	}

	return (
		<FormControl
			label={field.label}
			hint={[field.hint, limits].filter(Boolean).join(" · ")}
			error={refused ?? undefined}
			status={refused ? "invalid" : "default"}
			required={field.required}
			class="pf-intake__field"
		>
			{(a) => (
				<FileUpload
					id={id}
					aria-label={field.label}
					aria-describedby={a.describedBy}
					mode="advanced"
					multiple={cap > 1}
					accept={INTAKE_FILE_ACCEPT}
					maxFileSize={INTAKE_FILE_MAX_BYTES}
					auto
					// No Choose / Upload / Clear bar: the drop zone is the chooser (a labelled button), a file
					// uploads as it is chosen, and the dialog keeps its one filled control.
					headerTemplate={() => <span hidden />}
					customUpload={(item) => upload(item)}
					onRemove={remove}
					disabled={disabled}
				/>
			)}
		</FormControl>
	);
}

/**
 * One number question: the field and, when offered, the slider, bound to ONE signal so either moves
 * the other. The answer is mirrored into a signal rather than handed over raw, because a field control
 * seeds from a raw value once and would otherwise keep showing its first figure.
 */
function NumberIntake({ field, answer, refused, disabled, id, onChange }: IntakeControlProps): JSX.Element {
	const value = typeof answer === "number" ? answer : null;
	const mirror = useSignal<number | null>(value);
	if (mirror.peek() !== value) mirror.value = value;
	const bounded = field.min !== undefined && field.max !== undefined;
	const slider = bounded && !!field.slider;
	const rest = field.defaultValue ?? field.min ?? 0;
	const track = useComputed(() => mirror.value ?? rest);
	const withUnit = (v: number) => `${v}${field.unit ? ` ${field.unit}` : ""}`;
	return (
		<FormControl
			label={field.label}
			hint={field.hint}
			error={refused ?? undefined}
			status={refused ? "invalid" : "default"}
			required={field.required}
			class="pf-intake__field"
		>
			{(a) => (
				<div class="pf-intake__number" data-slider={slider ? "true" : undefined}>
					<NumberInput
						id={id}
						aria-describedby={a.describedBy}
						status={a.status}
						required={a.required}
						value={mirror}
						onValueChange={(v) => onChange(v)}
						min={field.min}
						max={field.max}
						step={field.step ?? 1}
						maxFractionDigits={Number.isInteger(field.step ?? 1) ? 0 : undefined}
						suffix={field.unit}
						placeholder={numberPlaceholder(field)}
						icon={slider ? undefined : "list-numbers"}
						enableIconScrub={!slider}
						disabled={disabled}
						fluid={!slider}
						class={slider ? "pf-intake__numberinput" : undefined}
					/>
					{slider && (
						<div class="pf-intake__range">
							<Slider
								aria-label={field.label}
								aria-describedby={a.describedBy}
								value={track}
								onValueChange={(v) => onChange(Array.isArray(v) ? v[0] : v)}
								min={field.min}
								max={field.max}
								step={field.step ?? 1}
								disabled={disabled}
								formatValue={withUnit}
							/>
							<span class="pf-intake__bounds" aria-hidden="true">
								<span>{withUnit(field.min!)}</span>
								<span>{withUnit(field.max!)}</span>
							</span>
						</div>
					)}
				</div>
			)}
		</FormControl>
	);
}

function IntakeControl(props: IntakeControlProps): JSX.Element {
	const { field, answer, refused, disabled, id, onChange } = props;
	const status = refused ? "invalid" : "default";
	const common = {
		label: field.label,
		hint: field.hint,
		error: refused ?? undefined,
		status,
		required: field.required,
		class: "pf-intake__field",
	} as const;

	switch (field.kind) {
		case "text":
			return (
				<FormControl {...common}>
					{(a) => (
						<InputText
							id={id}
							aria-describedby={a.describedBy}
							status={a.status}
							required={a.required}
							value={typeof answer === "string" ? answer : ""}
							onValueChange={(v) => onChange(v)}
							placeholder={field.placeholder}
							maxLength={field.maxLength ?? INTAKE_TEXT_MAX}
							disabled={disabled}
							fluid
						/>
					)}
				</FormControl>
			);

		case "textarea":
			return (
				<FormControl {...common}>
					{(a) => (
						<Textarea
							id={id}
							aria-describedby={a.describedBy}
							status={a.status}
							required={a.required}
							value={typeof answer === "string" ? answer : ""}
							onValueChange={(v) => onChange(v)}
							placeholder={field.placeholder}
							rows={3}
							maxRows={8}
							autoResize
							maxLength={field.maxLength ?? INTAKE_TEXT_MAX}
							disabled={disabled}
							fluid
						/>
					)}
				</FormControl>
			);

		case "number":
			return <NumberIntake {...props} />;

		case "boolean":
			return (
				<FormControl
					hint={field.hint}
					error={refused ?? undefined}
					status={status}
					class="pf-intake__field"
				>
					{(a) => (
						<ToggleSwitch
							id={id}
							aria-describedby={a.describedBy}
							label={field.label}
							value={answer === true}
							onValueChange={(v) => onChange(v)}
							disabled={disabled}
						/>
					)}
				</FormControl>
			);

		case "select":
			return (
				<FormControl {...common}>
					{(a) => (
						<Select
							id={id}
							aria-describedby={a.describedBy}
							status={a.status}
							required={a.required}
							options={optionsOf(field)}
							value={typeof answer === "string" ? answer : ""}
							onValueChange={(v) => onChange(v || null)}
							placeholder={field.placeholder ?? "Choose one"}
							disabled={disabled}
							fluid
						/>
					)}
				</FormControl>
			);

		case "multiselect":
			return (
				<FormControl {...common}>
					{(a) => (
						<MultiSelect
							id={id}
							aria-describedby={a.describedBy}
							status={a.status}
							required={a.required}
							options={optionsOf(field)}
							value={chosenOf(answer)}
							onValueChange={(v) => onChange(v)}
							placeholder={field.placeholder ?? "Choose any"}
							display="chip"
							disabled={disabled}
							fluid
						/>
					)}
				</FormControl>
			);

		case "radio":
			return (
				<FormControl {...common}>
					{(a) => (
						<RadioGroup
							id={id}
							aria-label={field.label}
							aria-describedby={a.describedBy}
							status={a.status}
							required={a.required}
							options={optionsOf(field)}
							value={typeof answer === "string" ? answer : ""}
							onValueChange={(v) => onChange(v)}
							orientation="vertical"
							disabled={disabled}
						/>
					)}
				</FormControl>
			);

		case "pills": {
			const multiple = isMultiChoice(field);
			return (
				<FormControl {...common}>
					{(a) => (
						<SelectButton
							id={id}
							aria-label={field.label}
							aria-describedby={a.describedBy}
							status={a.status}
							required={a.required}
							options={optionsOf(field)}
							multiple={multiple}
							value={multiple ? chosenOf(answer) : (typeof answer === "string" ? answer : "")}
							onValueChange={(v) => onChange(Array.isArray(v) ? v : v || null)}
							disabled={disabled}
							class="pf-intake__pills"
						/>
					)}
				</FormControl>
			);
		}

		case "file":
			return <FileIntake {...props} />;

		case "checkboxes": {
			const chosen = chosenOf(answer);
			const toggle = (value: string, on: boolean) => {
				const next = on
					? [...chosen.filter((v) => v !== value), value]
					: chosen.filter((v) => v !== value);
				// Keep the seller's own option order so the answer reads the way the list does.
				onChange(field.options.map((o) => o.value).filter((v) => next.includes(v)));
			};
			return (
				<FormControl {...common}>
					{(a) => (
						<div
							id={id}
							role="group"
							aria-label={field.label}
							aria-describedby={a.describedBy}
							class="pf-intake__checks"
						>
							{field.options.map((option) => (
								<Checkbox
									key={option.value}
									label={option.label}
									value={chosen.includes(option.value)}
									onValueChange={(on) => toggle(option.value, on)}
									status={a.status}
									disabled={disabled}
								/>
							))}
						</div>
					)}
				</FormControl>
			);
		}
	}
}
// #endregion
