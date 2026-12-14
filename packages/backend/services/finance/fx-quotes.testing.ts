/**
 * fx-quotes.testing — a stand-in PostgREST for tests that drive the live quote doors (PRD-C31,
 * Decision #730). Every request is recorded and answered from a small table, so a test can prove which
 * doors a read reached, and that none of them locked a quote. Imported by tests only.
 */

// #region Calls
/** One request the stand-in answered. */
import process from "node:process";

export interface PostgrestCall {
	method: string;
	/** The URL's path, e.g. `/rest/v1/rpc/preview_fx_conversion`. */
	path: string;
}

/**
 * Whether a request locked a quote or wrote an `fx_quotes` row: the one thing a GET must never do
 * (ROUTING.md §A GET writes nothing). The preview door reads only.
 */
export function locksQuote(call: PostgrestCall): boolean {
	return call.path.endsWith("/rpc/quote_fx_conversion") ||
		(call.path.endsWith("/fx_quotes") && call.method !== "GET" && call.method !== "HEAD");
}
// #endregion

// #region Answers
/**
 * A priced conversion as the doors answer it (snake_case, no `id`): a GBP payer's €90.00 at
 * 1 GBP = 1.17 EUR with a 1.5% margin, £76.92 + £1.15 = £78.07.
 */
export function quoteRow(over: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		owner_type: "user",
		owner_id: "6ce1906f-caab-4708-a19e-df3d8960666e",
		purpose: "funding",
		ref_table: "project_stages",
		ref_id: "0f0e0d0c-0b0a-4908-8706-050403020100",
		from_currency: "GBP",
		to_currency: "EUR",
		to_minor: 9_000,
		principal_minor: 7_692,
		spread_bp: 150,
		spread_minor: 115,
		from_minor: 7_807,
		from_rate: 1,
		to_rate: 1.17,
		mid_rate: 1.17,
		rate_as_of: "2026-11-17T00:00:00.000Z",
		rate_provider: "probe",
		created_by: "6ce1906f-caab-4708-a19e-df3d8960666e",
		expires_at: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
		consumed_at: null,
		...over,
	};
}

/** The id the stand-in gives a quote it is asked to lock. */
export const LOCKED_QUOTE_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";

/** What the stand-in answers one request: the priced row for either door, else an empty result. */
function answerFor(call: PostgrestCall, priced: Record<string, unknown>): unknown {
	if (call.path.endsWith("/rpc/preview_fx_conversion")) return priced;
	if (call.path.endsWith("/rpc/quote_fx_conversion")) {
		return { ...priced, id: LOCKED_QUOTE_ID, created_at: new Date().toISOString() };
	}
	return [];
}
// #endregion

// #region Stand-in
/**
 * Run `body` with the live database road pointed at the stand-in: `SUPABASE_URL` at an unused port, the
 * finance switch on, mocks off, and `fetch` recording every request and answering it ({@link answerFor},
 * with `priced` as the doors' figure). The environment and `fetch` come back afterwards.
 */
export async function withStandInPostgrest<T>(
	body: () => Promise<T>,
	priced: Record<string, unknown> = quoteRow(),
): Promise<{ value: T; calls: PostgrestCall[] }> {
	const vars: Record<string, string | undefined> = {
		SUPABASE_URL: "http://127.0.0.1:59999",
		SUPABASE_ANON_KEY: "stand-in-anon-key",
		FINANCE_BACKEND_LIVE: "true",
		USE_MOCKS: "false",
		VITE_USE_MOCKS: undefined,
	};
	const prior = new Map(Object.keys(vars).map((key) => [key, process.env[key]]));
	const apply = (values: Iterable<[string, string | undefined]>) => {
		for (const [key, value] of values) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	};
	const calls: PostgrestCall[] = [];
	const realFetch = globalThis.fetch;
	globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
		const request = new Request(input, init);
		const call = { method: request.method, path: new URL(request.url).pathname };
		calls.push(call);
		return Promise.resolve(
			new Response(JSON.stringify(answerFor(call, priced)), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
	};
	apply(Object.entries(vars));
	try {
		return { value: await body(), calls };
	} finally {
		globalThis.fetch = realFetch;
		apply(prior);
	}
}
// #endregion
