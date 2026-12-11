import { assert, assertEquals, assertFalse } from "@std/assert";
import type { MoneyProjector } from "./commerce-money.ts";
import { MONEY_LOCKED } from "./money-gate.ts";
import {
	actionsFor,
	conversionPricedOf,
	decidableBy,
	LOCK_REASON,
	payoutBankFailed,
	payoutDetailsHref,
	payoutRunLabel,
	pendingByState,
	PROCESSOR_REASON,
	processorLiveOf,
	type SmootherRow,
	smootherRowFor,
	smootherState,
	statementRowOf,
	walletParamsOf,
} from "./live-wallet.ts";
import type { LedgerTotalRow } from "./wallet-ledger.ts";
import { expandCapabilities, type WalletAccount } from "./wallet-scope.ts";

/** A projector that prices every amount in its own currency, so a test reads the stored figures. */
function projector(): MoneyProjector {
	return {
		display: "GBP",
		canConvert: () => true,
		convertMinor: (minor: number) => minor,
		price: (minor: number, currency: string) => ({
			minor,
			currency,
			display: `${minor}`,
			origin: null,
		}),
		derived: (minor: number) => ({ minor, currency: "GBP", display: `${minor}`, origin: null }),
		aggregate: (amounts: readonly { minor: number; currency: string }[]) => {
			const minor = amounts.reduce((sum, a) => sum + a.minor, 0);
			return {
				minor,
				currency: amounts[0]?.currency ?? "GBP",
				display: `${minor}`,
				origin: null,
				estimated: false,
				asOf: null,
				stale: false,
				excluded: [],
			};
		},
	} as unknown as MoneyProjector;
}

const DAY = 86_400_000;
const PARAMS = walletParamsOf([]);

/** An all-time `finance.ledger_totals` row of escrow releases whose first line is `daysAgo` old. */
function earning(currency: string, daysAgo: number): LedgerTotalRow {
	return {
		currency,
		direction: "credit",
		reason: "escrow_release",
		total_cents: 50_000,
		line_count: 1,
		first_at: new Date(Date.now() - daysAgo * DAY).toISOString(),
	};
}

function smoother(currency: string, enrolled: boolean, target: number | null = null): SmootherRow {
	return {
		enrolled,
		target_monthly_cents: target,
		currency,
		fee_bp: 50,
		eligibility_met: enrolled,
	};
}

// #region M6: locked automation, and who may change a recurring deposit
const TEAM = "4b1d0c2e-9f3a-4d5b-8c6e-7a8b9c0d1e2f";

function account(scope: "personal" | "team", caps: string[], earmarked = 0): WalletAccount {
	return {
		scope,
		id: scope === "personal" ? "" : TEAM,
		key: scope === "personal" ? "personal" : `team:${TEAM}`,
		owner: {} as WalletAccount["owner"],
		rows: [{
			id: `w-${scope}`,
			owner_type: scope === "personal" ? "freelancer" : "team",
			owner_id: scope === "personal" ? "u-1" : TEAM,
			currency: "USD",
			balance_cents: 10_000,
			approval_threshold_cents: null,
			earmarked_cents: earmarked,
		}],
		role: scope === "personal" ? null : "member",
		capabilities: expandCapabilities(caps),
	};
}

const SELLER = account("personal", ["manage_members"]);
const ELIGIBLE = smootherState(projector(), null, "USD", [earning("USD", 130)], PARAMS);
const ALL_RULE_ACTIONS = [
	"pause_recurring",
	"resume_recurring",
	"edit_recurring",
	"archive_recurring",
];

/**
 * Run `fn` with the money switch `on` or off (`FINANCE_BACKEND_LIVE`, Supabase configured, not
 * mocked), putting the environment back afterwards. `actionsFor` reads it to lock every action.
 */
function moneySwitch<T>(on: boolean, fn: () => T): T {
	const vars: Record<string, string | undefined> = {
		FINANCE_BACKEND_LIVE: on ? "true" : "false",
		USE_MOCKS: "false",
		VITE_USE_MOCKS: undefined,
		SUPABASE_URL: Deno.env.get("SUPABASE_URL") ?? "http://127.0.0.1:59999",
		SUPABASE_ANON_KEY: Deno.env.get("SUPABASE_ANON_KEY") ?? "anon-key",
	};
	const prior = new Map(Object.keys(vars).map((key) => [key, Deno.env.get(key)]));
	const apply = (values: Iterable<[string, string | undefined]>) => {
		for (const [key, value] of values) {
			if (value === undefined) Deno.env.delete(key);
			else Deno.env.set(key, value);
		}
	};
	apply(Object.entries(vars));
	try {
		return fn();
	} finally {
		apply(prior);
	}
}

Deno.test("actionsFor: with the money switch off, every offered action is drawn locked with its reason", () => {
	const caps = ["view", "add_funds", "spend", "distribute", "withdraw", "manage_billing"];
	const off = moneySwitch(
		false,
		() => actionsFor("team", account("team", caps), [SELLER], ELIGIBLE, [], true, true),
	);
	const on = moneySwitch(
		true,
		() => actionsFor("team", account("team", caps), [SELLER], ELIGIBLE, [], true, true),
	);
	assertEquals(off.offered, on.offered, "the switch locks; it never hides what the viewer may do");
	assert(
		off.offered.includes("transfer") && off.offered.includes("distribute"),
		"internal moves are offered",
	);
	assertEquals(
		off.unavailable,
		off.offered.map((action) => ({
			action,
			reason: action === "enrol_smoother" ? LOCK_REASON.smoother_planned : MONEY_LOCKED,
		})),
		"the smoother's enrolment keeps its own lock: no switch would run it",
	);
	assertFalse(
		on.unavailable.some((u) => u.reason === MONEY_LOCKED),
		"with it on, each action answers to its own state",
	);
	assertEquals(
		on.unavailable.find((u) => u.action === "distribute"),
		undefined,
		"a vault that holds money with an agreed split distributes",
	);
});

Deno.test("actionsFor: Convert is offered to an owner or a distribute holder, locked until conversion is priced (FBP DB18)", () => {
	const off = moneySwitch(
		true,
		() => actionsFor("personal", SELLER, [SELLER], null, [], true, false),
	);
	assert(off.offered.includes("convert"), "a personal wallet's owner is offered Convert");
	assertEquals(
		off.unavailable.find((u) => u.action === "convert")?.reason,
		LOCK_REASON.conversion_not_priced,
		"switched off, it opens LockedDialog with the lock's sentence",
	);
	const on = moneySwitch(
		true,
		() => actionsFor("personal", SELLER, [SELLER], null, [], true, false, true),
	);
	assertEquals(
		on.unavailable.find((u) => u.action === "convert"),
		undefined,
		"priced, a wallet that holds money converts",
	);
	const member = moneySwitch(
		true,
		() =>
			actionsFor(
				"team",
				account("team", ["view", "withdraw"]),
				[SELLER],
				null,
				[],
				true,
				true,
				true,
			),
	);
	assertFalse(
		member.offered.includes("convert"),
		"a vault member without distribute is not offered it",
	);
	const holder = moneySwitch(
		true,
		() =>
			actionsFor(
				"team",
				account("team", ["view", "distribute"]),
				[SELLER],
				null,
				[],
				true,
				true,
				true,
			),
	);
	assert(holder.offered.includes("convert"), "a distribute holder is");
	assertFalse(
		off.locks.some((l) => l.code === "conversion_not_priced"),
		"it is an unavailable action, not a rail lock",
	);
});

Deno.test("conversionPricedOf reads fx_checkout_enabled as finance.fn_fx_checkout_enabled does", () => {
	const off = [{ key: "fx_checkout_enabled", value: false }];
	const on = [{ key: "fx_checkout_enabled", value: true }];
	const honoured = [{ key: "fx_checkout_enabled", value: false }, {
		key: "dev_overrides_honoured",
		value: true,
	}];
	assertFalse(conversionPricedOf(off, undefined));
	assert(conversionPricedOf(on, undefined));
	assertFalse(conversionPricedOf(on, "off"), "a development off always wins");
	assertFalse(conversionPricedOf(off, "on"), "on counts only where the database honours overrides");
	assert(conversionPricedOf(honoured, "on"));
	assertFalse(conversionPricedOf([], undefined), "unset is off");
});

Deno.test("actionsFor: a holder is offered every automation, locked with its reason, never dropped", () => {
	assertEquals(ELIGIBLE.status, "eligible");
	const out = moneySwitch(
		true,
		() => actionsFor("personal", SELLER, [SELLER], ELIGIBLE, [], true, false),
	);
	assert(out.offered.includes("set_payout"), "a manual payout stays offered");
	assert(out.offered.includes("enrol_smoother"), "a locked enrolment is still drawn");
	assertEquals(
		out.locks.map((l) => l.code),
		["smoother_planned"],
		"pots run (DB5): only the smoother locks",
	);
	assertEquals(out.locks.map((l) => l.reason), out.locks.map((l) => LOCK_REASON[l.code]));
	assertEquals(
		out.unavailable.find((u) => u.action === "enrol_smoother")?.reason,
		LOCK_REASON.smoother_planned,
		"the enrolment opens LockedDialog with the lock's sentence",
	);
	assertFalse(
		out.unavailable.some((u) => u.action === "set_payout"),
		"payout schedules run (DB4): every mode saves",
	);
	assertEquals(out.recurring, ALL_RULE_ACTIONS, "the owner of a personal wallet changes its rules");
});

Deno.test("payoutRunLabel: a schedule says when it next pays, and a paused one never reads as running", () => {
	const weekly = { mode: "scheduled_weekly" as const, active: true };
	assertEquals(
		payoutRunLabel(weekly, { kind: "waiting", nextRunAt: new Date("2026-11-16T00:00:00Z") }),
		"Next run Mon 16 Nov",
	);
	assertEquals(
		payoutRunLabel(weekly, { kind: "pay", amountMinor: 5_000, nextRunAt: null }),
		"Paying out at the next run",
	);
	assertEquals(
		payoutRunLabel(weekly, { kind: "skip", nextRunAt: null }),
		"Due, but below the minimum payout",
	);
	assertEquals(
		payoutRunLabel({ mode: "scheduled_weekly", active: false }, { kind: "off" }),
		"Paused after three failed runs",
	);
	assertEquals(
		payoutRunLabel({ mode: "threshold", active: true }, { kind: "waiting", nextRunAt: null }),
		"When your available balance reaches it",
	);
	assertEquals(payoutRunLabel({ mode: "manual", active: true }, { kind: "off" }), null);
});

Deno.test("actionsFor: a member holding nothing is offered nothing, so nothing is locked", () => {
	const viewer = account("team", ["view"]);
	const out = actionsFor("team", viewer, [SELLER, viewer], null, [], true, true);
	assertEquals([out.offered, out.unavailable, out.locks, out.recurring], [[], [], [], []]);
});

Deno.test("actionsFor: the pot actions are offered to whom the pot doors accept", () => {
	const both = ["save_pot", "move_pot"];
	assertEquals(
		actionsFor("personal", SELLER, [SELLER], null, [], true, false).pots,
		both,
		"the owner",
	);
	const pots = (caps: string[]) =>
		actionsFor("team", account("team", caps), [SELLER], null, [], true, true).pots;
	assertEquals(pots(["view", "distribute"]), both, "a distribute holder on a vault");
	assertEquals(
		pots(["view", "spend", "withdraw", "add_funds"]),
		[],
		"no other capability saves a pot",
	);
	assertEquals(pots(["view"]), []);
});

Deno.test("actionsFor: each lock follows the control it locks", () => {
	const lockOf = (caps: string[]) =>
		actionsFor("team", account("team", caps), [SELLER], null, [], true, true).locks.map((l) =>
			l.code
		);
	assertEquals(lockOf(["view", "withdraw"]), [], "set_payout runs every mode: nothing locks it");
	assertEquals(lockOf(["view", "distribute"]), [], "pots run (DB5): nothing locks a pot");
	assertEquals(lockOf(["view", "add_funds"]), []);
	const ineligible = smootherState(projector(), null, "USD", [], PARAMS);
	const seller = actionsFor("personal", SELLER, [SELLER], ineligible, [], true, false);
	assert(
		seller.locks.some((l) => l.code === "smoother_planned"),
		"the smoother card is locked too",
	);
	assertFalse(
		seller.offered.includes("enrol_smoother"),
		"an ineligible seller has nothing to enrol in",
	);
});

Deno.test("actionsFor: money its pots earmark is not the wallet's to move (fn_available_cents)", () => {
	const all = account("personal", ["manage_members"], 10_000);
	const out = moneySwitch(
		true,
		() =>
			actionsFor("personal", all, [all, account("team", ["view"])], null, [], false, false, true),
	);
	assertEquals(
		out.unavailable.find((u) => u.action === "transfer")?.reason,
		"This wallet has nothing to transfer.",
		"a balance its pots hold in full transfers nothing",
	);
	assertEquals(
		out.unavailable.find((u) => u.action === "convert")?.reason,
		"This wallet has nothing to convert.",
	);
	const some = account("personal", ["manage_members"], 4_000);
	const part = moneySwitch(
		true,
		() =>
			actionsFor("personal", some, [some, account("team", ["view"])], null, [], true, false, true),
	);
	assertFalse(
		part.unavailable.some((u) => u.action === "transfer" || u.action === "convert"),
		"what is left moves",
	);
});

Deno.test("actionsFor: the processor reason follows processorLive, and walletProcessor drives it in development", () => {
	const caps = ["view", "add_funds", "withdraw", "manage_billing"];
	const down = moneySwitch(
		true,
		() => actionsFor("team", account("team", caps), [SELLER], null, [], true, true, false, false),
	);
	for (const action of ["top_up", "withdraw", "new_recurring", "add_method"] as const) {
		assertEquals(
			down.unavailable.find((u) => u.action === action)?.reason,
			PROCESSOR_REASON[action],
			action,
		);
	}
	const up = moneySwitch(
		true,
		() => actionsFor("team", account("team", caps), [SELLER], null, [], true, true, false, true),
	);
	assertFalse(up.unavailable.some((u) => Object.values(PROCESSOR_REASON).includes(u.reason)));
	assertFalse(processorLiveOf({ dev: { verification: "auto", processor: "down" } }));
	assert(processorLiveOf({ dev: { verification: "ready", processor: "up" } }));
});

Deno.test("actionsFor: recurring deposits are changed by an add_funds holder on a vault, and no one else", () => {
	const funder = account("team", ["view", "add_funds"]);
	assertEquals(
		actionsFor("team", funder, [SELLER], null, [], true, true).recurring,
		ALL_RULE_ACTIONS,
	);
	const spender = account("team", ["view", "spend", "withdraw"]);
	assertEquals(actionsFor("team", spender, [SELLER], null, [], true, true).recurring, []);
});
// #endregion

// #region V6: decidable
Deno.test("decidable: an approver decides a colleague's pending request, and no one else does", () => {
	const viewer = "u-viewer";
	const request = { requested_by: "u-hannah", status: "pending" };
	assert(decidableBy(viewer, ["view", "approve_spend"], request), "a pure approver");
	assertFalse(
		decidableBy(viewer, ["view", "spend", "distribute"], request),
		"distribute is not approve_spend",
	);
	assertFalse(
		decidableBy(viewer, ["view", "approve_spend"], { ...request, requested_by: viewer }),
		"never one's own request",
	);
	assertFalse(
		decidableBy(viewer, ["view", "approve_spend"], { ...request, status: "approved" }),
		"decided is final",
	);
	assert(
		decidableBy(viewer, expandCapabilities(["manage_members"]), request),
		"manage_members implies it",
	);
});
// #endregion

// #region A7 + N20: the smoother per currency, in minor units
Deno.test("smoother: with a row per currency the read picks one and never hides an enrolment", () => {
	const usd = smoother("USD", true, 600_000);
	const eur = smoother("EUR", false);
	assertEquals(
		smootherRowFor([eur, usd], "EUR"),
		usd,
		"an enrolment elsewhere beats a bare row here",
	);
	assertEquals(smootherRowFor([eur, usd], "USD"), usd);
	const eurEnrolled = smoother("EUR", true, 400_000);
	assertEquals(
		smootherRowFor([usd, eurEnrolled], "EUR"),
		eurEnrolled,
		"the wallet's own enrolment first",
	);
	assertEquals(smootherRowFor([eur], "usd"), null);
	assertEquals(smootherRowFor([], "USD"), null);
});

Deno.test("smoother: the smoothed figure floors its fee in minor units, at the fee the row captured", () => {
	const state = smootherState(projector(), smoother("USD", true, 333_333), "USD", [], PARAMS);
	assertEquals(state.status, "enrolled");
	assertEquals(state.feeBp, 50);
	assertEquals(state.targetMonthly?.minor, 333_333);
	// 333,333 × 50 / 10,000 = 1,666.66 → a fee of 1,666, so 331,667 (a float product rounded to 331,666).
	assertEquals([state.projected?.minor, state.projected?.currency], [331_667, "USD"]);
});

Deno.test("smoother: the gate counts earnings in its own currency, at today's params", () => {
	const params = walletParamsOf([
		{ key: "income_smoother_fee_bp", value: 75 },
		{ key: "income_smoother_min_months", value: 3 },
	]);
	const rows = [earning("USD", 130), earning("EUR", 40)];
	const eur = smootherState(projector(), null, "EUR", rows, params);
	assertEquals([eur.status, eur.monthsElapsed, eur.monthsRequired, eur.feeBp], [
		"ineligible",
		1,
		3,
		75,
	]);
	assert(eur.weeksToGo > 0);
	const usd = smootherState(projector(), null, "USD", rows, params);
	assertEquals([usd.status, usd.monthsElapsed, usd.weeksToGo], ["eligible", 4, 0]);
	assertEquals([usd.targetMonthly, usd.projected], [null, null]);
});
// #endregion

// #region N21: the params the server applies
Deno.test("params: each reads its row, else the database's own fallback", () => {
	assertEquals(walletParamsOf([]), {
		pendingReleaseDays: 7,
		smootherFeeBp: 50,
		smootherMinMonths: 3,
	});
	assertEquals(walletParamsOf([{ key: "pending_release_days", value: 5 }]).pendingReleaseDays, 5);
	assertEquals(walletParamsOf([{ key: "pending_release_days", value: "4" }]).pendingReleaseDays, 4);
	assertEquals(walletParamsOf([{ key: "pending_release_days", value: -2 }]).pendingReleaseDays, 0);
	for (const value of [null, 7.5, "", "seven", { days: 3 }]) {
		assertEquals(
			walletParamsOf([{ key: "pending_release_days", value }]).pendingReleaseDays,
			7,
			String(value),
		);
	}
});
// #endregion

// #region N22: on hold is read and kept apart
Deno.test("pending: on-hold rows are read as their own figure, net of what a chargeback took", () => {
	const row = (id: string, state: string, amount: number, recovered = 0) => ({
		id,
		escrow_id: `e-${id}`,
		order_id: null,
		wallet_id: "w1",
		amount_cents: amount,
		recovered_cents: recovered,
		currency: "USD",
		released_at: "2026-10-25T00:00:00Z",
		available_at: "2026-11-01T00:00:00Z",
		state,
	});
	const { pending, onHold } = pendingByState([
		row("a", "pending", 5_000),
		row("b", "on_hold", 3_000, 1_000),
		row("c", "on_hold", 2_000, 2_000),
		row("d", "available", 9_000),
	]);
	assertEquals(pending.map((p) => [p.id, p.amount_cents]), [["a", 5_000]]);
	assertEquals(
		onHold.map((p) => [p.id, p.amount_cents]),
		[["b", 2_000]],
		"an emptied row holds nothing",
	);
});
// #endregion

// #region R10: a statement is a document with a PDF
Deno.test("statements: an issued statement carries its own figures and its PDF", () => {
	const issued = {
		id: "5d0c2a1e-7b3f-4c8d-9e0f-1a2b3c4d5e6f",
		period_start: "2026-09-01T00:00:00+00:00",
		currency: "EUR",
		total_in_cents: "120000",
		total_out_cents: 4_000,
		total_fees_cents: 600,
		status: "issued" as const,
	};
	const row = statementRowOf(projector(), issued, false);
	assertEquals(row.pdfHref, `/api/finance/statements/${issued.id}/pdf`);
	assertEquals([row.id, row.periodLabel, row.status], [issued.id, "September 2026", "issued"]);
	assertEquals(
		[row.totalIn.minor, row.totalOut.minor, row.totalFees.minor, row.totalIn.currency],
		[120_000, 4_000, 600, "EUR"],
	);
	assertEquals(statementRowOf(projector(), issued, true).periodLabel, "September 2026 · EUR");
});
// #endregion

// #region X20: a failed bank payout is said until a later bank payout re-pays it (ruling M9)
/** An entity's account as a viewer holding `caps` sees it, the entity addressed by `handle`. */
function entityAccount(
	scope: "team" | "business" | "enterprise",
	caps: string[],
	handle: string | null,
): WalletAccount {
	return {
		...account("team", caps),
		scope,
		key: `${scope}:${TEAM}`,
		owner: { handle } as WalletAccount["owner"],
	};
}

Deno.test("payoutBankFailed: a payout the bank refused raises it until a later bank payout re-pays it", () => {
	assert(payoutBankFailed(SELLER, [{ bank_status: "failed" }]), "refused, nothing re-paid it");
	assert(
		payoutBankFailed(SELLER, [{ bank_status: "paid" }, { bank_status: "failed" }]),
		"one landed payout does not clear another that is still refused",
	);
	// `record_bank_payout` rewrites a re-paid row to `paid`: that row is the cleared notice.
	assertFalse(
		payoutBankFailed(SELLER, [{ bank_status: "paid" }]),
		"re-paid by a later bank payout",
	);
	assertFalse(
		payoutBankFailed(SELLER, [{ bank_status: "canceled" }]),
		"a cancelled bank payout is paid again with nothing to fix",
	);
	assertFalse(payoutBankFailed(SELLER, [{ bank_status: null }]), "still on its way to the bank");
	assertFalse(payoutBankFailed(SELLER, []), "no payout at all");
});

Deno.test("payoutBankFailed: raised only for a viewer the door tells — the owner or a withdraw holder", () => {
	const failed = [{ bank_status: "failed" as const }];
	assert(payoutBankFailed(entityAccount("team", ["withdraw"], "northloop"), failed));
	assert(
		payoutBankFailed(entityAccount("business", ["manage_members"], "acme"), failed),
		"an owner",
	);
	assertFalse(
		payoutBankFailed(entityAccount("team", ["view"], "northloop"), failed),
		"a member who cannot withdraw cannot fix it",
	);
	assertFalse(payoutBankFailed(entityAccount("team", ["add_funds"], "northloop"), failed));
});

Deno.test("payoutDetailsHref: the payout details the door's notice links, at their current address", () => {
	assertEquals(payoutDetailsHref(SELLER), "/settings/verification#payouts");
	assertEquals(
		payoutDetailsHref(entityAccount("team", ["withdraw"], "northloop")),
		"/teams/northloop/settings?view=verification",
	);
	assertEquals(
		payoutDetailsHref(entityAccount("business", ["manage_members"], "acme")),
		"/businesses/acme/settings?view=verification",
	);
	assertEquals(
		payoutDetailsHref(entityAccount("enterprise", ["manage_members"], "globex")),
		null,
		"an enterprise has no payout details page",
	);
	assertEquals(payoutDetailsHref(entityAccount("team", ["view"], "northloop")), null);
	assertEquals(
		payoutDetailsHref(entityAccount("team", ["withdraw"], null)),
		null,
		"no handle, no link",
	);
});
// #endregion
