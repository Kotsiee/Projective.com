import {
	COPYRIGHT_NOTICES_PARAM,
	type CopyrightNoticeInput,
	CopyrightNoticeInputSchema,
	type CounterNotice,
	type CounterNoticeFiled,
	CounterNoticeFiledSchema,
	type FiledReport,
	type LiftTakedownInput,
	listingSlugOf,
	type NoticeComplainant,
	type TakedownInput,
	type TakedownResult,
	TakedownResultSchema,
} from "@projective/types/ops";
import { fail, type FieldErrors, ok, type ServiceResult } from "../ServiceResult.ts";
import {
	getAnonClient,
	getServiceClient,
	getUserClient,
	mocksForcedResult,
} from "../../core/supabase.ts";
import { type RateLimitRule, SlidingWindowLimiter } from "../../core/rate-limit.ts";
import { deliverMail, inviteTransport, type MailMessage } from "../mail/transport.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { invalidateCatalog } from "../explore/live-catalog.ts";
import type { DbAnswer } from "./ReportsBackendService.ts";

/**
 * CopyrightBackendService — the FAT side of copyright notices, the takedown hold and the
 * counter-notice (MARKETPLACE SC8; Decision #496).
 *
 * - **A notice** ({@link CopyrightBackendService.fileNotice}) needs no account (#496 (A)). The public
 *   form's route passes its bot check and client key; this service rate-limits the client, runs the
 *   check, resolves the pasted address to a listing on sale (the anonymous catalogue: a notice can
 *   only name what the public sees), and files it through `ops.file_copyright_notice` as the service
 *   role. That door holds the address's own limits and refuses everything while
 *   `copyright_notices_enabled` is off (⚖️ counsel; never switched on by a build).
 * - **The takedown and the lift** ({@link CopyrightBackendService.takeDown}, `.lift`) run under the
 *   OPERATOR's JWT (the doors refuse anyone but `security.is_admin()`); the door tells the seller, and
 *   this service mails the complainant of a notice, who has no account to be notified in.
 * - **The counter-notice** ({@link CopyrightBackendService.fileCounterNotice}) runs under the SELLER's
 *   JWT (`catalogue.fn_manages_listing` inside the door); the complainant's address is then read as the
 *   service role and never answered to the seller.
 *
 * Mail leaves through the transport for people without an account (`inviteTransport`). It never logs
 * an address or a notice's words.
 */

type Result<T> = ServiceResult<T>;

// #region Copy
/** What a notice answers while the form is shut (the switch is off, ⚖️). */
export const NOTICES_CLOSED = "Copyright notices can't be filed here yet.";
/** What a filed notice answers. */
export const NOTICE_FILED =
	"Your notice was received. A Projective reviewer will look at it and write to you at the address you gave.";
const UNREACHABLE = "Your notice couldn't be sent just now. Try again in a moment.";
// #endregion

// #region Dependencies
/** One RPC, as the service role (notices) or under a person's JWT (the desk, the console). */
export type CopyrightRpc = (
	fn: string,
	args: Record<string, unknown>,
	accessToken?: string,
) => Promise<DbAnswer<unknown>>;

/** The live edges, swapped out by the unit tests. */
export interface CopyrightDeps {
	rpc: CopyrightRpc;
	/** The listing a public `svc-` / `prd-` slug names, read anonymously: only a listing on sale. */
	listingOnSale(slug: string): Promise<DbAnswer<{ id: string; title: string }>>;
	/** A notice's complainant, read as the service role (never under the seller's JWT). */
	complainantOf(reportId: string): Promise<NoticeComplainant | null>;
	/** Whether the public form is open (`copyright_notices_enabled`). */
	noticesOpen(): Promise<boolean>;
	mail(message: MailMessage, what: string): Promise<unknown>;
	limiter: SlidingWindowLimiter;
	/** Drop the cached public catalogue after a hold is set or lifted (`invalidateCatalog`). */
	invalidate(): void;
}

/** Five notices per client per hour: the database adds five per address per day (`PR429`). */
const NOTICE_RULE: RateLimitRule = { max: 5, windowMs: 60 * 60 * 1000 };
const noticeLimiter = new SlidingWindowLimiter(NOTICE_RULE);

const LIVE: CopyrightDeps = {
	async rpc(fn, args, accessToken) {
		const db = accessToken ? getUserClient(accessToken) : getServiceClient();
		const { data, error } = await db.schema("ops").rpc(fn, args);
		return { data, error };
	},
	async listingOnSale(slug) {
		const db = getAnonClient();
		const subject = slug.startsWith("svc-")
			? await db.schema("marketplace").from("service_blueprints").select("id").eq("slug", slug)
				.maybeSingle()
			: await db.schema("catalogue").from("products").select("id").eq("slug", slug).maybeSingle();
		const subjectId = (subject.data as { id: string } | null)?.id;
		if (subject.error || !subjectId) return { data: null, error: subject.error };
		const { data, error } = await db.schema("catalogue").from("listings").select("id, title")
			.eq(slug.startsWith("svc-") ? "service_blueprint_id" : "product_id", subjectId)
			.eq("status", "published").limit(1).maybeSingle();
		return { data: data as { id: string; title: string } | null, error };
	},
	async complainantOf(reportId) {
		const { data, error } = await getServiceClient().schema("ops").from("reports")
			.select("source, notice").eq("id", reportId).maybeSingle();
		const row = data as { source: string; notice: Record<string, Record<string, unknown>> } | null;
		if (error || row?.source !== "notice") return null;
		const name = row.notice?.complainant?.name;
		const email = row.notice?.complainant?.email;
		return typeof name === "string" && typeof email === "string" ? { name, email } : null;
	},
	async noticesOpen() {
		const { data, error } = await getServiceClient().schema("security").from("platform_params")
			.select("value").eq("key", COPYRIGHT_NOTICES_PARAM).maybeSingle();
		return !error && (data as { value?: unknown } | null)?.value === true;
	},
	mail(message, what) {
		return deliverMail(message, what, `[mail:dev] ${what} → ${message.to}\n${message.text}`, {
			transport: inviteTransport(),
		});
	},
	limiter: noticeLimiter,
	invalidate: invalidateCatalog,
};
// #endregion

// #region Helpers
function fieldErrors(issues: readonly { path: PropertyKey[]; message: string }[]): FieldErrors {
	const errors: FieldErrors = {};
	for (const issue of issues) errors[issue.path.map(String).join(".") || "input"] ??= issue.message;
	return errors;
}

/** A door's `field: sentence` message, split; anything else whole. */
function fieldMessage(message: string | undefined): { field: string | null; text: string } {
	const m = /^(\w+): (.+)$/.exec(message ?? "");
	if (!m) return { field: null, text: message ?? "That couldn't be done." };
	const text = m[2].charAt(0).toUpperCase() + m[2].slice(1);
	return { field: m[1], text: /[.!?]$/.test(text) ? text : `${text}.` };
}

/** The notice door's refusals as a status. */
function noticeRefusal(error: { code?: string; message?: string }): Result<never> {
	const { field, text } = fieldMessage(error.message);
	switch (error.code) {
		case "55000":
			return fail(404, { message: NOTICES_CLOSED });
		case "P0002":
			return fail(404, {
				message: "We couldn't find a listing on sale at that address.",
				errors: { listing: "We couldn't find a listing on sale at that address." },
			});
		case "23505":
			return fail(409, {
				message: "You've already sent a notice about this listing. A reviewer is looking at it.",
			});
		case "PR429":
			return fail(429, { message: "You've sent several notices today. Try again tomorrow." });
		case "22023":
			return fail(422, { message: text, errors: field ? { [field]: text } : undefined });
		default:
			console.error("[copyright] notice door failed", error.code);
			return fail(503, { message: UNREACHABLE });
	}
}

/** The operator and seller doors' refusals as a status. */
function doorRefusal(error: { code?: string; message?: string }): Result<never> {
	const { field, text } = fieldMessage(error.message);
	switch (error.code) {
		case "42501":
			return fail(403, { message: field ? text : (error.message ?? "You can't do that.") });
		case "P0002":
			return fail(404, { message: text });
		case "55000":
			return fail(409, { message: text });
		case "23505":
			return fail(409, { message: "This claim has already been answered." });
		case "22023":
		case "23514":
			return fail(422, { message: text, errors: field ? { [field]: text } : undefined });
		default:
			console.error("[copyright] door failed", error.code);
			return fail(503, { message: "That couldn't be done just now. Try again in a moment." });
	}
}
// #endregion

// #region Mail to the complainant
/** The plain-text mail a complainant receives when the listing they named is taken down. */
export function takedownMail(to: NoticeComplainant): MailMessage {
	return {
		to: to.email,
		subject: "We've taken down the listing you reported",
		text: [
			`Hello ${to.name},`,
			"",
			"A Projective reviewer has taken down the listing named in your copyright notice. It is off sale while the claim is reviewed.",
			"The seller may send a counter-notice. If they do, we'll forward it to you at this address.",
			"",
			"Projective",
		].join("\n"),
	};
}

/** The plain-text mail a complainant receives when a hold on the listing they named is lifted. */
export function liftMail(to: NoticeComplainant): MailMessage {
	return {
		to: to.email,
		subject: "A listing you reported is no longer held",
		text: [
			`Hello ${to.name},`,
			"",
			"A Projective reviewer has lifted the hold on the listing named in your copyright notice. Its seller may put it back on sale.",
			"",
			"Projective",
		].join("\n"),
	};
}

/** The plain-text mail that forwards a seller's counter-notice to the complainant. */
export function counterNoticeMail(to: NoticeComplainant, counter: CounterNotice): MailMessage {
	return {
		to: to.email,
		subject: "The seller has answered your copyright notice",
		text: [
			`Hello ${to.name},`,
			"",
			"The seller of the listing you reported has sent a counter-notice. They say the listing was taken down by mistake, and they accept that you may take the matter up with them.",
			"",
			`Name: ${counter.name}`,
			`Address: ${counter.address}`,
			`Their explanation: ${counter.explanation}`,
			`Signed: ${counter.signature}`,
			"",
			"The listing stays off sale while a Projective reviewer considers the claim.",
			"",
			"Projective",
		].join("\n"),
	};
}
// #endregion

export class CopyrightBackendService {
	/** Whether the public notice form is open (`copyright_notices_enabled`, ⚖️ off until counsel). */
	static async noticesOpen(deps: CopyrightDeps = LIVE): Promise<boolean> {
		try {
			return await deps.noticesOpen();
		} catch {
			return false;
		}
	}

	/**
	 * File a rights-holder's notice (`POST /api/legal/notice`). `client` keys the per-client limit;
	 * `captcha` is the route's bot check. 201 on success; 404 while the form is shut or when no listing
	 * on sale has that address.
	 */
	static async fileNotice(
		input: unknown,
		ctx: { client: string; captcha: (token: string | undefined) => Promise<Result<never> | null> },
		deps: CopyrightDeps = LIVE,
	): Promise<Result<FiledReport>> {
		const parsed = CopyrightNoticeInputSchema.safeParse(input);
		if (!parsed.success) {
			return fail(422, {
				message: "Check the highlighted fields.",
				errors: fieldErrors(parsed.error.issues),
			});
		}
		const body: CopyrightNoticeInput = parsed.data;
		const slug = listingSlugOf(body.listing);
		if (!slug) {
			const message = "Paste the address of a listing page: projective…/view/svc-… or /view/prd-….";
			return fail(422, { message, errors: { listing: message } });
		}
		const decision = deps.limiter.take(ctx.client);
		if (!decision.allowed) {
			return fail(429, { message: "Too many notices from here. Try again in a little while." });
		}
		const refused = await ctx.captcha(body.captchaToken);
		if (refused) return refused;

		try {
			const listing = await deps.listingOnSale(slug);
			if (listing.error) {
				console.error("[copyright] listing read failed", listing.error.code);
				return fail(503, { message: UNREACHABLE });
			}
			if (!listing.data) return noticeRefusal({ code: "P0002" });
			const door = await deps.rpc("file_copyright_notice", {
				p_listing: listing.data.id,
				p_notice: body.notice,
			});
			if (door.error || !door.data) return noticeRefusal(door.error ?? {});
			const row = door.data as { id: string; status: FiledReport["status"]; created_at: string };
			return ok({ id: row.id, status: row.status, createdAt: row.created_at }, {
				status: 201,
				message: NOTICE_FILED,
			});
		} catch (error) {
			return mocksForcedResult(error) ?? noticeRefusal({});
		}
	}

	/** An operator takes down the listing a pending copyright claim names; the complainant is mailed. */
	static async takeDown(
		actor: ReadActor,
		reportId: string,
		input: TakedownInput,
		deps: CopyrightDeps = LIVE,
	): Promise<Result<TakedownResult>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to continue." });
		try {
			const res = await deps.rpc(
				"take_down_listing",
				{ p_report: reportId, p_reason: input.reason },
				actor.accessToken,
			);
			if (res.error) return doorRefusal(res.error);
			const parsed = TakedownResultSchema.safeParse(res.data);
			if (!parsed.success) return doorRefusal({});
			// The listing left the public catalogue: discovery and /view drop it now, not after a TTL.
			deps.invalidate();
			if (parsed.data.complainant) {
				await deps.mail(takedownMail(parsed.data.complainant), "takedown notice");
			}
			return ok(parsed.data, {
				message: parsed.data.complainant
					? "Listing taken down. Its seller has been told, and the complainant has been emailed."
					: "Listing taken down. Its seller has been told.",
			});
		} catch (error) {
			return mocksForcedResult(error) ?? doorRefusal({});
		}
	}

	/** An operator lifts a listing's hold, with notes; the seller is told, the complainant mailed. */
	static async lift(
		actor: ReadActor,
		input: LiftTakedownInput,
		deps: CopyrightDeps = LIVE,
	): Promise<Result<TakedownResult>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to continue." });
		try {
			const res = await deps.rpc(
				"lift_listing_takedown",
				{ p_listing: input.listingId, p_notes: input.notes },
				actor.accessToken,
			);
			if (res.error) return doorRefusal(res.error);
			const parsed = TakedownResultSchema.safeParse(res.data);
			if (!parsed.success) return doorRefusal({});
			deps.invalidate();
			if (parsed.data.complainant) {
				await deps.mail(liftMail(parsed.data.complainant), "takedown lift");
			}
			return ok(parsed.data, { message: "Hold lifted. The seller can publish the listing again." });
		} catch (error) {
			return mocksForcedResult(error) ?? doorRefusal({});
		}
	}

	/**
	 * Someone who manages a held listing answers its claim (the console's Counter-notice). `listingId`
	 * is the listing's row id, resolved by the catalogue from its slug under the seller's own JWT.
	 */
	static async fileCounterNotice(
		actor: ReadActor & { accessToken: string },
		listingId: string,
		counter: CounterNotice,
		deps: CopyrightDeps = LIVE,
	): Promise<Result<CounterNoticeFiled>> {
		const res = await deps.rpc(
			"file_counter_notice",
			{ p_listing: listingId, p_counter: counter },
			actor.accessToken,
		);
		if (res.error) return doorRefusal(res.error);
		const parsed = CounterNoticeFiledSchema.safeParse(res.data);
		if (!parsed.success) return doorRefusal({});
		const complainant = await deps.complainantOf(parsed.data.reportId);
		if (complainant) await deps.mail(counterNoticeMail(complainant, counter), "counter-notice");
		return ok(parsed.data, {
			message: complainant
				? "Counter-notice sent. We've forwarded it to the claimant, and a reviewer will consider it."
				: "Counter-notice sent. A reviewer will consider it.",
		});
	}
}
