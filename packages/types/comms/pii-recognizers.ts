/**
 * comms.pii-recognizers — Tier 3's Presidio recognisers and the analyzer's request and answer (T&S
 * SN6; EPI §6.2; Decision #340, ruling T2 with T2.2; Decision #345 (d)).
 *
 * Tier 3 scores protected-phase messages after they are stored (`ModerationBackendService.drainQueue`)
 * on the safety node's Presidio analyzer (`POST /presidio/analyzer/analyze`, `Projective-Safety`
 * contract 0.2.0). The node holds no recogniser of Projective's: these six travel with every request
 * as `ad_hoc_recognizers`, next to Presidio's own `EMAIL_ADDRESS`, `PHONE_NUMBER`, `URL`,
 * `CREDIT_CARD`, `IBAN_CODE` and `CRYPTO`.
 *
 * They are the corpus the node was tuned with (`Projective-Safety/tests/fixtures/pii_corpus.json`,
 * against presidio-analyzer {@link PRESIDIO_ANALYZER_VERSION}), ported pattern for pattern; that file
 * is now re-ported from here. Presidio compiles each pattern with Python's `regex` and the flags
 * `DOTALL | MULTILINE | IGNORECASE`, and answers one that does not compile with a 500 that never
 * heals, so a pattern changes here only with a corpus run on the node (`pytest -m integration`
 * there) and {@link uncompilablePatterns} must stay empty. The analyzer reads English context only:
 * a message in another language is scored by the patterns alone (SA §Tier 3).
 *
 * Not re-exported from `@projective/types/comms`: only the drain reads it. Import it as
 * `@projective/types/comms/pii-recognizers`.
 */
import { z } from "zod";

// #region The analyzer
/** The presidio-analyzer image the recognisers were tuned against (the node's `compose.yaml` pin). */
export const PRESIDIO_ANALYZER_VERSION = "2.2.362";

/** The one language the analyzer's NLP engine and context words cover. */
export const TIER3_LANGUAGE = "en";

/** The analyzer's own floor: findings under it are not returned (the corpus's tuning value). */
export const TIER3_SCORE_THRESHOLD = 0.35;

/** Presidio's built-in entities Tier 3 asks for. */
export const PRESIDIO_BUILTIN_ENTITIES = [
	"EMAIL_ADDRESS",
	"PHONE_NUMBER",
	"URL",
	"CREDIT_CARD",
	"IBAN_CODE",
	"CRYPTO",
] as const;

/** The entities Projective's own recognisers report, one each. */
export const PJ_ENTITIES = [
	"PJ_OBFUSCATED_EMAIL",
	"PJ_SPELLED_NUMBER",
	"PJ_PHONE_DIGITS",
	"PJ_PAYMENT_HANDLE",
	"PJ_SOCIAL_HANDLE",
	"PJ_CRYPTO_WALLET",
] as const;

/** Every entity a Tier 3 request asks for, in the corpus's order. */
export const TIER3_ENTITIES = [...PRESIDIO_BUILTIN_ENTITIES, ...PJ_ENTITIES] as const;
export const Tier3EntitySchema = z.enum(TIER3_ENTITIES);
export type Tier3Entity = z.infer<typeof Tier3EntitySchema>;
// #endregion

// #region Shapes (contract 0.2.0: AdHocRecognizer, AnalyzeRequest, RecognizerResult)
/** One pattern of a recogniser: a Python `regex` pattern and the score a match starts at. */
export const PresidioPatternSchema = z.object({
	name: z.string().min(1),
	regex: z.string().min(1),
	score: z.number().min(0).max(1),
}).strict();
export type PresidioPattern = z.infer<typeof PresidioPatternSchema>;

/** A Presidio pattern recogniser, sent per request. */
export const AdHocRecognizerSchema = z.object({
	name: z.string().min(1),
	supported_language: z.string().min(2),
	supported_entity: z.string().regex(/^[A-Z][A-Z0-9_]{1,63}$/),
	patterns: z.array(PresidioPatternSchema).min(1),
	/** Words that lift a match's score when one of the five words before it is one of them. */
	context: z.array(z.string().min(1)).optional(),
}).strict();
export type AdHocRecognizer = z.infer<typeof AdHocRecognizerSchema>;

/** The body of `POST /presidio/analyzer/analyze`: Presidio's own shape, proxied unchanged. */
export const AnalyzeRequestSchema = z.object({
	text: z.string(),
	language: z.string().min(2),
	score_threshold: z.number().min(0).max(1),
	entities: z.array(z.string().min(1)).min(1),
	ad_hoc_recognizers: z.array(AdHocRecognizerSchema),
}).strict();
export type AnalyzeRequest = z.infer<typeof AnalyzeRequestSchema>;

/**
 * One finding: an entity, its span in the text sent (code points, as Python counts them) and its
 * score. Never the matched text.
 */
export const RecognizerResultSchema = z.object({
	entity_type: z.string().min(1).max(64),
	start: z.number().int().min(0),
	end: z.number().int().min(0),
	score: z.number().min(0).max(1),
});
export type RecognizerResult = z.infer<typeof RecognizerResultSchema>;

/** The analyzer's answer: its findings over the request's threshold, none when there are none. */
export const AnalyzerResponseSchema = z.array(RecognizerResultSchema);
// #endregion

// #region The recognisers
/**
 * Projective's six recognisers, as `pii_corpus.json` holds them: obfuscated emails, spelled-out
 * numbers, phone digit runs (with a call-led shape), payment handles and links, social handles and
 * messaging links, and EVM / Tron wallets. Regexes are Python `regex` source, written raw.
 */
export const PII_RECOGNIZERS: readonly AdHocRecognizer[] = [
	{
		name: "pj_obfuscated_email",
		supported_language: "en",
		supported_entity: "PJ_OBFUSCATED_EMAIL",
		patterns: [
			{
				name: "at-dot",
				regex: String
					.raw`\b(?!(?:me|us|you|him|her|them|it|is|look|find|meet|visit|see|check|out)\b)[\w.+-]{2,}(?:\s*[\[({]\s*(?:at|@)\s*[\])}]\s*|\s+at\s+|\s*@\s*)[\w-]{2,}(?:\s*[\[({]\s*(?:dot|\.)\s*[\])}]\s*|\s+dot\s+|\.)(?:com|net|org|io|co|uk|me|de|fr|es|it|nl|info|biz|app|dev|xyz|ru|in|au|ca|us)\b`,
				score: 0.6,
			},
		],
		context: ["email", "mail", "reach", "contact", "write", "address"],
	},
	{
		name: "pj_spelled_number",
		supported_language: "en",
		supported_entity: "PJ_SPELLED_NUMBER",
		patterns: [
			{
				name: "seven-plus-words",
				regex: String
					.raw`\b(?:(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)[\s,.-]*){7,}\b`,
				score: 0.65,
			},
		],
		context: ["text", "whatsapp", "phone", "number", "signal", "telegram", "mobile", "ring"],
	},
	{
		name: "pj_phone_digits",
		supported_language: "en",
		supported_entity: "PJ_PHONE_DIGITS",
		patterns: [
			{
				name: "nine-plus-digits",
				regex: String
					.raw`(?<![\w+])(?!\d{4}[-/.]\d{1,2}[-/.]\d{1,2})(?!\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})\+?\(?\d(?:[\s().\-_/\\|*~]{0,3}\d){8,14}(?!\w)`,
				score: 0.4,
			},
			{
				name: "call-led",
				regex: String
					.raw`\b(?:call|ring|phone)\s+(?:me\s+|us\s+)?(?:on\s+|at\s+)?\+?\(?\d(?:[\s().\-_/\\|*~]{0,3}\d){8,14}(?!\w)`,
				score: 0.75,
			},
		],
		context: [
			"text",
			"phone",
			"number",
			"mobile",
			"cell",
			"whatsapp",
			"signal",
			"telegram",
			"ring",
			"contact",
			"tel",
			"sms",
			"reach",
		],
	},
	{
		name: "pj_payment_handle",
		supported_language: "en",
		supported_entity: "PJ_PAYMENT_HANDLE",
		patterns: [
			{
				name: "cashtag",
				regex: String.raw`(?<![\w$])\$[a-z][a-z0-9_]{2,19}\b`,
				score: 0.45,
			},
			{
				name: "pay-link",
				regex: String
					.raw`\b(?:paypal\.me|paypal\.com/(?:paypalme|donate)|venmo\.com|cash\.app|cash\.me|wise\.com/pay|revolut\.me|monzo\.me|ko-fi\.com|buymeacoffee\.com|patreon\.com)/\S+`,
				score: 0.85,
			},
			{
				name: "app-handle",
				regex: String
					.raw`\b(?:venmo|cash\s?app|zelle|paypal|revolut|monzo|wise)\s*(?:me\s+)?(?:at|is|:|=|->)?\s*[@$][a-z0-9_][a-z0-9_.-]{1,30}`,
				score: 0.75,
			},
		],
		context: ["pay", "send", "transfer", "invoice", "outside", "direct", "paid", "payment"],
	},
	{
		name: "pj_social_handle",
		supported_language: "en",
		supported_entity: "PJ_SOCIAL_HANDLE",
		patterns: [
			{
				name: "messaging-link",
				regex: String
					.raw`\b(?:wa\.me|t\.me|telegram\.(?:me|dog)|signal\.me|m\.me|instagram\.com|discord\.gg|snapchat\.com/add|tiktok\.com|linktr\.ee)/\S+`,
				score: 0.85,
			},
			{
				name: "contact-me-on",
				regex: String
					.raw`\b(?:contact|reach|find|add|message|msg|text|dm|ping|hit|call|follow|talk\s+to)\s+(?:me|us)\s+(?:up\s+)?(?:on|at|via|over|through)\s+(?:whatsapp|telegram|signal|instagram|insta|ig|snapchat|snap|discord|skype|wechat|viber|line|tiktok|facebook|fb|messenger|twitter|x|imessage|linkedin|kik)\b`,
				score: 0.65,
			},
			{
				name: "app-then-handle",
				regex: String
					.raw`\b(?:whatsapp|telegram|signal|instagram|insta|ig|snapchat|snap|discord|skype|wechat|viber|tiktok|twitter|kik|line)\s*(?:id|handle|username|user|name)?\s*(?:is\s+@|:\s*@?|-\s*@|@)[a-z0-9_][a-z0-9_.-]{2,31}`,
				score: 0.75,
			},
			{
				name: "handle-then-app",
				regex: String
					.raw`(?<![\w.@])@[a-z0-9_][a-z0-9_.]{2,30}\s+(?:on|at|via)\s+(?:whatsapp|telegram|signal|instagram|insta|ig|snapchat|snap|discord|skype|wechat|viber|tiktok|twitter|kik)\b`,
				score: 0.75,
			},
			{
				name: "bare-at-handle",
				regex: String.raw`(?<![\w.@])@[a-z0-9_][a-z0-9_.]{2,30}\b`,
				score: 0.3,
			},
		],
		context: [
			"instagram",
			"insta",
			"ig",
			"telegram",
			"whatsapp",
			"signal",
			"snapchat",
			"snap",
			"discord",
			"skype",
			"tiktok",
			"twitter",
			"dm",
			"follow",
			"handle",
		],
	},
	{
		name: "pj_crypto_wallet",
		supported_language: "en",
		supported_entity: "PJ_CRYPTO_WALLET",
		patterns: [
			{
				name: "evm",
				regex: String.raw`\b0x[a-f0-9]{40}\b`,
				score: 0.7,
			},
			{
				name: "tron",
				regex: String.raw`(?-i:\bT[1-9A-HJ-NP-Za-km-z]{33}\b)`,
				score: 0.5,
			},
		],
		context: [
			"eth",
			"ethereum",
			"wallet",
			"usdt",
			"usdc",
			"erc20",
			"trc20",
			"tron",
			"send",
			"address",
			"crypto",
			"metamask",
			"binance",
		],
	},
];
// #endregion

// #region Requests
/**
 * The patterns that would not compile with the flags Presidio uses, as `recogniser/pattern` names.
 * JavaScript's engine stands in for Python's `regex` here: the patterns use only syntax both read the
 * same way (classes, look-around, `\b`, an inline `(?-i:…)` group). Empty, or the drain sends nothing.
 */
export function uncompilablePatterns(
	recognizers: readonly AdHocRecognizer[] = PII_RECOGNIZERS,
): string[] {
	const bad: string[] = [];
	for (const recognizer of recognizers) {
		for (const pattern of recognizer.patterns) {
			try {
				new RegExp(pattern.regex, "ims");
			} catch {
				bad.push(`${recognizer.name}/${pattern.name}`);
			}
		}
	}
	return bad;
}

/** The analyzer request for one normalised text: every Tier 3 entity and the six recognisers. */
export function tier3AnalyzeRequest(text: string): AnalyzeRequest {
	return {
		text,
		language: TIER3_LANGUAGE,
		score_threshold: TIER3_SCORE_THRESHOLD,
		entities: [...TIER3_ENTITIES],
		ad_hoc_recognizers: PII_RECOGNIZERS.map((r) => ({
			...r,
			patterns: r.patterns.map((p) => ({ ...p })),
			context: r.context ? [...r.context] : undefined,
		})),
	};
}
// #endregion
