/**
 * @projective/types/ops/copyright — the Zod SSOT for copyright notices, the takedown hold and the
 * counter-notice (MARKETPLACE SC8; Decision #496, #533 (D)).
 *
 * A rights-holder files a notice about one listing on sale without an account (#496 (A)); it lands in
 * `ops.reports` as a `notice` row of reason `intellectual_property` through
 * `ops.file_copyright_notice` (00001665), never `ops.file_report`. An operator takes the listing down
 * (`ops.take_down_listing`): the listing is paused and held, and its seller cannot publish it until an
 * operator lifts the hold (`ops.lift_listing_takedown`, or dismissing the claim). Someone who manages
 * the listing answers with one counter-notice (`ops.file_counter_notice`).
 *
 * ⚖️ The notice regime is counsel's (#496 (C)): the fields a valid notice needs, the counter-notice and
 * its waiting period, the repeat-infringer rule and its threshold, the designated agent and the public
 * copy. The blocks below are an engineering draft of the usual elements, checked again in SQL key for
 * key; counsel's words replace them before `copyright_notices_enabled` is switched on.
 */

import { z } from "zod";

// #region Limits
/** Notices one address may file per rolling 24 hours (`ops.file_copyright_notice`, PR429). */
export const COPYRIGHT_NOTICE_DAILY_CAP = 5;

/** The platform param that opens the public notice form (00005001); off until counsel (#496 ⚖️). */
export const COPYRIGHT_NOTICES_PARAM = "copyright_notices_enabled";

/** Bounds the doors re-check, character for character. */
export const COPYRIGHT_LIMITS = {
	name: 200,
	email: 254,
	address: 500,
	organisation: 200,
	work: 2000,
	url: 2000,
	infringement: 4000,
	explanation: 4000,
	signature: 200,
	reason: 2000,
} as const;
// #endregion

// #region Fields
const line = (max: number, message: string) =>
	z.string().trim().min(1, message).max(max, `At most ${max} characters.`);
const optionalLine = (max: number) =>
	z.string().trim().max(max, `At most ${max} characters.`).nullable().default(null);
/** A statement the sender must make: only `true` is accepted (the SQL door checks the same). */
const statement = (message: string) => z.literal(true, { error: message });
// #endregion

// #region The notice
/** Whether the sender owns the work or acts for the person who does. */
export const COPYRIGHT_ROLES = ["owner", "agent"] as const;
export const CopyrightRole = z.enum(COPYRIGHT_ROLES);
export type CopyrightRole = z.infer<typeof CopyrightRole>;

/**
 * `ops.reports.notice` — a copyright notice's block, as immutable as the snapshot (#496 (A)). Strict,
 * so nothing rides along. The address is stored lower-cased (the door's rate limit is keyed on it).
 */
export const CopyrightNoticeSchema = z.object({
	complainant: z.object({
		name: line(COPYRIGHT_LIMITS.name, "Give the name of the rights-holder or their agent."),
		email: z.string().trim().toLowerCase().max(COPYRIGHT_LIMITS.email).email(
			"Give an address we can reach you at.",
		),
		role: CopyrightRole,
		organisation: optionalLine(COPYRIGHT_LIMITS.organisation),
		address: line(COPYRIGHT_LIMITS.address, "Give a postal address."),
	}).strict(),
	work: z.object({
		description: line(COPYRIGHT_LIMITS.work, "Describe the work you own."),
		url: z.string().trim().url("Give a full web address, or leave it empty.").max(
			COPYRIGHT_LIMITS.url,
		)
			.nullable().default(null),
	}).strict(),
	infringement: z.object({
		description: line(COPYRIGHT_LIMITS.infringement, "Say how the listing uses it."),
	}).strict(),
	statements: z.object({
		/** The sender believes in good faith that the use is not authorised. */
		goodFaith: statement("Confirm you believe the use isn't authorised."),
		/** The notice is accurate. */
		accurate: statement("Confirm the notice is accurate."),
		/** The sender owns the work or may act for its owner. */
		authorised: statement("Confirm you own the work or may act for its owner."),
	}).strict(),
	/** The sender's full name, typed as their signature. */
	signature: line(COPYRIGHT_LIMITS.signature, "Sign with your full name."),
}).strict();
export type CopyrightNotice = z.infer<typeof CopyrightNoticeSchema>;

/**
 * What the public form sends (`POST /api/legal/notice`): the listing's public address (a `/view/…`
 * link or its `svc-` / `prd-` slug), the notice, and the Turnstile token.
 */
export const CopyrightNoticeInputSchema = z.object({
	listing: z.string().trim().min(1, "Paste the listing's address.").max(COPYRIGHT_LIMITS.url),
	notice: CopyrightNoticeSchema,
	captchaToken: z.string().max(4096).optional(),
}).strict();
export type CopyrightNoticeInput = z.infer<typeof CopyrightNoticeInputSchema>;

/**
 * The listing slug a pasted address names: `/view/svc-…` or `/view/prd-…` (with or without the origin,
 * a query or a trailing slash), or the bare slug. Null for anything else, so the form refuses it before
 * any read.
 */
export function listingSlugOf(raw: string): string | null {
	const text = raw.trim();
	let path = text;
	try {
		path = new URL(text).pathname;
	} catch {
		path = text.split(/[?#]/)[0];
	}
	const last = path.replace(/\/+$/, "").split("/").pop() ?? "";
	return /^(svc|prd)-[a-z0-9-]{1,80}$/.test(last) ? last : null;
}
// #endregion

// #region The counter-notice
/** `ops.reports.counter_notice` — the seller's answer to a takedown, once, while the claim is pending. */
export const CounterNoticeSchema = z.object({
	name: line(COPYRIGHT_LIMITS.name, "Give your full name."),
	address: line(COPYRIGHT_LIMITS.address, "Give a postal address the claimant can reach you at."),
	explanation: line(COPYRIGHT_LIMITS.explanation, "Say why the listing was taken down by mistake."),
	statements: z.object({
		/** The seller believes in good faith the listing was taken down by mistake or misidentification. */
		mistake: statement("Confirm you believe it was taken down by mistake."),
		/** The seller accepts that the claimant may pursue the claim against them. */
		consent: statement("Confirm the claimant may take the matter up with you."),
	}).strict(),
	signature: line(COPYRIGHT_LIMITS.signature, "Sign with your full name."),
}).strict();
export type CounterNotice = z.infer<typeof CounterNoticeSchema>;

/** What the console sends (`POST /api/catalogue/counter-notice`): the listing's slug and the block. */
export const CounterNoticeInputSchema = z.object({
	id: z.string().min(1).max(120),
	counter: CounterNoticeSchema,
}).strict();
export type CounterNoticeInput = z.infer<typeof CounterNoticeInputSchema>;

/** What `ops.file_counter_notice` answers. */
export const CounterNoticeFiledSchema = z.object({
	reportId: z.string().uuid(),
	counterNoticedAt: z.string(),
});
export type CounterNoticeFiled = z.infer<typeof CounterNoticeFiledSchema>;
// #endregion

// #region The hold
/** A held listing as its managers see it (`ops.get_listing_takedown`); never the claim itself. */
export const ListingTakedownSchema = z.object({
	takenDownAt: z.string(),
	/** The operator's reason, as the seller is told it. */
	reason: z.string(),
	/** When the seller's counter-notice was sent; null until one is. */
	counterNoticedAt: z.string().nullable(),
	/** Whether the claim has been decided (a counter-notice can no longer be sent). */
	claimDecided: z.boolean(),
});
export type ListingTakedown = z.infer<typeof ListingTakedownSchema>;

/** The desk's Take down form (`POST /api/admin/reports/[reportId]/takedown`). */
export const TakedownInputSchema = z.object({
	reason: line(COPYRIGHT_LIMITS.reason, "Say why the listing is coming down."),
}).strict();
export type TakedownInput = z.infer<typeof TakedownInputSchema>;

/** The desk's Lift form (`POST /api/admin/reports/[reportId]/lift`): the held listing and why. */
export const LiftTakedownInputSchema = z.object({
	listingId: z.string().uuid(),
	notes: line(COPYRIGHT_LIMITS.reason, "Say why the hold is lifted."),
}).strict();
export type LiftTakedownInput = z.infer<typeof LiftTakedownInputSchema>;

/** The complainant of a notice, answered to the operator's service so it can mail them. */
export const NoticeComplainantSchema = z.object({ name: z.string(), email: z.string() });
export type NoticeComplainant = z.infer<typeof NoticeComplainantSchema>;

/** What the take-down and lift doors answer. */
export const TakedownResultSchema = z.object({
	listingId: z.string().uuid(),
	reportId: z.string().uuid().nullable(),
	status: z.enum(["draft", "published", "paused", "archived"]),
	complainant: NoticeComplainantSchema.nullable(),
});
export type TakedownResult = z.infer<typeof TakedownResultSchema>;
// #endregion

// #region Dev preview
/**
 * The Dev Context Switcher's notice-form preview cookie (the `noticeForm` axis): `open` renders
 * `/legal/notice`'s form while `copyright_notices_enabled` is off. It grants nothing: a notice sent from
 * it still meets the door, which refuses it (55000) until the switch is on.
 */
export const NOTICE_FORM_OVERRIDE_COOKIE = "pj.dev.notice";

/** The preview a cookie value asks for, or null for none. */
export function parseNoticeFormOverride(raw: string | undefined): "open" | null {
	return raw === "open" ? "open" : null;
}
// #endregion

// #region The desk
/** A report's hold, as the desk lists it. */
export const ReportTakedownSchema = z.object({
	listingId: z.string().uuid(),
	takenDownAt: z.string(),
	reason: z.string(),
	status: z.enum(["draft", "published", "paused", "archived"]),
});
export type ReportTakedown = z.infer<typeof ReportTakedownSchema>;

/**
 * The repeat counts on a copyright claim about a listing (#496 (b), ruled both): actioned claims
 * against the person who created the listing, and against the workspace that owns it (null for a
 * person's own listing). Shown to the operator only; nothing acts on them until counsel sets the rule.
 */
export const ReportStrikesSchema = z.object({
	person: z.number().int().nonnegative(),
	workspace: z.object({
		teamId: z.string().uuid(),
		handle: z.string().nullable(),
		name: z.string().nullable(),
		count: z.number().int().nonnegative(),
	}).nullable(),
});
export type ReportStrikes = z.infer<typeof ReportStrikesSchema>;
// #endregion
