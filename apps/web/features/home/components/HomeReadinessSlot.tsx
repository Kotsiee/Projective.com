import { useContext } from "preact/hooks";
import type { HomeViewModel } from "@projective/types/home";
import { homeIslandKey, HomeStampContext } from "../core/home-nav.ts";
import { HomeNotice, HomeSection } from "./HomeSection.tsx";
import HomeSetupStrip from "../islands/HomeSetupStrip.island.tsx";
import DiscoveryScoreStrip from "@features/discovery/islands/DiscoveryScoreStrip.island.tsx";

/**
 * HomeReadinessSlot — the readiness strip at the top of `/home`'s Overview spine (Decisions #676,
 * #677). It is one line, never a panel: a returning person sees who they are, what needs them and
 * their work before any onboarding meter.
 *
 * A seller sees their Discovery Score (Decision #675) as a `ProgressStrip` — the ring, the figure, the
 * tier and the single next action — with the full card one press away in a drawer. A buyer-only home
 * keeps the setup checklist (Decision #155, ruling (a) of #675) in the same strip-and-drawer form, so
 * the two read as one family. The body holds no fill here: each breakdown's one fill (the setup step's
 * `setupCtaTone`, the score's gate step) lives in its drawer, its own decision region.
 */

type Overview = Extract<HomeViewModel, { tab: "overview" }>;

/** Whether the seller's score has anything to draw (an answer, or a failed read's sentence). */
function scoreShown(discovery: Overview["overview"]["discovery"]): boolean {
	return Boolean(discovery && (discovery.score || discovery.note));
}

/** The readiness strip: a seller's Discovery Score, or a buyer's setup checklist. */
export function HomeReadinessSlot({ overview }: { overview: Overview["overview"] }) {
	// Both strips are islands inside the swapped body: each takes the request's key (Decision #704).
	const stamp = useContext(HomeStampContext);
	const discovery = overview.discovery;
	if (discovery && scoreShown(discovery)) {
		return (
			<div class="home-readiness">
				<DiscoveryScoreStrip
					key={homeIslandKey(stamp, "readiness")}
					score={discovery.score}
					note={discovery.note}
					subjectType={discovery.subjectType}
					handle={discovery.handle}
				/>
			</div>
		);
	}
	const read = overview.checklist;
	if (!read.ok) {
		return (
			<HomeSection id="home-setup" title="Get set up">
				<HomeNotice text={read.message} />
			</HomeSection>
		);
	}
	const list = read.data;
	if (list.totalCount === 0 || list.completedCount === list.totalCount) return null;
	return (
		<div class="home-readiness">
			<HomeSetupStrip key={homeIslandKey(stamp, "readiness")} list={list} />
		</div>
	);
}
