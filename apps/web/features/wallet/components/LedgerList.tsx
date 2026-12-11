import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef } from "preact/hooks";
import { useSignal } from "@preact/signals";
import { InlineNotice, SkeletonRegion } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { useIntersectionObserver, useVirtualScroll } from "@projective/ui/hooks";
import { styleVars } from "@ui/core/style.ts";
import { OFFLINE_NOTICE_TEXT } from "@web/utils/offline.ts";
import type { LedgerLine } from "../types/wallet-types.ts";
import { ledgerFeed, type LedgerFeedItem } from "../core/wallet-home.ts";
import type { DocumentDownload } from "../hooks/useDocumentDownload.ts";
import { DocumentNotice } from "./DocumentNotice.tsx";
import { LedgerRow } from "./LedgerRow.tsx";
import { LedgerTable } from "./LedgerTable.tsx";
import { ExpandButton, ExpandDialog } from "./WalletExpand.tsx";
import { LedgerGroupSkeleton, LedgerRowSkeleton } from "./WalletSkeletons.tsx";

// #region Preview (the overview's section)
/** Props for {@link LedgerPreview}. */
export interface LedgerPreviewProps {
	lines: readonly LedgerLine[];
	/** How many of the newest lines to draw. */
	limit: number;
	/** The full ledger's address. */
	href: string;
	error: string | null;
	/** A first-page read is in flight. */
	loading: boolean;
	/**
	 * `lines` is an answer — possibly an empty one — rather than nothing yet. Only an answer may say
	 * "No transactions yet"; with none on hand the section draws its placeholder rows instead.
	 */
	settled: boolean;
	mounted: boolean;
	onOpen: (line: LedgerLine) => void;
	onRetry: () => void;
	/** The page's document downloads: each line's invoice PDF, and why one did not download. */
	documents: DocumentDownload;
}

/**
 * The overview's newest lines, grouped as the full ledger groups them, with a link to the rest and an
 * Expand that opens every line on hand as a sortable table (Decision #337, ruling E3 FA (h)). With no
 * answer on hand it draws a day heading and `limit` placeholder rows in the feed's own geometry; a
 * re-read over lines already drawn keeps them, receded (`aria-busy`), until the answer lands.
 */
export function LedgerPreview(props: LedgerPreviewProps): JSX.Element {
	const items = ledgerFeed(props.lines.slice(0, props.limit));
	const pending = !props.settled && !props.error && props.lines.length === 0;
	const expanded = useSignal(false);
	const count = props.lines.length;
	return (
		<section class="wlt-section wlt-ledger" id="transactions" aria-labelledby="wlt-ledger-title">
			<header class="wlt-section__head">
				<h2 id="wlt-ledger-title" class="wlt-section__title">Recent transactions</h2>
				{count > 0 && (
					<span class="wlt-section__tools">
						<ExpandButton what="recent transactions" onExpand={() => (expanded.value = true)} />
						<a class="wlt-textlink" href={props.href} f-client-nav>
							View all
							<Icon name="chevron-right" size="xs" class="wlt-mirror" />
						</a>
					</span>
				)}
			</header>
			{count > 0 && (
				<ExpandDialog visible={expanded} title="Recent transactions">
					<LedgerTable
						lines={props.lines}
						label={count === 1 ? "The newest transaction" : `The newest ${count} transactions`}
					/>
				</ExpandDialog>
			)}
			{pending && (
				<SkeletonRegion label="Loading recent transactions">
					<ol class="wlt-feed wlt-feed--static">
						<li class="wlt-feed__group">
							<LedgerGroupSkeleton />
						</li>
						{Array.from({ length: props.limit }, (_, i) => (
							<li key={i} class="wlt-feed__line">
								<LedgerRowSkeleton index={i} />
							</li>
						))}
					</ol>
				</SkeletonRegion>
			)}
			{items.length > 0 && (
				<ol
					class="wlt-feed wlt-feed--static"
					aria-label="Recent transactions"
					aria-busy={props.loading ? "true" : undefined}
				>
					{items.map((item) => (
						<FeedEntry
							key={item.key}
							item={item}
							mounted={props.mounted}
							onOpen={props.onOpen}
							documents={props.documents}
						/>
					))}
				</ol>
			)}
			{props.settled && props.lines.length === 0 && !props.error && (
				<p class="wlt-empty">
					No transactions yet. Money in and out of this wallet will appear here.
				</p>
			)}
			<DocumentNotice download={props.documents} />
			{props.error && (
				<InlineNotice
					text={props.error}
					actionLabel="Try again"
					onAction={props.onRetry}
					busy={props.loading}
					align="start"
					class="wlt-notice"
				/>
			)}
		</section>
	);
}
// #endregion

function FeedEntry(
	{ item, mounted, onOpen, documents }: {
		item: LedgerFeedItem;
		mounted: boolean;
		onOpen: (line: LedgerLine) => void;
		documents: DocumentDownload;
	},
): JSX.Element {
	return item.type === "group"
		? (
			<li class="wlt-feed__group">
				<h3 class="wlt-feed__heading">{item.label}</h3>
			</li>
		)
		: (
			<li class="wlt-feed__line">
				<LedgerRow
					line={item.line}
					mounted={mounted}
					onOpen={onOpen}
					onReceipt={(href) => void documents.run(href)}
					receiptBusy={documents.busy.value}
				/>
			</li>
		);
}

// #region Feed (the Transactions page)
/** Props for {@link LedgerFeed}. */
export interface LedgerFeedProps {
	lines: readonly LedgerLine[];
	hasMore: boolean;
	/** A page is being fetched (the first, after a filter change, or the next). */
	loading: boolean;
	/**
	 * The page in flight is a FIRST page read over the lines on screen (a filter, a window, a currency,
	 * or a revalidation of a cached page) — not the next page. The lines stay, receded (`aria-busy`),
	 * and no tail placeholders are held for a page that will replace them.
	 */
	reloading: boolean;
	/** The last page failed while online, with the sentence to show. */
	error: string | null;
	/** The last page failed while OFFLINE (`useOfflineStall`): the tail shows the offline notice. */
	stalled: boolean;
	retrying: boolean;
	/** Whether any filter narrows the ledger — decides what an empty ledger says. */
	filtered: boolean;
	mounted: boolean;
	onOpen: (line: LedgerLine) => void;
	/**
	 * Each line's invoice PDF. Why one did not download is said by the page above the feed, so the
	 * windowed list never changes shape for it.
	 */
	documents: DocumentDownload;
	/** Fetch the next keyset page; the caller guards against double fetches and a stalled tail. */
	onMore: () => void;
	onRetry: () => void;
	onStallRetry: () => void;
	onClearFilters: () => void;
}

/** Estimated heights (px) the window is laid out with until each entry is measured. */
const ROW_ESTIMATE = 72;
const GROUP_ESTIMATE = 44;
/** Placeholder rows held at the tail while a page is in flight, so the next rows land where they were. */
const TAIL_PLACEHOLDERS = 3;
/** Placeholder rows while the first page of a (re)filtered ledger is in flight. */
const FIRST_PLACEHOLDERS = 6;

type Entry = LedgerFeedItem | { type: "placeholder"; key: string };

/**
 * The full ledger as a windowed feed: only the entries near the viewport are in the DOM
 * (`useVirtualScroll` over the WINDOW's scroll — the sheet scrolls with the page), each absolutely
 * placed at its offset and measured once it renders, so a ledger of thousands of lines costs the same
 * as one of forty. Pages are keyset pages: a sentinel past the last entry (`useIntersectionObserver`,
 * with a generous margin, so the next page is usually in before the reader reaches the end) asks for
 * the next one.
 *
 * No layout shift while pages arrive: a page in flight holds {@link TAIL_PLACEHOLDERS} placeholder rows
 * (`LedgerRowSkeleton`, the real row's grid at the estimated height) at the tail, and the rows that
 * replace them take the same slots; entries above the viewport never change height once measured. A
 * first page read over lines already drawn keeps them, receded, under `aria-busy` on the feed's box.
 * A page that failed offline stalls the tail with the app's one offline notice and a Retry
 * (`useOfflineStall`); any other failure says so in its own words with Try again.
 */
export function LedgerFeed(props: LedgerFeedProps): JSX.Element {
	const listRef = useRef<HTMLOListElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);
	const first = props.loading && props.lines.length === 0;
	const tail = props.loading && props.hasMore && !props.reloading;
	const receding = props.reloading && props.lines.length > 0;
	// Rebuilt only when the lines or the loading shape change, so the window's offset table (keyed on
	// these callbacks) is not recomputed on every render.
	const entries = useMemo<Entry[]>(() => {
		const placeholders = (n: number): Entry[] =>
			Array.from({ length: n }, (_, i) => ({ type: "placeholder" as const, key: `p${i}` }));
		if (first) return placeholders(FIRST_PLACEHOLDERS);
		const feed = ledgerFeed(props.lines);
		return tail ? [...feed, ...placeholders(TAIL_PLACEHOLDERS)] : feed;
	}, [props.lines, first, tail]);
	const itemSize = useCallback(
		(i: number) => (entries[i]?.type === "group" ? GROUP_ESTIMATE : ROW_ESTIMATE),
		[entries],
	);
	const itemKey = useCallback((i: number) => entries[i]?.key ?? i, [entries]);

	// ONE list element from the first render on: the window measures the list's page offset from it, so
	// it must never be swapped for another element after mount.
	const virtual = useVirtualScroll({
		count: entries.length,
		itemSize,
		overscan: 6,
		useWindow: true,
		parentRef: listRef,
		getItemKey: itemKey,
	});

	const { visible } = useIntersectionObserver({
		targetRef: sentinelRef,
		rootMargin: "0px 0px 900px 0px",
	});
	const near = visible.value;
	useEffect(() => {
		if (near && props.hasMore && !props.loading && !props.error && !props.stalled) props.onMore();
	}, [near, props.lines.length, props.hasMore, props.loading, props.error, props.stalled]);

	return (
		<div class="wlt-feedbox" aria-busy={receding ? "true" : undefined}>
			<ol
				ref={listRef}
				class="wlt-feed wlt-feed--virtual"
				aria-label="Transactions"
				aria-busy={props.loading ? "true" : "false"}
				style={styleVars({ "--wlt-feed-h": `${virtual.totalSize}px` })}
			>
				{virtual.virtualItems.map((v) => {
					const entry = entries[v.index];
					if (!entry) return null;
					return (
						<li
							key={entry.key}
							ref={virtual.measureElement}
							data-index={v.index}
							class={entry.type === "group"
								? "wlt-feed__slot wlt-feed__group"
								: "wlt-feed__slot wlt-feed__line"}
							style={styleVars({ "--wlt-feed-y": `${v.start}px` })}
						>
							{entry.type === "group" && <h3 class="wlt-feed__heading">{entry.label}</h3>}
							{entry.type === "line" && (
								<LedgerRow
									line={entry.line}
									mounted={props.mounted}
									onOpen={props.onOpen}
									onReceipt={(href) => void props.documents.run(href)}
									receiptBusy={props.documents.busy.value}
								/>
							)}
							{entry.type === "placeholder" && <LedgerRowSkeleton index={v.index} />}
						</li>
					);
				})}
			</ol>
			<div ref={sentinelRef} class="wlt-feed__sentinel" aria-hidden="true" />

			{props.lines.length === 0 && !props.loading && !props.error && !props.stalled && (
				props.filtered
					? (
						<div class="wlt-feed__empty">
							<p class="wlt-empty">No transactions match these filters.</p>
							<Button
								variant="text"
								size="sm"
								label="Clear filters"
								onClick={props.onClearFilters}
							/>
						</div>
					)
					: (
						<p class="wlt-empty">
							No transactions yet. Money in and out of this wallet will appear here.
						</p>
					)
			)}
			{props.stalled && (
				<InlineNotice
					text={OFFLINE_NOTICE_TEXT}
					actionLabel="Retry"
					onAction={props.onStallRetry}
					busy={props.retrying}
					class="wlt-feed__notice"
				/>
			)}
			{props.error && !props.stalled && (
				<InlineNotice
					text={props.error}
					actionLabel="Try again"
					onAction={props.onRetry}
					busy={props.loading}
					class="wlt-feed__notice"
				/>
			)}
			{!props.hasMore && props.lines.length > 0 && !props.error && !props.stalled && (
				<p class="wlt-feed__end">
					{props.filtered
						? "That's every matching transaction."
						: "That's every transaction in this window."}
				</p>
			)}
		</div>
	);
}
// #endregion
