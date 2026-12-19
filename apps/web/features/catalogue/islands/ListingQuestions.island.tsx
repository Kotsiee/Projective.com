import type { JSX } from "preact";
import "../styles/workspace.css";
import "../styles/edit-sections.css";
import "../styles/subpage.css";
import { SUB_PAGE_SECTION, workspaceHref } from "@projective/types/catalogue";
import type { IntakeField } from "@projective/types/services";
import type { ListingDetail, WorkspaceUrlState } from "../types/catalogue-types.ts";
import { ConflictDialog } from "../components/ConflictDialog.tsx";
import {
	QuestionsBuilder,
	type QuestionsSaveResult,
} from "../components/questions/QuestionsBuilder.tsx";
import {
	heldIntake,
	liveListing,
	revision,
	saved,
	saveIntake,
} from "../core/workspace-store.ts";
import { WORKSPACE_PANEL_ID, workspaceTabId } from "../core/workspace-model.ts";
import { useWorkspacePersistence } from "../hooks/useWorkspacePersistence.ts";

/** Props for {@link ListingQuestions}. */
export interface ListingQuestionsProps {
	/** The listing as the server read it for this request. */
	initial: ListingDetail;
	/** The workspace URL state the server resolved (the Edit tab, the team). */
	url: WorkspaceUrlState;
	/** How many answer sets the listing's buyer questions hold (Decision #780). */
	answered: number;
}

/** Save the questions now, through the workspace's own save; the only write of `intake` this page makes. */
async function saveQuestions(fields: IntakeField[]): Promise<QuestionsSaveResult> {
	const error = await saveIntake(fields);
	return error ? { error } : { saved: saved.peek()?.intake ?? fields };
}

/**
 * ListingQuestions — the canvas of `/catalogue/[id]/questions` (Decisions #525, #780): the shared
 * questions builder as a listing's Buyer questions, priced in the listing's currency, saved by hand
 * through the workspace's draft and conflict choice. What it holds unsaved is kept in the store
 * (`heldIntake`) across swaps to the listing's other pages, where the footer rig offers to save it.
 * On this page the frame's listing card folds away (ListingInspector): the builder draws its own rail.
 */
export default function ListingQuestions(props: ListingQuestionsProps): JSX.Element {
	useWorkspacePersistence(props.initial, props.url, { page: "questions" });
	const listing = liveListing(props.initial);
	const held = heldIntake.peek();
	return (
		<div class="cat-ws">
			<div
				id={WORKSPACE_PANEL_ID}
				class="cat-ws__canvas"
				role="tabpanel"
				aria-labelledby={workspaceTabId("edit")}
				data-tab="edit"
			>
				<QuestionsBuilder
					key={revision.value}
					saved={(saved.value ?? listing).intake}
					resume={held?.listingId === listing.id ? held.fields : undefined}
					onHold={(fields) => {
						heldIntake.value = fields ? { listingId: listing.id, fields } : null;
					}}
					currency={listing.currency}
					audience="buyer"
					answered={props.answered}
					onSave={saveQuestions}
					title="Buyer questions"
					intro="What you need to know before you start. Buyers answer these on the way to paying, and a follow-up is asked only when an earlier answer calls for it. Changes wait for Save."
					backHref={workspaceHref(listing.id, {
						team: props.url.team,
						section: SUB_PAGE_SECTION.questions,
					})}
				/>
			</div>
			<ConflictDialog />
		</div>
	);
}
