import type { ComponentChildren } from "preact";
import { Partial as SwapPartial } from "@projective/render/runtime";
import type { UserContext } from "@projective/types/auth";
import type { ReadActor } from "@server/services/read-actor.ts";
import SettingsLane from "../islands/SettingsLane.island.tsx";
import {
	SettingsHeaderBand,
	type SettingsHeaderBandProps,
} from "../components/SettingsHeaderBand.tsx";
import { readOwnScore } from "@features/discovery/core/score-ssr.ts";
import { sectionOfPath } from "./settings-registry.ts";
import { attentionBySection, attentionItems } from "./attention-model.ts";
import { attentionFactsFor } from "./settings-ssr.ts";
import { SETTINGS_HEADER_PARTIAL } from "./settings-nav.ts";

/**
 * settingsLaneFor — the `/settings` console's middle-nav lane resolver for `(dashboard)/_layout.tsx`'s
 * `laneFor` (Decision #150). A pure URL slot resolver: `null` off `/settings`, otherwise the lane for
 * the section the path names (or the root), with each section's attention mark derived from the same
 * facts — read once per request — that the dashboard page lists.
 */
export async function settingsLaneFor(
	url: URL,
	context: UserContext,
	actor: ReadActor,
	state: object,
): Promise<ComponentChildren> {
	const path = url.pathname.replace(/\/+$/, "");
	if (path !== "/settings" && !path.startsWith("/settings/")) return null;
	const where = sectionOfPath(path);
	const facts = await attentionFactsFor(state, actor);
	return (
		<SettingsLane
			context={context}
			section={where === "index" ? null : where}
			marks={attentionBySection(attentionItems(facts))}
		/>
	);
}

/**
 * settingsHeaderFor — the `/settings*` middle-nav HEADER band for `(dashboard)/_layout.tsx`'s
 * `middleNavHeaderFor` (Decision #691). A pure URL slot resolver like the lane's: `null` off
 * `/settings`, otherwise the band's trail for the section the path names — the root, any section,
 * `/settings/verification` and `/settings/shortcuts` included — and, for a seller, their own Discovery
 * Score for the band's compact strip. The score is read only for a freelancer with something to draw
 * (an answer, or a failed read's sentence), so a buyer's page pays no read and shows no strip.
 *
 * The band is the console's `settings-header` partial (Decision #699): a swap between two console
 * pages replaces it with the arriving page's trail, while the lane beside it stays as it was.
 */
export async function settingsHeaderFor(
	url: URL,
	context: UserContext,
	actor: ReadActor,
): Promise<ComponentChildren> {
	const path = url.pathname.replace(/\/+$/, "");
	if (path !== "/settings" && !path.startsWith("/settings/")) return null;
	const where = sectionOfPath(path);
	let discovery: SettingsHeaderBandProps["discovery"] = null;
	if (context.isFreelancer) {
		const own = await readOwnScore(actor, { type: "freelancer" });
		if (own.score || own.note) {
			discovery = { ...own, handle: (context.handle ?? "").replace(/^@+/, "") };
		}
	}
	return (
		<SwapPartial name={SETTINGS_HEADER_PARTIAL}>
			<SettingsHeaderBand section={where === "index" ? null : where} discovery={discovery} />
		</SwapPartial>
	);
}
