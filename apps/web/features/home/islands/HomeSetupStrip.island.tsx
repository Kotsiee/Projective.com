import { useSignal } from "@preact/signals";
import type { HomeChecklist } from "@projective/types/home";
import { Drawer } from "@projective/ui/feedback";
import { ProgressStrip } from "@projective/ui/navigation";
import { setupNext } from "../core/home-regions.ts";
import { HomeSetupChecklist } from "../components/HomeSetupChecklist.tsx";

/**
 * HomeSetupStrip — a buyer's "Get set up" as Home's one-line strip (Decision #677), the same family as
 * a seller's Discovery Score strip: the ring, `Get set up 3 of 5`, and the single next step. Pressing
 * the row opens the whole checklist in a right-hand `Drawer`; the next step goes straight to its page.
 * An island only for the drawer's open state — the strip and its link are server-rendered and work
 * before hydration.
 */
export interface HomeSetupStripProps {
	list: HomeChecklist;
	class?: string;
}

const TITLE_ID = "home-setup-title";

export default function HomeSetupStrip({ list, class: className }: HomeSetupStripProps) {
	const open = useSignal(false);
	const percent = list.totalCount > 0
		? Math.round((list.completedCount / list.totalCount) * 100)
		: 0;
	return (
		<>
			<ProgressStrip
				id="home-setup"
				class={className}
				value={percent}
				title="Get set up"
				figure={`${list.completedCount} of ${list.totalCount}`}
				next={setupNext(list)}
				onOpen={() => {
					open.value = true;
				}}
				openLabel="Open every setup step"
				expanded={open.value}
			/>
			<Drawer
				visible={open}
				position="right"
				size="min(var(--container-sm), 100vw)"
				labelledBy={TITLE_ID}
				class="home-setup-drawer"
			>
				<HomeSetupChecklist list={list} titleId={TITLE_ID} />
			</Drawer>
		</>
	);
}
