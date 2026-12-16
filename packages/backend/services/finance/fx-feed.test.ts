import { assert, assertEquals, assertRejects } from "@std/assert";
import type { FxRecordAnswer } from "@projective/types/finance";
import { setSharedStoreForTesting } from "../../core/kv.ts";
import { FxService } from "./FxService.ts";
import {
	configuredFxFeed,
	FEED_CURRENCIES,
	FxFeedError,
	type FxRecordCall,
	type FxRecordDoor,
	OPEN_EXCHANGE_RATES_PROVIDER,
	openExchangeRatesFeed,
} from "./fx-feed.ts";
import { test } from "@projective/testing";

/**
 * The Open Exchange Rates adapter (FBP DB17 step 1; Decision #471 (A); the vendor, Decision #573):
 * the request it sends, the body it reads into the 12 exact rates, and each refusal kind recording
 * nothing through `FxService.refreshRates` (`FxService.refresh.test.ts`'s pattern), with the App ID
 * never reaching a log or an error.
 */

// #region Harness
const URL_LATEST = "https://openexchangerates.org/api/latest.json";
const APP_ID = "0123456789abcdef0123456789abcdef";
const AS_OF = "2026-11-27T16:00:00.000Z";
const NOW = Date.parse("2026-11-27T16:23:00Z");

/**
 * A `latest.json` body in the vendor's documented shape (docs.openexchangerates.org, "latest.json"):
 * `disclaimer`, `license`, `timestamp` in Unix seconds, `base`, and `rates` as JSON numbers, the base
 * itself among them. Requested with `base=GBP&symbols=…`, so it holds the 12 display currencies.
 */
const RECORDED_BODY = `{
  "disclaimer": "Usage subject to terms: https://openexchangerates.org/terms",
  "license": "https://openexchangerates.org/license",
  "timestamp": 1795795200,
  "base": "GBP",
  "rates": {
    "AED": 4.664807,
    "AUD": 1.943317,
    "CAD": 1.771204,
    "CHF": 1.110236,
    "EUR": 1.163411,
    "GBP": 1,
    "INR": 108.902311,
    "JPY": 196.420017,
    "NGN": 2034.512277,
    "SGD": 1.702115,
    "USD": 1.270123,
    "ZAR": 22.871045
  }
}`;

/** The 12 rates exactly as the body writes them, never through a float. */
const EXPECTED_RATES: Record<string, string> = {
	AED: "4.664807",
	AUD: "1.943317",
	CAD: "1.771204",
	CHF: "1.110236",
	EUR: "1.163411",
	GBP: "1",
	INR: "108.902311",
	JPY: "196.420017",
	NGN: "2034.512277",
	SGD: "1.702115",
	USD: "1.270123",
	ZAR: "22.871045",
};

/** A transport that answers `respond` and keeps every request it was sent. */
function transport(respond: (request: Request) => Response | Promise<Response>) {
	const requests: Request[] = [];
	const fetcher: typeof fetch = (input, init) => {
		const request = new Request(input, init);
		requests.push(request);
		return Promise.resolve(respond(request));
	};
	return { requests, fetcher };
}

/** An in-memory door keyed like `uq_fx_rate_observation`, with the log rows it would write. */
function fakeDoor() {
	const rows = new Map<string, string>();
	const log: { level: "error" | "metric"; reason: string | null }[] = [];
	const calls: FxRecordCall[] = [];
	const record: FxRecordDoor = (call) => {
		calls.push(call);
		if (call.failure || !call.rates) {
			const reason = call.failure ?? "feed_unavailable";
			log.push({ level: "error", reason });
			return Promise.resolve<FxRecordAnswer>({
				recorded: 0,
				refused: reason,
				provider: call.provider,
				as_of: call.asOf,
			});
		}
		let recorded = 0;
		for (const [quote, rate] of Object.entries(call.rates)) {
			const key = `GBP|${quote}|${call.asOf}`;
			if (rows.has(key)) continue;
			rows.set(key, rate);
			recorded++;
		}
		log.push({ level: "metric", reason: null });
		return Promise.resolve<FxRecordAnswer>({
			recorded,
			quotes: 12,
			provider: call.provider,
			as_of: call.asOf,
			replay: recorded === 0,
		});
	};
	return { rows, log, calls, record };
}

/** Run `body` with no shared store and every console line kept, so a test can search the logs. */
async function capturing(run: (lines: string[]) => Promise<void>): Promise<void> {
	const lines: string[] = [];
	const original = { error: console.error, warn: console.warn, log: console.log };
	const keep = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
	console.error = keep;
	console.warn = keep;
	console.log = keep;
	setSharedStoreForTesting(null);
	try {
		await run(lines);
	} finally {
		Object.assign(console, original);
		setSharedStoreForTesting(undefined);
	}
}

const now = () => NOW;
const json = (status: number, body: string) =>
	new Response(body, { status, headers: { "content-type": "application/json" } });
// #endregion

// #region The recorded body
test("openExchangeRatesFeed: the recorded body reads into the 12 exact rates", async () => {
	const { fetcher } = transport(() => json(200, RECORDED_BODY));
	const snapshot = await openExchangeRatesFeed({ url: URL_LATEST, apiKey: APP_ID, fetch: fetcher })
		.fetchLatest();
	assertEquals(snapshot, {
		provider: OPEN_EXCHANGE_RATES_PROVIDER,
		base: "GBP",
		asOf: AS_OF,
		rates: EXPECTED_RATES,
	});
	assertEquals(Object.keys(snapshot.rates).sort(), [...FEED_CURRENCIES].sort());
});

test("openExchangeRatesFeed: asks for GBP and the 12, with the App ID only in the header", async () => {
	const { requests, fetcher } = transport(() => json(200, RECORDED_BODY));
	await openExchangeRatesFeed({
		url: `${URL_LATEST}?app_id=${APP_ID}`,
		apiKey: APP_ID,
		fetch: fetcher,
	})
		.fetchLatest();
	assertEquals(requests.length, 1);
	const request = requests[0];
	const sent = new URL(request.url);
	assertEquals(request.method, "GET");
	assertEquals(`${sent.origin}${sent.pathname}`, URL_LATEST);
	assertEquals(sent.searchParams.get("base"), "GBP");
	assertEquals(sent.searchParams.get("symbols")?.split(","), [...FEED_CURRENCIES]);
	assertEquals(sent.searchParams.has("app_id"), false);
	assert(!request.url.includes(APP_ID));
	assertEquals(request.headers.get("authorization"), `Token ${APP_ID}`);
});

test("refreshRates: the recorded body records 12 rows exactly as quoted, and a re-run nothing", () =>
	capturing(async () => {
		const { fetcher } = transport(() => json(200, RECORDED_BODY));
		const feed = openExchangeRatesFeed({ url: URL_LATEST, apiKey: APP_ID, fetch: fetcher });
		const door = fakeDoor();
		const first = await FxService.refreshRates({ feed, record: door.record, now });
		assert(first.ok);
		assertEquals(first.data?.outcome, "recorded");
		assertEquals(first.data?.recorded, 12);
		assertEquals(first.data?.provider, OPEN_EXCHANGE_RATES_PROVIDER);
		assertEquals(first.data?.asOf, AS_OF);
		for (const [quote, rate] of Object.entries(EXPECTED_RATES)) {
			assertEquals(door.rows.get(`GBP|${quote}|${AS_OF}`), rate, quote);
		}
		const again = await FxService.refreshRates({ feed, record: door.record, now });
		assert(again.ok);
		assertEquals(again.data?.outcome, "replay");
		assertEquals(door.rows.size, 12);
	}));
// #endregion

// #region Each refusal records nothing
const REFUSALS: { name: string; code: string; respond: () => Response | Promise<Response> }[] = [
	{
		name: "the network fails",
		code: "fetch_failed",
		respond: () =>
			Promise.reject(
				new TypeError(`error sending request for url (${URL_LATEST}?app_id=${APP_ID})`),
			),
	},
	{
		name: "the vendor answers 401",
		code: "http_error",
		respond: () =>
			json(
				401,
				`{"error": true, "status": 401, "message": "invalid_app_id", "description": "Invalid App ID ${APP_ID}"}`,
			),
	},
	{
		name: "the vendor answers 429 to a base change",
		code: "http_error",
		respond: () => json(429, `{"error": true, "status": 429, "message": "not_allowed"}`),
	},
	{
		name: "a 2xx body is not JSON",
		code: "body_invalid",
		respond: () => new Response("<html>maintenance</html>", { status: 200 }),
	},
	{
		name: "a 2xx body has no rates",
		code: "body_invalid",
		respond: () => json(200, `{"timestamp": 1795795200, "base": "GBP"}`),
	},
];

for (const refusal of REFUSALS) {
	test(`openExchangeRatesFeed: ${refusal.name} → FxFeedError ${refusal.code}, and no App ID in it`, async () => {
		const { fetcher } = transport(refusal.respond);
		const feed = openExchangeRatesFeed({ url: URL_LATEST, apiKey: APP_ID, fetch: fetcher });
		const error = await assertRejects(() => feed.fetchLatest(), FxFeedError);
		assertEquals(error.code, refusal.code);
		assert(!error.message.includes(APP_ID), error.message);
		assert(!error.message.includes("app_id="), error.message);
	});

	test(`refreshRates: ${refusal.name} records nothing, and no log line holds the App ID`, () =>
		capturing(async (lines) => {
			const { fetcher } = transport(refusal.respond);
			const feed = openExchangeRatesFeed({ url: URL_LATEST, apiKey: APP_ID, fetch: fetcher });
			const door = fakeDoor();
			const result = await FxService.refreshRates({ feed, record: door.record, now });
			assert(result.ok);
			assertEquals(result.data?.outcome, "refused");
			assertEquals(result.data?.reason, refusal.code);
			assertEquals(result.data?.recorded, 0);
			assertEquals(door.rows.size, 0);
			assertEquals(door.calls[0].rates, null);
			assertEquals(door.log, [{ level: "error", reason: refusal.code }]);
			assert(lines.length > 0);
			for (const line of lines) assert(!line.includes(APP_ID), line);
		}));
}

test("openExchangeRatesFeed: the vendor's error code is named, free text is not", async () => {
	const { fetcher } = transport(() =>
		json(
			401,
			`{"error": true, "message": "invalid_app_id", "description": "Invalid App ID provided"}`,
		)
	);
	const feed = openExchangeRatesFeed({ url: URL_LATEST, apiKey: APP_ID, fetch: fetcher });
	const error = await assertRejects(() => feed.fetchLatest(), FxFeedError);
	assertEquals(error.message, "Open Exchange Rates answered 401 (invalid_app_id).");
	const odd = transport(() => json(503, `{"message": "Down for maintenance, see status page"}`));
	const second = await assertRejects(
		() =>
			openExchangeRatesFeed({ url: URL_LATEST, apiKey: APP_ID, fetch: odd.fetcher }).fetchLatest(),
		FxFeedError,
	);
	assertEquals(second.message, "Open Exchange Rates answered 503.");
});
// #endregion

// #region Configuration
test("configuredFxFeed: null until both keys are real and the URL is https", () => {
	assertEquals(configuredFxFeed({ fxFeedUrl: undefined, fxFeedApiKey: undefined }), null);
	assertEquals(configuredFxFeed({ fxFeedUrl: URL_LATEST, fxFeedApiKey: undefined }), null);
	assertEquals(configuredFxFeed({ fxFeedUrl: URL_LATEST, fxFeedApiKey: "XXXX-XXXX" }), null);
	assertEquals(configuredFxFeed({ fxFeedUrl: "XXXX-XXXX", fxFeedApiKey: APP_ID }), null);
	assertEquals(configuredFxFeed({ fxFeedUrl: "   ", fxFeedApiKey: APP_ID }), null);
	assertEquals(
		configuredFxFeed({
			fxFeedUrl: "http://openexchangerates.org/api/latest.json",
			fxFeedApiKey: APP_ID,
		}),
		null,
	);
	assertEquals(configuredFxFeed({ fxFeedUrl: "not a url", fxFeedApiKey: APP_ID }), null);
	const feed = configuredFxFeed({ fxFeedUrl: URL_LATEST, fxFeedApiKey: APP_ID });
	assertEquals(feed?.provider, OPEN_EXCHANGE_RATES_PROVIDER);
});
// #endregion
