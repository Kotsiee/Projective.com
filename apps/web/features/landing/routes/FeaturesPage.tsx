import type { JSX } from "preact";
import SearchBar from "@features/marketing/islands/SearchBar.island.tsx";
import ChapterNav from "@features/landing/islands/ChapterNav.island.tsx";
import FeatureDemoDialog from "@features/landing/islands/FeatureDemoDialog.island.tsx";
import DemoStage from "@features/landing/components/DemoStage.tsx";
import { Pricing } from "@features/landing/components/Pricing.tsx";
import {
	FeaturesPageView,
	type FeaturesPageViewProps,
} from "@features/landing/components/FeaturesPageView.tsx";
import { BoardPicture } from "@features/landing/components/demos/BoardPicture.tsx";
import { BookingPoster } from "@features/landing/components/demos/BookingPicture.tsx";
import { PaymentsPoster } from "@features/landing/components/demos/PaymentsPicture.tsx";
import {
	BOARD_LANES,
	createBoard,
	scriptFrames,
} from "@features/landing/core/demos/board-model.ts";
import { walletShown } from "@features/landing/core/demos/board-demo.ts";
import { DEMO_BOARD } from "@features/landing/core/demos/board-fixtures.ts";
import { featureDemoEntries } from "@features/landing/core/feature-dialog.ts";
import type { DemoId } from "@features/landing/core/demos/demo-contract.ts";

export { featuresPageMeta } from "@features/landing/core/features-seo.ts";

// #region Page
/** What the thin route reads for the page. */
export interface FeaturesPageProps extends Omit<FeaturesPageViewProps, "islands" | "viewer"> {
	/** The demo stage's open tab, from `?demo=` (default `board`). */
	demo: DemoId;
	/** The viewer facts the final call to action reads. */
	hero: { viewer: FeaturesPageViewProps["viewer"] };
}

/**
 * FeaturesPage — the page controller of `/features` (`flows/LANDING.md` §2.5, §2.6, §4.12; work order
 * L5), rendered inside LandingShell's `<main>`. It builds the page's island-bearing parts and hands
 * them to {@link FeaturesPageView}:
 *
 *   - the chapter navigation ({@link ChapterNav});
 *   - each chapter's picture, every one a real component over L3's fixtures: Find & hire shows the
 *     Booking demo's opening picture — a live session's times on both clocks — ({@link
 *     BookingPoster}, beside "Services & sessions"), Run the work the Work board's real
 *     `@projective/ui` kanban held still ({@link BoardPicture}, the demo stage's own poster frame),
 *     Money the Payment protection demo's opening picture ({@link PaymentsPoster}). Trust has no real
 *     capture of the verification flow yet and Coming soon has nothing to show, so both print their
 *     rows beside their head, never a placeholder in a product window (Decision #302 (C), §8);
 *   - the "Try it" dialog ({@link FeatureDemoDialog}), handed the server's fee schedule and the four rows with
 *     a demo;
 *   - the demo stage ({@link DemoStage}) on the tab `?demo=` names — where a "Try it" lands with no
 *     JavaScript — and Pricing ({@link Pricing}) with its calculator, each handed the server's fee schedule;
 *   - the final call to action's search — the shared hero `SearchBar`, the same bar as `/`, `/explore`
 *     and `/explore?q=` (Decision #358); the page's only search, so it takes the `/` shortcut
 *     (Decision #282 FLAG (a), §2.6 note 7).
 */
export function FeaturesPage({ hero, demo, ...view }: FeaturesPageProps): JSX.Element {
	const { fees } = view;
	const board = createBoard(DEMO_BOARD, { fees });
	const [still] = scriptFrames(board, []);
	return (
		<FeaturesPageView
			{...view}
			viewer={hero.viewer}
			islands={{
				nav: <ChapterNav target={view.section} />,
				dialog: <FeatureDemoDialog fees={fees} entries={featureDemoEntries()} />,
				stills: {
					"find-and-hire": <BookingPoster />,
					"run-the-work": (
						<BoardPicture
							frame={still}
							title={board.title}
							walletMinor={walletShown(board)}
							currency={board.currency}
							lane={BOARD_LANES.indexOf("todo")}
						/>
					),
					"money": <PaymentsPoster fees={fees} />,
				},
				demo: <DemoStage demo={demo} fees={fees} />,
				pricing: <Pricing fees={fees} />,
				finalSearch: <SearchBar variant="hero" slashFocus />,
			}}
		/>
	);
}
// #endregion
