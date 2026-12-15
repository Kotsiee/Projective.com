/**
 * emit-finance.ts — `07_finance.sql`: wallets, the transaction ledger, escrows, payouts, invoices,
 * orders, baskets, cards, payment methods, subscriptions and vault permissions.
 *
 * ## The ledger is COMPUTED, not typed
 *
 * `finance.transactions.balance_after_cents` is a materialised running balance (finance-model §7).
 * A hand-written ledger drifts from its own wallet balance the first time anybody edits a row, so
 * this emitter collects every money movement the world implies — opening deposits, top-ups, escrow
 * holds, releases, team splits, product sales, refunds, payouts — sorts each wallet's events
 * chronologically, walks them, and refuses to emit if any balance would go negative. The wallet row
 * is written with the final balance. Nothing is minted: each entity wallet opens with a dated
 * `topup` from its owner's funding card on the day the entity was created.
 *
 * The fees are the SSOT's (Model 1B-A, Decision #764; `@projective/types/finance/fee`, pinned to the
 * seeded params by a unit test): a release pays `stageFeeFor` from where its client and seller stand in
 * the brackets, walked in release order into `finance.client_seller_totals`; every hold carries the
 * client's `clientFeeFor` on top of its price, earned at the release; a product sale pays
 * `saleCommissionFor`. Each truncates exactly as SQL does (Decision #187), and no seeded payer or seller
 * holds a negotiated rate. A team's
 * released escrow follows finance-model §5: 10% vault retention (`finance.split_rules.vault_bp`), the
 * remainder split by `contribution_agreements.percent_bp`, dust to the vault.
 *
 * ## Every movement is written as its door writes it, so the seed conserves money
 *
 * `finance.v_conservation_identity` (FBP DB16) reads what came in and went out from the event tables, so
 * a seeded credit with no cash behind it reads as an imbalance (FA N35). Hence: every top-up is a
 * settled `finance.inbound_payments` row and its `topup` credit (`settle_card_payment`); a card order
 * is a checkout top-up and then the wallet order (`place_wallet_order`); a product sale is ONE
 * `product_sale` credit to the seller's wallet, a team's included, and a sale younger than the pending
 * window waits in `finance.pending_releases` (Decision #191); the order's `platform_fee_minor` is its
 * product lines' commission; a refunded card order is the charge refunded at Stripe, debited from the
 * wallet the card topped up (`record_charge_refunded`); payouts are standard (Instant Payouts are
 * Planned, ruling P3). A service line settles by holding an escrow on the engagement it creates
 * (Decision #457), and the seeded service orders have no engagement behind them, so they move no money.
 * No reason here is one a function does not write.
 *
 * ## The shadow journal is posted as the doors post it (FBP MR8a, Decision #463)
 *
 * The rows above are written directly, not through the doors, so this emitter also writes the
 * journal the doors would have posted (`finance.journal_entries` / `journal_lines`): each ledger row's
 * wallet leg and its counterpart by `finance.fn_journal_contra`'s rules (`journalContra` below), an
 * earned credit through `pending_liability` from the escrow it came out of, each released escrow's fee,
 * each order's commission and still-clearing sales, and each paid payout's transfer out of the
 * platform's Stripe balance. Every entry balances or the generator refuses to emit it, as the commit
 * check (`trg_journal_lines_balanced`) would refuse it at load.
 */

import {
	clientFeeFor,
	PLATFORM_FEE_BP,
	PRODUCT_COMMISSION_BP,
	publishedFeeTerms,
	saleCommissionFor,
	stageFeeFor,
} from "@projective/types/finance";
import { PRODUCTS, SERVICES } from "./corpus.ts";
import {
	ago,
	ahead,
	HEADER,
	id,
	insert,
	jsonb,
	localAt,
	minutesOf,
	q,
	slugFor,
	splitName,
	uuidFor,
} from "./sql.ts";
import { entity, party, persona, type ResolvedPersona, walletIdFor, type World } from "./resolve.ts";
import { workMoveOf } from "./emit-projects.ts";
import {
	BASKETS,
	type BasketLineSpec,
	BUYER_DETAILS,
	CARDS,
	ORDERS,
	type OrderSpec,
	PAYOUTS,
	PROMO_CODES,
	TOPUPS,
} from "./world.ts";
import { SCHEDULES } from "./schedules.ts";
import { productReviewPurchases } from "./reviews.ts";


const VAULT_BP = 1000;

/** The earned-credit reasons (`finance.fn_is_income_reason`): credited through the pending window. */
const INCOME_REASONS = new Set([
	"escrow_release",
	"escrow_release_vault_retention",
	"fair_exit_release",
	"fair_exit_release_vault_retention",
	"team_split",
	"team_finder_fee",
	"product_sale",
	"product_royalty",
]);

/** The journal's chart (`finance.fn_journal_account_kind`): each account's kind. */
const JOURNAL_KIND: Record<string, string> = {
	stripe_platform_cash: "asset",
	receivable_on_account: "asset",
	connected_in_transit: "liability",
	wallet_liability: "liability",
	escrow_liability: "liability",
	pending_liability: "liability",
	tax_payable: "liability",
	fee_revenue: "revenue",
	fx_spread_revenue: "revenue",
	stripe_fees: "expense",
	platform_loss: "expense",
	fx_position: "clearing",
};

/**
 * The account across from a wallet leg (`finance.fn_journal_contra`, 00001200) for the reasons this
 * world writes; `null` when the movement's other legs are posted beside it (an order's sale). A reason
 * the seed starts writing has to be placed here, as it has in SQL.
 */
function journalContra(direction: "credit" | "debit", reason: string): string | null {
	if (direction === "credit") {
		if (reason === "topup") return "stripe_platform_cash";
		if (INCOME_REASONS.has(reason)) return "pending_liability";
	} else {
		if (reason === "escrow_hold") return "escrow_liability";
		if (reason === "payout") return "connected_in_transit";
		if (reason === "refund") return "stripe_platform_cash";
		if (reason === "order_payment") return null;
	}
	throw new Error(`journal: the seed writes a ${reason} ${direction} that journalContra does not place`);
}
/** `security.platform_params.pending_release_days` (00005001): an earned credit waits this long. */
const PENDING_RELEASE_DAYS = 7;

interface Wallet {
	id: string;
	ownerType: "user" | "freelancer" | "team" | "business";
	ownerId: string;
	/** Persona/entity key, for messages. */
	key: string;
	events: LedgerEvent[];
}

interface LedgerEvent {
	daysAgo: number;
	direction: "credit" | "debit";
	amount: number;
	reason: string;
	refTable: string | null;
	refId: string | null;
	fundState: "available" | "pending" | "locked" | "on_hold";
	/** Tie-break within a day: lower runs first. */
	order: number;
	/** The ledger row's id when another row names it (a settled payment's `transaction_id`). */
	txId?: string;
}

/** One settled card payment, as `finance.settle_card_payment` leaves it (Decision #125). */
interface InboundPayment {
	id: string;
	walletId: string;
	createdBy: string;
	amount: number;
	daysAgo: number;
	txId: string;
	providerRef: string;
	idempotencyKey: string;
	/** The checkout it paid for, and the order it placed (Decision #153). */
	orderKey: string | null;
	orderId: string | null;
	/** What `charge.refunded` took back, all of it debited from the wallet (`record_charge_refunded`). */
	refundedCents: number;
}

function priceMinorOf(item: { priceMinor?: number; price?: string }): number {
	if (typeof item.priceMinor === "number") return item.priceMinor;
	const n = Number(String(item.price ?? "").replace(/[^0-9.]/g, ""));
	return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/** The delivery model a service basket line's kind requires — the live basket refuses a mismatch. */
const MODEL_FOR_KIND: Record<Exclude<BasketLineSpec["kind"], "digital_product">, string> = {
	one_off_service: "one_off",
	single_service_task: "direct_deliverable",
	service_session: "session",
	course_group_session: "group_session",
};

/**
 * One `finance.basket_items` row. The unit price is the snapshot the app writes on add, priced by the
 * same rule the live basket re-prices with (`unitPriceOf`): a session at its session price, a group
 * session per seat, anything else at the listing price. A session is booked at a wall-clock time in
 * the buyer's own zone.
 */
function basketLineRow(
	world: World,
	owner: string,
	basketId: string,
	buyer: ResolvedPersona,
	line: BasketLineSpec,
	position: number,
): string[] {
	const key = `${owner}:${line.item}`;
	let title: string;
	let subtitle: string;
	let itemId: string;
	let price: number;
	let currency: string;
	let scheduled = "NULL";
	let timezone = "NULL";
	let seats = "NULL";
	let email = "NULL";
	if (line.kind === "digital_product") {
		const product = PRODUCTS.find((x) => x.key === line.item);
		if (!product) throw new Error(`world: basket line ${key} names unknown product`);
		title = product.title;
		subtitle = "Instant download";
		itemId = world.productId(line.item);
		price = priceMinorOf(product);
		currency = product.currency;
		email = q(buyer.email);
	} else {
		const service = SERVICES.find((x) => x.key === line.item);
		if (!service) throw new Error(`world: basket line ${key} names unknown service`);
		if (service.model !== MODEL_FOR_KIND[line.kind]) {
			throw new Error(`world: basket line ${key} is a ${line.kind}, but the service is ${service.model}`);
		}
		title = service.title;
		itemId = world.serviceId(line.item);
		currency = service.currency;
		const session = service.sessionPriceMinor ?? service.priceMinor;
		switch (line.kind) {
			case "service_session":
				price = session;
				subtitle = `${service.sessionMinutes ?? 60}-minute session`;
				break;
			case "course_group_session":
				price = session * (line.seats ?? 1);
				subtitle = `${line.seats ?? 1} seats · group session`;
				seats = String(line.seats ?? 1);
				break;
			case "single_service_task":
				price = service.priceMinor;
				subtitle = "Direct deliverable";
				break;
			default:
				price = service.priceMinor;
				subtitle = "One-off service";
		}
		if (line.kind === "service_session" || line.kind === "course_group_session") {
			if (!line.at) throw new Error(`world: basket line ${key} books a session with no time`);
			const [week, day, time] = line.at;
			scheduled = localAt(buyer.timezone, week, day, minutesOf(time));
			timezone = q(buyer.timezone);
		}
	}
	return [
		id(uuidFor("basket_item", key)),
		id(basketId),
		q(line.kind),
		id(itemId),
		q(title),
		q(subtitle),
		String(price),
		q(currency),
		"1",
		line.saved ? "true" : "false",
		String(position),
		scheduled,
		timezone,
		seats,
		email,
		ago(1 + position),
	];
}

/** One `finance.buyer_details` row — the personal record of a person, or an entity's company record. */
function buyerDetailsRow(world: World, d: (typeof BUYER_DETAILS)[number]): string[] {
	const who = party(world, d.owner);
	const buyer = persona(world, d.buyer);
	const name = splitName(buyer.name);
	const entityOwner = who.kind === "user" ? null : who.entity;
	if (entityOwner && !d.company) throw new Error(`world: ${d.owner}'s buyer details name no company`);
	const ownerType = entityOwner ? who.kind : "user";
	const ownerId = entityOwner ? entityOwner.entityId : buyer.userId;
	const a = d.address;
	const personal = (value: string | null) => (entityOwner ? "NULL" : q(value));
	const business = (value: string | null) => (entityOwner ? q(value) : "NULL");
	return [
		id(uuidFor("buyer_details", d.owner)),
		q(entityOwner ? `${ownerType}:${ownerId}` : "personal"),
		q(entityOwner ? "business" : "personal"),
		q(ownerType),
		id(ownerId),
		q(name.first),
		q(name.last),
		q(buyer.email),
		q(entityOwner ? "" : buyer.name),
		q(entityOwner ? "" : d.phone),
		personal(buyer.email),
		personal(a.line1),
		personal(a.city),
		personal(a.state ?? null),
		personal(a.postcode),
		personal(a.country),
		business(d.company?.name ?? null),
		business(d.company?.registration ?? null),
		business(d.company?.taxId ?? null),
		business(d.company?.email ?? null),
		business(d.phone),
		business(a.line1),
		business(a.city),
		business(a.state ?? null),
		business(a.postcode),
		business(a.country),
		ago(3),
		ago(3),
	];
}

export function emitFinance(world: World): string {
	const out: string[] = [
		HEADER(
			"07_finance.sql — wallets, ledger, escrows, orders, invoices, payouts and cards",
			"Every balance_after_cents is a computed running balance over a chronologically sorted event list; the generator refuses to emit a ledger that ever goes negative. Nothing is minted: every entity balance starts with a dated top-up from its owner, audited in finance.ledger_audit. Vault permissions are not written here — the wallet insert trigger projects them from the workspace roles.",
		),
		"-- A seeded database is a development database: it honours a Dev Context Switcher override that",
		"-- loosens a gate (finance.fn_fx_checkout_enabled, Decision #436). No deployed database runs this file.",
		"UPDATE security.platform_params SET value = 'true'::jsonb WHERE key = 'dev_overrides_honoured';",
		"",
	];

	// #region Wallets
	const wallets = new Map<string, Wallet>();
	const walletOf = (key: string): Wallet => {
		const who = party(world, key);
		const ownerType = who.kind === "user"
			? (who.persona.role === "freelancer" ? "freelancer" : "user")
			: who.kind;
		const ownerId = who.kind === "user" ? who.persona.userId : who.entity.entityId;
		const wid = walletIdFor(ownerType, ownerId);
		let w = wallets.get(wid);
		if (!w) {
			w = { id: wid, ownerType, ownerId, key, events: [] };
			wallets.set(wid, w);
		}
		return w;
	};
	for (const p of world.personas.values()) walletOf(p.key);
	for (const e of world.entities.values()) walletOf(e.key);

	const push = (key: string, e: Omit<LedgerEvent, "order"> & { order?: number }) =>
		walletOf(key).events.push({ order: 0, ...e });

	// #region The shadow journal's entries, collected as the movements are (posted at the end)
	interface JournalLine {
		code: string;
		walletId: string | null;
		debit: number;
		credit: number;
	}
	interface JournalEntry {
		key: string;
		kind: string;
		sourceId: string | null;
		daysAgo: number;
		transactionId: string | null;
		lines: JournalLine[];
	}
	const journal = new Map<string, JournalEntry>();
	/** The entry of one source's movement on one day (the doors' "one entry per source per transaction"). */
	const entryOf = (kind: string, sourceId: string | null, daysAgo: number): JournalEntry => {
		const key = `${kind}:${sourceId ?? ""}:${daysAgo}`;
		let e = journal.get(key);
		if (!e) {
			e = { key, kind, sourceId, daysAgo, transactionId: null, lines: [] };
			journal.set(key, e);
		}
		return e;
	};
	const post = (e: JournalEntry, code: string, walletId: string | null, debit: number, credit: number) => {
		if (debit === 0 && credit === 0) return;
		e.lines.push({ code, walletId, debit, credit });
	};
	/** A pending credit (`fn_wallet_credit_pending`): `pending_liability` under the wallet, from the escrow. */
	const postPending = (e: JournalEntry, refTable: string | null, walletId: string, amount: number) => {
		post(e, "pending_liability", walletId, 0, amount);
		if (refTable === "escrows") post(e, "escrow_liability", null, amount, 0);
	};
	/** A wallet row's leg and its counterpart (`fn_journal_wallet_leg`). */
	const postWalletLeg = (walletId: string, ev: LedgerEvent, txId: string) => {
		const e = entryOf(ev.refTable ?? "unsourced", ev.refId, ev.daysAgo);
		e.transactionId ??= txId;
		const credit = ev.direction === "credit";
		const contra = journalContra(ev.direction, ev.reason);
		// A seeded earned credit has cleared: it passed through the window (credit_pending, then the sweep).
		if (credit && INCOME_REASONS.has(ev.reason)) postPending(e, ev.refTable, walletId, ev.amount);
		post(e, "wallet_liability", walletId, credit ? 0 : ev.amount, credit ? ev.amount : 0);
		if (contra) {
			post(e, contra, contra === "pending_liability" ? walletId : null, credit ? ev.amount : 0, credit ? 0 : ev.amount);
		}
	};
	// #endregion

	/** Who a payment was made by: the person, or the entity's owner. */
	const payerUserOf = (key: string): string => {
		const who = party(world, key);
		return who.kind === "user" ? who.persona.userId : who.entity.ownerUserId;
	};

	// A card top-up: the settled payment and the `topup` credit it is (Decision #200), `key` naming it.
	const payments: InboundPayment[] = [];
	const cardTopUp = (
		ownerKey: string,
		amount: number,
		daysAgo: number,
		key: string,
		checkout: { orderKey: string; orderId: string } | null,
	): InboundPayment => {
		const w = walletOf(ownerKey);
		const paymentId = uuidFor("inbound_payment", key);
		const payment: InboundPayment = {
			id: paymentId,
			walletId: w.id,
			createdBy: payerUserOf(ownerKey),
			amount,
			daysAgo,
			txId: uuidFor("transaction", `${w.id}:topup:${paymentId}`),
			providerRef: `pi_seed_${key.replace(/[^a-z0-9]+/gi, "_")}`,
			idempotencyKey: `seed:${key}`,
			orderKey: checkout?.orderKey ?? null,
			orderId: checkout?.orderId ?? null,
			refundedCents: 0,
		};
		payments.push(payment);
		push(ownerKey, {
			daysAgo,
			direction: "credit",
			amount,
			reason: "topup",
			refTable: "inbound_payments",
			refId: paymentId,
			fundState: "available",
			order: -2,
			txId: payment.txId,
		});
		return payment;
	};

	// Each business's opening deposit: a real top-up from its owner's funding card on the day it was
	// created. (No wallet is minted money — the platform's old opening-credit trigger is gone.)
	for (const e of world.entities.values()) {
		if (e.kind !== "business") continue;
		cardTopUp(e.key, 2_500_000, e.createdDaysAgo, `topup:${e.key}:opening`, null);
	}
	for (const t of TOPUPS) {
		cardTopUp(t.owner, t.cents, t.daysAgo, `topup:${t.owner}:${t.daysAgo}`, null);
	}

	/** A team's released escrow: vault retention to the team wallet, the rest split by contribution share. */
	const teamIncome = (
		teamKey: string,
		payout: number,
		daysAgo: number,
		refTable: string | null,
		refId: string | null,
		reason: string,
	): Array<{ persona: string; share: number }> => {
		const team = entity(world, teamKey);
		const vault = Math.floor((payout * VAULT_BP) / 10000);
		const pool = payout - vault;
		const shares: Array<{ persona: string; share: number }> = [];
		let distributed = 0;
		for (const m of team.members) {
			if (m.splitBp === undefined) continue;
			const share = Math.floor((pool * m.splitBp) / 10000);
			distributed += share;
			shares.push({ persona: m.persona, share });
			push(m.persona, {
				daysAgo,
				direction: "credit",
				amount: share,
				reason: "team_split",
				refTable,
				refId,
				fundState: "available",
				order: 1,
			});
		}
		push(teamKey, {
			daysAgo,
			direction: "credit",
			amount: vault + (pool - distributed),
			reason: `${reason}_vault_retention`,
			refTable,
			refId,
			fundState: "available",
		});
		return shares;
	};

	// Escrows: hold on fund, release to the payee.
	const escrowRows: string[][] = [];
	const payoutSplitRows: string[][] = [];
	const invoiceRows: string[][] = [];
	const invoiceLineRows: string[][] = [];
	/**
	 * Each released escrow's commission and where it started in the brackets, worked out in release order
	 * as `finance.fn_charge_escrow_fee` does, with what each client has released to each seller after it.
	 */
	const feeTerms = publishedFeeTerms("USD");
	const releaseFees = new Map<string, { fee: number; position: number }>();
	const pairTotals = new Map<string, { clientId: string; sellerId: string; total: number; daysAgo: number }>();
	[...world.projects.values()]
		.flatMap((p) => p.tickets.map((t) => ({ p, t, r: p.ticketsByKey.get(t.key)! })))
		.filter(({ p, t, r }) => r.escrowId && t.payment === "released" && p.clientBusinessId)
		.sort((a, b) => (b.t.releasedDaysAgo ?? 0) - (a.t.releasedDaysAgo ?? 0))
		.forEach(({ p, t, r }) => {
			const assignment = p.assignments.find((a) => a.stage === t.stage);
			if (!assignment) return;
			const payee = party(world, assignment.assignee);
			const sellerId = payee.kind === "user" ? payee.persona.userId : payee.entity.entityId;
			const amount = p.stages.find((s) => s.key === t.stage)!.priceCents;
			const pair = pairTotals.get(`${p.clientBusinessId}:${sellerId}`) ??
				{ clientId: p.clientBusinessId!, sellerId, total: 0, daysAgo: 0 };
			releaseFees.set(r.escrowId!, { fee: stageFeeFor(amount, pair.total, feeTerms), position: pair.total });
			pair.total += amount;
			pair.daysAgo = t.releasedDaysAgo ?? 0;
			pairTotals.set(`${p.clientBusinessId}:${sellerId}`, pair);
		});
	for (const p of world.projects.values()) {
		for (const t of p.tickets) {
			const r = p.ticketsByKey.get(t.key)!;
			if (!r.escrowId) continue;
			if (!p.clientBusinessId) {
				throw new Error(
					`world: ticket "${p.key}:${t.key}" is paid but the client is not a business (finance.escrows needs payer_business_id)`,
				);
			}
			const stageSpec = p.stages.find((s) => s.key === t.stage)!;
			const stage = p.stagesByKey.get(t.stage)!;
			const amount = stageSpec.priceCents;
			const assignment = p.assignments.find((a) => a.stage === t.stage);
			if (!assignment) {
				throw new Error(`world: paid ticket "${p.key}:${t.key}" has no assignment on its stage`);
			}
			const payee = party(world, assignment.assignee);
			const payeeType = payee.kind === "user" ? "freelancer" : "team";
			const payeeId = payee.kind === "user" ? payee.persona.userId : payee.entity.entityId;
			const released = t.payment === "released";
			const charge = released ? releaseFees.get(r.escrowId)! : null;
			const platformFee = charge?.fee ?? 0;
			const clientFee = clientFeeFor(amount, "USD");
			const fundedDaysAgo = t.fundedDaysAgo ?? t.claimedDaysAgo ?? 1;

			escrowRows.push([
				id(r.escrowId),
				id(stage.id),
				id(r.id),
				id(p.clientBusinessId),
				q(payeeType),
				id(payeeId),
				String(amount),
				String(platformFee),
				"0",
				String(clientFee),
				released ? String(clientFee) : "NULL",
				released ? String(amount) : "NULL",
				charge ? String(charge.position) : "NULL",
				"'USD'",
				// `held` is what `fn_hold_ticket_escrow` writes and the only status `fn_release_ticket_escrow`
				// releases; the column's `'funded'` default would leave a seeded escrow unreleasable.
				q(released ? "released" : "held"),
				ago(fundedDaysAgo),
			]);

			const client = [...world.entities.values()].find((e) => e.entityId === p.clientBusinessId)!;
			push(client.key, {
				daysAgo: fundedDaysAgo,
				direction: "debit",
				amount: amount + clientFee,
				reason: "escrow_hold",
				refTable: "escrows",
				refId: r.escrowId,
				fundState: "locked",
			});

			if (released) {
				const releasedDaysAgo = t.releasedDaysAgo ?? 0;
				const payout = amount - platformFee;
				// Both fees leave the escrow for the platform at the release (fn_release_ticket_escrow, and
				// tg_escrow_client_fee_exit for the client's).
				for (const taken of [platformFee, clientFee]) {
					post(entryOf("escrows", r.escrowId, releasedDaysAgo), "escrow_liability", null, taken, 0);
					post(entryOf("escrows", r.escrowId, releasedDaysAgo), "fee_revenue", null, 0, taken);
				}
				if (payee.kind === "user") {
					push(payee.persona.key, {
						daysAgo: releasedDaysAgo,
						direction: "credit",
						amount: payout,
						reason: "escrow_release",
						refTable: "escrows",
						refId: r.escrowId,
						fundState: "available",
					});
				} else {
					const shares = teamIncome(
						assignment.assignee,
						payout,
						releasedDaysAgo,
						"escrows",
						r.escrowId,
						"escrow_release",
					);
					for (const s of shares) {
						payoutSplitRows.push([
							id(uuidFor("payout_split", `${r.escrowId}:${s.persona}`)),
							id(r.escrowId),
							id(persona(world, s.persona).userId),
							String(s.share),
							"'USD'",
							ago(releasedDaysAgo),
						]);
					}
				}
			}

			// One invoice per escrow: paid once released, issued while funds are merely held.
			const invoiceId = uuidFor("invoice", `${p.key}:${t.key}`);
			invoiceRows.push([
				id(invoiceId),
				id(stage.id),
				id(p.clientBusinessId),
				id(payeeId),
				"'per_stage'",
				String(amount + clientFee),
				String(amount + clientFee),
				String(platformFee),
				"0",
				String(amount + clientFee),
				"'USD'",
				q(released ? "paid" : "issued"),
				ahead(30 - fundedDaysAgo),
				released ? ago(t.releasedDaysAgo ?? 0) : "NULL",
				ago(fundedDaysAgo),
			]);
			invoiceLineRows.push([
				id(uuidFor("invoice_line", `${invoiceId}:escrow`)),
				id(invoiceId),
				"'escrow'",
				id(r.escrowId),
				q(`${t.title} — ${stageSpec.name}`),
				String(amount),
				"'USD'",
			]);
			if (clientFee > 0) {
				invoiceLineRows.push([
					id(uuidFor("invoice_line", `${invoiceId}:service_fee`)),
					id(invoiceId),
					"'service_fee'",
					id(r.escrowId),
					"'Projective service fee'",
					String(clientFee),
					"'USD'",
				]);
			}
			if (platformFee > 0) {
				invoiceLineRows.push([
					id(uuidFor("invoice_line", `${invoiceId}:fee`)),
					id(invoiceId),
					"'platform_fee'",
					id(r.escrowId),
					"'Platform fee — deducted from the payee'",
					String(-platformFee),
					"'USD'",
				]);
			}
		}
	}

	// Orders: card-charged unless `fromWallet`; sellers are credited net of the platform fee.
	const orderRows: string[][] = [];
	const orderLineRows: string[][] = [];
	const pendingRows: string[][] = [];
	/** The seller's first conferencing platform, from the schedule they publish (`schedules.ts`). */
	const sellerPlatform = (principal: { entityKey?: string; accountUserId: string }) => {
		const ownerKey = principal.entityKey ??
			[...world.personas.values()].find((p) => p.userId === principal.accountUserId)?.key;
		return SCHEDULES.find((s) => s.owner === ownerKey)?.call?.platforms[0] ?? null;
	};
	/** The zone a seller keeps their schedule in: their team's, or their own. */
	const sellerTimezone = (principal: { entityKey?: string; accountUserId: string }) =>
		principal.entityKey
			? entity(world, principal.entityKey).timezone
			: [...world.personas.values()].find((p) => p.userId === principal.accountUserId)?.timezone ?? "UTC";
	const sellerOf = (corpusId: string) => {
		const item = corpusId.startsWith("pr-")
			? PRODUCTS.find((x) => x.key === corpusId)
			: SERVICES.find((x) => x.key === corpusId);
		if (!item) throw new Error(`world: order names unknown listing "${corpusId}"`);
		const principal = world.principals.get(item.owner)!;
		return { item, principal, isService: corpusId.startsWith("sv-") };
	};
	// Each product review's purchase (`reviews.ts`), after the world's own orders so their references
	// keep their numbers: paid by card at checkout, the card saved only by a buyer who keeps one, and
	// downloaded at once (Decision #487 ruling 5: the review rests on a delivered entitlement).
	const reviewOrders: OrderSpec[] = productReviewPurchases().map((p) => ({
		key: p.orderKey,
		buyer: p.buyer,
		placedBy: p.buyer,
		items: [p.product],
		daysAgo: p.deliveredDaysAgo,
		cardLast4: CARDS[p.buyer]?.[1] ?? "4242",
		status: "confirmed",
		downloaded: true,
	}));
	/** Every product line's entitlement, as `place_wallet_order` mints it in the same transaction. */
	const entitlementRows: string[][] = [];
	[...ORDERS, ...reviewOrders].forEach((o, oi) => {
		const buyer = party(world, o.buyer);
		const buyerOwnerType = buyer.kind === "user" ? "user" : buyer.kind;
		const buyerOwnerId = buyer.kind === "user" ? buyer.persona.userId : buyer.entity.entityId;
		const placedBy = persona(world, o.placedBy);
		const orderId = uuidFor("order", o.key);
		let subtotal = 0;
		/** What the product lines cost: the part of the order paid from the wallet. */
		let productPaid = 0;
		let feeTotal = 0;
		let clientFeeTotal = 0;
		o.items.forEach((corpusId, li) => {
			const { item, principal, isService } = sellerOf(corpusId);
			const price = priceMinorOf(item);
			subtotal += price;
			const lineFee = isService ? 0 : saleCommissionFor(price, "USD");
			// The service fee the line's escrow would hold (Decision #764); a product carries none.
			const lineClientFee = isService ? clientFeeFor(price, "USD") : 0;
			clientFeeTotal += lineClientFee;
			const service = isService ? SERVICES.find((s) => s.key === corpusId)! : null;
			const itemType = !isService
				? "digital_product"
				: service!.model === "session"
				? "service_session"
				: service!.model === "direct_deliverable"
				? "single_service_task"
				: "one_off_service";
			const fulfilment = !isService
				? "download"
				: itemType === "service_session"
				? "session"
				: "engagement";
			orderLineRows.push([
				id(uuidFor("order_line", `${o.key}:${corpusId}`)),
				id(orderId),
				q(itemType),
				id(isService ? world.serviceId(corpusId) : world.productId(corpusId)),
				q(item.title),
				q(isService ? service!.delivery : "Instant download"),
				"1",
				String(price),
				"'USD'",
				q(fulfilment),
				!isService ? q(`${corpusId}.zip`) : "NULL",
				!isService ? String(18_400_000 + li * 2_100_000) : "NULL",
				!isService ? "'zip'" : "NULL",
				!isService ? "'standard'" : "NULL",
				o.scheduledAt !== undefined && fulfilment === "session"
					// The sitting in the SELLER's zone — the same instant their schedule holds for it.
					? localAt(
						sellerTimezone(principal),
						o.scheduledAt.week,
						o.scheduledAt.day,
						minutesOf(o.scheduledAt.time),
					)
					: "NULL",
				o.scheduledAt !== undefined && fulfilment === "session" ? q(placedBy.timezone) : "NULL",
				fulfilment === "session" ? String(service!.sessionMinutes ?? 60) : "NULL",
				// The room is on a platform the seller actually offers, from their own schedule.
				fulfilment === "session" ? q(sellerPlatform(principal)) : "NULL",
				// The seller's commission, on the product lines only: an escrow line is charged at release.
				isService ? "NULL" : String(PRODUCT_COMMISSION_BP),
				String(lineFee),
				String(lineClientFee),
				String(li),
			]);

			// A service line is paid by the escrow its engagement holds (Decision #457), and no seeded
			// service order has one, so it moves no money here.
			if (isService) return;
			// The line's entitlement (Decision #488): held by the order's owner; frozen to the product's
			// version 1, with the delivery terms accepted at checkout, when the product sells files
			// (`emit-catalogue.ts` seeds a version for those only); refunded with its order; delivered an
			// hour after the purchase when the buyer downloaded it.
			const lineKey = `${o.key}:${corpusId}`;
			const versioned = world.productFiles.has(corpusId);
			entitlementRows.push([
				id(uuidFor("entitlement", lineKey)),
				q(slugFor("ent", lineKey)),
				id(uuidFor("order_line", lineKey)),
				id(world.productId(corpusId)),
				id(versioned ? world.productVersionId(corpusId) : null),
				q(buyerOwnerType),
				id(buyerOwnerId),
				q((item as (typeof PRODUCTS)[number]).licence),
				q(o.status === "refunded" ? "refunded" : "active"),
				versioned ? ago(o.daysAgo) : "NULL",
				o.downloaded && o.status !== "refunded" ? ago(o.daysAgo - 1 / 24) : "NULL",
				ago(o.daysAgo),
			]);
			productPaid += price;
			feeTotal += lineFee;
			// Seller side: ONE `product_sale` credit net of the commission to the seller's own wallet, a
			// team's included (`place_wallet_order`), pending for the window first (Decision #191).
			const sellerKey = principal.kind === "team"
				? principal.entityKey!
				: [...world.personas.values()].find((p) => p.userId === principal.accountUserId)!.key;
			if (o.daysAgo < PENDING_RELEASE_DAYS) {
				postPending(entryOf("orders", orderId, o.daysAgo), "orders", walletOf(sellerKey).id, price - lineFee);
				pendingRows.push([
					id(uuidFor("pending_release", `${o.key}:${corpusId}`)),
					id(orderId),
					id(walletOf(sellerKey).id),
					"'product_sale'",
					String(price - lineFee),
					"'USD'",
					ago(o.daysAgo),
					`${ago(o.daysAgo)} + interval '${PENDING_RELEASE_DAYS} days'`,
					"'pending'",
					ago(o.daysAgo),
				]);
			} else {
				push(sellerKey, {
					daysAgo: o.daysAgo,
					direction: "credit",
					amount: price - lineFee,
					reason: "product_sale",
					refTable: "orders",
					refId: orderId,
					fundState: "available",
				});
			}
		});
		// The order's commission is the platform's (place_wallet_order); its sales were posted above.
		post(entryOf("orders", orderId, o.daysAgo), "fee_revenue", null, 0, feeTotal);
		if (productPaid > 0) {
			// A card order is a checkout top-up, then the wallet order that spends it (Decision #153).
			const payment = o.fromWallet
				? null
				: cardTopUp(o.buyer, productPaid, o.daysAgo, `order:${o.key}`, {
					orderKey: `seed:${o.key}`,
					orderId,
				});
			push(o.buyer, {
				daysAgo: o.daysAgo,
				direction: "debit",
				amount: productPaid,
				reason: "order_payment",
				refTable: "orders",
				refId: orderId,
				fundState: "available",
				order: -1,
			});
			// Refunded at Stripe: `charge.refunded` debits the wallet the card topped up.
			if (o.status === "refunded") {
				if (!payment) {
					throw new Error(
						`world: order "${o.key}" is refunded but was paid from a wallet; no door refunds that`,
					);
				}
				payment.refundedCents = productPaid;
				push(o.buyer, {
					daysAgo: o.daysAgo - 2,
					direction: "debit",
					amount: productPaid,
					reason: "refund",
					refTable: "inbound_payments",
					refId: payment.id,
					fundState: "available",
				});
			}
		} else if (o.status === "refunded") {
			throw new Error(`world: order "${o.key}" is refunded but paid for nothing`);
		}
		orderRows.push([
			id(orderId),
			q(`PJ-2026-${String(1000 + oi + 1)}`),
			q(o.status),
			ago(o.daysAgo),
			q(buyerOwnerType),
			id(buyerOwnerId),
			"'USD'",
			String(subtotal),
			"0",
			String(clientFeeTotal),
			String(feeTotal),
			String(PLATFORM_FEE_BP),
			"'seller_deducted'",
			String(subtotal + clientFeeTotal),
			String(subtotal + clientFeeTotal),
			"'stripe'",
			q(
				o.fromWallet
					? `${buyer.kind === "user" ? "Wallet" : buyer.entity.name + " vault"}`
					: `${CARDS[o.buyer]?.[0] ?? "Card"} •••• ${o.cardLast4}`,
			),
			o.fromWallet || !CARDS[o.buyer] ? "NULL" : id(uuidFor("saved_card", o.buyer)),
			q(`seed:${o.key}`),
			ago(o.daysAgo),
		]);
	});

	// Payouts.
	const payoutRows: string[][] = [];
	for (const po of PAYOUTS) {
		const payoutId = uuidFor("payout", `${po.owner}:${po.daysAgo}`);
		const txId = uuidFor("transaction", `${walletOf(po.owner).id}:payout:${po.daysAgo}`);
		push(po.owner, {
			daysAgo: po.daysAgo,
			direction: "debit",
			amount: po.cents,
			reason: "payout",
			refTable: "payouts",
			refId: payoutId,
			fundState: "available",
			txId,
		});
		// Paid: its transfer left the platform's Stripe balance (fn_journal_payout_transferred).
		post(entryOf("payouts", payoutId, po.daysAgo), "connected_in_transit", null, po.cents, 0);
		post(entryOf("payouts", payoutId, po.daysAgo), "stripe_platform_cash", null, 0, po.cents);
		payoutRows.push([
			id(payoutId),
			id(walletOf(po.owner).id),
			id(uuidFor("payment_method", `${po.owner}:payout`)),
			String(po.cents),
			"'USD'",
			"'paid'",
			// Instant Payouts are Planned (Decision #337, ruling P3): the door refuses them.
			"false",
			"'stripe'",
			q(`po_seed_${po.owner}_${po.daysAgo}`),
			id(txId),
			ago(po.daysAgo),
			ago(Math.max(0, po.daysAgo - 2)),
		]);
	}

	// Walk every wallet's ledger.
	const walletRows: string[][] = [];
	const txRows: string[][] = [];
	for (const w of wallets.values()) {
		const events = [...w.events].sort((a, b) => (b.daysAgo - a.daysAgo) || (a.order - b.order));
		let balance = 0;
		events.forEach((e, index) => {
			balance += e.direction === "credit" ? e.amount : -e.amount;
			if (balance < 0) {
				throw new Error(
					`ledger: wallet of "${w.key}" goes negative (${balance}) at ${e.reason} ${e.amount} ${e.daysAgo} days ago`,
				);
			}
			const txId = e.txId ??
				uuidFor("transaction", `${w.id}:${e.reason}:${e.refId ?? ""}:${e.daysAgo}:${e.amount}`);
			postWalletLeg(w.id, e, txId);
			txRows.push([
				id(txId),
				id(w.id),
				q(e.direction),
				String(e.amount),
				"'USD'",
				q(e.reason),
				q(e.refTable),
				id(e.refId),
				String(balance),
				q(e.fundState),
				// Same-day events are staggered by their walk position, so ORDER BY created_at
				// reproduces exactly the sequence the running balance was computed in.
				`${ago(e.daysAgo)} + interval '${index} seconds'`,
			]);
		});
		walletRows.push([
			id(w.id),
			q(w.ownerType),
			id(w.ownerId),
			"'USD'",
			String(balance),
			w.ownerType === "business" ? "500000" : "NULL",
			ago(
				w.ownerType === "user" || w.ownerType === "freelancer"
					? persona(world, w.key).joinedDaysAgo
					: entity(world, w.key).createdDaysAgo,
			),
		]);
	}

	out.push(
		insert(
			"finance.wallets",
			[
				"id",
				"owner_type",
				"owner_id",
				"currency",
				"balance_cents",
				"approval_threshold_cents",
				"created_at",
			],
			walletRows,
		),
	);
	// A team's treasury is its wallet; the column is guarded against client writes, not the seed.
	for (const e of world.entities.values()) {
		if (e.kind !== "team") continue;
		out.push(`UPDATE org.teams SET treasury_wallet_id = ${id(e.walletId)} WHERE id = ${id(e.entityId)};`);
	}
	out.push("");

	out.push(
		insert(
			"finance.escrows",
			[
				"id",
				"project_stage_id",
				"ticket_id",
				"payer_business_id",
				"payee_type",
				"payee_id",
				"amount_cents",
				"platform_fee_cents",
				"deadline_bonus_cents",
				"client_fee_cents",
				"client_fee_earned_cents",
				"released_cents",
				"fee_position_minor",
				"currency",
				"status",
				"created_at",
			],
			escrowRows,
		),
	);
	// What each client has released to each seller: where their next release starts in the brackets.
	out.push(
		insert(
			"finance.client_seller_totals",
			["client_id", "seller_id", "currency", "released_total_minor", "updated_at"],
			[...pairTotals.values()].map((x) => [
				id(x.clientId),
				id(x.sellerId),
				"'USD'",
				String(x.total),
				ago(x.daysAgo),
			]),
			"(client_id, seller_id, currency)",
		),
	);
	// Each held escrow lets its ticket start: the moves into work run now, through the work gates.
	out.push(...workMoveOf(world), "");
	out.push(
		insert(
			"finance.payout_splits",
			["id", "escrow_id", "member_user_id", "amount_cents", "currency", "created_at"],
			payoutSplitRows,
		),
	);
	out.push(
		insert(
			"finance.transactions",
			[
				"id",
				"wallet_id",
				"direction",
				"amount_cents",
				"currency",
				"reason",
				"ref_table",
				"ref_id",
				"balance_after_cents",
				"fund_state",
				"created_at",
			],
			txRows,
		),
	);
	// #endregion

	// #region Instruments: payment methods, saved cards, payout accounts and schedules
	const methodRows: string[][] = [];
	const cardRows: string[][] = [];
	for (const [ownerKey, [brand, last4, expMonth, expYear, holder]] of Object.entries(CARDS)) {
		const who = party(world, ownerKey);
		const ownerType = who.kind === "user" ? "user" : who.kind;
		const ownerId = who.kind === "user" ? who.persona.userId : who.entity.entityId;
		const methodId = uuidFor("payment_method", `${ownerKey}:funding`);
		methodRows.push([
			id(methodId),
			q(ownerType),
			id(ownerId),
			"'funding'",
			"'stripe'",
			q(`pm_seed_${ownerKey}`),
			q(`${holder} — ${brand} ${last4}`),
			q(brand),
			q(last4),
			"true",
			"false",
			"'active'",
			ago(45),
		]);
		cardRows.push([
			id(uuidFor("saved_card", ownerKey)),
			q(ownerType),
			id(ownerId),
			id(methodId),
			q(`pm_seed_${ownerKey}`),
			q(brand),
			q(last4),
			String(expMonth),
			String(expYear),
			q(holder),
			String(who.kind !== "user"),
			id(who.kind === "user" ? who.persona.userId : who.entity.ownerUserId),
			"true",
			ago(45),
		]);
	}
	const payoutAccountRows: string[][] = [];
	const payoutScheduleRows: string[][] = [];
	for (const p of world.personas.values()) {
		if (!p.payoutReady) continue;
		const methodId = uuidFor("payment_method", `${p.key}:payout`);
		const last4 = String(2000 + ((p.handle.length * 37) % 8000)).slice(-4);
		methodRows.push([
			id(methodId),
			"'freelancer'",
			id(p.userId),
			"'payout'",
			"'stripe'",
			q(`ba_seed_${p.handle}`),
			q(`Bank account •••• ${last4}`),
			"'bank_account'",
			q(last4),
			"false",
			"true",
			"'active'",
			ago(Math.min(p.joinedDaysAgo - 2, 50)),
		]);
		payoutAccountRows.push([
			id(uuidFor("payout_account", p.handle)),
			"'freelancer'",
			id(p.userId),
			"'stripe'",
			q(`acct_seed_${p.handle}`),
			"'verified'",
			ago(Math.min(p.joinedDaysAgo - 2, 50)),
		]);
		payoutScheduleRows.push([
			id(uuidFor("payout_schedule", p.handle)),
			"'freelancer'",
			id(p.userId),
			q(p.key === "maris" ? "scheduled_monthly" : p.key === "kwame" ? "threshold" : "manual"),
			id(methodId),
			p.key === "kwame" ? "250000" : "NULL",
			"'USD'",
			p.key === "maris" ? ahead(12) : "NULL",
			// Instant Payouts are Planned (Decision #337, ruling P3); the door refuses them.
			"false",
			"true",
			// The author every run withdraws as: the freelancer who owns the wallet.
			id(p.userId),
		]);
	}
	out.push(
		insert(
			"finance.payment_methods",
			[
				"id",
				"owner_type",
				"owner_id",
				"method_role",
				"provider",
				"external_ref",
				"label",
				"brand",
				"last4",
				"is_default_funding",
				"is_default_payout",
				"status",
				"created_at",
			],
			methodRows,
		),
	);
	out.push(
		insert(
			"finance.saved_cards",
			[
				"id",
				"owner_type",
				"owner_id",
				"payment_method_id",
				"stripe_payment_method_id",
				"brand",
				"last4",
				"exp_month",
				"exp_year",
				"cardholder_name",
				"is_business_card",
				"created_by_user_id",
				"is_default",
				"created_at",
			],
			cardRows,
		),
	);
	out.push(
		insert(
			"finance.payout_accounts",
			["id", "owner_type", "owner_id", "provider", "account_id", "status", "created_at"],
			payoutAccountRows,
		),
	);
	out.push(
		insert(
			"finance.payout_schedules",
			[
				"id",
				"owner_type",
				"owner_id",
				"mode",
				"destination_method_id",
				"threshold_cents",
				"currency",
				"next_run_at",
				"instant",
				"active",
				"created_by",
			],
			payoutScheduleRows,
		),
	);
	out.push(
		insert(
			"finance.payouts",
			[
				"id",
				"wallet_id",
				"destination_method_id",
				"amount_cents",
				"currency",
				"status",
				"instant",
				"provider",
				"provider_ref",
				"transaction_id",
				"initiated_at",
				"settled_at",
			],
			payoutRows,
		),
	);
	// #endregion

	// #region Orders, invoices, baskets
	out.push(
		insert(
			"finance.orders",
			[
				"id",
				"reference",
				"status",
				"placed_at",
				"owner_type",
				"owner_id",
				"currency",
				"subtotal_minor",
				"creator_discount_minor",
				"client_fee_minor",
				"platform_fee_minor",
				"platform_fee_bp",
				"platform_fee_mode",
				"total_minor",
				"charged_minor",
				"payment_provider",
				"payment_method_label",
				"saved_card_id",
				"idempotency_key",
				"created_at",
			],
			orderRows,
		),
	);
	out.push(
		insert(
			"finance.order_lines",
			[
				"id",
				"order_id",
				"item_type",
				"item_id",
				"title",
				"subtitle",
				"quantity",
				"line_total_minor",
				"currency",
				"fulfilment",
				"download_name",
				"download_bytes",
				"download_format",
				"licence",
				"scheduled_at",
				"timezone",
				"duration_minutes",
				"conferencing_provider",
				"platform_fee_bp",
				"platform_fee_minor",
				"client_fee_minor",
				"position",
			],
			orderLineRows,
		),
	);
	out.push(
		insert(
			"catalogue.entitlements",
			[
				"id",
				"slug",
				"order_line_id",
				"product_id",
				"version_id",
				"holder_type",
				"holder_id",
				"licence",
				"status",
				"delivery_terms_accepted_at",
				"first_delivered_at",
				"created_at",
			],
			entitlementRows,
		),
	);
	// Every settled card payment and the ledger credit it is (Decision #200), after the orders their
	// checkouts placed. A refund debited the wallet in full, so nothing is the platform's loss.
	out.push(
		insert(
			"finance.inbound_payments",
			[
				"id",
				"purpose",
				"wallet_id",
				"amount_cents",
				"currency",
				"amount_received_cents",
				"status",
				"provider",
				"provider_ref",
				"idempotency_key",
				"transaction_id",
				"livemode",
				"created_by",
				"checkout",
				"order_id",
				"refunded_cents",
				"created_at",
				"updated_at",
				"succeeded_at",
			],
			payments.map((p) => [
				id(p.id),
				"'wallet_topup'",
				id(p.walletId),
				String(p.amount),
				"'USD'",
				String(p.amount),
				"'succeeded'",
				"'stripe'",
				q(p.providerRef),
				q(p.idempotencyKey),
				id(p.txId),
				"false",
				id(p.createdBy),
				p.orderKey === null ? "NULL" : jsonb({ currency: "USD", order_key: p.orderKey }),
				id(p.orderId),
				String(p.refundedCents),
				ago(p.daysAgo),
				ago(p.daysAgo),
				ago(p.daysAgo),
			]),
		),
	);
	// A sale inside the pending window waits here, credited by the hourly sweep (Decision #191).
	out.push(
		insert(
			"finance.pending_releases",
			[
				"id",
				"order_id",
				"wallet_id",
				"reason",
				"amount_cents",
				"currency",
				"released_at",
				"available_at",
				"state",
				"created_at",
			],
			pendingRows,
		),
	);
	out.push(
		insert(
			"finance.invoices",
			[
				"id",
				"project_stage_id",
				"issue_to_business_id",
				"issue_from_profile",
				"invoice_type",
				"amount_cents",
				"subtotal_cents",
				"platform_fee_cents",
				"tax_cents",
				"total_cents",
				"currency",
				"status",
				"due_date",
				"paid_at",
				"created_at",
			],
			invoiceRows,
		),
	);
	out.push(
		insert(
			"finance.invoice_line_items",
			["id", "invoice_id", "ref_type", "ref_id", "description", "amount_cents", "currency"],
			invoiceLineRows,
		),
	);

	// Promotional codes come before the baskets that apply them. A code is read only through
	// `finance.resolve_promo_code` (the table is definer-only), so these rows are the whole book.
	out.push(
		insert(
			"finance.promo_codes",
			[
				"id",
				"code",
				"label",
				"kind",
				"value_bp",
				"value_minor",
				"currency",
				"starts_at",
				"expires_at",
				"max_redemptions",
				"redemption_count",
				"deactivated_at",
			],
			PROMO_CODES.map((p) => [
				id(uuidFor("promo_code", p.code)),
				q(p.code),
				q(p.label),
				q(p.kind),
				p.kind === "percent" ? String(p.value) : "NULL",
				p.kind === "flat" ? String(p.value) : "NULL",
				p.kind === "flat" ? "'USD'" : "NULL",
				p.startsDaysAgo === undefined ? "NULL" : ago(p.startsDaysAgo),
				p.expiresInDays === undefined
					? "NULL"
					: p.expiresInDays < 0
					? ago(-p.expiresInDays)
					: ahead(p.expiresInDays),
				p.maxRedemptions === undefined ? "NULL" : String(p.maxRedemptions),
				String(p.redeemed ?? 0),
				p.deactivatedDaysAgo === undefined ? "NULL" : ago(p.deactivatedDaysAgo),
			]),
		),
	);

	const basketRows: string[][] = [];
	const basketItemRows: string[][] = [];
	for (const b of BASKETS) {
		const who = party(world, b.owner);
		const ownerType = who.kind === "user" ? "user" : who.kind;
		const ownerId = who.kind === "user" ? who.persona.userId : who.entity.entityId;
		if (who.kind !== "user" && !b.buyer) {
			throw new Error(`world: ${b.owner}'s basket names no member who is buying`);
		}
		const buyer = who.kind === "user" ? who.persona : persona(world, b.buyer!);
		if (b.promo && !PROMO_CODES.some((p) => p.code === b.promo)) {
			throw new Error(`world: ${b.owner}'s basket applies unknown promo code "${b.promo}"`);
		}
		const basketId = uuidFor("basket", b.owner);
		basketRows.push([
			id(basketId),
			q(ownerType),
			id(ownerId),
			"'Main Basket'",
			"true",
			q(b.promo ?? null),
		]);
		b.lines.forEach((line, i) =>
			basketItemRows.push(basketLineRow(world, b.owner, basketId, buyer, line, i))
		);
	}
	out.push(
		insert(
			"finance.baskets",
			["id", "owner_type", "owner_id", "name", "is_default", "promo_code"],
			basketRows,
		),
	);
	out.push(
		insert(
			"finance.basket_items",
			[
				"id",
				"basket_id",
				"item_type",
				"item_id",
				"title",
				"subtitle",
				"unit_price_minor",
				"currency",
				"quantity",
				"saved_for_later",
				"position",
				"scheduled_at",
				"timezone",
				"seats",
				"destination_email",
				"created_at",
			],
			basketItemRows,
		),
	);

	// Saved delivery + billing records, keyed exactly as the checkout writes them: a person's under
	// `context_id = 'personal'`, an entity's under `{kind}:{id}`.
	out.push(
		insert(
			"finance.buyer_details",
			[
				"id",
				"context_id",
				"context_kind",
				"owner_type",
				"owner_id",
				"delivery_first_name",
				"delivery_last_name",
				"delivery_email",
				"personal_name",
				"personal_phone",
				"personal_email",
				"personal_address_line_1",
				"personal_address_city",
				"personal_address_state",
				"personal_address_postcode",
				"personal_address_country",
				"business_company_name",
				"business_registration_number",
				"business_tax_id",
				"business_corporate_email",
				"business_phone",
				"business_address_line_1",
				"business_address_city",
				"business_address_state",
				"business_address_postcode",
				"business_address_country",
				"created_at",
				"updated_at",
			],
			BUYER_DETAILS.map((d) => buyerDetailsRow(world, d)),
			"(owner_type, owner_id, context_id)",
		),
	);
	// #endregion

	// #region Subscriptions, vault governance, smoother, pots
	const subRows: string[][] = [];
	for (const p of world.personas.values()) {
		if (!p.plan) continue;
		subRows.push([
			id(uuidFor("subscription", p.handle)),
			id(p.userId),
			"'user'",
			id(p.userId),
			`(SELECT id FROM finance.plans WHERE code = ${q(p.plan)})`,
			"'active'",
			"'monthly'",
			ago(18),
			ahead(12),
			"1299",
			"'GBP'",
			q(`sub_seed_${p.handle}`),
			ago(200),
		]);
	}
	for (const e of world.entities.values()) {
		if (!e.teamPlan) continue;
		subRows.push([
			id(uuidFor("subscription", e.slug)),
			id(e.entityId),
			"'team'",
			id(e.entityId),
			`(SELECT id FROM finance.plans WHERE code = ${q(e.teamPlan)})`,
			"'active'",
			"'monthly'",
			ago(9),
			ahead(21),
			"2900",
			"'GBP'",
			q(`sub_seed_${e.slug}`),
			ago(e.createdDaysAgo - 30),
		]);
	}
	out.push(
		insert(
			"finance.subscriptions",
			[
				"id",
				"profile_id",
				"subject_type",
				"subject_id",
				"plan_id",
				"state",
				"billing_interval",
				"current_period_start",
				"current_period_end",
				"price_cents",
				"currency",
				"provider_ref",
				"started_at",
			],
			subRows,
		),
	);

	// Vault permissions are NOT written: finance.vault_permissions is a projection of the workspace
	// roles, written by the wallet insert trigger (org.fn_sync_vault_permissions). A spend cap on one
	// business admin:
	out.push(
		insert(
			"finance.spending_limits",
			[
				"id",
				"wallet_id",
				"member_user_id",
				"cap_cents",
				"per_transaction_cents",
				"period_interval",
				"spent_cents",
				"resets_at",
			],
			[[
				id(uuidFor("spending_limit", "helia:hannah")),
				id(entity(world, "helia").walletId),
				id(persona(world, "hannah").userId),
				"2500000",
				"1000000",
				"'monthly'",
				"800000",
				ahead(9),
			]],
			"(wallet_id, member_user_id)",
		),
	);
	out.push(
		insert(
			"finance.spend_approvals",
			[
				"id",
				"wallet_id",
				"requested_by",
				"amount_cents",
				"currency",
				"reason",
				"ref_table",
				"ref_id",
				"status",
				"approver_user_id",
				"decided_at",
				"expires_at",
				"created_at",
			],
			[[
				id(uuidFor("spend_approval", "helia:wallet-s2")),
				id(entity(world, "helia").walletId),
				id(persona(world, "hannah").userId),
				"1600000",
				"'USD'",
				"'Fund UX and flows on Helia wallet redesign once Juno accepts'",
				"'project_stages'",
				id(world.projects.get("helia-wallet")!.stagesByKey.get("s2")!.id),
				"'pending'",
				"NULL",
				"NULL",
				ahead(6),
				ago(1),
			]],
		),
	);
	out.push(
		insert(
			"finance.income_smoothing",
			[
				"id",
				"user_id",
				"enrolled",
				"target_monthly_cents",
				"currency",
				"fee_bp",
				"eligibility_met",
				"enrolled_at",
			],
			[
				[
					id(uuidFor("smoother", "maris")),
					id(persona(world, "maris").userId),
					"true",
					"600000",
					"'USD'",
					"50",
					"true",
					ago(60),
				],
				[
					id(uuidFor("smoother", "kwame")),
					id(persona(world, "kwame").userId),
					"false",
					"NULL",
					"'USD'",
					"50",
					"true",
					"NULL",
				],
			],
			"(user_id, currency)",
		),
	);
	// A pot is an earmark of the wallet's own balance (Decision #337, ruling M6), and its balance is the
	// sum of its finance.pot_movements: each seeded pot opens with the owner's move_in of what it holds.
	const pots = [
		{ key: "maris:tax", purpose: "tax", name: "Tax set-aside", cents: 180000, bp: 2000, goal: null },
		{ key: "maris:gear", purpose: "goal", name: "New display", cents: 45000, bp: 500, goal: 150000 },
	] as const;
	out.push(
		insert(
			"finance.wallet_pots",
			["id", "wallet_id", "purpose", "name", "balance_cents", "currency", "auto_allocate_bp", "goal_cents"],
			pots.map((pot) => [
				id(uuidFor("pot", pot.key)),
				id(walletOf("maris").id),
				q(pot.purpose),
				q(pot.name),
				String(pot.cents),
				"'USD'",
				String(pot.bp),
				pot.goal === null ? "NULL" : String(pot.goal),
			]),
		),
	);
	out.push(
		insert(
			"finance.pot_movements",
			[
				"id",
				"pot_id",
				"wallet_id",
				"direction",
				"amount_cents",
				"currency",
				"reason",
				"balance_after_cents",
				"actor_user_id",
			],
			pots.map((pot) => [
				id(uuidFor("pot-movement", `${pot.key}:open`)),
				id(uuidFor("pot", pot.key)),
				id(walletOf("maris").id),
				"'in'",
				String(pot.cents),
				"'USD'",
				"'move_in'",
				String(pot.cents),
				id(persona(world, "maris").userId),
			]),
		),
	);
	// The vault audit trail is DERIVED from the ledger: every top-up of a shared wallet is an
	// `add_funds` attributed to the entity's owner (the only person who funds it in this world), so the
	// Money module's contribution ledger and the wallet's transactions cannot disagree.
	const TOPUP_NOTES: Record<string, string> = {
		helia: "Q4 hiring budget",
		atlas: "Analytics platform build",
	};
	const auditRows: string[][] = [];
	for (const w of wallets.values()) {
		if (w.ownerType !== "business" && w.ownerType !== "team") continue;
		const e = entity(world, w.key);
		for (const ev of w.events) {
			if (ev.reason !== "topup" || ev.direction !== "credit") continue;
			const opening = ev.daysAgo === e.createdDaysAgo;
			auditRows.push([
				id(uuidFor("ledger_audit", `${w.key}:topup:${ev.daysAgo}`)),
				id(w.id),
				id(e.ownerUserId),
				"'add_funds'",
				String(ev.amount),
				"'USD'",
				q(ev.refTable),
				id(ev.refId),
				jsonb({ note: opening ? "Opening deposit" : (TOPUP_NOTES[w.key] ?? "Top-up") }),
				ago(ev.daysAgo),
			]);
		}
	}
	out.push(
		insert(
			"finance.ledger_audit",
			[
				"id",
				"wallet_id",
				"actor_user_id",
				"action",
				"amount_cents",
				"currency",
				"ref_table",
				"ref_id",
				"metadata",
				"created_at",
			],
			auditRows,
		),
	);
	// #endregion

	// #region The shadow journal (FBP MR8a): every entry balances, or nothing is emitted
	const entries = [...journal.values()].filter((e) => e.lines.length > 0)
		.sort((a, b) => (b.daysAgo - a.daysAgo) || a.key.localeCompare(b.key));
	for (const e of entries) {
		const gap = e.lines.reduce((s, l) => s + l.debit - l.credit, 0);
		if (gap !== 0) throw new Error(`journal: the seed's entry ${e.key} does not balance (${gap})`);
	}
	const codes = [...new Set(entries.flatMap((e) => e.lines.map((l) => l.code)))].sort();
	// An account may already exist (a door posted while an earlier seed file ran), so a line names its
	// account by code and currency, never by a generated id.
	const accountId = (code: string) => uuidFor("journal_account", `${code}:USD`);
	const accountRef = (code: string) =>
		`(SELECT a.id FROM finance.journal_accounts a WHERE a.code = ${q(code)} AND a.currency = 'USD')`;
	out.push(
		insert(
			"finance.journal_accounts",
			["id", "code", "currency", "kind", "system"],
			codes.map((code) => [
				id(accountId(code)),
				q(code),
				"'USD'",
				q(JOURNAL_KIND[code]),
				code === "wallet_liability" || code === "pending_liability" ? "false" : "true",
			]),
			"(code, currency)",
		),
	);
	out.push(
		insert(
			"finance.journal_entries",
			["id", "occurred_at", "source_kind", "source_id", "transaction_id", "txid"],
			// Each seeded movement is its own transaction: a negative txid no real one ever takes.
			entries.map((e, i) => [
				id(uuidFor("journal_entry", e.key)),
				ago(e.daysAgo),
				q(e.kind),
				id(e.sourceId),
				id(e.transactionId),
				String(-(i + 1)),
			]),
		),
	);
	out.push(
		insert(
			"finance.journal_lines",
			["id", "entry_id", "account_id", "wallet_id", "debit_minor", "credit_minor", "created_at"],
			entries.flatMap((e) =>
				e.lines.map((l, i) => [
					id(uuidFor("journal_line", `${e.key}:${i}`)),
					id(uuidFor("journal_entry", e.key)),
					accountRef(l.code),
					id(l.walletId),
					String(l.debit),
					String(l.credit),
					ago(e.daysAgo),
				])
			),
		),
	);
	// #endregion

	return out.join("\n");
}
