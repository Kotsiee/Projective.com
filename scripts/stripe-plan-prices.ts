/**
 * `deno run -A scripts/stripe-plan-prices.ts [--live]` — put every paid plan on sale in Stripe (SBP S4;
 * Decision #252 (f), #618 (3)).
 *
 * For each public, priced, non-free plan and each active `finance.plan_prices` row it makes (or reuses):
 *   - a Product per plan (`projective_plan_<code>`),
 *   - a recurring GBP Price per plan and interval (lookup key `projective:<code>:<interval>`), and, for a
 *     seat-priced plan, a seat Price (`…:seat`: `per_seat_cents` a month; an annual plan's seat is 12× it,
 *     never discounted),
 * and records them on the row (`provider_price_ref`, `seat_price_ref`). A Price whose amount no longer
 * matches the row is replaced (its lookup key moves to the new one); the old Price stays, inactive.
 *
 * It also keeps one customer-portal configuration per plan audience (metadata `projective_audience`): a
 * subscriber may cancel at the period end, change card, and switch between their audience's plans, where a
 * downgrade waits for the period end. One per audience, so a team can never switch to a person's plan.
 *
 * Refuses a live key unless `--live` is passed. Prices are account-specific, so the seed never carries
 * them: run this after every `deno task db:reset` that should sell plans. Prints ids, never keys.
 *
 * On Node.js: `npx tsx scripts/stripe-plan-prices.ts [--live]`. What it touches: `.env.local`,
 * `.env` and the environment, Stripe's API and the database's API, nothing else (`-A` grants more).
 */
import process from "node:process";
import Stripe from "stripe";
import { createClient } from "supabaseClient";
import { load } from "./script-runtime.ts";

await load({ envPath: ".env.local", export: true });
await load({ export: true });

const live = process.argv.slice(2).includes("--live");
const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!key.startsWith("sk_test_") && !(live && key.startsWith("sk_live_"))) {
	console.error(
		"Refusing: STRIPE_SECRET_KEY must be a test key (pass --live to set up a live account).",
	);
	process.exit(1);
}
const url = process.env.SUPABASE_URL ?? "";
const service = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!url || !service) {
	console.error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.");
	process.exit(1);
}

const stripe = new Stripe(key, {
	apiVersion: "2026-08-26.dahlia",
	httpClient: Stripe.createFetchHttpClient(),
	appInfo: { name: "Projective plan prices" },
});
const db = createClient(url, service, { auth: { persistSession: false } }).schema("finance");

// #region Plans
interface PlanRow {
	id: string;
	code: string;
	label: string;
	audience: string;
	tier: string;
	is_public: boolean;
	is_custom_priced: boolean;
	included_seats: number | null;
	per_seat_cents: number | null;
}
interface PriceRow {
	id: string;
	plan_id: string;
	billing_interval: "monthly" | "annual";
	price_cents: number | null;
	currency: string;
	provider_price_ref: string | null;
	seat_price_ref: string | null;
}

const { data: plans, error: plansError } = await db.from("plans")
	.select(
		"id, code, label, audience, tier, is_public, is_custom_priced, included_seats, per_seat_cents",
	);
if (plansError) throw new Error(plansError.message);
const { data: prices, error: pricesError } = await db.from("plan_prices")
	.select(
		"id, plan_id, billing_interval, price_cents, currency, provider_price_ref, seat_price_ref",
	)
	.eq("is_active", true);
if (pricesError) throw new Error(pricesError.message);

const sellable = (plans as PlanRow[]).filter((p) =>
	p.is_public && p.tier !== "free" && !p.is_custom_priced
);
// #endregion

// #region Stripe objects
async function productFor(plan: PlanRow): Promise<string> {
	const id = `projective_plan_${plan.code}`;
	try {
		const found = await stripe.products.retrieve(id);
		if (found.active && found.name === `Projective ${plan.label}`) return found.id;
		const updated = await stripe.products.update(id, {
			active: true,
			name: `Projective ${plan.label}`,
		});
		return updated.id;
	} catch {
		const made = await stripe.products.create({
			id,
			name: `Projective ${plan.label}`,
			metadata: { projective_plan_code: plan.code, projective_audience: plan.audience },
		});
		return made.id;
	}
}

/** The active Price under `lookupKey` when it still bills `amount`, else a new one that takes the key. */
async function priceFor(
	product: string,
	lookupKey: string,
	amount: number,
	currency: string,
	interval: "month" | "year",
	nickname: string,
): Promise<string> {
	const existing = await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 });
	const hit = existing.data[0];
	if (
		hit && hit.unit_amount === amount && hit.currency === currency.toLowerCase() &&
		hit.recurring?.interval === interval &&
		(typeof hit.product === "string" ? hit.product : hit.product.id) === product
	) {
		return hit.id;
	}
	const made = await stripe.prices.create({
		product,
		currency: currency.toLowerCase(),
		unit_amount: amount,
		recurring: { interval },
		lookup_key: lookupKey,
		transfer_lookup_key: true,
		nickname,
	});
	if (hit) await stripe.prices.update(hit.id, { active: false });
	return made.id;
}
// #endregion

// #region Prices on sale
const portalPrices = new Map<string, Map<string, string[]>>();
for (const plan of sellable) {
	const product = await productFor(plan);
	for (
		const row of (prices as PriceRow[]).filter((r) =>
			r.plan_id === plan.id && r.price_cents !== null
		)
	) {
		const interval = row.billing_interval === "annual" ? "year" : "month";
		const base = await priceFor(
			product,
			`projective:${plan.code}:${row.billing_interval}`,
			row.price_cents as number,
			row.currency,
			interval,
			`${plan.label}, ${row.billing_interval}`,
		);
		let seat: string | null = null;
		if (plan.included_seats !== null && plan.per_seat_cents !== null) {
			const perSeat = row.billing_interval === "annual"
				? plan.per_seat_cents * 12
				: plan.per_seat_cents;
			seat = await priceFor(
				product,
				`projective:${plan.code}:${row.billing_interval}:seat`,
				perSeat,
				row.currency,
				interval,
				`${plan.label} seat, ${row.billing_interval}`,
			);
		}
		const { error } = await db.from("plan_prices")
			.update({
				provider_price_ref: base,
				seat_price_ref: seat,
				updated_at: new Date().toISOString(),
			})
			.eq("id", row.id);
		if (error) throw new Error(`plan_prices ${row.id}: ${error.message}`);
		const byProduct = portalPrices.get(plan.audience) ?? new Map<string, string[]>();
		byProduct.set(product, [...(byProduct.get(product) ?? []), base]);
		portalPrices.set(plan.audience, byProduct);
		console.log(`${plan.code} ${row.billing_interval}: ${base}${seat ? ` + seat ${seat}` : ""}`);
	}
}
// #endregion

// #region Customer portal, one per audience
const configurations = await stripe.billingPortal.configurations.list({ limit: 100 });
for (const [audience, byProduct] of portalPrices) {
	const params = {
		business_profile: { headline: "Manage your Projective plan" },
		features: {
			invoice_history: { enabled: true },
			payment_method_update: { enabled: true },
			subscription_cancel: { enabled: true, mode: "at_period_end" as const },
			subscription_update: {
				enabled: true,
				default_allowed_updates: ["price" as const],
				proration_behavior: "create_prorations" as const,
				products: [...byProduct].map(([product, ids]) => ({ product, prices: ids })),
				schedule_at_period_end: { conditions: [{ type: "decreasing_item_amount" as const }] },
			},
		},
		metadata: { projective_audience: audience },
	};
	const found = configurations.data.find((c) =>
		c.metadata?.projective_audience === audience && c.active
	);
	const config = found
		? await stripe.billingPortal.configurations.update(found.id, params)
		: await stripe.billingPortal.configurations.create(params);
	console.log(`portal (${audience}): ${config.id}`);
}
// #endregion
