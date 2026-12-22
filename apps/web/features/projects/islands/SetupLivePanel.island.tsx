import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/setup-live-panel.css";
import { Drawer } from "@projective/ui/feedback";
import { useMediaQuery } from "@projective/ui/navigation";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import { recallQuotes } from "../core/cover-quotes.ts";
import { escrowPreviewOf, LIVE_PANEL_ID } from "../core/escrow-preview-model.ts";
import { projectPreviewOf } from "../core/project-preview-model.ts";
import { setupDraft } from "../core/setup-store.ts";
import { FeeBreakdownDialog } from "../components/setup/FeeBreakdownDialog.tsx";
import { ProjectPreviewCard } from "../components/setup/ProjectPreviewCard.tsx";
import { InvoicesSection } from "../components/setup/SetupInvoicesSection.tsx";

/**
 * SetupLivePanel — the owner's live preview on `/projects/[slug]/details`, registered in the middle-nav
 * frame's right panel (Decision #129) by `projectPanelFor`. From 1280px it docks beside the form and the
 * header band's panel button opens and closes it (the shell's one remembered choice); below that the
 * same body slides over in a drawer, opened from the same button.
 *
 * It says who the engagement is, when it runs, its stages in the shape its type gives them
 * ({@link ProjectPreviewCard}), and under them what the client will be billed ({@link InvoicesSection},
 * Decision #794). It holds no field, so it can never be a second form beside the first. Its one control
 * opens the fee breakdown, mounted once here for the docked panel and the drawer alike. The checklist is
 * the Publish dialog's, the itemised sum the agreement preview's and the protections the Contract
 * section's (Decision #781).
 *
 * It reads the setup draft the body island edits, so every keystroke in the form redraws it.
 */

/** Props for {@link SetupLivePanel}. */
export interface SetupLivePanelProps {
	/** The server-resolved configuration; the live draft supersedes it once the form has hydrated. */
	setup: ProjectSetup;
}

/** The live preview, docked from 1280px and in a drawer below. */
export default function SetupLivePanel({ setup }: SetupLivePanelProps): JSX.Element {
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const breakdown = useSignal(false);
	const live = setupDraft.value ?? setup;
	const preview = projectPreviewOf(live);
	const money = escrowPreviewOf(live);
	const body = (idBase: string) => (
		<>
			<ProjectPreviewCard preview={preview} idBase={idBase} />
			<InvoicesSection
				setup={live}
				preview={money}
				idBase={idBase}
				onBreakdown={() => {
					recallQuotes(live.id);
					breakdown.value = true;
				}}
			/>
		</>
	);

	return (
		<>
			<aside id={LIVE_PANEL_ID} class="psu-live-panel" aria-label="Live preview">
				<div class="psu-live">
					<span class="psu-live__caption">Live preview</span>
					{body("docked")}
				</div>
			</aside>
			{!inflow && (
				<Drawer
					visible={contextDrawerOpen}
					position="right"
					header="Live preview"
					size="min(24rem, 100vw)"
					class="psu-live-drawer"
				>
					{/* The drawer's own header already names it; the caption would say it twice. */}
					<div class="psu-live">{body("drawer")}</div>
				</Drawer>
			)}
			<FeeBreakdownDialog open={breakdown} setup={setup} />
		</>
	);
}
