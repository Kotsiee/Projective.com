import { z } from "zod";
import { parseIsoDate } from "../scheduling/civil.ts";
import { ServiceBookingFormat } from "./common.ts";
import { IntakeAnswersSchema } from "./intake.ts";

/**
 * services.booking — the **write payloads** for the four booking flows, and the outcome shape all of
 * them resolve to.
 *
 * Every flow lands in the same place: a line in the buyer's basket, or a route to `/checkout`. That
 * is deliberate and it is the reason these live together. The alternative — each format owning its
 * own path to payment — is how a product comes to have four checkouts that price, tax and refund
 * slightly differently.
 *
 * **Nothing here computes money.** A payload names WHAT is being bought (which slots, which stages,
 * how many sessions); the fat service resolves the price from the listing and the SSOT's own
 * `checkoutTotals`, and the client renders what comes back. A client-supplied total is a
 * price-tampering hole, and `CheckoutBackendService.create` already re-verifies one for exactly that
 * reason.
 */

// #region Session booking
/**
 * The most seats one booking may take: the cohort's own bound (`ck_cohorts_max_seats`, and
 * `projects.reserve_seat`'s 1–500). The dialog's real cap is the cohort's remaining seats.
 */
export const SESSION_SEATS_MAX = 500;

/**
 * Book one or more slots against a session listing.
 *
 * `slotIds` is an array even for a single session, because a set-session block MAY schedule several
 * up front and a cohort seat is one occurrence of a recurring series — one shape covers all three,
 * and the count is validated against the listing server-side rather than by shape.
 *
 * **A set-session block needs session 1; the rest are the buyer's choice (Decision #411).** The
 * earliest chosen slot is session 1, and the buyer may also schedule any number of the later sittings
 * now, up to the listing's `sessionCount`. Every sitting they leave unscheduled is booked later: it is
 * pencilled in weekly after the last chosen one and agreed with the provider after payment. The
 * server enforces the cap and refuses overlapping times; the schema does not, because the cap is a
 * property of the listing.
 */
export const SessionBookingInputSchema = z.object({
	/** The listing being booked. */
	subjectId: z.string().min(1).max(160),
	format: ServiceBookingFormat,
	/** The chosen slots, by grid id. Ascending is not required — the server sorts. */
	slotIds: z.array(z.string().min(1).max(80)).min(1).max(52),
	/** The IANA zone the buyer chose in, recorded on the booking so the trail stays legible. */
	timezone: z.string().max(60).optional(),
	/** Anything the buyer wants the provider to know before the session. */
	note: z.string().max(2000).optional(),
	/**
	 * Seats for a cohort. Defaults to 1. Capped low deliberately: a group session is priced per seat
	 * and a bulk enrolment is a different conversation (and a different escrow), so the ceiling is a
	 * guard rather than a limit anyone should hit.
	 */
	seats: z.number().int().min(1).max(SESSION_SEATS_MAX).default(1),
	/**
	 * The chain a buyer picked on a rolling group session (`CohortOffer.chains`, SC11). Omitted, the seat
	 * lands on the offer's own cohort, the earliest chain with a seat to sell.
	 */
	cohortId: z.string().uuid().optional(),
	/**
	 * The buyer's answers to the listing's own intake fields (`ServiceView.intake`), keyed by field
	 * id. Validated server-side against the listing through the same `intakeRefusal` the modal ran,
	 * and carried on the basket line so the provider reads them wherever the booking is opened.
	 */
	answers: IntakeAnswersSchema.default({}),
});
export type SessionBookingInput = z.infer<typeof SessionBookingInputSchema>;
// #endregion

// #region Scoped engagements (One-Off · Single Task)
/**
 * How much of a staged engagement is being funded now.
 *
 * `first_stage` is the platform's actual escrow model for staged work — funds are held per stage, so
 * a buyer commits to stage 1 and the rest follows as the work does. `whole_project` is offered
 * because a buyer who already trusts the provider should not have to return five times, and because
 * some engagements are only sensible as a whole.
 */
export const StageFundingScope = z.enum(["first_stage", "whole_project"]);
export type StageFundingScope = z.infer<typeof StageFundingScope>;

/**
 * The buyer's optional target date for a scoped engagement, `YYYY-MM-DD` (Decision #457): the soft
 * deadline written on its final milestone. No deadline bonus rides on it until the bonus is held with
 * the escrow. Not in the past is checked where "today" is known — the configure service and checkout.
 */
export const ScopedTargetDateSchema = z.string().refine(
	(s) => parseIsoDate(s) !== null,
	"Expected a date as YYYY-MM-DD.",
);

/** One attachment staged with a brief. Staged by NAME until the upload path lands. */
export const BriefAttachmentSchema = z.object({
	name: z.string().min(1).max(260),
	sizeBytes: z.number().int().min(0),
	mimeType: z.string().max(160).optional(),
	/** The `files.items` id, once the asset pipeline is wired. `null` while staged by name only. */
	assetId: z.string().max(80).nullable(),
});
export type BriefAttachment = z.infer<typeof BriefAttachmentSchema>;

/**
 * Configure a One-Off or a Single Task and stage it for checkout.
 *
 * The two share a payload because they differ only in which fields they populate: a Single Task has
 * no stages to scope, so it sends `requirements` and nothing else. Two schemas would mean two
 * validators, two routes and two places for the requirements field to gain a different maximum.
 */
export const ServiceBriefInputSchema = z.object({
	subjectId: z.string().min(1).max(160),
	format: ServiceBookingFormat,
	/** What the buyer needs. Required — this IS the specification the engagement is delivered against. */
	requirements: z.string().min(1).max(8000),
	/**
	 * Which stages to fund now. Ignored for a Single Task, which has one deliverable and no stages.
	 * Defaults to `first_stage`, the smaller commitment: a default that funds everything is a default
	 * that charges more than the buyer chose to.
	 */
	fundingScope: StageFundingScope.default("first_stage"),
	/**
	 * Explicit stage ids when the buyer scoped a subset. Empty means "whatever `fundingScope` implies",
	 * so the common path sends nothing and the server resolves it from the listing.
	 */
	stageIds: z.array(z.string().min(1).max(120)).max(24).default([]),
	attachments: z.array(BriefAttachmentSchema).max(10).default([]),
	/**
	 * The buyer's answers to the listing's own intake fields, keyed by field id — the STRUCTURED half
	 * of the brief. `requirements` stays the prose the engagement is delivered against (the modal
	 * folds the answers into it as `Label: value` lines, so a provider reading only the text still
	 * sees every answer); this carries them as data so the server can hold them to the seller's own
	 * rule and a later surface can render them as fields rather than re-parsing prose.
	 */
	answers: IntakeAnswersSchema.default({}),
	/** The optional soft deadline for the final milestone ({@link ScopedTargetDateSchema}). */
	targetDate: ScopedTargetDateSchema.nullable().default(null),
	/**
	 * Whether the buyer adds a deadline bonus (Decision #468 (B), FBP DB13b): each funded milestone then
	 * holds 10% of its price beside it, paid to the seller when the approved work was sent by its due
	 * date, else returned to the buyer. Only with a {@link targetDate}; ignored without one.
	 */
	deadlineBonus: z.boolean().default(false),
});
export type ServiceBriefInput = z.infer<typeof ServiceBriefInputSchema>;

/**
 * What a One-Off or Task basket line carries (`finance.basket_items.metadata`, Decision #457): the
 * scope checkout re-prices and the engagement is created from. It never carries a price — checkout
 * prices the line from the listing's own milestones (`marketplace.fn_scoped_service_price`, plus
 * `fn_scoped_service_bonus` when {@link deadlineBonus} is on beside a target date). Loose, so a field another flow adds to the same line (a quote's offer id) survives a read.
 */
export const ScopedLineMetaSchema = z.object({
	serviceId: z.string().min(1).max(160),
	sourceType: z.string().max(40).optional(),
	bookingFormat: ServiceBookingFormat,
	/** `whole_project` prepays every milestone; otherwise milestone 1 is held and the rest follow. */
	fundingScope: StageFundingScope.default("first_stage"),
	/** The listing's own stage ids the dialog showed as funded — for display, never for pricing. */
	stageIds: z.array(z.string().min(1).max(120)).max(24).default([]),
	requirements: z.string().min(1).max(8000),
	answers: IntakeAnswersSchema.default({}),
	attachments: z.array(BriefAttachmentSchema.omit({ mimeType: true })).max(10).default([]),
	targetDate: ScopedTargetDateSchema.nullable().default(null),
	/** The buyer added a deadline bonus (FBP DB13b); meaningful only beside a {@link targetDate}. */
	deadlineBonus: z.boolean().default(false),
}).loose();
export type ScopedLineMeta = z.infer<typeof ScopedLineMetaSchema>;
// #endregion

// #region Outcome
/**
 * Where a completed booking flow leaves the buyer.
 *
 * One shape for all four flows so the island has one handler. `route` is where to go, `basketItemId`
 * is what was added (so a surface can update its own "in basket" mirror without a refetch), and
 * `summary` is the server's own sentence — the copy has one home, and a refusal explains itself in
 * the same field a success does.
 */
export const BookingOutcomeSchema = z.object({
	/** The listing that was booked. */
	subjectId: z.string().min(1).max(160),
	format: ServiceBookingFormat,
	/** The basket line created, or `null` for a flow that creates no line (a discovery call). */
	basketItemId: z.string().max(80).nullable(),
	/** Where to send the buyer. `/checkout`, `/checkout/payment`, or a project board. */
	route: z.string().min(1).max(400),
	/** The confirmation sentence. */
	summary: z.string().max(240),
	/**
	 * How many sessions were scheduled versus committed to — the set-session disclosure. `null` for
	 * every non-session format.
	 */
	scheduled: z.object({
		booked: z.number().int().min(0),
		total: z.number().int().min(1),
		/** The first scheduled instant, epoch ms, or `null` when nothing was scheduled yet. */
		firstStartsAt: z.number().int().nullable(),
	}).nullable(),
});
export type BookingOutcome = z.infer<typeof BookingOutcomeSchema>;
// #endregion
