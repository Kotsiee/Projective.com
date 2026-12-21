import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import "../styles/workspace.css";
import { Drawer } from "@projective/ui/feedback";
import { useMediaQuery } from "@projective/ui/navigation";
import type { EditSection } from "@projective/types/catalogue";
import type { ProductItem, ServiceItem } from "@projective/types/explore";
import type {
	CatalogueKind,
	ListingDetail,
	PublishReadiness,
	ServiceType,
	WorkspaceUrlState,
} from "../types/catalogue-types.ts";
import { LiveCardPreview } from "../components/inspector/LiveCardPreview.tsx";
import { ReadinessLine } from "../components/inspector/ReadinessLine.tsx";
import { PromotionPanel } from "../components/inspector/PromotionPanel.tsx";
import { goToSection } from "../components/edit/EditSectionFrame.tsx";
import ClientDrawer from "./ClientDrawer.island.tsx";
import {
	bodyPageShown,
	cardItem,
	draft,
	markPanelMounted,
	readiness,
	startWorkspaceSync,
	workspaceReady,
	workspaceUrl,
} from "../core/workspace-store.ts";
import { INSPECTOR_ID, workspacePanelOf } from "../core/workspace-model.ts";
import type { ListingPage } from "../core/listing-nav.ts";
import {
	CONTEXT_PANEL_INFLOW_QUERY,
	contextDrawerOpen,
	contextPanelDocked,
} from "@web/features/shell/core/context-panel-state.ts";
import { afterOverlay } from "@web/utils/after-overlay.ts";

/** Props for {@link ListingInspector}. */
export interface ListingInspectorProps {
	/** The listing's slug, which scopes the client drawer to this listing's buyers. */
	slug: string;
	kind: CatalogueKind;
	/** The delivery model, which decides the archetype's own publish requirements. */
	serviceType: ServiceType | null;
	/** Where the listing is in its life, as the server resolved it. */
	status: ListingDetail["status"];
	/** The SSR live card and gate, so the panel paints before the workspace hydrates. */
	card: ServiceItem | ProductItem;
	readiness: PublishReadiness;
	/** The workspace URL state the server resolved. */
	url: WorkspaceUrlState;
	/** The listing page the server rendered the frame for; a swap moves it (`bodyPageShown`). */
	page?: ListingPage;
}

/**
 * ListingInspector — the workspace's middle-nav PANEL: on Edit, the live card (the real feed card,
 * redrawn on every keystroke) and one line saying whether it can be published; with `?client=`, the
 * client drawer for the chosen buyer (which brings its own docked body and slide-over). From
 * 1280px it docks in the frame and the header's Card button opens and closes it; below that the
 * same body slides over in a drawer. On a tab with no panel (Analytics, or Clients with nobody
 * chosen), and on the Buyer questions builder, which draws its own rail (Decision #780), it folds the
 * docked column away for this page, and gives it back when the seller returns.
 */
export default function ListingInspector(props: ListingInspectorProps): JSX.Element {
	const inflow = useMediaQuery(CONTEXT_PANEL_INFLOW_QUERY);
	const folded = useRef<boolean | null>(null);
	const ready = workspaceReady.value;
	const url = ready ? workspaceUrl.value : props.url;
	const page = bodyPageShown.value ?? props.page ?? "workspace";
	const panel = page === "questions" ? null : workspacePanelOf(url);

	useEffect(() => {
		markPanelMounted();
		startWorkspaceSync();
	}, []);

	useEffect(() => {
		if (panel === null && folded.current === null) {
			folded.current = contextPanelDocked.peek();
			contextPanelDocked.value = false;
			contextDrawerOpen.value = false;
		} else if (panel !== null && folded.current !== null) {
			contextPanelDocked.value = folded.current;
			folded.current = null;
		}
	}, [panel]);

	const card = (ready ? cardItem.value : null) ?? props.card;
	const gate = (ready ? readiness.value : null) ?? props.readiness;
	const serviceType = (ready ? draft.value?.serviceType : undefined) ?? props.serviceType;
	const status = (ready ? draft.value?.status : undefined) ?? props.status;

	/** Go to what is missing; from the drawer, once it has left the page it covers. */
	const jumpTo = (section: EditSection) => {
		if (!contextDrawerOpen.peek()) return goToSection(section);
		contextDrawerOpen.value = false;
		afterOverlay(".cat-ws-inspector-drawer", () => goToSection(section));
	};

	const body = (scope: string) => {
		if (panel !== "inspector") return null;
		return (
			<div class="cat-ws-inspector__body">
				<div class="cat-ws-inspector__card">
					<LiveCardPreview item={card} idBase={scope} />
					<ReadinessLine
						listing={{ kind: props.kind, serviceType, status }}
						readiness={gate}
						onJump={jumpTo}
					/>
				</div>
				<PromotionPanel slug={props.slug} idBase={scope} />
			</div>
		);
	};

	if (panel === "client" && url.client) {
		return <ClientDrawer surface="workspace" scope={{ listing: props.slug }} client={url.client} />;
	}

	return (
		<>
			<aside
				id={INSPECTOR_ID}
				class="cat-ws-inspector"
				aria-label="Listing card"
			>
				{body("docked")}
			</aside>
			{!inflow && panel !== null && (
				<Drawer
					visible={contextDrawerOpen}
					position="right"
					header="Listing card"
					size="min(24rem, 100vw)"
					class="cat-ws-inspector-drawer"
				>
					{body("drawer")}
				</Drawer>
			)}
		</>
	);
}
