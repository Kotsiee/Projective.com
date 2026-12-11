/**
 * The one PII corpus (SEC L9; T&S P1d step 6). Each case is a text and the categories Tier 1
 * (`detectPii`) refuses it for; an empty list is a negative case, which neither tier may touch.
 *
 * The same cases drive three checks:
 *  - `pii-detect.test.ts`: Tier 1 refuses exactly the listed categories;
 *  - `pii.test.ts`: `maskPii`, the TypeScript twin of `comms.mask_pii`, masks every listed category
 *    and leaves every negative case exactly as written;
 *  - `supabase/probes/pii_corpus.sql`, generated from this file by `deno task pii:probe`: the
 *    database's `comms.mask_pii` answers each case exactly as `maskPii` does, so Tier 2 masks every case
 *    Tier 1 refuses. `pii.contract.test.ts` fails while the committed probe differs from the generator.
 *
 * Add a case here, never in one test alone.
 */
import {
	CONTACT_HOST_DOMAINS,
	CONTACT_HOST_NAMES,
	PAYMENT_HOST_DOMAINS,
	PAYMENT_HOST_NAMES,
	type PiiCategory,
} from "./pii.ts";

/** One corpus case. */
export interface PiiFixture {
	/** Stable, unique, kebab-case: the probe names a failure by it. */
	id: string;
	text: string;
	/** What Tier 1 refuses it for, in pass order; empty for a negative case. */
	categories: readonly PiiCategory[];
}

// #region Positive cases
const POSITIVE: readonly PiiFixture[] = [
	// SEC L8's misses and T&S P1d step 1, one each.
	{
		id: "full-width-digits",
		text: "Call me on ０７７００ ９００１２３ tonight",
		categories: ["phone"],
	},
	{ id: "full-width-at", text: "me＠example.com works best", categories: ["email"] },
	{ id: "spelled-at-dot", text: "write to name at gmail dot com", categories: ["email"] },
	{ id: "luhn-card", text: "Card 4111 1111 1111 1111 exp 12/28", categories: ["card"] },
	{ id: "iban", text: "IBAN GB82 WEST 1234 5698 7654 32 please", categories: ["iban"] },
	{ id: "btc-legacy", text: "BTC 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", categories: ["crypto"] },
	{ id: "wa-me", text: "wa.me/447700900123", categories: ["contact_link"] },
	{
		id: "handle-on-instagram",
		text: "find me @hannah.cole on instagram",
		categories: ["social_handle"],
	},
	// Emails, however written.
	{
		id: "email-plain",
		text: "Reach me on hannah.cole@example.co.uk please",
		categories: ["email"],
	},
	{ id: "email-bracketed", text: "hannah(at)example(dot)com", categories: ["email"] },
	{ id: "email-square-brackets", text: "hannah [at] example [dot] com", categories: ["email"] },
	{ id: "email-spaced-at", text: "hannah @ example.com", categories: ["email"] },
	{ id: "email-spelled-two-level", text: "name at company dot co dot uk", categories: ["email"] },
	{ id: "email-half-spelled", text: "hannah at gmail.com", categories: ["email"] },
	{ id: "email-zero-width", text: "han​nah@exa‍mple.com", categories: ["email"] },
	{ id: "email-full-width", text: "Ｈａｎｎａｈ＠ｅｘａｍｐｌｅ．ｃｏｍ", categories: ["email"] },
	{ id: "email-cyrillic-letters", text: "hаnnаh@exаmple.com", categories: ["email"] },
	// Payment links, in any shape a browser follows.
	{ id: "paypal-cyrillic-a", text: "pay me at pаypal.me/hannah", categories: ["payment_link"] },
	{
		id: "paypal-other-suffix",
		text: "https://www.paypal.co.uk/paypalme/hannah",
		categories: ["payment_link"],
	},
	{ id: "paypal-ideographic-dot", text: "paypal。com/hannah", categories: ["payment_link"] },
	{ id: "cash-app-link", text: "cash.app/$hannah", categories: ["payment_link"] },
	// Messaging, social and booking links.
	{ id: "telegram-link", text: "https://t.me/hannah", categories: ["contact_link"] },
	{ id: "linkedin-link", text: "linkedin.com/in/hannah-cole", categories: ["contact_link"] },
	{
		id: "calendly-link",
		text: "book me on calendly.com/hannah/30min",
		categories: ["contact_link"],
	},
	{ id: "discord-invite", text: "join discord.gg/abcd1234", categories: ["contact_link"] },
	// A handle offered beside its platform, and a cashtag.
	{ id: "ig-is-handle", text: "my ig is @hannah_cole", categories: ["social_handle"] },
	{ id: "instagram-colon-handle", text: "Instagram: @hannah.cole", categories: ["social_handle"] },
	// A handle without an `@`, marked by a dot, an underscore or a digit (Decision #683).
	{ id: "ig-colon-bare-handle", text: "IG: ahmed.kotwal", categories: ["social_handle"] },
	{ id: "twitter-colon-bare-handle", text: "Twitter: ahmed.k", categories: ["social_handle"] },
	{ id: "insta-is-bare-handle", text: "my insta is ahmed_kotwal", categories: ["social_handle"] },
	{ id: "snapchat-equals-bare", text: "Snapchat = ahmedk99", categories: ["social_handle"] },
	{
		id: "tiktok-handle-is-bare",
		text: "TikTok handle is hannah.cole thanks",
		categories: ["social_handle"],
	},
	// A payment handle beside its service is financial (Decision #683).
	{ id: "venmo-handle", text: "venmo @hannah", categories: ["handle"] },
	{ id: "handle-on-paypal", text: "send it to @hannah on paypal", categories: ["handle"] },
	{ id: "venmo-colon-bare-handle", text: "Venmo: hannah-cole", categories: ["handle"] },
	{ id: "revolut-tag", text: "Revolut tag is hannah_c", categories: ["handle"] },
	{ id: "cashtag", text: "Send it to $hannahcole", categories: ["handle"] },
	// Crypto addresses.
	{
		id: "eth-address",
		text: "ETH 0x52908400098527886E0F7030069857D2E4169EE7",
		categories: ["crypto"],
	},
	{ id: "btc-bech32", text: "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq", categories: ["crypto"] },
	// Banks and cards.
	{ id: "iban-de", text: "DE89 3704 0044 0532 0130 00", categories: ["iban"] },
	{ id: "iban-compact", text: "GB82WEST12345698765432", categories: ["iban"] },
	{ id: "amex-card", text: "3782 822463 10005", categories: ["card"] },
	{ id: "card-hyphens", text: "5555-5555-5555-4444", categories: ["card"] },
	// UK sort codes and account numbers, routing numbers and SWIFT codes (Decision #683).
	{
		id: "bank-details-sort-account",
		text: "Bank Details: 01-04-35 32644353",
		categories: ["bank_account"],
	},
	{ id: "sort-account-pair", text: "01-04-35 32644353", categories: ["bank_account"] },
	{
		id: "sort-code-and-account-words",
		text: "sort code 010435 account 32644353",
		categories: ["bank_account"],
	},
	{ id: "sort-code-spaced", text: "Sort code: 01 04 35", categories: ["bank_account"] },
	{ id: "account-number", text: "Account number 32644353", categories: ["bank_account"] },
	{ id: "acc-no-dotted", text: "acc no. 32644353 please", categories: ["bank_account"] },
	{
		id: "bank-details-lines",
		text: "Bank details:\nSort code: 01-04-35\nAccount: 32644353",
		categories: ["bank_account"],
	},
	{
		id: "us-routing-account",
		text: "routing 021000021 account 123456789",
		categories: ["bank_account"],
	},
	{ id: "swift-code", text: "SWIFT code: BARCGB22", categories: ["bank_account"] },
	{ id: "bic-eleven", text: "BIC NWBKGB2LXXX for the transfer", categories: ["bank_account"] },
	// PRD-D25: a placeholder carries bank words, and is never read as one, so the number after it stays
	// its own (here, a phone).
	{
		id: "bank-details-then-phone",
		text: "sort code 01-04-35 32644353, or ring +44 7700 900123",
		categories: ["bank_account", "phone"],
	},
	{
		id: "iban-then-phone",
		text: "GB82WEST12345698765432, or ring 07700 900123",
		categories: ["iban", "phone"],
	},
	// Phones.
	{ id: "phone-uk", text: "Call +44 (0)7700 900-123 today", categories: ["phone"] },
	{ id: "phone-arabic-indic", text: "رقمي ٠٧٧٠٠ ٩٠٠١٢٣", categories: ["phone"] },
	{ id: "phone-underscores", text: "07700_900_123", categories: ["phone"] },
	{ id: "phone-after-date", text: "2026-10-29 07700 900123", categories: ["phone"] },
	{ id: "phone-us", text: "(415) 555-0132", categories: ["phone"] },
	{
		id: "several-at-once",
		text: "wa.me/447700900123 or tomasz@example.com or 07700 900123",
		categories: ["email", "contact_link", "phone"],
	},
];
// #endregion

// #region Every listed host, as a link
const hostCase = (host: string, category: PiiCategory): PiiFixture => ({
	id: `host-${host.replaceAll(".", "-")}`,
	text: `here: ${host}/hannah`,
	categories: [category],
});

const HOSTS: readonly PiiFixture[] = [
	...PAYMENT_HOST_NAMES.map((name) => hostCase(`${name}.com`, "payment_link")),
	...PAYMENT_HOST_DOMAINS.map((domain) => hostCase(domain, "payment_link")),
	...CONTACT_HOST_NAMES.map((name) => hostCase(`${name}.com`, "contact_link")),
	...CONTACT_HOST_DOMAINS.map((domain) => hostCase(domain, "contact_link")),
];
// #endregion

// #region Negative cases
const NEGATIVE: readonly PiiFixture[] = [
	{ id: "iso-date", text: "Delivered 2026-10-29", categories: [] },
	{ id: "iso-date-time", text: "Delivered 2026-10-29 14:30", categories: [] },
	{ id: "dmy-date", text: "The invoice is dated 29/10/2026", categories: [] },
	{ id: "small-figures", text: "Stage 2 of 3, due in 14 days", categories: [] },
	{ id: "bare-paypal", text: "I prefer paypal to bank transfers", categories: [] },
	{ id: "bare-zelle", text: "Zelle is not something we use", categories: [] },
	{ id: "budget-range", text: "Budget 15000-20000, depending on scope", categories: [] },
	{ id: "amount-decimal", text: "Total 1250000.00 across the stages", categories: [] },
	{ id: "amount-commas", text: "Price is 1,250,000 in total", categories: [] },
	{ id: "long-reference", text: "Order ref 1234567890123456789012", categories: [] },
	{ id: "non-luhn-16", text: "Reference 4111111111111112", categories: [] },
	{ id: "eight-digits", text: "Short code 07700 900", categories: [] },
	{ id: "ip-address", text: "Server 192.168.100.200 is up", categories: [] },
	{ id: "version", text: "Version 2.10.3 shipped", categories: [] },
	{ id: "time-range", text: "Meet at 10:30-11:30 tomorrow", categories: [] },
	{ id: "spaced-at-domain", text: "the staging build is at staging.example.com", categories: [] },
	{ id: "look-at-domain", text: "Look at example.com for the brief", categories: [] },
	{ id: "mention", text: "@noor can you check the brief", categories: [] },
	{ id: "mention-on", text: "Ping @maris on the brief", categories: [] },
	{ id: "platform-word", text: "Our Instagram campaign brief is ready", categories: [] },
	{ id: "dollar-amount", text: "A $5 tip and $20 bonus", categories: [] },
	{ id: "cyrillic-sentence", text: "Привет, как дела? Сдача 2026-10-29", categories: [] },
	{ id: "arabic-sentence", text: "مرحبا، التسليم يوم الخميس", categories: [] },
	{ id: "ordinary-link", text: "The brief is at https://example.com/brief", categories: [] },
	// Decision #622 flag (a): public copy is refused through this categoriser, so these stay clean.
	{ id: "year-range", text: "Worked there 2019 - 2024", categories: [] },
	{ id: "dotted-date", text: "Signed on 12.05.2024", categories: [] },
	{ id: "spaced-million", text: "A budget of 1 000 000", categories: [] },
	{ id: "medical-domain", text: "See medical.com and local.com", categories: [] },
	// Decision #683: a service or bank word alone, a platform heading, a full date after a bank word.
	{ id: "bare-wise", text: "Wise decision, let's keep it in escrow", categories: [] },
	{ id: "bare-monzo", text: "I built Monzo's onboarding flow", categories: [] },
	{ id: "bank-transfer-question", text: "Can I pay by bank transfer?", categories: [] },
	{ id: "platform-heading", text: "Instagram: reels and stories", categories: [] },
	{ id: "platform-is-word", text: "Our TikTok is growing fast", categories: [] },
	{ id: "platform-is-adjective", text: "my instagram is great.", categories: [] },
	{ id: "platform-short-code", text: "Twitter: Q3 plan", categories: [] },
	{ id: "account-number-field", text: "The account number field needs validation", categories: [] },
	{ id: "account-for", text: "Account for 12 hours of revisions", categories: [] },
	{ id: "swift-language", text: "Swift: Concurrency in the iOS app", categories: [] },
	{ id: "bank-details-date", text: "I updated my bank details on 01-12-2026", categories: [] },
	{ id: "bank-holiday-date", text: "The bank holiday on 25-12-2026 moves it", categories: [] },
	{ id: "two-digit-year-date", text: "Deliver by 01-04-35", categories: [] },
];
// #endregion

/** The whole corpus, ids unique. */
export const PII_FIXTURES: readonly PiiFixture[] = [...POSITIVE, ...HOSTS, ...NEGATIVE];
