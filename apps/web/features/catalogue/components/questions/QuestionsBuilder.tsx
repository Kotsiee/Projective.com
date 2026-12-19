import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../../styles/offer.css";
import "../../styles/intake.css";
import "../../styles/question-builder.css";
import { DndContext, DragOverlay, DropIndicator, useDroppable } from "@projective/ui/dnd";
import { InlineNotice } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	INTAKE_FIELDS_MAX,
	type IntakeField,
	type IntakeFieldKind,
} from "@projective/types/services";
import {
	addFollowUp,
	branchIds,
	canAddQuestion,
	insertQuestion,
	INTAKE_KIND_LABELS,
	intakeNodes,
	intakeProblems,
	moveBranch,
	newIntakeField,
	removeBranch,
	sameIntake,
	siblingStep,
	stepBranch,
	toBranchOrder,
} from "../../core/intake-model.ts";
import { SubPageHead } from "../subpage/SubPageHead.tsx";
import {
	AddQuestionMenu,
	kindOfDragId,
	PALETTE_DRAG,
	QuestionPalette,
} from "./QuestionPalette.tsx";
import {
	END_DROP_ID,
	questionCardId,
	questionOfDragId,
	QuestionRow,
	type QuestionRowContext,
} from "./QuestionRow.tsx";
import { type QuestionAudience, QuestionInspector } from "./QuestionInspector.tsx";
import { QuestionsPreview } from "./QuestionsPreview.tsx";

const HEADING_ID = "cat-qb-h";
const NOTE_ID = "cat-qb-answered";

interface Dragging {
	question: string | null;
	kind: IntakeFieldKind | null;
}

/** What a save came back with: the questions as stored, or the sentence saying why they were not. */
export type QuestionsSaveResult = { saved: readonly IntakeField[] } | { error: string };

/** Props for {@link QuestionsBuilder}. */
export interface QuestionsBuilderProps {
	/** The questions as last saved. */
	saved: readonly IntakeField[];
	/** Unsaved questions to resume from, kept by the page while the person was elsewhere. */
	resume?: readonly IntakeField[];
	/** Hears what the builder holds unsaved after each change: the questions, or `null` once saved. */
	onHold?: (fields: IntakeField[] | null) => void;
	/** The currency a guide price is in. */
	currency: string;
	/** Who answers: a buyer on the way to paying, or a freelancer applying. Pricing is a buyer's alone. */
	audience: QuestionAudience;
	/** How many answer sets the saved questions hold. A note, never a lock (Decision #780). */
	answered: number;
	/** Save the whole list. */
	onSave: (fields: IntakeField[]) => Promise<QuestionsSaveResult>;
	title: string;
	/** One sentence on what the page decides, drawn full width under the title. */
	intro: string;
	/** Where "Back" returns to. */
	backHref: string;
	/** The way back's words, when the page is not a listing's (a project's screening questions). */
	backLabel?: string;
}

/** The canvas's end: where a dragged type lands to be added last. On an empty canvas, the whole of it. */
function EndZone(
	props: { active: boolean; disabled: boolean; children?: JSX.Element },
): JSX.Element {
	const drop = useDroppable({
		id: END_DROP_ID,
		data: { accepts: [PALETTE_DRAG] },
		disabled: props.disabled,
	});
	return (
		<div
			// oxlint-disable-next-line typescript/no-explicit-any
			ref={drop.setNodeRef as any}
			class={props.children ? "cat-qb__empty" : "cat-qb__end"}
			data-over={props.active || undefined}
		>
			{props.children ?? <DropIndicator active={props.active} />}
		</div>
	);
}

/**
 * QuestionsBuilder — a form builder for the questions someone answers before work starts (Decisions
 * #525, #780, on the `IntakeField` engine of #522): a canvas that holds only the questions, each a
 * card that folds to its head, and a right rail with the question types (press one, or drag it onto
 * the canvas) and, for the selected question, its inspector. Shared: a listing's Buyer questions
 * (audience `buyer`, with guide prices) and a project's screening questions (audience `freelancer`).
 *
 * Saved by hand (Decision #780): edits stay on the page until Save, so a run of small changes is one
 * version, and a version someone has answered is kept apart by the server. The page may keep what it
 * holds while the person is elsewhere (`onHold`) and hand it back (`resume`). Save waits until a person
 * could answer every question; Discard returns to the saved list, and leaving with changes asks first.
 * Always editable, published or not: once people have answered, a quiet note says their answers stay
 * with the questions they were asked. Preview opens the real answering form over the page.
 */
export function QuestionsBuilder(props: QuestionsBuilderProps): JSX.Element {
	const { audience } = props;
	const baseline = useSignal<IntakeField[]>(toBranchOrder(props.saved));
	const local = useSignal<IntakeField[]>(
		props.resume ? toBranchOrder(props.resume) : baseline.peek(),
	);
	const selected = useSignal<string | null>(null);
	const collapsed = useSignal<ReadonlySet<string>>(new Set());
	const saving = useSignal(false);
	const saveError = useSignal<string | null>(null);
	const savedOnce = useSignal(false);
	const showProblem = useSignal(false);
	const preview = useSignal(false);
	const dragging = useSignal<Dragging>({ question: null, kind: null });
	const seam = useSignal<QuestionRowContext["seam"]>(null);
	const overEnd = useSignal(false);

	const fields = local.value;
	const nodes = intakeNodes(fields);
	const roots = nodes.filter((n) => n.parentId === null);
	const full = !canAddQuestion(fields);
	const dirty = !sameIntake(fields, baseline.value);
	const problem = intakeProblems(fields)[0] ?? null;
	const selectedNode = nodes.find((n) => n.field.id === selected.value) ?? null;

	const dirtyRef = useRef(dirty);
	dirtyRef.current = dirty;
	useEffect(() => {
		props.onHold?.(dirty ? fields : null);
	}, [local.value, baseline.value]);
	useEffect(() => {
		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			if (!dirtyRef.current) return;
			e.preventDefault();
			e.returnValue = "";
		};
		globalThis.addEventListener("beforeunload", onBeforeUnload);
		return () => globalThis.removeEventListener("beforeunload", onBeforeUnload);
	}, []);

	const set = (next: IntakeField[]) => {
		local.value = next;
		saveError.value = null;
		savedOnce.value = false;
	};
	const focusCard = (id: string) => {
		requestAnimationFrame(() => {
			document.getElementById(`${questionCardId(id)}-label`)?.focus();
		});
	};
	const add = (kind: IntakeFieldKind, beforeId: string | null) => {
		if (full) return;
		const field = newIntakeField(kind, fields);
		set(insertQuestion(fields, field, beforeId));
		selected.value = field.id;
		focusCard(field.id);
	};

	const save = async () => {
		if (saving.peek() || !dirty) return;
		if (problem) {
			showProblem.value = true;
			const card = document.getElementById(questionCardId(problem.fieldId));
			if (card) {
				collapsed.value = new Set([...collapsed.peek()].filter((id) => id !== problem.fieldId));
				selected.value = problem.fieldId;
				focusCard(problem.fieldId);
			}
			return;
		}
		saving.value = true;
		saveError.value = null;
		const result = await props.onSave(fields);
		saving.value = false;
		if ("error" in result) {
			saveError.value = result.error;
			return;
		}
		baseline.value = toBranchOrder(result.saved);
		if (sameIntake(local.peek(), fields)) local.value = baseline.peek();
		savedOnce.value = true;
		showProblem.value = false;
	};
	const discard = () => {
		set(baseline.peek());
		showProblem.value = false;
		if (selected.peek() && !baseline.peek().some((f) => f.id === selected.peek())) {
			selected.value = null;
		}
	};

	const rootOf = (id: string): string => {
		let node = nodes.find((n) => n.field.id === id);
		while (node && node.parentId !== null) {
			const parentId: string = node.parentId;
			node = nodes.find((n) => n.field.id === parentId);
		}
		return node?.field.id ?? id;
	};
	const sameParent = (a: string, b: string) =>
		nodes.find((n) => n.field.id === a)?.parentId === nodes.find((n) => n.field.id === b)?.parentId;

	const remove = (id: string) => {
		const gone = branchIds(fields, id);
		set(removeBranch(fields, id));
		if (selected.peek() && gone.has(selected.peek() as string)) selected.value = null;
	};
	const step = (id: string, direction: "up" | "down") => set(stepBranch(fields, id, direction));

	const ctx: QuestionRowContext = {
		nodes,
		audience,
		problem: showProblem.value && problem && problem.fieldId !== "" ? problem : null,
		seam: seam.value,
		selected: selected.value,
		collapsed: collapsed.value,
		onSelect: (id) => {
			if (selected.peek() !== id) selected.value = id;
		},
		onToggle: (id) => {
			const next = new Set(collapsed.peek());
			if (next.has(id)) next.delete(id);
			else next.add(id);
			collapsed.value = next;
		},
		onChange: (next) => set(fields.map((f) => (f.id === next.id ? next : f))),
		onRemove: remove,
		onStep: step,
	};

	const allFolded = fields.length > 0 && fields.every((f) => collapsed.value.has(f.id));
	const ghost = dragging.value.kind
		? INTAKE_KIND_LABELS[dragging.value.kind]
		: dragging.value.question
		? fields.find((f) => f.id === dragging.value.question)?.label.trim() || "Question"
		: null;

	const status = saving.value
		? "Saving…"
		: saveError.value
		? saveError.value
		: showProblem.value && problem
		? "Fix the marked question to save."
		: dirty
		? "Unsaved changes"
		: savedOnce.value
		? "Saved"
		: "";

	return (
		<div
			class="cat-sub cat-sub--builder"
			onKeyDown={(e) => {
				if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
					e.preventDefault();
					void save();
				}
			}}
		>
			<SubPageHead
				title={props.title}
				intro={props.intro}
				backHref={props.backHref}
				backLabel={props.backLabel}
				headingId={HEADING_ID}
				actions={
					<div class="cat-qb-bar">
						<span
							class="cat-qb-bar__status"
							data-tone={saveError.value || (showProblem.value && problem) ? "danger" : undefined}
							role="status"
							aria-live="polite"
						>
							{status}
						</span>
						<Button
							label="Preview"
							icon={<Icon name="eye" size="xs" />}
							severity="neutral"
							variant="outlined"
							size="sm"
							aria-haspopup="dialog"
							onClick={() => (preview.value = true)}
						/>
						{dirty && (
							<Button
								label="Discard"
								severity="neutral"
								variant="outlined"
								size="sm"
								disabled={saving.value}
								onClick={discard}
							/>
						)}
						<Button
							label="Save"
							size="sm"
							disabled={!dirty}
							loading={saving.value}
							aria-keyshortcuts="Control+S"
							onClick={() => void save()}
						/>
					</div>
				}
			/>

			{props.answered > 0 && (
				<InlineNotice
					id={NOTE_ID}
					align="start"
					icon={<Icon name="info" size="sm" />}
					text={`${
						audience === "buyer" ? "Buyers" : "Freelancers"
					} have answered these questions ${props.answered} ${
						props.answered === 1 ? "time" : "times"
					}. Your changes apply from the next ${
						audience === "buyer" ? "request" : "application"
					}; answers already given stay with the questions they were asked.`}
				/>
			)}

			<DndContext
				onDragStart={(e) => {
					dragging.value = {
						question: questionOfDragId(e.active.id),
						kind: kindOfDragId(e.active.id),
					};
				}}
				onDragOver={(e) => {
					overEnd.value = e.over === END_DROP_ID;
					const over = questionOfDragId(e.over);
					const from = dragging.peek();
					if (!over) {
						seam.value = null;
					} else if (from.kind) {
						seam.value = { id: rootOf(over), side: "before" };
					} else if (from.question && from.question !== over && sameParent(from.question, over)) {
						const up = fields.findIndex((f) => f.id === over) <
							fields.findIndex((f) => f.id === from.question);
						seam.value = { id: over, side: up ? "before" : "after" };
					} else {
						seam.value = null;
					}
				}}
				onDragEnd={(e) => {
					const from = dragging.peek();
					dragging.value = { question: null, kind: null };
					seam.value = null;
					overEnd.value = false;
					if (e.canceled || e.over === null) return;
					if (from.kind) {
						add(from.kind, e.over === END_DROP_ID ? null : questionOfDragId(e.over));
						return;
					}
					const target = questionOfDragId(e.over);
					if (from.question && target) set(moveBranch(fields, from.question, target));
				}}
			>
				<div class="cat-qb">
					<section
						class="cat-qb__canvas"
						aria-labelledby={HEADING_ID}
						aria-describedby={props.answered > 0 ? NOTE_ID : undefined}
					>
						{roots.length > 0
							? (
								<>
									<div class="cat-qb__canvas-bar">
										<span class="cat-qb__count">
											{fields.length} of {INTAKE_FIELDS_MAX} questions
										</span>
										<Button
											label={allFolded ? "Unfold all" : "Fold all"}
											severity="neutral"
											variant="outlined"
											size="sm"
											onClick={() => {
												collapsed.value = allFolded ? new Set() : new Set(fields.map((f) => f.id));
											}}
										/>
									</div>
									<ol class="cat-qb__list" aria-labelledby={HEADING_ID}>
										{roots.map((node) => <QuestionRow key={node.field.id} node={node} ctx={ctx} />)}
									</ol>
									<EndZone active={overEnd.value} disabled={full} />
									{full
										? (
											<p class="cat-sec__hint">
												A list asks at most {INTAKE_FIELDS_MAX} questions.
											</p>
										)
										: (
											<div class="cat-offer__add">
												<AddQuestionMenu
													label="Add question"
													menuLabel="Question types"
													onPick={(kind) => add(kind, null)}
												/>
											</div>
										)}
								</>
							)
							: (
								<EndZone active={overEnd.value} disabled={full}>
									<>
										<span class="cat-qb__empty-mark" aria-hidden="true">
											<Icon name="list" size="md" />
										</span>
										<h3 class="cat-qb__empty-title">No questions yet</h3>
										<p class="cat-qb__empty-text">
											{audience === "buyer"
												? "Buyers can order straight away. Ask only what you need to know before you start."
												: "Freelancers can apply straight away. Ask only what you need to know to choose."}
										</p>
										<AddQuestionMenu
											label="Add your first question"
											menuLabel="Question types"
											onPick={(kind) => add(kind, null)}
										/>
										<p class="cat-sec__hint">Or drag a question type here.</p>
									</>
								</EndZone>
							)}
					</section>

					<aside class="cat-qb__rail" aria-label="Question types and settings">
						<QuestionPalette full={full} onAdd={(kind) => add(kind, null)} />
						{selectedNode
							? (
								<QuestionInspector
									node={selectedNode}
									fields={fields}
									nodes={nodes}
									currency={props.currency}
									audience={audience}
									full={full}
									canStep={{
										up: siblingStep(fields, selectedNode.field.id, "up") !== null,
										down: siblingStep(fields, selectedNode.field.id, "down") !== null,
									}}
									onChange={ctx.onChange}
									onAddFollowUp={(parentId, kind) => {
										const next = addFollowUp(fields, parentId, kind);
										if (!next) return;
										const fresh = next.find((f) => !fields.some((g) => g.id === f.id));
										set(next);
										if (fresh) {
											selected.value = fresh.id;
											focusCard(fresh.id);
										}
									}}
									onStep={step}
									onRemove={remove}
								/>
							)
							: roots.length > 0 && (
								<p class="cat-sec__hint cat-qb__rail-hint">
									Select a question to set whether it must be answered
									{audience === "buyer" ? ", how it moves your guide price" : ""}{" "}
									and when it is asked.
								</p>
							)}
					</aside>
				</div>

				<DragOverlay class="cat-qb__ghost">
					{ghost
						? (
							<span class="cat-qb__ghost-label">
								{ghost}
								{dragging.value.question ? "" : " question"}
							</span>
						)
						: null}
				</DragOverlay>
			</DndContext>

			<QuestionsPreview
				visible={preview}
				fields={fields}
				audience={audience}
				currency={props.currency}
				unsaved={dirty}
			/>
		</div>
	);
}
