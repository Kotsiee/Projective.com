import { assert, assertEquals } from "@std/assert";
import { DISPLAY_CURRENCIES, PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { setSharedStoreForTesting } from "../../core/kv.ts";
import { FxService } from "./FxService.ts";
import { test } from "@projective/testing";
import process from "node:process";

/**
 * FxService.read_test — the live table read (FA C20, Decision #588 flag (a)): ONE request per table
 * load, to `finance.v_fx_rates_current` (each pair's newest row, `00003004`), filtered to the platform
 * base and the live quotes — never one request per quote. A complete answer is held; an answer missing
 * a quote, and a failed read, are answered but never held, so the next request reads again.
 *
 * The database is never reached: Supabase is configured with an address nothing listens on, and
 * `fetch` is replaced by a recorder that answers from `rows`. The shared store is off, so memory is the only tier.
 */

// #region Harness
/** The quotes the table reads: every display currency but the base. */
const QUOTES = DISPLAY_CURRENCIES.map((entry) => entry.code).filter((code) =>
	code !== PLATFORM_BASE_CURRENCY
);

/** One view row per quote, at `asOf`, `rate` as PostgREST serialises a `numeric`. */
function viewRows(quotes: readonly string[], asOf: string) {
	return quotes.map((quote, i) => ({
		base: PLATFORM_BASE_CURRENCY,
		quote,
		rate: 1.5 + i,
		as_of: asOf,
		provider: "probe",
	}));
}

/**
 * Run `fn` against a recording `fetch` that answers `answer()` (a JSON array, or `null` for a 500),
 * with Supabase configured and the shared store off, restoring the environment, `fetch` and the caches afterwards.
 */
async function live(
	answer: () => unknown[] | null,
	fn: (requests: URL[]) => Promise<void>,
): Promise<void> {
	const vars: Record<string, string | undefined> = {
		USE_MOCKS: "false",
		VITE_USE_MOCKS: undefined,
		SUPABASE_URL: "http://127.0.0.1:59999",
		SUPABASE_ANON_KEY: "anon-key",
	};
	const prior = new Map(Object.keys(vars).map((key) => [key, process.env[key]]));
	const apply = (values: Iterable<[string, string | undefined]>) => {
		for (const [key, value] of values) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	};
	const realFetch = globalThis.fetch;
	const requests: URL[] = [];
	globalThis.fetch = (input: string | URL | Request) => {
		requests.push(new URL(input instanceof Request ? input.url : String(input)));
		const body = answer();
		return Promise.resolve(
			new Response(JSON.stringify(body ?? { message: "down" }), {
				status: body ? 200 : 500,
				headers: { "content-type": "application/json" },
			}),
		);
	};
	apply(Object.entries(vars));
	setSharedStoreForTesting(null);
	try {
		await fn(requests);
	} finally {
		globalThis.fetch = realFetch;
		apply(prior);
		setSharedStoreForTesting(undefined);
	}
}
// #endregion

test("FX read — one request per table load, to the newest-rate view, never one per quote", async () => {
	const asOf = new Date().toISOString();
	await live(() => viewRows(QUOTES, asOf), async (requests) => {
		const table = await FxService.rates();

		assertEquals(requests.length, 1, "one table load is one request");
		const [request] = requests;
		assertEquals(request.pathname, "/rest/v1/v_fx_rates_current");
		assertEquals(request.searchParams.get("base"), `eq.${PLATFORM_BASE_CURRENCY}`);
		assertEquals(request.searchParams.get("quote"), `in.(${QUOTES.join(",")})`);
		assertEquals(request.searchParams.get("select"), "base,quote,rate,as_of,provider");

		assertEquals(Object.keys(table.rates).sort(), [PLATFORM_BASE_CURRENCY, ...QUOTES].sort());
		assertEquals(Object.keys(table.observed ?? {}).sort(), [...QUOTES].sort());
		assertEquals(table.asOf, asOf);
		assertEquals(table.provider, "probe");

		await FxService.rates();
		await FxService.convertAmount(1000, "USD", "EUR");
		assertEquals(requests.length, 1, "a complete table is held: later reads cost nothing");
	});
});

test("FX read — an answer missing a quote is used but never held", async () => {
	const asOf = new Date().toISOString();
	const missing = QUOTES[QUOTES.length - 1];
	await live(() => viewRows(QUOTES.filter((q) => q !== missing), asOf), async (requests) => {
		const table = await FxService.rates();
		assertEquals(requests.length, 1);
		assert(!(missing in table.rates), `${missing} is not invented`);
		assert(Object.keys(table.rates).length > 1, "the quotes that did answer are used");

		await FxService.rates();
		assertEquals(requests.length, 2, "not held: the next request reads again");
	});
});

test("FX read — a failed read answers the unavailable table and is never held", async () => {
	await live(() => null, async (requests) => {
		const table = await FxService.rates();
		assertEquals(table.provider, "unavailable");
		assertEquals(table.rates, { [PLATFORM_BASE_CURRENCY]: 1 });

		await FxService.rates();
		assertEquals(requests.length, 2, "not held: the next request reads again");
	});
});
