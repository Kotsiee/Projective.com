import type { JSX, RefObject } from "preact";
import { DropIndicator, useSortable } from "@projective/ui/dnd";
import { Button, InputText, ToggleSwitch } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { ActionMenu } from "@projective/ui/navigation";
import type { IntakeField } from "@projective/types/services";
import { INTAKE_KIND_LABELS, type IntakeNode, withKind } from "../../core/intake-model.ts";
import { QuestionFacets } from "./QuestionFacets.tsx";
import type { QuestionAudience } from "./QuestionInspector.tsx";
import { KIND_ICONS, kindMenu, PALETTE_DRAG } from "./QuestionPalette.tsx";

/** The drag type a question row carries. */
export const QUESTION_DRAG = "question";

/** The drag id of question `id`. */
export const questionDragId = (id: string) => `q:${id}`;

/** The question id a row's drag id names, or `null`. */
export function questionOfDragId(id: unknown): string | null {
	const raw = String(id);
	return raw.startsWith("q:") && raw !== END_DROP_ID ? raw.slice(2) : null;
}

/** The canvas's end zone, where a palette drop appends. */
export const END_DROP_ID = "q:end";

/** What every row is drawn with. */
export interface QuestionRowContext {
	nodes: readonly IntakeNode[];
	/** Who answers: a listing's buyers or a project's applicants, for the card's words. */
	audience: QuestionAudience;
	/** The id of the question a problem is placed on, and its sentence. */
	problem: { fieldId: string; message: string } | null;
	/** The row a drag is over, and which side of it the drop would land on. */
	seam: { id: string; side: "before" | "after" } | null;
	/** The question the inspector is showing. */
	selected: string | null;
	/** The questions drawn folded to their head. */
	collapsed: ReadonlySet<string>;
	onSelect: (id: string) => void;
	onToggle: (id: string) => void;
	onChange: (field: IntakeField) => void;
	onRemove: (id: string) => void;
	onStep: (id: string, direction: "up" | "down") => void;
}

/** The DOM id of a question's card, which the inspector and a problem point at. */
export const questionCardId = (id: string) => `cat-qb-${id}`;

/**
 * QuestionRow — one question on the builder's canvas (Decisions #525, #780), its follow-ups drawn
 * beneath it as a branch indented on a 2px hairline guide (never a nested card). The head carries the
 * drag grip, then the question's glyph, number and answer type as one control that opens the type
 * menu, then, folded, its wording; at the end a small Required switch, fold and Remove. Unfolded, the
 * card holds the wording, the hint and example answer side by side, and what its kind needs (options,
 * a number's range, how many files). Alt+Arrow Up or Down on the head moves the branch one place
 * among its siblings; pressing or focusing the card selects it for the inspector.
 */
export function QuestionRow(props: { node: IntakeNode; ctx: QuestionRowContext }): JSX.Element {
	const { node, ctx } = props;
	const { field } = node;
	const position = node.index + 1;
	const base = questionCardId(field.id);
	const prefix = node.parentId ? "Follow-up" : "Question";
	const name = field.label.trim() || `${prefix} ${position}`;
	const children = ctx.nodes.filter((n) => n.parentId === field.id);
	const problem = ctx.problem?.fieldId === field.id ? ctx.problem.message : null;
	const collapsed = ctx.collapsed.has(field.id);
	const selected = ctx.selected === field.id;
	const patch = (next: Partial<IntakeField>) => ctx.onChange({ ...field, ...next });
	const sortable = useSortable({
		id: questionDragId(field.id),
		data: { type: QUESTION_DRAG, accepts: [QUESTION_DRAG, PALETTE_DRAG] },
		roleDescription: "question",
	});
	const seam = ctx.seam?.id === field.id ? ctx.seam.side : null;
	const texty = field.kind === "text" || field.kind === "textarea";

	const onHeadKey = (e: KeyboardEvent) => {
		if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
		e.preventDefault();
		ctx.onStep(field.id, e.key === "ArrowUp" ? "up" : "down");
	};

	return (
		<li class="cat-qb__item" data-depth={node.depth}>
			<DropIndicator active={seam === "before"} />
			<div
				// oxlint-disable-next-line typescript/no-explicit-any
				ref={sortable.setNodeRef as any}
				id={base}
				class="cat-qb__question"
				data-selected={selected || undefined}
				data-collapsed={collapsed || undefined}
				data-dragging={sortable.isDragging.value || undefined}
				data-invalid={problem ? "true" : undefined}
				onFocusIn={() => ctx.onSelect(field.id)}
				onPointerDown={() => ctx.onSelect(field.id)}
			>
				<div class="cat-qb__head" onKeyDown={onHeadKey}>
					<button
						type="button"
						class="cat-offer__grip"
						aria-label={`Move ${name}`}
						aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
						aria-roledescription={sortable.attributes["aria-roledescription"]}
						tabIndex={sortable.attributes.tabIndex}
						onPointerDown={sortable.listeners.onPointerDown}
						onKeyDown={sortable.listeners.onKeyDown}
					>
						<Icon name="grip" size="xs" />
					</button>
					<ActionMenu
						model={kindMenu((kind) => ctx.onChange(withKind(field, kind)))}
						aria-label={`Answer types for ${name}`}
						placement="bottom-start"
						trigger={(api) => (
							<button
								// oxlint-disable-next-line typescript/no-explicit-any
								ref={api.ref as RefObject<HTMLButtonElement | null> as any}
								type="button"
								class="cat-qb__kind"
								aria-haspopup="menu"
								aria-expanded={api.expanded}
								aria-controls={api.panelId}
								aria-label={`${prefix} ${position}, ${
									INTAKE_KIND_LABELS[field.kind]
								}. Change the answer type`}
								onClick={api.toggle}
							>
								<Icon name={KIND_ICONS[field.kind]} size="sm" class="cat-qb__glyph" />
								<span class="cat-qb__number">{prefix} {position}</span>
								<span class="cat-qb__kind-label">{INTAKE_KIND_LABELS[field.kind]}</span>
								<Icon name="chevron-down" size="xs" class="cat-qb__kind-caret" />
							</button>
						)}
					/>
					{collapsed && (
						<span class="cat-qb__title" title={field.label.trim() || undefined}>
							{field.label.trim() || "Untitled question"}
							{children.length > 0 && (
								<span class="cat-qb__title-meta">
									{" · "}
									{children.length} {children.length === 1 ? "follow-up" : "follow-ups"}
								</span>
							)}
						</span>
					)}
					<span class="cat-qb__tools">
						<ToggleSwitch
							value={field.required}
							onValueChange={(required) => patch({ required })}
							label="Required"
							size="sm"
							class="cat-qb__required"
						/>
						<Button
							iconOnly
							icon={<Icon name={collapsed ? "chevron-right" : "chevron-down"} size="xs" />}
							severity="neutral"
							variant="outlined"
							size="sm"
							aria-label={collapsed ? `Unfold ${name}` : `Fold ${name}`}
							aria-expanded={!collapsed}
							aria-controls={`${base}-body`}
							onClick={() => ctx.onToggle(field.id)}
						/>
						<Button
							iconOnly
							icon={<Icon name="trash" size="xs" />}
							severity="danger"
							variant="outlined"
							size="sm"
							aria-label={children.length > 0
								? `Remove ${name} and its follow-ups`
								: `Remove ${name}`}
							onClick={() => ctx.onRemove(field.id)}
						/>
					</span>
				</div>

				{collapsed
					? (problem && <p class="cat-offer__problem" id={`${base}-problem`}>{problem}</p>)
					: (
						<div class="cat-qb__body" id={`${base}-body`}>
							<InputText
								id={`${base}-label`}
								value={field.label}
								onValueChange={(label) => patch({ label })}
								maxLength={120}
								placeholder={ctx.audience === "buyer"
									? "Ask the buyer something"
									: "Ask the applicant something"}
								aria-label={`${prefix} ${position}`}
								aria-describedby={problem ? `${base}-problem` : undefined}
								status={problem ? "invalid" : "default"}
								fluid
							/>
							{problem && <p class="cat-offer__problem" id={`${base}-problem`}>{problem}</p>}

							<div class="cat-offer__row cat-qb__aids">
								<div class="cat-sec__field">
									<label class="cat-sec__label" for={`${base}-hint`}>Hint</label>
									<InputText
										id={`${base}-hint`}
										value={field.hint ?? ""}
										onValueChange={(hint) => patch({ hint: hint.trim() ? hint : undefined })}
										maxLength={240}
										placeholder="A line under the question"
										fluid
									/>
								</div>
								{texty && (
									<div class="cat-sec__field">
										<label class="cat-sec__label" for={`${base}-example`}>Example answer</label>
										<InputText
											id={`${base}-example`}
											value={field.placeholder ?? ""}
											onValueChange={(placeholder) =>
												patch({ placeholder: placeholder.trim() ? placeholder : undefined })}
											maxLength={120}
											placeholder="Shown faintly in the box"
											fluid
										/>
									</div>
								)}
							</div>

							<QuestionFacets
								field={field}
								position={position}
								audience={ctx.audience}
								onChange={ctx.onChange}
							/>
						</div>
					)}
			</div>

			{children.length > 0 && (
				<ol class="cat-qb__branch" aria-label={`Follow-ups to ${name}`}>
					{children.map((child) => <QuestionRow key={child.field.id} node={child} ctx={ctx} />)}
				</ol>
			)}
			<DropIndicator active={seam === "after"} />
		</li>
	);
}
