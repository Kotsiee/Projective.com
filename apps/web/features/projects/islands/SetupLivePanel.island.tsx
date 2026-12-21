import type { JSX } from "preact";
import "../styles/setup-live-panel.css";
import { Drawer } from "@projective/ui/feedback";
import { useMediaQuery } from "@projective/ui/navigation";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
} from "@web/features/shell/core/context-panel-state.ts";
import type { ProjectSetup } from "../types/projects-types.ts";
import { setupDraft } from "../core/setup-store.ts";
import { LIVE_PANEL_ID } from "../core/escrow-preview-model.ts";
import { projectPreviewOf } from "../core/project-preview-model.ts";
import { ProjectPreviewCard } from "../components/setup/ProjectPreviewCard.tsx";

/**
 * SetupLivePanel — the owner's live preview on `/projects/[slug]/details`, registered in the middle-nav
 * frame's right panel (Decision #129) by `projectPanelFor`. From 1280px it docks beside the form and the
 * header band's panel button opens and closes it (the shell's one remembered choice); below that the
 * same body slides over in a drawer, opened from the same button.
 *
 * It is a preview and nothing else (Decision #781): who the engagement is, when it runs, and its stages
 * in the shape its type gives them ({@link ProjectPreviewCard}). It holds no control over the setup, so
 * it can never be a second form beside the first. What it used to carry lives where the owner acts on
 * it: the checklist in the Publish dialog and as marks on the section nav, the commission switch and
 * card processing in the pricing section, the full breakdown in the agreement preview, and the
 * protections in the Contract section.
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
	const preview = projectPreviewOf(setupDraft.value ?? setup);

	return (
		<>
			<aside id={LIVE_PANEL_ID} class="psu-live-panel" aria-label="Live preview">
				<div class="psu-live">
					<span class="psu-live__caption">Live preview</span>
					<ProjectPreviewCard preview={preview} idBase="docked" />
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
					<div class="psu-live">
						<ProjectPreviewCard preview={preview} idBase="drawer" />
					</div>
				</Drawer>
			)}
		</>
	);
}
