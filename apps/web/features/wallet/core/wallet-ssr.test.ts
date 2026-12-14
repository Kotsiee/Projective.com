import { assert, assertEquals } from "@std/assert";
import type { UserContext } from "@projective/types/auth";
import type {
	AccessView,
	ActivityView,
	FundingView,
	InvoicesView,
	MethodsView,
	PayoutsView,
	TransactionPage,
	WalletOverview,
	WalletRef,
	WalletSwitcher,
} from "@projective/types/finance";
import type { ReadActor } from "@server/services/read-actor.ts";
import type { WalletReads } from "@server/services/finance/WalletBackendService.ts";
import type { WalletContext } from "@server/services/finance/wallet-scope.ts";
import type { State } from "@web/utils/state.ts";
import { resolveWalletHome, walletLaneSeedFor } from "./wallet-ssr.ts";
import type { WalletView } from "./wallet-model.ts";
import { test } from "@projective/testing";
import process from "node:process";

// #region Harness
/** Run `fn` against a database that answers every request with a 500, recording each request. */
async function offline(fn: (requests: string[]) => Promise<void>): Promise<void> {
	const env: Record<string, string | undefined> = {
		USE_MOCKS: "false",
		VITE_USE_MOCKS: undefined,
		SUPABASE_URL: "http://127.0.0.1:59999",
		SUPABASE_ANON_KEY: "anon-key",
		STRIPE_SECRET_KEY: undefined,
	};
	const prior = new Map<string, string | undefined>();
	for (const key of Object.keys(env)) prior.set(key, process.env[key]);
	const realFetch = globalThis.fetch;
	const realError = console.error;
	const requests: string[] = [];
	globalThis.fetch = (input: string | URL | Request) => {
		requests.push(input instanceof Request ? input.url : String(input));
		return Promise.resolve(
			new Response(JSON.stringify({ message: "offline" }), {
				status: 500,
				headers: { "content-type": "application/json" },
			}),
		);
	};
	console.error = () => {};
	try {
		for (const [key, value] of Object.entries(env)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		await fn(requests);
	} finally {
		globalThis.fetch = realFetch;
		console.error = realError;
		for (const [key, value] of prior) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	}
}

/**
 * How many wallet contexts the requests resolved: a resolution reads `finance.wallets` whole, once,
 * and no projection reads it with those columns.
 */
function resolutions(requests: readonly string[]): number {
	return requests.filter((raw) => {
		const url = new URL(raw);
		return url.pathname === "/rest/v1/wallets" &&
			(url.searchParams.get("select") ?? "").includes("approval_threshold_cents");
	}).length;
}

const USER = "0b6f3c2a-1d4e-4f5a-8b9c-0d1e2f3a4b5c";
const TEAM = "7c2d9e8f-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
const BUSINESS = "1e2d3c4b-5a69-4788-9a0b-1c2d3e4f5a6b";
const ACTOR = {
	userId: USER,
	accessToken: "token",
	contextId: USER,
	contextType: "personal",
} as ReadActor;
const CONTEXT = { userId: USER, contextType: "personal", contextId: USER } as UserContext;

/** Every wallet page, and the wallets a page can be about. */
const PAGES: readonly [string, WalletView][] = [
	["/wallet", "overview"],
	["/wallet/transactions", "transactions"],
	["/wallet/analytics", "analytics"],
	["/wallet/invoices", "invoices"],
	[`/wallet?w=team:${TEAM}`, "overview"],
	[`/wallet/invoices?w=business:${BUSINESS}`, "invoices"],
	["/wallet?w=aggregate", "overview"],
];
// #endregion

// #region One resolution per render
test("WP2: every wallet page resolves its context once, and the lane beside it reads nothing", () =>
	offline(async (requests) => {
		for (const [path, view] of PAGES) {
			requests.length = 0;
			const url = new URL(`http://localhost${path}`);
			const state: Pick<State, "walletLane"> = {};
			const page = await resolveWalletHome(CONTEXT, url, ACTOR, view, { state });
			assertEquals(resolutions(requests), 1, path);
			// The database is down, so the page is its 503 and the lane draws a failed read.
			assertEquals("ok" in page && page.ok, false, path);
			const seed = walletLaneSeedFor(url, state);
			assertEquals(seed, { href: url.href, overview: null, active: null, schedules: null }, path);
			assertEquals(resolutions(requests), 1, `${path} with its lane`);
		}
	}));
// #endregion

// #region The lane's seed
const OVERVIEW = { currencies: [], variant: "personal" } as unknown as WalletOverview;
const ACTIVE = { scope: "team", id: TEAM, available: { currency: "GBP" } } as unknown as WalletRef;
const SWITCHER = {
	active: ACTIVE,
	requested: `team:${TEAM}`,
	resolved: `team:${TEAM}`,
} as unknown as WalletSwitcher;
const RULES = [{ id: "rule-1" }] as unknown as FundingView["rules"];
const SCHEDULE = { mode: "manual" } as unknown as PayoutsView["schedule"];
const APPROVALS = [{ id: "approval-1" }] as unknown as AccessView["approvals"];

/** Counting fake reads over a resolved context; a part named in `failing` throws. */
function counting(failing: string[] = []) {
	let resolved = 0;
	const answer = <T>(part: string, value: T) => () =>
		failing.includes(part) ? Promise.reject(new Error(`${part} failed`)) : Promise.resolve(value);
	const reads: WalletReads = {
		context: () => {
			resolved += 1;
			return Promise.resolve({ currency: null } as unknown as WalletContext);
		},
		overview: answer("overview", OVERVIEW),
		switcher: () => SWITCHER,
		transactions: answer("transactions", { lines: [] } as unknown as TransactionPage),
		activity: answer("activity", {} as ActivityView),
		income: () => Promise.reject(new Error("not on a wallet page")),
		funding: answer("funding", { rules: RULES } as unknown as FundingView),
		payouts: answer("payouts", { schedule: SCHEDULE } as unknown as PayoutsView),
		methods: answer("methods", { methods: [] } as MethodsView),
		invoices: answer("invoices", {} as InvoicesView),
		access: answer("access", { approvals: APPROVALS } as unknown as AccessView),
		ledgerCsv: () => Promise.reject(new Error("not on a wallet page")),
	};
	return { reads, resolutions: () => resolved };
}

test("WP2: the page keeps what the lane paints — its overview, the resolved wallet and its schedules", () =>
	offline(async (requests) => {
		const url = new URL(`http://localhost/wallet?w=team:${TEAM}`);
		const state: Pick<State, "walletLane"> = {};
		const fake = counting();
		const page = await resolveWalletHome(CONTEXT, url, ACTOR, "overview", {
			state,
			reads: fake.reads,
		});
		assert("ok" in page && page.ok);
		assertEquals(fake.resolutions(), 1);
		assertEquals(page.data.approvals, { ok: true, data: APPROVALS });
		assertEquals(walletLaneSeedFor(url, state), {
			href: url.href,
			overview: OVERVIEW,
			active: ACTIVE,
			schedules: { rules: RULES, schedule: SCHEDULE },
		});
		// Another address in the same request is never answered from this page's read.
		const other = new URL("http://localhost/wallet?w=personal");
		assertEquals(walletLaneSeedFor(other, state).overview, null);
		assertEquals([fake.resolutions(), resolutions(requests)], [1, 0]);
	}));

test("WP2: a part the page could not read is drawn by the lane exactly as its own failed read was", () =>
	offline(async () => {
		const url = new URL(`http://localhost/wallet?w=team:${TEAM}`);
		const seedWith = async (failing: string[]) => {
			const state: Pick<State, "walletLane"> = {};
			await resolveWalletHome(CONTEXT, url, ACTOR, "overview", {
				state,
				reads: counting(failing).reads,
			});
			return walletLaneSeedFor(url, state);
		};
		assertEquals((await seedWith(["funding"])).schedules, { rules: null, schedule: SCHEDULE });
		assertEquals((await seedWith(["funding", "payouts"])).schedules, null);
		const noOverview = await seedWith(["overview"]);
		assertEquals([noOverview.overview, noOverview.active], [null, null]);
		assertEquals(noOverview.schedules, { rules: RULES, schedule: SCHEDULE });
	}));
// #endregion
