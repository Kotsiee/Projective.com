import type { JSX } from "preact";
import { effect, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/wallet.css";
import { displayCurrency as storeCurrency } from "@projective/ui/display/money";
import { InlineNotice } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { FLOW_FILTER_KINDS, type WalletFlowFilter } from "@projective/types/finance";
import { readCache } from "@web/utils/query-cache.ts";
import { useOfflineStall } from "@web/utils/use-offline-stall.ts";
import { type WalletContext, WalletService } from "../core/WalletService.ts";
import {
	invalidateWalletCache,
	rememberWallet,
	walletActivityKey,
	walletLedgerKey,
} from "../core/wallet-cache.ts";
// Types only: `wallet-ssr` imports the fat service, which must never enter the client bundle.
import type { WalletHomeData, WalletRead } from "../core/wallet-ssr.ts";
import {
	mergeLedger,
	resolveAction,
	resolveHeroActions,
	type UpcomingAction,
	upcomingItems,
} from "../core/wallet-home.ts";
import {
	browserTimeZone,
	defaultPeriodFor,
	type FlowPeriod,
	hasInvoices,
	LEDGER_PAGE,
	ledgerFiltered,
	type LedgerFilters as Filters,
	ledgerFiltersFrom,
	ledgerParamsOf,
	periodRange,
	walletPageHref,
	type WalletView,
	withLedgerFilters,
} from "../core/wallet-model.ts";
import {
	openWalletDialog,
	walletFlowLive,
	walletOverviewLive,
	type WalletSchedules,
	walletSchedulesLive,
} from "../core/wallet-state.ts";
import { tintHero } from "../core/hero-tint.ts";
import {
	backLabelFor,
	intentDialog,
	WALLET_INTENT_PARAM,
	walletIntentOf,
} from "../core/wallet-intent.ts";
import { saveBlob, useDocumentDownload } from "../hooks/useDocumentDownload.ts";
import type {
	ActivityView,
	FundingView,
	InvoicesView,
	LedgerLine,
	MethodsView,
	PayoutsView,
	SpendApprovalView,
	TransactionListParams,
	TransactionPage,
	WalletAction,
	WalletOverview,
	WalletSwitcher,
} from "../types/wallet-types.ts";
import { scopeHref } from "../core/scope-deck.ts";
import { WalletHero } from "../components/WalletHero.tsx";
import { WalletCashFlow } from "../components/CashFlow.tsx";
import { UpcomingList } from "../components/UpcomingList.tsx";
import { LedgerFeed, LedgerPreview } from "../components/LedgerList.tsx";
import { LedgerFilters } from "../components/LedgerFilters.tsx";
import { MethodsList } from "../components/MethodsList.tsx";
import { WalletDialogs } from "../components/WalletDialogs.tsx";
import { AllocationMeter } from "../components/AllocationMeter.tsx";
import { AnalyticsView } from "../components/AnalyticsView.tsx";
import { InvoicesPanel } from "../components/InvoicesPanel.tsx";
import { DownloadButton, RangeSwitch } from "../components/WalletTools.tsx";
import { VerificationGate } from "../components/VerificationGate.tsx";
import { WalletPageNav } from "../components/WalletPageNav.tsx";
import { WalletRails } from "../components/WalletRails.tsx";
import { DocumentNotice } from "../components/DocumentNotice.tsx";

/** Props for {@link WalletHome}. */
export interface WalletHomeProps {
	home: WalletRead<WalletHomeData>;
}

interface Part<T> {
	data: T | null;
	error: string | null;
}

function partOf<T>(read: WalletRead<T> | null): Part<T> | null {
	if (!read) return null;
	return read.ok ? { data: read.data, error: null } : { data: null, error: read.message };
}

/** The cache key of one read window: the window, and the family of lines it sums. */
function windowKey(period: FlowPeriod, flows: WalletFlowFilter): string {
	return `${period}|${flows}`;
}

/** Ledger lines the overview previews before linking to the full ledger. */
const LEDGER_PREVIEW = 6;

const UNFILTERED: Filters = {
	q: "",
	dir: "all",
	kinds: [],
	period: defaultPeriodFor("transactions"),
};

function reducedMotion(): boolean {
	if (typeof document === "undefined") return true;
	if (document.documentElement.dataset.motion === "reduced") return true;
	return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** The schedules the lane's rail lists, from the page's own funding and payout reads. */
function schedulesOf(
	funding: Part<FundingView> | null,
	payouts: Part<PayoutsView> | null,
): WalletSchedules | null {
	const rules = funding?.data?.rules ?? null;
	const schedule = payouts?.data?.schedule ?? null;
	return rules || schedule ? { rules, schedule } : null;
}

function Failure({ message }: { message: string }): JSX.Element {
	return (
		// A named region, not a second `<main>`: the shell's canvas is the page's one main landmark.
		<section class="wlt" aria-labelledby="wlt-title">
			<section class="wlt-hero wlt-hero--failed">
				<div class="wlt-hero__inner">
					<h1 id="wlt-title" class="wlt-hero__failtitle">Wallet</h1>
					<p class="wlt-hero__note" role="alert">{message}</p>
					<div class="wlt-actions">
						<button type="button" class="wlt-pill" onClick={() => location.reload()}>
							<span class="wlt-pill__icon" aria-hidden="true">
								<Icon name="refresh" size="sm" />
							</span>
							<span class="wlt-pill__label">Try again</span>
						</button>
					</div>
				</div>
			</section>
		</section>
	);
}

function Home({ data }: { data: WalletHomeData }): JSX.Element {
	const overview = useSignal<WalletOverview>(data.overview);
	const switcher = useSignal<WalletSwitcher>(data.switcher);
	const display = useSignal(data.display);
	const timezone = useSignal<string | null>(null);
	const view = data.view;

	const ledgerRead = partOf(data.ledger);
	const lines = useSignal<LedgerLine[]>(ledgerRead?.data?.items ?? []);
	const cursor = useSignal<string | null>(ledgerRead?.data?.nextCursor ?? null);
	const hasMore = useSignal(ledgerRead?.data?.hasMore ?? false);
	const ledgerError = useSignal<string | null>(ledgerRead?.error ?? null);
	const ledgerBusy = useSignal(false);
	/** `lines` is an answer (possibly empty) rather than nothing yet — only an answer says "none". */
	const ledgerSettled = useSignal(!!ledgerRead?.data);
	/** A FIRST page is in flight over the lines on screen (as opposed to the next page). */
	const ledgerReloading = useSignal(false);
	const filters = useSignal<Filters>(data.filters ?? UNFILTERED);
	/** Each ledger request's ticket; an answer for a superseded request (an older filter) is dropped. */
	const ledgerTicket = useRef(0);

	const activityRead = partOf(data.activity);
	const period = useSignal<FlowPeriod>(data.period);
	/** Which lines the analytics cash flow sums (`?source=`, Decision #681). */
	const flowFilter = useSignal<WalletFlowFilter>(data.flows);
	/** Every window read so far, by window and flows filter (`windowKey`). */
	const windows = useSignal<Record<string, ActivityView>>(
		activityRead?.data ? { [windowKey(data.period, data.flows)]: activityRead.data } : {},
	);
	/** The window last drawn, kept on screen (its marks dimmed) while the next one loads. */
	const lastWindow = useRef<ActivityView | null>(activityRead?.data ?? null);
	const flowError = useSignal<string | null>(activityRead?.error ?? null);
	const flowBusy = useSignal(false);

	const funding = useSignal<Part<FundingView> | null>(partOf(data.funding));
	const payouts = useSignal<Part<PayoutsView> | null>(partOf(data.payouts));
	const methods = useSignal<Part<MethodsView> | null>(partOf(data.methods));
	const approvals = useSignal<Part<SpendApprovalView[]> | null>(partOf(data.approvals));
	const sideBusy = useSignal(false);

	const invoices = useSignal<Part<InvoicesView> | null>(partOf(data.invoices));
	const invoicesBusy = useSignal(false);
	/** Statement, bill and receipt PDFs: fetched, saved, or refused in words (Audit R10, R11). */
	const documents = useDocumentDownload();
	/** Why the last CSV download was refused, said below the head that offered it. */
	const exportError = useSignal<string | null>(null);

	const mounted = useSignal(false);
	/** Where a movement opened by a link (`?back=`) returns when it is done; `null` without one. */
	const returnTo = useSignal<{ href: string; label: string } | null>(null);
	const heroRef = useRef<HTMLElement>(null);
	const sheetRef = useRef<HTMLDivElement>(null);

	const query = (): WalletContext => ({
		wallet: data.wallet,
		currency: data.currency,
		display: display.value,
		timezone: timezone.peek(),
	});

	// #region Reads
	/**
	 * Read one activity window. A window this tab already holds (`wallet-cache`) is drawn at once; a
	 * fresh one is not read again, a stale one is read behind itself with the marks quietened, and if
	 * that read fails the stale window is withdrawn rather than left standing as if current.
	 */
	const loadActivity = async (next: FlowPeriod) => {
		const filter = flowFilter.peek();
		const slot = windowKey(next, filter);
		const ctx = query();
		const key = walletActivityKey(ctx, periodRange(next), filter);
		const hit = readCache<ActivityView>(key);
		if (hit) {
			windows.value = { ...windows.peek(), [slot]: hit.data };
			if (!hit.stale) {
				flowBusy.value = false;
				flowError.value = null;
				return;
			}
		}
		flowBusy.value = true;
		const res = await WalletService.activity(ctx, periodRange(next), filter);
		if (res.ok && res.data) {
			windows.value = { ...windows.peek(), [slot]: res.data.activity };
			rememberWallet(key, res.data.activity);
		} else if (hit && windows.peek()[slot] === hit.data) {
			const { [slot]: _stale, ...rest } = windows.peek();
			windows.value = rest;
		}
		// A slower answer for a window the reader has already left is cached above, but it must not clear
		// the spinner or set the error of the window they are looking at now.
		if (period.peek() !== next || flowFilter.peek() !== filter) return;
		flowBusy.value = false;
		flowError.value = res.ok && res.data
			? null
			: res.message ?? "The cash flow couldn't be loaded.";
	};

	/** The params of the ledger's first page as this page reads it — the Transactions page's filters. */
	const firstPageParams = (): TransactionListParams => ({
		...(view === "transactions" ? ledgerParamsOf(filters.peek()) : {}),
		limit: LEDGER_PAGE,
		cursor: null,
	});

	/** Draw a first page as the ledger's answer. */
	const showLedger = (page: TransactionPage) => {
		lines.value = page.items;
		cursor.value = page.nextCursor;
		hasMore.value = page.hasMore;
		ledgerError.value = null;
		ledgerSettled.value = true;
	};

	/**
	 * The first page (`reset`) or the next keyset page of the ledger, with the page's filters on the
	 * Transactions page. Returns whether it landed, for the offline stall.
	 *
	 * A first page this tab already holds (`wallet-cache`) is drawn at once: a fresh one is not read
	 * again, a stale one is read behind the lines it drew (`ledgerReloading`). A first page that fails
	 * clears the lines, cached or not — a ledger that could not be confirmed is never left standing.
	 */
	const fetchLedger = async (reset: boolean): Promise<boolean> => {
		const ticket = ++ledgerTicket.current;
		const ctx = query();
		const params = reset ? firstPageParams() : {
			...firstPageParams(),
			cursor: cursor.peek(),
		};
		const key = reset ? walletLedgerKey(ctx, params) : null;
		if (reset) {
			ledgerError.value = null;
			cursor.value = null;
			const hit = key ? readCache<TransactionPage>(key) : null;
			if (hit) {
				showLedger(hit.data);
				if (!hit.stale) {
					ledgerBusy.value = false;
					ledgerReloading.value = false;
					return true;
				}
			}
			ledgerReloading.value = true;
		}
		ledgerBusy.value = true;
		const res = await WalletService.transactions(ctx, params);
		if (ticket !== ledgerTicket.current) return true;
		ledgerBusy.value = false;
		ledgerReloading.value = false;
		if (res.ok && res.data) {
			const page = res.data.page;
			if (reset) {
				showLedger(page);
				if (key) rememberWallet(key, page);
				return true;
			}
			lines.value = mergeLedger(lines.peek(), page.items);
			cursor.value = page.nextCursor;
			hasMore.value = page.hasMore;
			ledgerError.value = null;
			return true;
		}
		if (reset) {
			lines.value = [];
			ledgerSettled.value = false;
		}
		return false;
	};

	const loadMore = async () => {
		if (ledgerBusy.peek() || !hasMore.peek() || !cursor.peek() || stall.blocked.peek()) return;
		const ok = await fetchLedger(false);
		// A page that failed OFFLINE stalls the tail with the offline notice and its own Retry; any other
		// failure says so in its own words.
		if (stall.settle(ok) || ok) return;
		ledgerError.value = "The next transactions couldn't be loaded.";
	};
	const stall = useOfflineStall(loadMore);

	const reloadLedger = async () => {
		const ok = await fetchLedger(true);
		if (stall.settle(ok) || ok) return;
		ledgerError.value = "Transactions couldn't be loaded.";
	};

	const loadSide = async () => {
		sideBusy.value = true;
		const ctx = query();
		const [f, p, m, a] = await Promise.all([
			funding.value ? WalletService.funding(ctx) : null,
			payouts.value ? WalletService.payouts(ctx) : null,
			methods.value ? WalletService.methods(ctx) : null,
			approvals.value ? WalletService.access(ctx) : null,
		]);
		sideBusy.value = false;
		if (f) {
			funding.value = f.ok && f.data ? { data: f.data.funding, error: null } : {
				data: funding.value?.data ?? null,
				error: f.message ?? "Recurring deposits couldn't be loaded.",
			};
		}
		if (p) {
			payouts.value = p.ok && p.data ? { data: p.data.payouts, error: null } : {
				data: payouts.value?.data ?? null,
				error: p.message ?? "The payout schedule couldn't be loaded.",
			};
		}
		if (m) {
			methods.value = m.ok && m.data ? { data: m.data.methods, error: null } : {
				data: methods.value?.data ?? null,
				error: m.message ?? "Payment methods couldn't be loaded.",
			};
		}
		if (a) {
			approvals.value = a.ok && a.data ? { data: a.data.access.approvals, error: null } : {
				data: approvals.value?.data ?? null,
				error: a.message ?? "Spend requests couldn't be loaded.",
			};
		}
	};

	const loadInvoices = async () => {
		invoicesBusy.value = true;
		const res = await WalletService.invoices(query());
		invoicesBusy.value = false;
		invoices.value = res.ok && res.data ? { data: res.data.invoices, error: null } : {
			data: invoices.value?.data ?? null,
			error: res.message ?? "Invoices couldn't be loaded.",
		};
	};

	const refresh = async (fresh: WalletOverview | null) => {
		if (fresh) overview.value = fresh;
		const current = period.peek();
		windows.value = {};
		const [main] = await Promise.all([
			WalletService.overview(query()),
			reloadLedger(),
			loadActivity(current),
			loadSide(),
			view === "invoices" && invoices.peek() ? loadInvoices() : null,
		]);
		if (main.ok && main.data) {
			overview.value = main.data.overview;
			switcher.value = main.data.switcher;
		}
	};
	// #endregion

	// #region Effects
	useEffect(() => {
		mounted.value = true;
		// The server drew "Today" and the cash-flow days on the viewer's profile zone (or UTC). Once the
		// browser's own zone is known, a page drawn on a different calendar is read again on this one.
		const zone = browserTimeZone();
		timezone.value = zone;
		const drawnIn = activityRead?.data?.timezone ?? null;
		if (zone && drawnIn && zone !== drawnIn) {
			windows.value = {};
			void loadActivity(period.peek());
			void reloadLedger();
			return;
		}
		// The server's answers are this tab's newest: filed under the question a client read would ask,
		// so returning to this window or these filters later paints them at once. Only when they were
		// drawn on the browser's own calendar — otherwise they were just read again above.
		if (zone && drawnIn !== zone) return;
		const ctx = query();
		if (activityRead?.data) {
			rememberWallet(
				walletActivityKey(ctx, periodRange(data.period), data.flows),
				activityRead.data,
			);
		}
		const ledgerKey = walletLedgerKey(ctx, firstPageParams());
		if (ledgerRead?.data && ledgerKey) rememberWallet(ledgerKey, ledgerRead.data);
	}, []);

	useEffect(() => {
		let first = true;
		return effect(() => {
			const code = storeCurrency.value;
			if (first) {
				first = false;
				return;
			}
			if (code && code !== display.peek()) {
				display.value = code;
				// A `?display=` link would otherwise reload into the currency the reader just left.
				const url = new URL(location.href);
				if (url.searchParams.has("display")) {
					url.searchParams.set("display", code);
					history.replaceState(history.state, "", url);
				}
				void refresh(null);
			}
		});
	}, []);

	// The lane follows what the page shows, so its rails and gate agree after a money movement.
	useSignalEffect(() => {
		walletOverviewLive.value = overview.value;
	});

	useSignalEffect(() => {
		walletSchedulesLive.value = schedulesOf(funding.value, payouts.value);
	});

	// A team's or a business's hero takes its colour from the vault's picture.
	useEffect(() => {
		const host = heroRef.current;
		const { scope, avatar } = switcher.peek().active;
		if (!host || !avatar || scope === "personal" || scope === "aggregate") return;
		let live = true;
		void tintHero(host, avatar, () => live);
		return () => {
			live = false;
		};
	}, []);

	/*
	 * A link INTO an action (`?do=top_up&back=/checkout/…` — the checkout's "Add money", Decision #243)
	 * opens that action's dialog once. Only an action this wallet draws for the viewer opens — offered,
	 * or locked with its reason — and `do` leaves the address at once so a reload does not reopen it;
	 * `back` stays, so a card step's bank redirect still knows where the viewer came from.
	 */
	useEffect(() => {
		const url = new URL(location.href);
		const intent = walletIntentOf(url.searchParams);
		if (intent.back) returnTo.value = { href: intent.back, label: backLabelFor(intent.back) };
		if (!url.searchParams.has(WALLET_INTENT_PARAM)) return;
		url.searchParams.delete(WALLET_INTENT_PARAM);
		history.replaceState(history.state, "", url);
		const dialog = intentDialog(intent.action, overview.peek());
		if (dialog) openWalletDialog(dialog);
	}, []);

	useEffect(() => {
		const hero = heroRef.current;
		if (!hero) return;
		const onFocus = (e: FocusEvent) => {
			const sheet = sheetRef.current;
			const target = e.target as HTMLElement | null;
			if (!sheet || !target) return;
			if (target.getBoundingClientRect().bottom > sheet.getBoundingClientRect().top) {
				globalThis.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
			}
		};
		hero.addEventListener("focusin", onFocus);
		return () => hero.removeEventListener("focusin", onFocus);
	}, []);

	// Back/forward between filtered addresses re-reads the filters the address names.
	useEffect(() => {
		if (view !== "transactions") return;
		const onPop = () => {
			const next = ledgerFiltersFrom(new URL(location.href).searchParams);
			filters.value = next;
			period.value = next.period;
			void reloadLedger();
		};
		globalThis.addEventListener("popstate", onPop);
		return () => globalThis.removeEventListener("popstate", onPop);
	}, []);
	// #endregion

	// #region Handlers
	/** Applies the Transactions page's filters: written into the address, then the first page re-read. */
	function applyFilters(next: Filters) {
		filters.value = next;
		const url = new URL(location.href);
		url.search = withLedgerFilters(url.searchParams, next).toString();
		history.replaceState(history.state, "", url);
		lines.value = [];
		ledgerSettled.value = false;
		hasMore.value = false;
		stall.settle(true);
		void reloadLedger();
	}

	function choosePeriod(next: FlowPeriod) {
		period.value = next;
		walletFlowLive.value = next;
		if (view === "transactions") {
			applyFilters({ ...filters.peek(), period: next });
			return;
		}
		flowError.value = null;
		flowBusy.value = false;
		const url = new URL(location.href);
		if (next === defaultPeriodFor(view)) url.searchParams.delete("flow");
		else url.searchParams.set("flow", next);
		history.replaceState(history.state, "", url);
		if (!windows.peek()[windowKey(next, flowFilter.peek())]) void loadActivity(next);
	}

	/** The analytics flows filter: written into the address, then the window re-read over it. */
	function chooseFlows(next: WalletFlowFilter) {
		flowFilter.value = next;
		flowError.value = null;
		flowBusy.value = false;
		const url = new URL(location.href);
		if (next === "all") url.searchParams.delete("source");
		else url.searchParams.set("source", next);
		history.replaceState(history.state, "", url);
		if (!windows.peek()[windowKey(period.peek(), next)]) void loadActivity(period.peek());
	}

	// Analytics downloads every line in the window it charts, of the families its flows filter keeps;
	// Transactions, the ledger as filtered.
	const exportLedger = async (): Promise<string | null> => {
		const flows = flowFilter.peek();
		const scope = view === "analytics"
			? {
				...UNFILTERED,
				period: period.peek(),
				kinds: flows === "all" ? [] : [...FLOW_FILTER_KINDS[flows]],
			}
			: filters.peek();
		const res = await WalletService.exportLedger(query(), ledgerParamsOf(scope));
		if (!res.ok) return res.message;
		saveBlob(res.blob, res.filename);
		return null;
	};

	const openAction = (action: WalletAction, stageId?: string) =>
		openWalletDialog({ kind: "action", action, stageId });

	const onUpcoming = (a: UpcomingAction) => {
		if (a.kind === "approval") openWalletDialog({ kind: "approval", approvalId: a.approvalId });
		else openAction(a.action, a.stageId);
	};

	const openLine = (line: LedgerLine) => openWalletDialog({ kind: "line", line });
	// #endregion

	const o = overview.value;
	const actions = resolveHeroActions(o);
	const resolve = (action: WalletAction) => resolveAction(action, o.unavailable, o.verification);
	const upcoming = upcomingItems({
		overview: o,
		rules: funding.value?.data?.rules ?? null,
		schedule: payouts.value?.data?.schedule ?? null,
		approvals: approvals.value?.data ?? null,
	});
	const sideErrors = [funding.value?.error, payouts.value?.error, approvals.value?.error]
		.filter((m): m is string => !!m);
	const current = windows.value[windowKey(period.value, flowFilter.value)] ?? null;
	if (current) lastWindow.current = current;
	const activity = current ?? (flowBusy.value ? lastWindow.current : null);
	const addMethod = o.quickActions.includes("add_method") ? resolve("add_method") : null;
	const aggregate = o.ref.scope === "aggregate";
	const pageHref = (target: WalletView) =>
		walletPageHref(target, data.wallet, display.value, period.value, data.currency);
	/** A window's own address on this page, so the chart's and the ledger's switches are real links. */
	const windowHref = (next: FlowPeriod) => {
		const href = walletPageHref(view, data.wallet, display.value, next, data.currency);
		if (view !== "analytics" || flowFilter.value === "all") return href;
		return `${href}${href.includes("?") ? "&" : "?"}source=${flowFilter.value}`;
	};
	const businesses = switcher.value.accounts.filter((ref) => ref.scope === "business");

	return (
		<section class="wlt" data-view={view} aria-labelledby="wlt-title">
			<WalletHero
				view={view}
				overview={o}
				switcher={switcher.value}
				actions={actions}
				display={display.value}
				flow={period.value}
				heroRef={heroRef}
				onAction={(item) => openAction(item.action)}
			/>
			<div class="wlt-sheet" ref={sheetRef}>
				{
					/* On a phone the shell removes the lane, so its page links and verification gate move to
					   the top of the sheet — shown there only below the lane's breakpoint, never twice. */
				}
				<div class="wlt-sheet__lanemoved">
					<WalletPageNav
						variant="strip"
						view={view}
						wallet={data.wallet}
						display={display.value}
						flow={period.value}
						currency={data.currency}
					/>
					<VerificationGate overview={o} />
					<WalletRails
						overview={o}
						schedules={schedulesOf(funding.value, payouts.value)}
						idPrefix="wlt-sheet"
					/>
				</div>

				{
					/* The overview board (Decision #681): the allocation meter, then the cash flow beside what
					   is upcoming and pending, then recent transactions beside the payment methods. */
				}
				{view === "overview" && (
					<div class="wlt-board">
						{!aggregate && (
							<AllocationMeter
								overview={o}
								switcher={switcher.value}
								activity={activity}
								period={period.value}
							/>
						)}
						<div class="wlt-board__row wlt-board__row--wide">
							<div class="wlt-tile wlt-tile--chart">
								<WalletCashFlow
									id="cash-flow"
									period={period.value}
									activity={activity}
									display={display.value}
									loading={flowBusy.value}
									error={flowError.value}
									onRetry={() => void loadActivity(period.value)}
									onPeriodChange={choosePeriod}
									hrefFor={windowHref}
									headerAction={
										<a class="wlt-textlink" href={pageHref("analytics")}>
											Analytics
											<Icon name="chevron-right" size="xs" class="wlt-mirror" />
										</a>
									}
								/>
							</div>
							<div class="wlt-tile">
								<UpcomingList
									items={upcoming}
									errors={sideErrors}
									retrying={sideBusy.value}
									onAction={onUpcoming}
									onRetry={() => void loadSide()}
								/>
							</div>
						</div>
						<div class="wlt-board__row">
							<div class="wlt-tile">
								<LedgerPreview
									lines={lines.value}
									limit={LEDGER_PREVIEW}
									href={pageHref("transactions")}
									error={ledgerError.value}
									loading={ledgerBusy.value}
									settled={ledgerSettled.value}
									mounted={mounted.value}
									onOpen={openLine}
									onRetry={() => void reloadLedger()}
									documents={documents}
								/>
							</div>
							{methods.value && (
								<div class="wlt-tile">
									<MethodsList
										methods={methods.value.data?.methods ?? []}
										error={methods.value.error}
										retrying={sideBusy.value}
										add={addMethod}
										onAdd={(item) => openAction(item.action)}
										onRetry={() => void loadSide()}
									/>
								</div>
							)}
						</div>
					</div>
				)}

				{view === "transactions" && (
					<div class="wlt-sheet__page wlt-sheet__page--ledger">
						<section
							class="wlt-section wlt-ledger"
							id="transactions"
							aria-labelledby="wlt-ledger-title"
						>
							{
								/* The ledger's head carries its window and its download (Decision #681); a long list
								   is never boxed, so the head is the card's only frame. */
							}
							<header class="wlt-section__head wlt-ledger__head">
								<h2 id="wlt-ledger-title" class="wlt-section__title">Ledger</h2>
								<span class="wlt-section__tools">
									<RangeSwitch value={period.value} hrefFor={windowHref} onChange={choosePeriod} />
									<DownloadButton
										disabled={lines.value.length === 0}
										onDownload={exportLedger}
										onFailed={(message) => (exportError.value = message)}
									/>
								</span>
							</header>
							{exportError.value && (
								<InlineNotice text={exportError.value} align="start" class="wlt-notice" />
							)}
							<LedgerFilters filters={filters.value} onChange={applyFilters} />
							<DocumentNotice download={documents} />
							<LedgerFeed
								lines={lines.value}
								hasMore={hasMore.value}
								loading={ledgerBusy.value}
								reloading={ledgerReloading.value}
								error={ledgerError.value}
								stalled={stall.stalled.value}
								retrying={stall.retrying.value}
								filtered={ledgerFiltered(filters.value)}
								mounted={mounted.value}
								onOpen={openLine}
								documents={documents}
								onMore={() => void loadMore()}
								onRetry={() => {
									ledgerError.value = null;
									void (lines.peek().length === 0 ? reloadLedger() : loadMore());
								}}
								onStallRetry={stall.retry}
								onClearFilters={() =>
									applyFilters({ ...UNFILTERED, period: filters.peek().period })}
							/>
						</section>
					</div>
				)}

				{view === "analytics" && (
					<AnalyticsView
						period={period.value}
						hrefFor={windowHref}
						onPeriodChange={choosePeriod}
						flows={flowFilter.value}
						onFlowsChange={chooseFlows}
						activity={activity}
						display={display.value}
						loading={flowBusy.value}
						error={flowError.value}
						onRetry={() => void loadActivity(period.value)}
						onDownload={exportLedger}
						mounted={mounted.value}
						standing={{ locked: o.locked, pending: o.pending }}
					/>
				)}

				{view === "invoices" && (
					<div class="wlt-sheet__page">
						<InvoicesPanel
							billed={hasInvoices(o.business)}
							view={invoices.value?.data ?? null}
							loading={invoicesBusy.value}
							error={invoices.value?.error ?? null}
							onRetry={() => void loadInvoices()}
							documents={documents}
							feeStatements={data.feeStatements}
							businesses={businesses}
							hrefFor={(ref) => scopeHref(ref, "invoices", display.value, null)}
						/>
					</div>
				)}
			</div>
			<WalletDialogs
				overview={o}
				switcher={switcher.value}
				methods={methods.value?.data?.methods ?? []}
				destinations={payouts.value?.data?.destinations ?? []}
				schedule={payouts.value?.data?.schedule ?? null}
				approvals={approvals.value?.data ?? []}
				query={query()}
				resolve={resolve}
				returnTo={returnTo.value}
				onChanged={(fresh) => {
					// A movement settled after its POST (a card step's return) is still a money write: what this
					// tab cached about the wallet is dropped before the page is read again.
					invalidateWalletCache();
					void refresh(fresh);
				}}
			/>
		</section>
	);
}

/**
 * Every `/wallet` page: a luminous hero under a dashboard sheet, with every money action in a dialog.
 * The overview's sheet is the two-column board (Decision #681): the allocation meter, the cash flow
 * beside what is upcoming and pending, recent transactions beside the payment methods;
 * `/wallet/transactions` the filtered, windowed ledger under a head carrying its window and Download;
 * `/wallet/analytics` the KPI strip and the analytics board; `/wallet/invoices` a business vault's
 * bills, or the one step to a vault that has them. One
 * island serves all four so the dialogs the lane opens are hosted on whichever page is open.
 */
export default function WalletHome({ home }: WalletHomeProps): JSX.Element {
	return home.ok ? <Home data={home.data} /> : <Failure message={home.message} />;
}
