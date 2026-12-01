import type {
	ArchivePresetResult,
	BindListingAvailability,
	BlackoutInput,
	PresetListResult,
	SavePresetInput,
	SavePresetResult,
	ScheduleSettings,
} from "@projective/types/scheduling";
import { deleteCatalogue, getCatalogue, postCatalogue, putCatalogue } from "./api.ts";
import type {
	ApplyListingMediaInput,
	BindListingAvailabilityResult,
	ClientPipeline,
	ListingMediaSlot,
	ReorderListingMediaInput,
	SaveListingShowcaseInput,
	SkillRef,
} from "../types/catalogue-types.ts";
import type { CatalogueResult } from "../types/results.ts";
import type { CounterNoticeFiled, CounterNoticeInput } from "@projective/types/ops";

/**
 * WorkspaceService — the THIN client for the item workspace's own endpoints: the showcase writes,
 * the skills and tag typeaheads, the availability presets and binding, and the Clients tab's count.
 * Each call forwards to a thin route and returns a soft {@link CatalogueResult}; the listing reads
 * and saves stay on `CatalogueService`.
 */
export const WorkspaceService = {
	/** Answer a takedown with a counter-notice, once (MARKETPLACE SC8, Decision #496). */
	counterNotice(input: CounterNoticeInput): Promise<CatalogueResult<CounterNoticeFiled>> {
		return postCatalogue<CounterNoticeFiled>("/api/catalogue/counter-notice", input);
	},

	/** Cut library assets into showcase slots. */
	applyMedia(input: ApplyListingMediaInput): Promise<CatalogueResult<ListingMediaSlot[]>> {
		return postCatalogue<ListingMediaSlot[]>("/api/catalogue/media", input);
	},

	/** Move showcase items between their filled slots. */
	reorderMedia(input: ReorderListingMediaInput): Promise<CatalogueResult<ListingMediaSlot[]>> {
		return postCatalogue<ListingMediaSlot[]>("/api/catalogue/media/reorder", input);
	},

	/** Save the showcase as a whole (empty a slot, edit alt text). */
	saveShowcase(input: SaveListingShowcaseInput): Promise<CatalogueResult<ListingMediaSlot[]>> {
		return postCatalogue<ListingMediaSlot[]>("/api/catalogue/media/save", input);
	},

	/** `org.skills` labels matching a typed prefix. */
	skills(q: string): Promise<CatalogueResult<{ skills: SkillRef[] }>> {
		return getCatalogue<{ skills: SkillRef[] }>(
			`/api/catalogue/skills?${new URLSearchParams({ q })}`,
		);
	},

	/** Search tags to offer for a typed prefix. */
	suggestTags(q: string): Promise<CatalogueResult<{ tags: string[] }>> {
		return getCatalogue<{ tags: string[] }>(
			`/api/search/suggest-tags?${new URLSearchParams({ q })}`,
		);
	},

	/** The seller's live availability presets (library first, then service forks) and who follows each. */
	presets(): Promise<CatalogueResult<PresetListResult>> {
		return getCatalogue<PresetListResult>("/api/scheduling/presets");
	},

	/** Book whole days off on the schedule. */
	addBlackout(input: BlackoutInput): Promise<CatalogueResult<ScheduleSettings>> {
		return postCatalogue<ScheduleSettings>("/api/scheduling/blackouts", input);
	},

	/** Remove one booked day range. */
	removeBlackout(id: string): Promise<CatalogueResult<ScheduleSettings>> {
		return deleteCatalogue<ScheduleSettings>(
			`/api/scheduling/blackouts?${new URLSearchParams({ id })}`,
		);
	},

	/** Archive a preset; the listings bound to it fall back to the default. */
	archivePreset(id: string): Promise<CatalogueResult<ArchivePresetResult>> {
		return postCatalogue<ArchivePresetResult>("/api/scheduling/presets/archive", { id });
	},

	/** Save a preset whole; it is compiled for the booking gate on the way. */
	savePreset(input: SavePresetInput): Promise<CatalogueResult<SavePresetResult>> {
		return putCatalogue<SavePresetResult>("/api/scheduling/presets", input);
	},

	/** Bind a session listing to its default preset, a library preset, or its own fork. */
	bindAvailability(
		input: BindListingAvailability,
	): Promise<CatalogueResult<BindListingAvailabilityResult>> {
		return postCatalogue<BindListingAvailabilityResult>("/api/catalogue/availability", input);
	},

	/** One listing's client pipeline (the Clients tab's lanes and counts). */
	clients(slug: string): Promise<CatalogueResult<ClientPipeline>> {
		return getCatalogue<ClientPipeline>(
			`/api/catalogue/clients?${new URLSearchParams({ listing: slug })}`,
		);
	},
};
