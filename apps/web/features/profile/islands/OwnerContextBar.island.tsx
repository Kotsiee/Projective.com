import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import type { ProfileEditModel } from "@projective/types/profile";
import "../styles/profile.css";
import {
	contextFactsOf,
	HeadlineView,
	HoursView,
	LanguagesView,
	PlaceView,
	SkillsView,
	StoryBodyView,
} from "../components/ProfileContextParts.tsx";
import { InlineEditBlock } from "../components/edit/OwnerBlock.tsx";
import {
	AvailabilityEditor,
	HeadlineEditor,
	LanguagesBlockEditor,
	LocationEditor,
	SkillsEditor,
	StoryEditor,
} from "../components/edit/ContextEditors.tsx";
import { canEditBlock, type OwnerEdit } from "../core/owner-edit.ts";
import { isOwnerPreview } from "../core/profile-state.ts";
import { liveProfile } from "../core/owner-store.ts";
import { useOwnerAnchor } from "../hooks/useOwnerAnchor.ts";
import { useOwnerModel } from "../hooks/useOwnerModel.ts";
import type { ProfileView } from "../types/profile-types.ts";

/**
 * OwnerContextBar — the context bar as its OWNER sees it on `/[handle]` (Decision #439): the visitor's
 * layout, drawn from the same {@link ProfileContextParts}, with each block editable in place — the
 * headline, the story, where they are based, whether their hours show, their skills and languages. A
 * block a visitor would not see stands as an invitation where it would appear, so the way to fill it
 * is where it will be read. Mounted for the owner only; a visitor gets the server component.
 *
 * The headline and the story are two blocks (Decision #689), each with its own pencil and its own
 * Save, in one column addressed `#about` (a legacy `#about` link opens the headline). In Visitor
 * preview every block is the visitor's: no pencils, and nothing where a visitor sees nothing.
 */
export interface OwnerContextBarProps {
	profile: ProfileView;
	model: ProfileEditModel;
	edit: OwnerEdit;
	/** The weekday the owner's week starts on, 0 = Sunday (their locale). */
	weekStartsOn: number;
	/**
	 * What filling each empty block adds to the owner's Discovery Score, by anchor (`about: 4`) —
	 * `ownerBlockPoints` on the server's reading; empty for a profile with no score (Decision #687).
	 */
	hints?: Readonly<Record<string, number>>;
}

export default function OwnerContextBar(props: OwnerContextBarProps): JSX.Element {
	const model = useOwnerModel(props.model);
	const profile = liveProfile(props.profile);
	const facts = contextFactsOf(profile);
	const handle = props.edit.handle;
	const preview = isOwnerPreview(props.edit);
	const can = {
		headline: canEditBlock(props.edit, "headline"),
		story: canEditBlock(props.edit, "story"),
		location: canEditBlock(props.edit, "location"),
		availability: canEditBlock(props.edit, "availability"),
		skills: canEditBlock(props.edit, "skills"),
		languages: canEditBlock(props.edit, "languages"),
	};
	const editing = {
		headline: useSignal(false),
		story: useSignal(false),
		location: useSignal(false),
		availability: useSignal(false),
		skills: useSignal(false),
		languages: useSignal(false),
	};
	const live = !preview;
	useOwnerAnchor("headline", () => (editing.headline.value = true), live && can.headline);
	useOwnerAnchor("about", () => (editing.headline.value = true), live && can.headline);
	useOwnerAnchor("story", () => (editing.story.value = true), live && can.story);
	useOwnerAnchor("location", () => (editing.location.value = true), live && can.location);
	useOwnerAnchor(
		"availability",
		() => (editing.availability.value = true),
		live && can.availability,
	);
	useOwnerAnchor("skills", () => (editing.skills.value = true), live && can.skills);
	useOwnerAnchor("languages", () => (editing.languages.value = true), live && can.languages);

	const hints = props.hints ?? {};
	const copy = can.headline || can.story;
	const facetsShown = can.location || can.availability || can.skills || can.languages;
	const solo = !(copy && facetsShown);
	const base = { handle, profile };

	const place = facts.place ? <PlaceView place={facts.place} /> : facts.located && !preview
		? (
			<>
				<PlaceView place={facts.located} />
				<p class="pf-ownerstub__note">Hidden from visitors by your display settings.</p>
			</>
		)
		: null;
	const hasStoryText = facts.story.trim().length > 0;

	return (
		<section class={`pf-context${solo ? " pf-context--solo" : ""}`} aria-label="About">
			{copy && (!preview || facts.hasStory) && (
				<div id="about" class="pf-context__story">
					{!facts.hasStory && !preview && <h2 class="pf-h">About</h2>}
					{can.headline && (
						<InlineEditBlock
							anchor="headline"
							label="your headline"
							editing={editing.headline}
							preview={preview}
							view={facts.headline ? <HeadlineView headline={facts.headline} /> : null}
							stub="Visitors see your headline once you write it."
							empty={{
								icon: "square-pen",
								title: "Write your headline",
								note: "What you do, in one line — read first",
								points: hints.headline,
							}}
							editor={() => (
								<HeadlineEditor
									{...base}
									model={model}
									close={() => (editing.headline.value = false)}
								/>
							)}
						/>
					)}
					{can.story && (
						<InlineEditBlock
							anchor="story"
							label="your story"
							editing={editing.story}
							preview={preview}
							view={hasStoryText ? <StoryBodyView story={facts.story} /> : null}
							stub="Visitors see your story once you write it."
							empty={{
								icon: "document",
								title: "Tell your story",
								note: "Who you work with and how you work",
								points: hints.story,
							}}
							editor={() => (
								<StoryEditor {...base} model={model} close={() => (editing.story.value = false)} />
							)}
						/>
					)}
				</div>
			)}
			{facetsShown && (
				<div class="pf-context__facets">
					{can.location && (
						<InlineEditBlock
							anchor="location"
							class="pf-context__facet"
							title="Based in"
							label="where you're based"
							editing={editing.location}
							preview={preview}
							view={place}
							stub="Visitors see where you're based once you add it."
							empty={{
								icon: "pin-location",
								title: "Add where you're based",
								note: "Clients plan around your place and time",
							}}
							editor={() => (
								<LocationEditor
									{...base}
									model={model}
									close={() => (editing.location.value = false)}
								/>
							)}
						/>
					)}
					{can.availability && (
						<InlineEditBlock
							anchor="availability"
							class="pf-context__facet"
							title="Availability"
							label="your availability"
							editing={editing.availability}
							preview={preview}
							view={facts.hours ? <HoursView facts={facts} hours={facts.hours} /> : null}
							stub="Visitors see your hours once you publish them."
							empty={{
								icon: "clock",
								title: "Publish your working hours",
								note: "Clients see when you can start",
								points: hints.availability,
							}}
							editor={() => (
								<AvailabilityEditor
									{...base}
									weekStartsOn={props.weekStartsOn}
									close={() => (editing.availability.value = false)}
								/>
							)}
						/>
					)}
					{can.skills && (
						<InlineEditBlock
							anchor="skills"
							class="pf-context__facet"
							title="Skills"
							label="your skills"
							editing={editing.skills}
							preview={preview}
							view={facts.skills.length ? <SkillsView skills={facts.skills} /> : null}
							stub="Visitors see your skills once you add them."
							empty={{
								icon: "tag",
								title: "Choose your skills",
								note: "Search matches you on them",
								points: hints.skills,
							}}
							editor={() => <SkillsEditor {...base} close={() => (editing.skills.value = false)} />}
						/>
					)}
					{can.languages && (
						<InlineEditBlock
							anchor="languages"
							class="pf-context__facet"
							title="Languages"
							label="your languages"
							editing={editing.languages}
							preview={preview}
							view={facts.languages.length ? <LanguagesView languages={facts.languages} /> : null}
							stub="Visitors see the languages you work in once you add them."
							empty={{
								icon: "globe",
								title: "Add your languages",
								note: "Clients see who they can talk to",
							}}
							editor={() => (
								<LanguagesBlockEditor
									{...base}
									model={model}
									close={() => (editing.languages.value = false)}
								/>
							)}
						/>
					)}
				</div>
			)}
		</section>
	);
}
