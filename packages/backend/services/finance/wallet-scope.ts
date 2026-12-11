import type {
	FxRateTable,
	KycStatus,
	MoneyAggregate,
	VaultRole,
	WalletQuery,
	WalletRef,
	WalletScope,
	WalletVerificationSim,
} from "@projective/types/finance";
import { PLATFORM_BASE_CURRENCY, VaultCapability } from "@projective/types/finance";
import { getUserClient } from "../../core/supabase.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { type HeldAmount, type MoneyProjector, projectorFor } from "./commerce-money.ts";
import { listOwners, type ResolvedOwner } from "./commerce-owner.ts";
import { FxService } from "./FxService.ts";
import { safeTimeZone } from "./wallet-ledger.ts";

/**
 * wallet-scope — WHICH wallet a `/wallet` read or movement is about, and what the viewer may do there.
 *
 * A viewer's wallets are their personal wallet plus the vault of every team, business and
 * enterprise they belong to. Membership, names and faces come from `finance.list_purchase_owners`
 * (the same member-gated door the checkout uses); the wallet ROWS are read with the viewer's own token
 * (`View visible wallets`), and so are their vault permissions — so the set of wallets this module can
 * name is exactly the set the database will let the viewer see, and nothing here decides membership.
 *
 * **Capabilities are the database's.** A vault capability comes from the viewer's
 * `finance.vault_permissions` row (`manage_members` implies every capability, as
 * `fn_has_vault_capability` reads it); the coarse role the surface shows is derived FROM those
 * capabilities, never the other way round. A personal wallet is the viewer's own money and carries
 * every capability.
 */

// #region Types
/** A `finance.wallets` row, as the wallet surface reads it. */
export interface WalletRow {
	id: string;
	owner_type: string;
	owner_id: string;
	currency: string;
	balance_cents: number;
	approval_threshold_cents: number | null;
	/**
	 * What the wallet's active pots set aside (`finance.wallet_pots`, Decision #337 ruling M6), read
	 * beside the row: part of `balance_cents`, not spendable until it is moved out of its pot.
	 */
	earmarked_cents: number;
}

/**
 * What a wallet row can spend now: its balance less what its active pots earmark, exactly as
 * `finance.fn_available_cents` computes it for every debit door.
 */
export function spendableCents(row: Pick<WalletRow, "balance_cents" | "earmarked_cents">): number {
	return row.balance_cents - row.earmarked_cents;
}

/** One wallet the viewer can see: its owner, its rows (one per currency) and the viewer's rights. */
export interface WalletAccount {
	scope: Exclude<WalletScope, "aggregate">;
	/** `""` for the personal wallet, else the entity id. */
	id: string;
	/** The `wallet` param that addresses it (`personal` · `team:{id}` · …). */
	key: string;
	owner: ResolvedOwner;
	rows: WalletRow[];
	/** The viewer's coarse role; `null` on their personal wallet. */
	role: VaultRole | null;
	capabilities: VaultCapability[];
}

/** The viewer as the finance surface needs them. */
export interface WalletViewer {
	userId: string;
	/** Whether they sell (have a freelancer profile) — decides the personal face's subject. */
	isFreelancer: boolean;
	kycStatus: KycStatus | null;
	kycTier: number | null;
	payoutReady: boolean;
	/**
	 * Whether they hold a verified Stripe payout account — the destination every withdrawal needs
	 * (`finance.fn_payout_destination`), whoever they are. A seller's `payoutReady` cache says the same
	 * for a seller; a buyer has no such cache, so this is read directly.
	 */
	hasPayoutAccount: boolean;
}

/**
 * What one resolution reads before it is pointed at a wallet: the viewer, every wallet they can see and
 * the rate table. Pointing it ({@link contextOver}) reads nothing more.
 */
export interface WalletReadBase {
	actor: ReadActor & { accessToken: string };
	viewer: WalletViewer;
	/** Every wallet the viewer can see, personal first. */
	accounts: WalletAccount[];
	/** The rate table every projector over this resolution converts with. */
	rates: FxRateTable;
	/** The zone on the viewer's profile; `null` when unset, or not read because the request named one. */
	profileZone: string | null;
}

/** Everything a wallet read resolves once and hands down. */
export interface WalletContext {
	actor: ReadActor & { accessToken: string };
	viewer: WalletViewer;
	money: MoneyProjector;
	/** Every wallet the viewer can see, personal first. */
	accounts: WalletAccount[];
	/**
	 * The wallet this read is about, or the read-only rollup of all of them. Narrowed to one currency's
	 * wallet row when {@link currency} is set; {@link accounts} always holds every row.
	 */
	target: WalletAccount | "aggregate";
	/** The currency wallet the read is narrowed to (`?currency=`, Decision #435); `null` for all of them. */
	currency: string | null;
	/** The `wallet` param the read was asked for, canonical when it names a wallet ({@link resolveTarget}). */
	requested: string;
	/** The `wallet` param of {@link target}; differs from `requested` when that wallet could not be opened. */
	resolved: string;
	/**
	 * The IANA zone the viewer's calendar runs in — what "Today" and a cash-flow day mean. The request's
	 * own zone (the browser's) first, then the viewer's profile, then UTC.
	 */
	timezone: string;
	/** The query this context answers. */
	query: WalletQuery;
	/** The resolution it points into, which {@link wholeAccountOf} re-points without reading again. */
	base: WalletReadBase;
}
// #endregion

// #region Capabilities
/** Every capability — what `manage_members` expands to, exactly as `fn_has_vault_capability` reads it. */
const ALL_CAPABILITIES: readonly VaultCapability[] = VaultCapability.options;

/** A permission row's capabilities, expanded as `fn_has_vault_capability` reads them. */
export function expandCapabilities(raw: readonly string[]): VaultCapability[] {
	if (raw.includes("manage_members")) return [...ALL_CAPABILITIES];
	return ALL_CAPABILITIES.filter((cap) => raw.includes(cap));
}

/** The coarse role a capability set reads as (Owner ⊇ Admin ⊇ PM ⊇ Member — `capabilitiesForRole`). */
function roleOf(caps: readonly VaultCapability[]): VaultRole {
	if (caps.includes("manage_billing")) return "owner";
	if (caps.includes("manage_members")) return "admin";
	if (caps.includes("spend")) return "pm";
	return "member";
}
// #endregion

// #region Resolution
/** Parse a `wallet` param (the id lowercased); `null` when it names no wallet. */
function parseWallet(raw: string): { scope: WalletScope; id: string } | null {
	if (raw === "aggregate") return { scope: "aggregate", id: "" };
	if (raw === "personal") return { scope: "personal", id: "" };
	const at = raw.indexOf(":");
	const scope = at === -1 ? raw : raw.slice(0, at);
	const id = at === -1 ? "" : raw.slice(at + 1).toLowerCase();
	if ((scope === "team" || scope === "business" || scope === "enterprise") && id) return { scope, id };
	return null;
}

/**
 * The account a read is about (Audit R5): the one the `wallet` param names when the viewer can open
 * it, else their personal wallet. The fallback is never silent: `requested` (what was asked, canonical
 * when it names a wallet) and `resolved` (the param of what is shown) then differ, and a wallet page
 * answers 303 to the resolved address. `target` is `null` only when there is no personal wallet.
 */
export function resolveTarget(
	accounts: readonly WalletAccount[],
	raw: string,
): { target: WalletAccount | "aggregate" | null; requested: string; resolved: string } {
	const named = parseWallet(raw);
	if (named?.scope === "aggregate") {
		return { target: "aggregate", requested: "aggregate", resolved: "aggregate" };
	}
	const requested = !named
		? raw
		: named.scope === "personal"
		? "personal"
		: `${named.scope}:${named.id}`;
	const target = (named && accounts.find((a) => a.scope === named.scope && a.id === named.id)) ??
		accounts.find((a) => a.scope === "personal") ?? null;
	return { target, requested, resolved: target?.key ?? requested };
}

/**
 * The account narrowed to its wallet in `currency` (Decision #435), or `null` when it holds none — the
 * page then shows every currency, and its address drops the param.
 */
export function narrowToCurrency(
	account: WalletAccount,
	currency: string | null | undefined,
): WalletAccount | null {
	const code = currency?.trim().toUpperCase();
	if (!code) return null;
	const rows = account.rows.filter((row) => row.currency.toUpperCase() === code);
	return rows.length > 0 ? { ...account, rows } : null;
}

/** The wallet the active context points at, when the request names none. */
function activeKey(actor: ReadActor): string {
	switch (actor.contextType) {
		case "team":
		case "business":
		case "enterprise":
			return actor.contextId ? `${actor.contextType}:${actor.contextId}` : "personal";
		default:
			return "personal";
	}
}

/**
 * Resolve a wallet read: the viewer, every wallet they can see, the target, and a money projector in
 * the display currency. `null` when the caller cannot be identified — every wallet surface is a
 * signed-in surface. {@link readWalletBase} then {@link contextOver}.
 */
export async function resolveWalletContext(
	query: WalletQuery,
	actor: ReadActor,
): Promise<WalletContext | null> {
	const base = await readWalletBase(query, actor);
	return base ? contextOver(base, query) : null;
}

/**
 * The context a read about the whole account takes — its payouts, funding, methods, invoices and
 * access, which a `?currency=` view never narrows: this one when it is not narrowed, else the same
 * resolution pointed at every currency. Exactly what resolving `{ ...query, currency: null }` gives,
 * without reading anything again.
 */
export function wholeAccountOf(ctx: WalletContext): WalletContext {
	if (ctx.currency === null) return ctx;
	return contextOver(ctx.base, { ...ctx.query, currency: null }) ?? ctx;
}

/**
 * Point a resolution at the wallet `query` names: the target, its currency narrowing, the display
 * currency, the projector and the calendar zone. Pure; `null` when there is no wallet to fall back to.
 *
 * The display currency is an explicit `?display=` first, then the currency wallet the read is narrowed
 * to (so its figures are stated exactly), then the viewer's preference, then the target wallet's own
 * currency — each narrowed to one the FX engine can price.
 */
export function contextOver(base: WalletReadBase, query: WalletQuery): WalletContext | null {
	const { target, requested, resolved } = resolveTarget(
		base.accounts,
		query.wallet?.trim() || activeKey(base.actor),
	);
	if (target === null) return null;
	const narrowed = target === "aggregate" ? null : narrowToCurrency(target, query.currency);

	const ownCurrency = target === "aggregate" ? null : primaryCurrency(target);
	const display = FxService.supportedCurrency(
		query.display || narrowed?.rows[0]?.currency || query.viewerCurrency || ownCurrency || null,
	);

	return {
		actor: base.actor,
		viewer: base.viewer,
		money: projectorFor(display, base.rates, query.locale),
		accounts: base.accounts,
		target: narrowed ?? target,
		currency: narrowed?.rows[0]?.currency.toUpperCase() ?? null,
		requested,
		resolved,
		// A profile zone that cannot be read is no reason to fail the wallet: the calendar falls back to UTC.
		timezone: safeTimeZone(query.timezone) ?? safeTimeZone(base.profileZone) ?? "UTC",
		query,
		base,
	};
}

/**
 * Read what a wallet resolution needs, as the viewer: their owners, wallet rows, vault permissions,
 * seller profile, payout account and (unless the request names a zone) profile zone, then the rate
 * table. `null` when the caller cannot be identified.
 */
export async function readWalletBase(
	query: WalletQuery,
	actor: ReadActor,
): Promise<WalletReadBase | null> {
	if (!canReadLive(actor)) return null;
	const db = getUserClient(actor.accessToken);

	const [owners, walletsRes, potsRes, permsRes, profileRes, payoutRes, personRes] = await Promise.all([
		listOwners({ display: query.display, viewerCurrency: query.viewerCurrency }, actor),
		db.schema("finance").from("wallets")
			.select("id, owner_type, owner_id, currency, balance_cents, approval_threshold_cents"),
		// Every active pot on a wallet the viewer can see (`View own wallet pots`): what each row earmarks.
		db.schema("finance").from("wallet_pots")
			.select("wallet_id, balance_cents")
			.eq("active", true),
		db.schema("finance").from("vault_permissions")
			.select("wallet_id, capabilities")
			.eq("member_user_id", actor.userId),
		db.schema("org").from("freelancer_profiles")
			.select("kyc_status, kyc_tier, payout_ready")
			.eq("user_id", actor.userId)
			.maybeSingle(),
		// The same person-owned rows `fn_payout_destination` accepts for a person's wallet.
		db.schema("finance").from("payout_accounts")
			.select("id")
			.eq("owner_id", actor.userId)
			.in("owner_type", ["user", "freelancer"])
			.eq("provider", "stripe")
			.eq("status", "verified")
			.limit(1),
		safeTimeZone(query.timezone)
			? Promise.resolve({ data: null, error: null })
			: db.schema("org").rpc("get_own_private_profile").maybeSingle(),
	]);
	if (walletsRes.error) throw new Error(`finance.wallets read failed: ${walletsRes.error.message}`);
	if (potsRes.error) throw new Error(`finance.wallet_pots read failed: ${potsRes.error.message}`);
	if (permsRes.error) throw new Error(`finance.vault_permissions read failed: ${permsRes.error.message}`);
	if (profileRes.error) throw new Error(`org.freelancer_profiles read failed: ${profileRes.error.message}`);
	if (payoutRes.error) throw new Error(`finance.payout_accounts read failed: ${payoutRes.error.message}`);

	const earmarked = new Map<string, number>();
	for (
		const pot of (potsRes.data ?? []) as { wallet_id: string; balance_cents: number | string }[]
	) {
		earmarked.set(
			pot.wallet_id,
			(earmarked.get(pot.wallet_id) ?? 0) + (Number(pot.balance_cents) || 0),
		);
	}
	const rows = ((walletsRes.data ?? []) as Omit<WalletRow, "earmarked_cents">[]).map((row) => ({
		...row,
		balance_cents: Number(row.balance_cents) || 0,
		approval_threshold_cents: row.approval_threshold_cents === null
			? null
			: Number(row.approval_threshold_cents),
		earmarked_cents: earmarked.get(row.id) ?? 0,
	}));
	const perms = new Map<string, VaultCapability[]>();
	for (const p of (permsRes.data ?? []) as { wallet_id: string; capabilities: string[] | null }[]) {
		perms.set(p.wallet_id, expandCapabilities(p.capabilities ?? []));
	}

	const accounts: WalletAccount[] = [];
	for (const owner of owners) {
		if (!owner.isMember) continue;
		const personal = !owner.isEntity;
		const own = rows.filter((row) =>
			personal
				? row.owner_id === actor.userId && (row.owner_type === "user" || row.owner_type === "freelancer")
				: row.owner_id === owner.ownerId && row.owner_type === owner.ownerType
		);
		let capabilities: VaultCapability[];
		if (personal) {
			capabilities = [...ALL_CAPABILITIES];
		} else {
			// The union across the entity's wallets (one per currency); membership alone is `view`.
			const union = new Set<VaultCapability>(["view"]);
			for (const row of own) for (const cap of perms.get(row.id) ?? []) union.add(cap);
			capabilities = ALL_CAPABILITIES.filter((cap) => union.has(cap));
		}
		accounts.push({
			scope: personal ? "personal" : owner.ownerType as WalletAccount["scope"],
			id: personal ? "" : owner.ownerId,
			key: owner.key,
			owner,
			rows: own,
			role: personal ? null : roleOf(capabilities),
			capabilities,
		});
	}
	accounts.sort((a, b) => (a.scope === "personal" ? -1 : b.scope === "personal" ? 1 : 0));

	const profile = profileRes.data as
		| { kyc_status: string | null; kyc_tier: number | null; payout_ready: boolean | null }
		| null;

	return {
		actor,
		viewer: simulatedViewer({
			userId: actor.userId,
			isFreelancer: profile !== null,
			kycStatus: (profile?.kyc_status ?? null) as KycStatus | null,
			kycTier: typeof profile?.kyc_tier === "number" ? profile.kyc_tier : null,
			payoutReady: profile?.payout_ready === true,
			hasPayoutAccount: (payoutRes.data ?? []).length > 0,
		}, query.dev?.verification ?? "auto"),
		accounts,
		rates: await FxService.rates(PLATFORM_BASE_CURRENCY),
		profileZone: (personRes.data as { timezone: string | null } | null)?.timezone ?? null,
	};
}
// #endregion

// #region Dev simulation
/**
 * The viewer as the Dev Context Switcher's `walletVerification` axis draws them (FCA R13): `auto` is
 * the real viewer; each other value sets the identity check and the payout account the wallet's
 * verification gate reads. The web layer passes a value only under `DENO_ENV=development`, and the
 * database still gates every write on the real viewer.
 */
export function simulatedViewer(viewer: WalletViewer, sim: WalletVerificationSim): WalletViewer {
	switch (sim) {
		case "auto":
			return viewer;
		case "unverified":
		case "pending":
			return {
				...viewer,
				kycStatus: sim,
				kycTier: null,
				payoutReady: false,
				hasPayoutAccount: false,
			};
		case "verified_not_ready":
			return {
				...viewer,
				kycStatus: "verified",
				kycTier: viewer.kycTier ?? 2,
				payoutReady: false,
				hasPayoutAccount: false,
			};
		case "ready":
			return {
				...viewer,
				kycStatus: "verified",
				kycTier: viewer.kycTier ?? 2,
				payoutReady: true,
				hasPayoutAccount: true,
			};
	}
}
// #endregion

// #region Money over an account
/** The currency an account holds most of — its "own" currency when it holds several. */
export function primaryCurrency(account: WalletAccount): string | null {
	const sorted = [...account.rows].sort((a, b) => b.balance_cents - a.balance_cents);
	return sorted[0]?.currency ?? account.owner.display ?? null;
}

/**
 * A set of stored amounts as ONE {@link MoneyAggregate} in the display currency (FA C13): each
 * currency summed exactly where it is held, then converted once. Amounts in one other currency keep
 * their origin, so the surface can disclose the conversion; a sum of several has none. A converted
 * figure says it is an estimate, how old its oldest rate is and whether any is stale; a currency no
 * rate converts is never added and never dropped: it is named in `excluded`.
 */
export function sumOf(money: MoneyProjector, amounts: readonly HeldAmount[]): MoneyAggregate {
	return money.aggregate(amounts);
}

/**
 * An account's Available balance: what its wallet rows can spend now, each row's balance less what its
 * active pots earmark ({@link spendableCents}).
 */
export function availableOf(money: MoneyProjector, account: WalletAccount): MoneyAggregate {
	return sumOf(
		money,
		account.rows.map((row) => ({ minor: spendableCents(row), currency: row.currency })),
	);
}

/**
 * What an account's active pots set aside, beside its Available (Decision #337, ruling M6): with it,
 * Available adds up to the wallet balance.
 */
export function earmarkedOf(money: MoneyProjector, account: WalletAccount): MoneyAggregate {
	return sumOf(
		money,
		account.rows.map((row) => ({ minor: row.earmarked_cents, currency: row.currency })),
	);
}

/** The switcher row for an account. */
export function refOf(money: MoneyProjector, account: WalletAccount): WalletRef {
	return {
		scope: account.scope,
		id: account.id,
		handle: account.scope === "personal" ? null : account.owner.handle,
		name: account.scope === "personal" ? account.owner.name : account.owner.name,
		avatar: account.owner.avatar,
		role: account.role,
		available: availableOf(money, account),
	};
}

/**
 * The read-only "All accounts" row — the hero total: every visible wallet's Available (less what its
 * pots earmark), summed per currency across them and converted once, a currency with no rate named
 * rather than dropped.
 */
export function aggregateRef(money: MoneyProjector, accounts: readonly WalletAccount[]): WalletRef {
	return {
		scope: "aggregate",
		id: "",
		handle: null,
		name: "All accounts",
		avatar: null,
		role: null,
		available: sumOf(
			money,
			accounts.flatMap((account) =>
				account.rows.map((row) => ({ minor: spendableCents(row), currency: row.currency }))
			),
		),
	};
}

/** What every visible wallet's pots earmark, summed like {@link aggregateRef}'s Available. */
export function aggregateEarmarked(
	money: MoneyProjector,
	accounts: readonly WalletAccount[],
): MoneyAggregate {
	return sumOf(
		money,
		accounts.flatMap((account) =>
			account.rows.map((row) => ({ minor: row.earmarked_cents, currency: row.currency }))
		),
	);
}
// #endregion
