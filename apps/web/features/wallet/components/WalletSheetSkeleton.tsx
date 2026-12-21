import type { ComponentChildren, JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import type { AllocationState, WalletOverview } from "../types/wallet-types.ts";
import {
	type FlowPeriod,
	fundStateLabel,
	hasInvoices,
	type WalletView,
} from "../core/wallet-model.ts";
import { AnalyticsBoardSkeleton } from "./AnalyticsView.tsx";
import { CashFlowSkeleton } from "./CashFlow.tsx";
import { InvoicesSkeleton } from "./InvoicesPanel.tsx";
import { LedgerGroupSkeleton, LedgerRowSkeleton, PhLine, PhMoney } from "./WalletSkeletons.tsx";
import { VerificationGate } from "./VerificationGate.tsx";
import { WalletPageNav } from "./WalletPageNav.tsx";
import { hasPots } from "./PotsList.tsx";

/**
 * WalletSheetSkeleton — the swap's placeholder for a whole sheet (Decision #704): what shows once a
 * move between the wallet's pages has run past the skeleton gate unanswered. The hero is never part of
 * it (it persists, already turned to the destination); the placeholder is the sheet below it, drawn in
 * each page's own regions and classes with `1em` lines (#697 (E)), so the answer lands without moving
 * a region. A region's heading is known before its read answers, so it is drawn as text.
 *
 * - Overview: the allocation track, the cash flow beside Upcoming & pending, the recent transactions
 *   beside the pots and the methods (the rollup draws neither the track, the pots nor the methods, as
 *   the board does not).
 * - Transactions: the ledger's head, its filter bar's slots and a day of rows.
 * - Analytics: `AnalyticsBoardSkeleton`. Invoices: `InvoicesSkeleton`.
 *
 * The sheet leads with what the real one does (the phone's page strip, the gate on every page but the
 * overview), drawn from what the page already holds, the destination marked.
 */

// #region Parts
/** Rows a list tile's placeholder draws, and the ledger page's. */
const UPCOMING_ROWS = 3;
const METHOD_ROWS = 2;
const PREVIEW_ROWS = 6;
const LEDGER_ROWS = 8;

/** A board tile's list region still on its way: the real section and head, then its rows. */
function RowsSkeleton(
	{ title, rows, class: className }: { title: string; rows: number; class: string },
): JSX.Element {
	return (
		<section class={`wlt-section ${className}`}>
			<header class="wlt-section__head">
				<h2 class="wlt-section__title">{title}</h2>
			</header>
			<ul class="wlt-rows">
				{Array.from({ length: rows }, (_, i) => (
					<li key={i} class="wlt-row">
						<span class="wlt-row__mark">
							<Skeleton shape="circle" animation="shimmer" width="100%" height="100%" />
						</span>
						<span class="wlt-row__body">
							<span class="wlt-row__title">
								<PhLine width={i % 2 ? "52%" : "70%"} />
							</span>
							<span class="wlt-row__meta">
								<PhLine width="9em" />
							</span>
						</span>
						<span class="wlt-row__trail">
							<PhMoney size="body" width="4em" class="wlt-row__amount" />
						</span>
					</li>
				))}
			</ul>
		</section>
	);
}

/** A day of ledger lines in the feed's own geometry. */
function FeedSkeleton({ rows }: { rows: number }): JSX.Element {
	return (
		<ol class="wlt-feed wlt-feed--static">
			<li class="wlt-feed__group">
				<LedgerGroupSkeleton />
			</li>
			{Array.from({ length: rows }, (_, i) => (
				<li key={i} class="wlt-feed__line">
					<LedgerRowSkeleton index={i} />
				</li>
			))}
		</ol>
	);
}

/** A control's slot in a head or a toolbar: its height, a pill's radius. */
function ControlSlot({ width }: { width: string }): JSX.Element {
	return (
		<Skeleton
			shape="rect"
			animation="shimmer"
			width={width}
			height="var(--fld-h-sm)"
			radius="var(--radius-full)"
		/>
	);
}
// #endregion

// #region Pages
/** The overview board while its sheet is on the way. */
/** The states the track keys while nothing is known: the three a working wallet holds. */
const DEFAULT_STATES: readonly AllocationState[] = ["available", "pending", "locked"];

function OverviewSkeleton(
	{ aggregate, pots, states }: {
		aggregate: boolean;
		/** How many pots the board will list; `null` where it draws no pots tile. */
		pots: number | null;
		states: readonly AllocationState[];
	},
): JSX.Element {
	return (
		<div class="wlt-board">
			{!aggregate && (
				<section class="wlt-section wlt-alloc">
					<div class="wlt-alloc__row">
						<div class="wlt-alloc__bar">
							<Skeleton shape="rect" animation="shimmer" width="100%" height="100%" />
						</div>
						<dl class="wlt-alloc__legend">
							{states.map((state) => (
								<div key={state} class="wlt-alloc__item" data-state={state}>
									<dt class="wlt-alloc__label">
										<span class="wlt-alloc__term">{fundStateLabel(state)}</span>
									</dt>
									<dd class="wlt-alloc__figure">
										<PhMoney size="body" width="4.5em" />
									</dd>
								</div>
							))}
						</dl>
					</div>
				</section>
			)}
			<div class="wlt-board__row wlt-board__row--wide">
				<div class="wlt-tile wlt-tile--chart">
					<CashFlowSkeleton />
				</div>
				<div class="wlt-tile">
					<RowsSkeleton title="Upcoming & pending" rows={UPCOMING_ROWS} class="wlt-upcoming" />
				</div>
			</div>
			<div class="wlt-board__row">
				<div class="wlt-tile">
					<section class="wlt-section wlt-ledger">
						<header class="wlt-section__head">
							<h2 class="wlt-section__title">Recent transactions</h2>
						</header>
						<FeedSkeleton rows={PREVIEW_ROWS} />
					</section>
				</div>
				{!aggregate && (
					<div class="wlt-board__stack">
						{pots !== null && (
							<div class="wlt-tile">
								<RowsSkeleton title="Pots & reserves" rows={pots || 1} class="wlt-pots" />
							</div>
						)}
						<div class="wlt-tile">
							<RowsSkeleton
								title="Payout & payment methods"
								rows={METHOD_ROWS}
								class="wlt-methods"
							/>
						</div>
					</div>
				)}
			</div>
		</div>
	);
}

/** `/wallet/transactions` while its sheet is on the way: the ledger's head, filters and a day of rows. */
function TransactionsSkeleton(): JSX.Element {
	return (
		<div class="wlt-sheet__page wlt-sheet__page--ledger">
			<section class="wlt-section wlt-ledger">
				<header class="wlt-section__head wlt-ledger__head">
					<h2 class="wlt-section__title">Ledger</h2>
					<span class="wlt-section__tools">
						<ControlSlot width="12rem" />
						<ControlSlot width="6rem" />
					</span>
				</header>
				<div class="fx-toolbar wlt-filters">
					<div class="fx-toolbar__search">
						<ControlSlot width="100%" />
					</div>
					<span class="fx-toolbar__spacer" />
					<ControlSlot width="9rem" />
					<ControlSlot width="8rem" />
				</div>
				<div class="wlt-feedbox">
					<FeedSkeleton rows={LEDGER_ROWS} />
				</div>
			</section>
		</div>
	);
}
// #endregion

/** Props for {@link WalletSheetSkeleton}. */
export interface WalletSheetSkeletonProps {
	/** The page the swap is bringing in. */
	view: WalletView;
	/** The wallet as the page on screen holds it, for what the sheet draws and the phone's lead. */
	overview: WalletOverview | null;
	/** The page links' wallet, currency and window, as the lane's own links carry them. */
	wallet: string;
	currency: string | null;
	display: string;
	flow: FlowPeriod | null;
	/** The label the region's own status would say; the swap host announces instead. */
	label: string;
}

export function WalletSheetSkeleton(props: WalletSheetSkeletonProps): JSX.Element {
	const { view, overview } = props;
	const aggregate = overview?.ref.scope === "aggregate";
	let page: ComponentChildren;
	if (view === "overview") {
		const held = overview?.allocation.map((slice) => slice.state) ?? [];
		page = (
			<OverviewSkeleton
				aggregate={aggregate}
				pots={hasPots(overview) ? overview?.personal?.pots.length ?? 0 : null}
				states={held.length > 0 ? held : DEFAULT_STATES}
			/>
		);
	} else if (view === "transactions") {
		page = <TransactionsSkeleton />;
	} else if (view === "analytics") {
		page = <AnalyticsBoardSkeleton />;
	} else {
		page = (
			<div class="wlt-sheet__page">
				<InvoicesSkeleton billed={hasInvoices(overview?.business)} />
			</div>
		);
	}
	return (
		<SkeletonRegion class="wlt-sheet wlt-skel" label={props.label} announce={false}>
			<div class="wlt-sheet__lead" inert>
				<WalletPageNav
					view={view}
					wallet={props.wallet}
					display={props.display}
					flow={props.flow}
					currency={props.currency}
				/>
				{overview && view !== "overview" && <VerificationGate overview={overview} />}
			</div>
			{page}
		</SkeletonRegion>
	);
}
