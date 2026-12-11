import { assert, assertEquals, assertFalse } from "@std/assert";
import type { UserContext } from "@projective/types/auth";
import type { LedgerLine, MoneyView, WalletAction, WalletOverview } from "../types/wallet-types.ts";
import { allocationSlices } from "../types/wallet-types.ts";
import {
	fundStateHint,
	ledgerFeed,
	mergeLedger,
	methodName,
	payoutBankNoticeShown,
	resolveHeroActions,
	scheduleRows,
	upcomingItems,
} from "./wallet-home.ts";
import {
	buildWalletQuery,
	defaultPeriodFor,
	FLOW_PERIODS,
	fundStateLabel,
	hasTrend,
	heldIn,
	isElsewhere,
	ledgerApiParams,
	ledgerApiParamsFrom,
	ledgerFiltersFrom,
	ledgerParamsOf,
	periodRange,
	toActivityRange,
	toFlowPeriod,
	viewOfPath,
	viewReadsWindow,
	walletHref,
	walletPageHref,
	walletQueryFrom,
	withLedgerFilters,
} from "./wallet-model.ts";

const money = (minor: number, currency = "GBP"): MoneyView => ({
	minor,
	currency,
	display: `£${(minor / 100).toFixed(2)}`,
	origin: null,
});

function overview(patch: Partial<WalletOverview> = {}): WalletOverview {
	return {
		ref: {
			scope: "personal",
			id: "",
			handle: null,
			name: "Ada",
			avatar: null,
			role: null,
			available: money(0),
		},
		variant: "personal",
		balances: {
			currency: "GBP",
			availableCents: 0,
			lockedCents: 0,
			pendingCents: 0,
			onHoldCents: 0,
			lifetimeCents: 0,
		},
		available: money(10_000),
		earmarked: money(0),
		locked: money(0),
		pending: money(0),
		onHold: money(0),
		lifetime: money(0),
		capital: money(10_000),
		allocation: [],
		lockedStageCount: 0,
		heldCaseCount: 0,
		incoming: [],
		flow: [],
		flowRange: "90d",
		recent: [],
		quickActions: [],
		unavailable: [],
		locks: [],
		recurringActions: [],
		potActions: [],
		capabilities: ["view"],
		verification: {
			subject: "freelancer",
			kycStatus: "verified",
			tier: 2,
			payoutReady: true,
			canWithdraw: true,
			canEarn: true,
			prompt: null,
			href: null,
		},
		payoutBankFailed: false,
		payoutDetailsHref: null,
		standing: null,
		personal: null,
		team: null,
		business: null,
		...patch,
	} as WalletOverview;
}

function line(id: string, group: string): LedgerLine {
	return {
		id,
		direction: "credit",
		reason: "escrow_release",
		title: `Line ${id}`,
		counterparty: null,
		counterpartyHandle: null,
		counterpartyKind: null,
		counterpartyAvatar: null,
		amount: money(100),
		fundState: "available",
		category: "earning",
		kind: "escrow_release",
		refKind: null,
		refId: null,
		href: null,
		subject: null,
		instrument: null,
		settlement: "cleared",
		receiptHref: null,
		at: "2026-09-29T10:00:00.000Z",
		dateLabel: group,
		group,
	};
}

const offered = (...actions: WalletAction[]) => actions;

Deno.test("pills follow Top up · Transfer · Withdraw · Split and the rest overflow", () => {
	const actions = resolveHeroActions(overview({
		quickActions: offered(
			"withdraw",
			"top_up",
			"new_recurring",
			"transfer",
			"set_payout",
			"distribute",
		),
	}));
	assertEquals(actions.pills.map((a) => a.action), [
		"top_up",
		"transfer",
		"withdraw",
		"distribute",
	]);
	assertEquals(actions.more.map((a) => a.action), ["new_recurring", "set_payout"]);
});

Deno.test("a single overflow action becomes its own pill rather than a one-item menu", () => {
	const actions = resolveHeroActions(overview({ quickActions: offered("request_spend") }));
	assertEquals(actions.pills.map((a) => a.action), ["request_spend"]);
	assertEquals(actions.more, []);
});

Deno.test("an action the server did not offer is never drawn", () => {
	const actions = resolveHeroActions(overview({ quickActions: offered("top_up") }));
	assertFalse(actions.pills.some((a) => a.action === "withdraw"));
});

Deno.test("an unavailable action is locked with the server's reason, which outranks verification", () => {
	const actions = resolveHeroActions(overview({
		quickActions: offered("withdraw"),
		unavailable: [{ action: "withdraw", reason: "No payout processor here." }],
		verification: { ...overview().verification, canWithdraw: false, prompt: "Verify first" },
	}));
	assertEquals(actions.pills[0].locked, true);
	assertEquals(actions.pills[0].reason, "No payout processor here.");
});

Deno.test("money leaving the platform waits on a payout-ready identity", () => {
	const actions = resolveHeroActions(overview({
		quickActions: offered("transfer", "withdraw"),
		verification: {
			...overview().verification,
			canWithdraw: false,
			prompt: "Add a payout method to get paid",
			href: "/wallet/payouts",
		},
	}));
	const [transfer, withdraw] = actions.pills;
	assertFalse(transfer.locked);
	assert(withdraw.locked);
	assertEquals(withdraw.reason, "Add a payout method to get paid");
	assertEquals(withdraw.fixHref, null, "a fix href back into the wallet is not a way out");
});

Deno.test("a buyer with no payout account is locked out of withdrawing, and told where to fix it", () => {
	const actions = resolveHeroActions(overview({
		quickActions: offered("top_up", "withdraw"),
		verification: {
			...overview().verification,
			subject: "client",
			kycStatus: "verified",
			payoutReady: false,
			canWithdraw: false,
			prompt: null,
			href: "/settings/verification",
		},
	}));
	const withdraw = actions.pills.find((p) => p.action === "withdraw");
	assert(withdraw?.locked, "the database refuses a payout with no destination, so the action is locked");
	assertEquals(withdraw.reason, "Set up a payout account to move money off the platform.");
	assertEquals(withdraw.fixHref, "/settings/verification");
	assertEquals(withdraw.fixLabel, "Set up payouts", "a buyer has no identity check to finish");
	assertFalse(actions.pills.find((p) => p.action === "top_up")?.locked ?? true);
});

Deno.test("a saved method is named the way people write the network, with its last four once", () => {
	assertEquals(methodName({ label: null, brand: "visa", last4: "4242" }), "Visa ·· 4242");
	assertEquals(methodName({ label: null, brand: "amex", last4: "0005" }), "American Express ·· 0005");
	assertEquals(methodName({ label: "Business card", brand: "visa", last4: "4242" }), "Business card ·· 4242");
	assertEquals(methodName({ label: "Visa 4242", brand: "visa", last4: "4242" }), "Visa 4242");
	assertEquals(methodName({ label: null, brand: "link", last4: null }), "Link");
	assertEquals(methodName({ label: null, brand: null, provider: "stripe", last4: null }), "stripe");
	assertEquals(methodName({ label: null, brand: null, last4: null }), "Payment method");
});

Deno.test("the ledger feed heads each run of the server's own group, preserving order", () => {
	const feed = ledgerFeed([
		line("a", "Today"),
		line("b", "Today"),
		line("c", "Yesterday"),
		line("d", "September 2026"),
		line("e", "September 2026"),
	]);
	assertEquals(
		feed.map((item) => item.type === "group" ? `#${item.label}` : item.line.id),
		["#Today", "a", "b", "#Yesterday", "c", "#September 2026", "d", "e"],
	);
	// Keys stay unique when a group name repeats after a later page lands out of order.
	assertEquals(new Set(feed.map((item) => item.key)).size, feed.length);
	assertEquals(ledgerFeed([]), []);
});

Deno.test("merging a page drops lines already shown", () => {
	const merged = mergeLedger([line("a", "Today"), line("b", "Today")], [
		line("b", "Today"),
		line("c", "Today"),
	]);
	assertEquals(merged.map((l) => l.id), ["a", "b", "c"]);
});

Deno.test("upcoming leads with what needs the viewer and attaches only offered actions", () => {
	const items = upcomingItems({
		overview: overview({
			quickActions: offered("set_payout"),
			incoming: [{
				id: "pending-1",
				kind: "pending_release",
				label: "Release clearing",
				amount: money(500),
				state: "pending",
				clearingLabel: "Clears in 3 days",
				clearingAt: null,
				clearingFraction: 0.5,
				href: "/wallet/transactions",
			}],
			verification: {
				...overview().verification,
				kycStatus: "unverified",
				canWithdraw: false,
				prompt: "Verify your identity to start earning",
			},
		}),
		schedule: {
			mode: "scheduled_monthly",
			destinationLabel: "Monzo ·· 4410",
			threshold: null,
			instant: false,
			nextRunLabel: "Next run Wed 1 Oct",
		},
		approvals: [{
			id: "ap1",
			requesterName: "Hannah Cole",
			requesterHandle: "hannahcole",
			amount: money(4_000),
			reason: "Fonts",
			status: "pending",
			at: "2026-09-29T10:00:00.000Z",
			dateLabel: "Today",
			decidable: false,
		}],
	});
	assertEquals(items.map((i) => i.kind), ["verify", "approval", "release", "payout"]);
	assertEquals(items[0].action, null, "no verification action exists to offer");
	assertEquals(items[1].action, null, "a viewer who cannot decide gets no Review");
	assertEquals(items[2].progress, 0.5);
	assertEquals(items[2].href, null, "a link back into the wallet is dropped");
	assertEquals(items[3].action?.kind, "action");
});

Deno.test("Review renders if and only if the server says this viewer can decide the request (Audit V6)", () => {
	const request = (id: string, decidable: boolean, status: "pending" | "approved" = "pending") => ({
		id,
		requesterName: "Hannah Cole",
		requesterHandle: "hannahcole",
		amount: money(4_000),
		reason: "Fonts",
		status,
		at: "2026-09-29T10:00:00.000Z",
		dateLabel: "Today",
		decidable,
	});
	// A billing manager whose own request this is, and a pure approver with no billing capability: the
	// client's capability set says nothing either way, so only `decidable` may draw the control.
	const items = upcomingItems({
		overview: overview({ capabilities: ["view", "manage_billing", "distribute"] }),
		approvals: [request("own", false), request("theirs", true), request("done", true, "approved")],
	});
	const approvals = items.filter((i) => i.kind === "approval");
	assertEquals(approvals.map((i) => i.id), ["approval-own", "approval-theirs"]);
	assertEquals(approvals[0].action, null, "a request the door would refuse offers no Review");
	assertEquals(approvals[1].action, { kind: "approval", approvalId: "theirs", label: "Review" });

	const approver = upcomingItems({
		overview: overview({ capabilities: ["view"] }),
		approvals: [request("theirs", true)],
	});
	assertEquals(
		approver[0].action?.kind,
		"approval",
		"an approver with no billing capability decides",
	);
});

Deno.test("a payout schedule row is omitted while payouts are manual", () => {
	const items = upcomingItems({
		overview: overview(),
		schedule: {
			mode: "manual",
			destinationLabel: null,
			threshold: null,
			instant: false,
			nextRunLabel: null,
		},
	});
	assertEquals(items, []);
});

Deno.test("a recurring row carries the rule actions offered, and a paused rule stays to be resumed", () => {
	const rule = (id: string, active: boolean) => ({
		id,
		amount: money(2_500),
		interval: "monthly" as const,
		sourceLabel: "Visa ·· 4242",
		nextRunLabel: "Wed 1 Oct",
		active,
		failureNote: null,
	});
	const rules = [rule("r-on", true), rule("r-off", false)];
	const items = upcomingItems({
		overview: overview({
			recurringActions: [
				"pause_recurring",
				"resume_recurring",
				"edit_recurring",
				"archive_recurring",
			],
		}),
		rules,
	});
	assertEquals(items.map((i) => i.when), ["Wed 1 Oct", "Paused"]);
	assertEquals(items.map((i) => i.id), ["rule-r-on", "rule-r-off"]);
	assertEquals(items[0].menu?.map((m) => m.label), ["Pause", "Change amount", "Remove"]);
	assertEquals(items[1].menu?.map((m) => [m.action, m.ruleId]), [
		["resume_recurring", "r-off"],
		["edit_recurring", "r-off"],
		["archive_recurring", "r-off"],
	]);
	assertEquals(items[0].action, null, "a rule's actions are its menu, not one trailing button");
	const refused = upcomingItems({ overview: overview(), rules });
	assertEquals(
		refused.map((i) => i.menu),
		[[], []],
		"a viewer the door would refuse is offered none",
	);
});

Deno.test("a running payout schedule says when it next pays, and the smoother's lock still holds (Decision #337, ruling M6)", () => {
	const schedule = {
		mode: "scheduled_monthly" as const,
		destinationLabel: "Monzo ·· 4410",
		threshold: null,
		instant: false,
		nextRunLabel: "Next run Wed 1 Oct",
	};
	const personal = {
		incomeSmoother: {
			status: "enrolled" as const,
			feeBp: 50,
			monthsRequired: 3,
			monthsElapsed: 5,
			weeksToGo: 0,
			targetMonthly: money(300_000),
			projected: money(298_500),
		},
		taxPot: null,
		pots: [],
		projectedFromLocked: null,
		fundingSource: null,
		spentThisMonth: null,
		fundable: [],
	};
	const locks = [{ code: "smoother_planned" as const, reason: "The smoother is planned." }];
	const [payout, smoother] = upcomingItems({ overview: overview({ personal, locks }), schedule });
	assertEquals([payout.kind, payout.when], ["payout", "Next run Wed 1 Oct"]);
	assertEquals([smoother.meta, smoother.when], ["Enrolled · not paying out yet", null]);
	const paused = upcomingItems({
		overview: overview({ personal, locks }),
		schedule: { ...schedule, nextRunLabel: "Paused after three failed runs" },
	})[0];
	assertEquals(
		paused.when,
		"Paused after three failed runs",
		"a paused schedule never reads as running",
	);
	const [runs, pays] = upcomingItems({ overview: overview({ personal }), schedule });
	assertEquals([runs.when, pays.when], ["Next run Wed 1 Oct", "Monthly"], "once the engines run");
});

Deno.test("the lane's Scheduled rail lists each rule then a running payout, worded as Upcoming words them", () => {
	const rule = (id: string, interval: "weekly" | "monthly" | "below_floor", active: boolean) => ({
		id,
		amount: money(2_500),
		interval,
		sourceLabel: null,
		nextRunLabel: "Next run Mon 1 Dec",
		active,
		failureNote: null,
	});
	const schedule = {
		mode: "threshold" as const,
		destinationLabel: null,
		threshold: money(50_000),
		instant: false,
		nextRunLabel: "When the balance reaches £500.00",
	};
	const rows = scheduleRows(
		[rule("a", "weekly", true), rule("b", "below_floor", false)],
		schedule,
	);
	assertEquals(rows.map((r) => [r.title, r.when, r.paused]), [
		["Weekly top-up", "Next run Mon 1 Dec", false],
		["Floor top-up", "Paused", true],
		["Threshold payout", "When the balance reaches £500.00", false],
	]);
	assertEquals(rows[2].amount?.minor, 50_000, "only a threshold payout has a figure");
	const upcoming = upcomingItems({ overview: overview(), rules: [rule("a", "weekly", true)], schedule });
	assertEquals(upcoming.map((i) => i.title), rows.filter((r) => !r.paused).map((r) => r.title));
	assertEquals(
		scheduleRows(null, { ...schedule, mode: "manual", threshold: null }),
		[],
		"a manual payout never runs, so it is no row",
	);
});

Deno.test("period, range and address helpers", () => {
	assertEquals(toFlowPeriod("6m"), "6m");
	assertEquals(toFlowPeriod("all"), "all");
	assertEquals(toFlowPeriod("decade"), "1m");
	assertEquals(toFlowPeriod(null), "1m");
	// A window bookmarked before the ruler keeps its span.
	assertEquals(toFlowPeriod("week"), "7d");
	assertEquals(toFlowPeriod("year"), "1y");
	assertEquals(periodRange("7d"), "7d");
	assertEquals(periodRange("6m"), "180d");
	assertEquals(periodRange("5y"), "5y");
	assertEquals(periodRange("all"), "all");
	assertEquals(toActivityRange("7d"), "7d");
	assertEquals(toActivityRange("180d"), "180d");
	assertEquals(toActivityRange("all"), "all");
	assertEquals(toActivityRange("decade"), "90d");
	assertEquals(toActivityRange(null), "90d");
	// Every ruler period reaches a window the endpoint accepts.
	for (const period of FLOW_PERIODS) {
		assertEquals(toActivityRange(periodRange(period)), periodRange(period));
	}
	assertEquals(walletHref("personal", null), "/wallet?w=personal");
	assertEquals(
		walletHref("team:abc", "EUR", "upcoming"),
		"/wallet?w=team%3Aabc&display=EUR#upcoming",
	);
	assert(isElsewhere("/projects/prj-1"));
	assertFalse(isElsewhere("/wallet/transactions"));
	assertFalse(isElsewhere("/wallet?w=team:1"));
	assertFalse(isElsewhere("https://example.com"));
	assertEquals(
		heldIn({
			minor: 870,
			currency: "GBP",
			display: "£8.70",
			origin: {
				minor: 1000,
				currency: "eur",
				display: "€10.00",
				fxRate: 0.87,
				asOf: "2026-08-01T00:00:00.000Z",
				stale: true,
				provider: "seed",
			},
		}),
		{ minor: 1000, currency: "EUR" },
	);
});

Deno.test("the allocation divides the balance across the states that hold something", () => {
	const slices = allocationSlices({
		available: money(6_000),
		earmarked: money(0),
		locked: money(3_000),
		pending: money(1_000),
		on_hold: money(0),
	});
	// Ordered by how soon the money can be spent: available, clearing, escrow.
	assertEquals(slices.map((p) => p.state), ["available", "pending", "locked"]);
	assertEquals(slices.map((p) => p.percent), ["60%", "10%", "30%"]);
	assertEquals(slices.map((p) => p.shareBp), [6000, 1000, 3000]);
	assertEquals(slices.map((p) => p.widthBp), [6000, 1000, 3000]);
	assertEquals(slices.some((p) => p.sliver), false);
	assertEquals(
		fundStateHint("locked", overview({ lockedStageCount: 2 })),
		"Held on 2 active stages until the work is approved",
	);
});

Deno.test("allocation percents total 100, drawn widths total 10000, and a sliver is floored, not lost", () => {
	const thirds = allocationSlices({
		available: money(1),
		earmarked: money(0),
		locked: money(1),
		pending: money(1),
		on_hold: money(0),
	});
	assertEquals(thirds.map((p) => p.percent), ["34%", "33%", "33%"]);
	assertEquals(thirds.reduce((a, p) => a + p.widthBp, 0), 10000);

	const sliver = allocationSlices({
		available: money(99_950),
		earmarked: money(0),
		pending: money(0),
		locked: money(0),
		on_hold: money(50),
	});
	assertEquals(sliver.map((p) => [p.state, p.percent, p.sliver]), [
		["available", "100%", false],
		["on_hold", "<1%", true],
	]);
	// The true share is kept; only the drawn width is floored, taken from the largest slice.
	assertEquals(sliver[1].shareBp, 5);
	assertEquals(sliver[1].widthBp, 150);
	assertEquals(sliver.reduce((a, p) => a + p.widthBp, 0), 10000);
	assertEquals(
		fundStateHint("on_hold", overview({ heldCaseCount: 1 })),
		"Reserved while 1 case is reviewed",
	);
});

Deno.test("what pots earmark is its own slice, after Available and before the money still clearing", () => {
	const slices = allocationSlices({
		available: money(5_000),
		earmarked: money(2_500),
		pending: money(2_500),
		locked: money(0),
		on_hold: money(0),
	});
	assertEquals(slices.map((p) => [p.state, p.percent]), [
		["available", "50%"],
		["earmarked", "25%"],
		["pending", "25%"],
	]);
	assertEquals(fundStateLabel("earmarked"), "Earmarked");
	assertEquals(
		fundStateHint("earmarked", overview({})),
		"Set aside in your pots. Move it out of a pot to spend it",
	);
});

Deno.test("an empty wallet has no slices", () => {
	assertEquals(
		allocationSlices({
			available: money(0),
			earmarked: money(0),
			pending: money(0),
			locked: money(0),
			on_hold: money(0),
		}),
		[],
	);
});

Deno.test("the ledger's filters live in its address, defaults omitted, and map to the API and back", () => {
	const sp = new URLSearchParams(
		"w=team%3At1&q=helia&dir=out&kind=platform_fee,bogus,escrow_release&flow=3m",
	);
	const filters = ledgerFiltersFrom(sp);
	assertEquals(filters, {
		q: "helia",
		dir: "out",
		kinds: ["escrow_release", "platform_fee"],
		period: "3m",
	});
	assertEquals(ledgerFiltersFrom(new URLSearchParams("")).period, "all");
	const written = withLedgerFilters(new URLSearchParams("w=team%3At1&display=EUR"), filters);
	assertEquals(written.get("w"), "team:t1");
	assertEquals(written.get("display"), "EUR");
	assertEquals(written.get("kind"), "escrow_release,platform_fee");
	const cleared = withLedgerFilters(written, { q: " ", dir: "all", kinds: [], period: "all" });
	assertEquals([...cleared.keys()].sort(), ["display", "w"]);

	const params = ledgerParamsOf(filters);
	assertEquals(params, {
		search: "helia",
		direction: "debit",
		kinds: ["escrow_release", "platform_fee"],
		range: "90d",
	});
	const round = ledgerApiParamsFrom(
		new URLSearchParams({ ...ledgerApiParams({ ...params, cursor: "k:abc", limit: 40 }) }),
	);
	assertEquals(round.search, "helia");
	assertEquals(round.direction, "debit");
	assertEquals(round.kinds, ["escrow_release", "platform_fee"]);
	assertEquals(round.range, "90d");
	assertEquals(round.cursor, "k:abc");
	assertEquals(round.limit, 40);
	assertEquals(
		ledgerApiParamsFrom(new URLSearchParams("range=decade&direction=sideways")).range,
		undefined,
	);
});

Deno.test("wallet pages keep the wallet and currency, and carry a window only where one is drawn", () => {
	assertEquals(walletPageHref("overview", "personal", "GBP"), "/wallet?w=personal&display=GBP");
	assertEquals(
		walletPageHref("transactions", "team:t1", "EUR", "1y"),
		"/wallet/transactions?w=team%3At1&display=EUR&flow=1y",
	);
	// Each page leaves off its OWN default window: the ledger lists everything, the charts a month.
	assertEquals(
		walletPageHref("transactions", "personal", null, "all"),
		"/wallet/transactions?w=personal",
	);
	assertEquals(
		walletPageHref("transactions", "personal", null, "1m"),
		"/wallet/transactions?w=personal&flow=1m",
	);
	assertEquals(defaultPeriodFor("transactions"), "all");
	assertEquals(defaultPeriodFor("analytics"), "1m");
	assertEquals(
		walletPageHref("analytics", "personal", null, "1y"),
		"/wallet/analytics?w=personal&flow=1y",
	);
	// The default window is the absence of `?flow=`, never a redundant copy of it.
	assertEquals(walletPageHref("analytics", "personal", null, "1m"), "/wallet/analytics?w=personal");
	assert(viewReadsWindow("overview"));
	assertFalse(viewReadsWindow("invoices"));
});

Deno.test("the personal wallet is addressed by name, so a team or business context never swaps it", () => {
	const team = "4b1d0c2e-9f3a-4d5b-8c6e-7a8b9c0d1e2f";
	const acting = (contextType: string) =>
		({ contextType, contextId: team, displayCurrency: null }) as unknown as UserContext;
	for (const context of [acting("team"), acting("business"), acting("personal")]) {
		const query = new URLSearchParams(buildWalletQuery({ wallet: "personal" }));
		assertEquals(walletQueryFrom(query, context).wallet, "personal", context.contextType);
	}
	// An address with no `w` is the acting context's own wallet.
	assertEquals(walletQueryFrom(new URLSearchParams(""), acting("team")).wallet, `team:${team}`);
});

Deno.test("a pathname names a wallet page, or none", () => {
	assertEquals(viewOfPath("/wallet"), "overview");
	assertEquals(viewOfPath("/wallet/"), "overview");
	assertEquals(viewOfPath("/wallet/analytics"), "analytics");
	assertEquals(viewOfPath("/wallet/payouts"), null);
});

Deno.test("a cash-flow trend needs money moving in at least two buckets", () => {
	const point = (inMinor: number, outMinor: number) => ({
		label: "x",
		start: "2026-10-01",
		inMinor,
		outMinor,
		netMinor: inMinor - outMinor,
	});
	assertFalse(hasTrend([]));
	assertFalse(hasTrend([point(0, 0), point(0, 0), point(0, 0)]));
	assertFalse(hasTrend([point(0, 0), point(5000, 0), point(0, 0)]));
	assert(hasTrend([point(5000, 0), point(0, 0), point(0, 1200)]));
});

Deno.test("payoutBankNoticeShown: the wallet says a bank payout failed until a later one re-pays it", () => {
	const failed = overview({ payoutBankFailed: true });
	assert(payoutBankNoticeShown(failed, "auto"), "the server's flag shows it");
	assertFalse(payoutBankNoticeShown(overview(), "auto"), "nothing refused, or re-paid since");
	assert(payoutBankNoticeShown(overview(), "failed"), "the dev axis simulates a refusal");
	assertFalse(payoutBankNoticeShown(failed, "repaid"), "the dev axis simulates the re-payment");
	const rollup = overview({
		payoutBankFailed: true,
		ref: { ...overview().ref, scope: "aggregate" },
	});
	assertFalse(payoutBankNoticeShown(rollup, "auto"), "the read-only rollup never says so");
	assertFalse(payoutBankNoticeShown(rollup, "failed"));
});
