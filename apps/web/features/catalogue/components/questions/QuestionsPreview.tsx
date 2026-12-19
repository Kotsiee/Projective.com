import type { JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Dialog } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { MoneyView } from "@projective/ui/display/money";
import {
	emptyIntakeAnswers,
	type IntakeAnswers,
	type IntakeField,
	intakePriceAdjustment,
	type IntakeRefusal,
	intakeRefusal,
} from "@projective/types/services";
import {
	focusFirstRefused,
	IntakeFields,
} from "@web/features/profile/components/hire/IntakeFields.tsx";
import type { QuestionAudience } from "./QuestionInspector.tsx";

/** Props for {@link QuestionsPreview}. */
export interface QuestionsPreviewProps {
	visible: Signal<boolean>;
	/** The questions as the builder holds them now, saved or not. */
	fields: readonly IntakeField[];
	audience: QuestionAudience;
	/** The currency the guide moves in. */
	currency: string;
	/** The builder holds changes it has not saved: the preview says it shows them. */
	unsaved: boolean;
}

const COPY: Readonly<Record<QuestionAudience, { header: string; lede: string; submit: string }>> = {
	buyer: {
		header: "Buyer checkout preview",
		lede:
			"What a buyer answers on the way to paying. Follow-ups open as their answers call for them.",
		submit: "Continue to payment",
	},
	freelancer: {
		header: "Freelancer apply preview",
		lede:
			"What a freelancer answers when they apply. Follow-ups open as their answers call for them.",
		submit: "Send application",
	},
};

/**
 * QuestionsPreview — the questions as the person answering meets them (Decision #780): the real
 * buyer-facing form (`IntakeFields`, the one checkout and the request modals draw), with its
 * follow-ups, required marks and refusals, inside a dialog over the builder. Its own answers are
 * throwaway; "Continue" runs the same rule checkout does and points at the first question it refuses.
 * A buyer preview also states how the answers move the guide price, as the quote request does.
 */
export function QuestionsPreview(props: QuestionsPreviewProps): JSX.Element {
	const { visible, fields, audience, currency } = props;
	const copy = COPY[audience];
	const answers = useSignal<IntakeAnswers>(emptyIntakeAnswers(fields));
	const refusal = useSignal<IntakeRefusal | null>(null);
	const passed = useSignal(false);
	const attempt = useSignal(0);
	const bodyRef = useRef<HTMLDivElement>(null);

	// Each opening starts from fresh answers over the questions as they are now.
	useEffect(() => {
		if (!visible.value) return;
		answers.value = emptyIntakeAnswers(fields);
		refusal.value = null;
		passed.value = false;
	}, [visible.value]);

	// After a refused attempt, focus lands on the question it names (Decision #105 ordering).
	useEffect(() => {
		if (attempt.value > 0 && refusal.peek()) focusFirstRefused(bodyRef.current);
	}, [attempt.value]);

	const adjustment = audience === "buyer" ? intakePriceAdjustment(fields, answers.value) : null;
	const tryContinue = () => {
		refusal.value = intakeRefusal(fields, answers.peek());
		passed.value = refusal.value === null;
		attempt.value += 1;
	};

	return (
		<Dialog
			visible={visible}
			header={copy.header}
			width="min(36rem, 94vw)"
			class="cat-qp"
			footer={
				<div class="cat-qp__footer">
					<p class="cat-qp__note" aria-live="polite">
						{passed.value
							? "Every required question is answered."
							: adjustment !== null && adjustment !== 0
							? (
								<>
									These answers move your guide by{" "}
									<MoneyView
										minor={Math.abs(adjustment)}
										currency={currency}
										sign={adjustment > 0 ? "+" : "−"}
										size="micro"
									/>.
								</>
							)
							: null}
					</p>
					<Button
						label="Start again"
						severity="neutral"
						variant="outlined"
						onClick={() => {
							answers.value = emptyIntakeAnswers(fields);
							refusal.value = null;
							passed.value = false;
						}}
					/>
					<Button label={copy.submit} onClick={tryContinue} />
				</div>
			}
		>
			<div class="cat-qp__body" ref={bodyRef}>
				<p class="cat-qp__lede">
					{copy.lede}
					{props.unsaved && " It shows your unsaved changes."}
				</p>
				{fields.length === 0
					? <p class="cat-sec__hint">No questions, so this step is skipped.</p>
					: (
						<IntakeFields
							fields={fields}
							answers={answers}
							refusal={refusal.value}
							idPrefix="cat-qp"
						/>
					)}
			</div>
		</Dialog>
	);
}
