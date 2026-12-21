import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { RichTextEditor } from "@projective/ui/editor";
import { AutoComplete, InputText, type Suggestion } from "@projective/ui/fields";
import { LISTING_TITLE_MAX, LISTING_TITLE_REQUIRED } from "@projective/types/catalogue";
import { DeliveryModelField } from "@web/components/DeliveryModelField.tsx";
import { LISTING_DELIVERY_MODELS, LISTING_MODEL_HELP } from "@web/utils/delivery-models.ts";
import type { ListingDetail, SkillRef } from "../../types/catalogue-types.ts";
import { edit, editDescription, saveFieldErrors } from "../../core/workspace-store.ts";
import { WorkspaceService } from "../../core/WorkspaceService.ts";
import { CreateCategoryField } from "../CreateCategoryField.tsx";
import { EditSectionFrame } from "./EditSectionFrame.tsx";
import { FieldHead } from "./FieldHead.tsx";

const SKILLS_MAX = 24;

const TITLE_ID = "cat-basics-title";
const TITLE_ERROR_ID = "cat-basics-title-error";
const DESC_ERROR_ID = "cat-basics-description-error";
const DESC_ID = "cat-basics-desc";
const SKILLS_ID = "cat-basics-skills";
const SKILLS_HINT_ID = "cat-basics-skills-hint";
const MODEL_FIXED =
	"The delivery model is fixed once published, because bookings and projects depend on it. To offer this another way, archive it and create a new listing.";

function labelOf(item: Suggestion): string {
	return typeof item === "string" ? item : item.label;
}

/**
 * BasicsSection — what the listing is, in this order (Decision #305): its title (whose visible label
 * is its accessible name), the CREATE category, for a service its delivery model, the rich
 * description, and the skills it is found under (`org.skills`, through the skills typeahead). Each
 * field's explanation sits behind a "?" beside its label. The category and the model are the New
 * listing modal's own two fields. The model can change only while the listing is a draft: once
 * published, bookings and projects depend on it, so its cards are disabled and say how to change it.
 */
export function BasicsSection(props: { listing: ListingDetail }): JSX.Element {
	const { listing } = props;
	const skillOptions = useSignal<string[]>([]);
	const skillsLoading = useSignal(false);
	const skillsNotice = useSignal<string | null>(null);
	const known = useSignal<Map<string, SkillRef>>(
		new Map(listing.skills.map((s) => [s.label, s])),
	);

	async function findSkills(q: string): Promise<void> {
		skillsLoading.value = true;
		const res = await WorkspaceService.skills(q);
		skillsLoading.value = false;
		if (!res.ok || !res.data) {
			skillOptions.value = [];
			skillsNotice.value = res.message ?? "Skills aren't available right now.";
			return;
		}
		skillsNotice.value = null;
		const next = new Map(known.peek());
		for (const skill of res.data.skills) next.set(skill.label, skill);
		known.value = next;
		skillOptions.value = res.data.skills.map((s) => s.label);
	}

	function setSkills(value: string | Suggestion[]): void {
		if (typeof value === "string") return;
		const refs = value.map(labelOf).flatMap((label) => {
			const ref = known.peek().get(label);
			return ref ? [ref] : [];
		});
		if (refs.length > SKILLS_MAX) {
			skillsNotice.value = `A listing can carry up to ${SKILLS_MAX} skills.`;
			return;
		}
		edit("skills", refs);
	}

	const isDraft = listing.status === "draft";
	// An emptied title says so at once, without waiting for the save it will refuse, and stops saying so
	// the moment there is one. Any other error is one the server refused the last save on (public copy
	// carrying a contact detail, T&S P2a).
	const refusedTitle = saveFieldErrors.value.title;
	const titleError = !listing.title.trim()
		? LISTING_TITLE_REQUIRED
		: refusedTitle === LISTING_TITLE_REQUIRED
		? undefined
		: refusedTitle;
	const descriptionError = saveFieldErrors.value.description;

	return (
		<EditSectionFrame section="basics" intro="What buyers see first, and where they find it.">
			<div class="cat-sec__field">
				<FieldHead label="Title" htmlFor={TITLE_ID} />
				<InputText
					id={TITLE_ID}
					value={listing.title}
					onValueChange={(v) => edit("title", v)}
					maxLength={LISTING_TITLE_MAX}
					status={titleError ? "invalid" : "default"}
					aria-describedby={titleError ? TITLE_ERROR_ID : undefined}
					required
					block
				/>
				{titleError
					? <p id={TITLE_ERROR_ID} class="cat-sec__error" role="alert">{titleError}</p>
					: null}
			</div>

			<CreateCategoryField
				value={listing.createCategory}
				onChange={(next) => edit("createCategory", next)}
			/>

			{listing.kind === "service" && (
				<DeliveryModelField
					models={LISTING_DELIVERY_MODELS}
					value={listing.serviceType}
					onChange={(next) => edit("serviceType", next)}
					help={LISTING_MODEL_HELP}
					locked={isDraft ? undefined : MODEL_FIXED}
				/>
			)}

			<div class="cat-sec__field">
				<FieldHead label="Description" decorative />
				<RichTextEditor
					id={DESC_ID}
					value={listing.description}
					onValueChange={editDescription}
					placeholder="What buyers get, how you work, and what's included."
					status={descriptionError
						? "invalid"
						: listing.descriptionText.trim()
						? "default"
						: "gate"}
					minRows={6}
					maxAutoHeight="28rem"
					aria-label="Description"
					aria-describedby={descriptionError ? DESC_ERROR_ID : undefined}
				/>
				{descriptionError
					? <p id={DESC_ERROR_ID} class="cat-sec__error" role="alert">{descriptionError}</p>
					: null}
			</div>

			<div class="cat-sec__field">
				<FieldHead
					label="Skills"
					htmlFor={SKILLS_ID}
					hint="The skills this listing is found under in search."
					hintId={SKILLS_HINT_ID}
				/>
				<AutoComplete
					id={SKILLS_ID}
					multiple
					forceSelection
					value={listing.skills.map((s) => s.label)}
					suggestions={skillOptions.value}
					onComplete={(q) => void findSkills(q)}
					onValueChange={setSkills}
					loading={skillsLoading.value}
					emptyMessage="No skill by that name"
					placeholder="Search skills"
					aria-describedby={SKILLS_HINT_ID}
					fluid
				/>
				{skillsNotice.value && <p class="cat-sec__hint" role="status">{skillsNotice.value}</p>}
			</div>
		</EditSectionFrame>
	);
}
