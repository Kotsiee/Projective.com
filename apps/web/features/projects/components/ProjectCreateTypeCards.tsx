import type { JSX } from "preact";
import type { Ref } from "preact";
import { Icon } from "@projective/ui/icons";
import { ChoiceCardBody, ChoiceCardGrid } from "@projective/ui/fields";
import type { ProjectTypeChoice } from "../types/projects-types.ts";
import { DELIVERY_MODEL_LABEL, DeliveryModelField } from "@web/components/DeliveryModelField.tsx";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { PROJECT_DELIVERY_MODELS, PROJECT_MODEL_HELP } from "@web/utils/delivery-models.ts";

/**
 * ProjectCreateTypeCards — the delivery model in both of {@link ProjectCreateModal}'s pacings (the
 * shared {@link DeliveryModelField} on the single screen, the same cards as buttons on the profile's
 * first step), and the read-only invited-freelancer row. Pure renderers: every choice is handed back to the modal, which
 * owns the form state and the step it is on.
 */

// #region Vocabulary
const INVITE_ID = "pjc-invite";
// #endregion

// #region The stepped flow's first screen
/** Props for {@link TypeStepCards}. */
export interface TypeStepCardsProps {
	/** The group wrapper — the focus trap's initial scope in `stepped`. */
	cardsRef: Ref<HTMLDivElement>;
	picked: ProjectTypeChoice | null;
	onPick: (value: ProjectTypeChoice) => void;
	/** A field-keyed refusal from the write, if the server named `format`. */
	error?: string;
}

/**
 * The type step. Plain buttons in a `group`, NOT a radiogroup, and the distinction is load-bearing: a
 * radiogroup's selection follows focus, so arrowing across the cards would advance the step on every
 * key — and the shared Enter rule treats an already-chosen radio as "move to the next control", which
 * on the card the reader just stepped Back to would be a dead press. As buttons, Enter and Space are
 * the browser's own activation, and activation is exactly what this step means.
 */
export function TypeStepCards(
	{ cardsRef, picked, onPick, error }: TypeStepCardsProps,
): JSX.Element {
	return (
		<>
			<div
				ref={cardsRef}
				class="ui-choice-cards"
				role="group"
				aria-label={DELIVERY_MODEL_LABEL}
			>
				<ChoiceCardGrid count={PROJECT_DELIVERY_MODELS.length}>
					{PROJECT_DELIVERY_MODELS.map((model) => (
						<button
							key={model.value}
							type="button"
							data-type={model.value}
							class="ui-choice-card"
							aria-current={model.value === picked ? "true" : undefined}
							onClick={() => onPick(model.value)}
						>
							<ChoiceCardBody
								icon={<Icon name={model.icon} />}
								label={model.label}
								description={model.commitment}
								selected={model.value === picked}
							/>
						</button>
					))}
				</ChoiceCardGrid>
			</div>
			{error && <p class="ui-field-hint ui-field-hint--error" role="alert">{error}</p>}
		</>
	);
}
// #endregion

// #region The single flow's field
/** Props for {@link TypeSelect}. */
export interface TypeSelectProps {
	picked: ProjectTypeChoice;
	onPick: (value: ProjectTypeChoice) => void;
	error?: string;
}

/** The delivery model as one field among the others on the single-screen flow. */
export function TypeSelect({ picked, onPick, error }: TypeSelectProps): JSX.Element {
	return (
		<DeliveryModelField
			models={PROJECT_DELIVERY_MODELS}
			value={picked}
			onChange={onPick}
			help={PROJECT_MODEL_HELP}
			error={error}
		/>
	);
}
// #endregion

// #region Invited freelancer
/** Props for {@link InvitedFreelancerField}. */
export interface InvitedFreelancerFieldProps {
	name: string;
	handle: string;
	avatar?: string | null;
}

/**
 * The invited freelancer is CONTEXT, not a control: the modal was opened from this person's profile,
 * so there is no choice left to offer and a picker would only invite the client to contradict the
 * page they came from. It is rendered read-only for the same reason the checkout prints what you are
 * buying — the commitment being made should be legible at the moment it is made.
 */
export function InvitedFreelancerField(
	{ name, handle, avatar }: InvitedFreelancerFieldProps,
): JSX.Element {
	return (
		<div class="pjc__field">
			<span class="ui-field-label" id={INVITE_ID}>Invited freelancer</span>
			<div class="pjc__invitee" aria-labelledby={INVITE_ID}>
				<UserAvatar image={avatar ?? undefined} label={name} shape="circle" size="sm" />
				<span class="pjc__invitee-text">
					<span class="pjc__invitee-name">{name}</span>
					<span class="pjc__invitee-handle">{handle}</span>
				</span>
			</div>
		</div>
	);
}
// #endregion
