/**
 * @projective/types/ops/report-desk — the Zod SSOT for the reviewer desk, `/admin/reports` (T&S R3;
 * Decisions #148, #340 ruling T4, #533, #625, #629).
 *
 * The desk reads `ops.list_reports_for_review` and `ops.read_report_subject` and resolves through
 * `ops.resolve_report` (00001665): an operator moves a `pending` report to `dismissed` or `actioned`,
 * with notes, and an actioned one writes the author's Standing penalty (R4's writer, R5's trigger).
 * The camelCase shapes here are what those doors return, key for key.
 */

import { z } from "zod";
import {
	ReportDetector,
	ReportReason,
	ReportSource,
	ReportStatus,
	ReportSubjectType,
} from "./reports.ts";
import { ReportStrikesSchema, ReportTakedownSchema } from "./copyright.ts";
import {
	ModerationPenaltyDefaultsSchema,
	ModerationPenaltyMaxSchema,
	PenaltySourceType,
	PenaltyStatus,
	PenaltyType,
} from "../security/penalties.ts";

const id = z.string().uuid();

// #region Queue
/** The desk's tabs: one report status each, the queue first. */
export const REPORT_DESK_TABS = [
	"pending",
	"actioned",
	"dismissed",
] as const satisfies readonly ReportStatus[];
export type ReportDeskTab = (typeof REPORT_DESK_TABS)[number];

/** Who wrote what was reported, as the operator reads them. Null once their account was erased. */
export const ReportDeskPersonSchema = z.object({
	userId: id,
	handle: z.string().nullable(),
	displayName: z.string().nullable(),
});
export type ReportDeskPerson = z.infer<typeof ReportDeskPersonSchema>;

/** One day's Tier 1 refusals for the author (`ops.refusal_counts`, T&S P1d): counts, never text. */
export const ReportDeskRefusalSchema = z.object({
	day: z.string(),
	surface: z.string(),
	category: z.string(),
	refusals: z.number().int().nonnegative(),
});
export type ReportDeskRefusal = z.infer<typeof ReportDeskRefusalSchema>;

/** One of the author's penalties, newest first (`security.penalties`). */
export const ReportDeskPenaltySchema = z.object({
	penaltyType: PenaltyType,
	sourceType: PenaltySourceType,
	severity: z.coerce.number(),
	status: PenaltyStatus,
	issuedAt: z.string(),
	expiresAt: z.string().nullable(),
});
export type ReportDeskPenalty = z.infer<typeof ReportDeskPenaltySchema>;

/** One report on the desk. `snapshot` is the frozen evidence (a person's: the row; a detector's: ids, categories, scores). */
export const ReportDeskItemSchema = z.object({
	id,
	source: ReportSource,
	detector: ReportDetector.nullable(),
	reason: ReportReason,
	subjectType: ReportSubjectType,
	subjectId: id,
	status: ReportStatus,
	createdAt: z.string(),
	resolvedAt: z.string().nullable(),
	resolutionNotes: z.string().nullable(),
	snapshot: z.record(z.string(), z.unknown()),
	/** A copyright notice's block (`CopyrightNoticeSchema`), read loosely so one odd row never blanks the queue. */
	notice: z.record(z.string(), z.unknown()).nullable(),
	/** The seller's counter-notice on a copyright claim (`CounterNoticeSchema`, MARKETPLACE SC8), read loosely. */
	counterNotice: z.record(z.string(), z.unknown()).nullable().default(null),
	counterNoticedAt: z.string().nullable().default(null),
	/** The takedown hold this claim took on a listing, while it stands. */
	takedown: ReportTakedownSchema.nullable().default(null),
	/** The repeat counts on a copyright claim about a listing or service (#496 (b)); null otherwise. */
	strikes: ReportStrikesSchema.nullable().default(null),
	author: ReportDeskPersonSchema.nullable(),
	/** The reporter of a person's report, for the operator only; never shown to the author. */
	reporter: ReportDeskPersonSchema.nullable(),
	refusals: z.array(ReportDeskRefusalSchema),
	penalties: z.array(ReportDeskPenaltySchema),
	/** The author's active trust_score sum now (`security.fn_standing_penalty`). */
	standingPenalty: z.coerce.number(),
});
export type ReportDeskItem = z.infer<typeof ReportDeskItemSchema>;

/** Each status's count over the whole sink. */
export const ReportDeskCountsSchema = z.object({
	pending: z.number().int().nonnegative(),
	actioned: z.number().int().nonnegative(),
	dismissed: z.number().int().nonnegative(),
	/** Pending child_safety reports, which head the queue (#533). */
	childSafety: z.number().int().nonnegative(),
});
export type ReportDeskCounts = z.infer<typeof ReportDeskCountsSchema>;

/** What `ops.list_reports_for_review` answers: one status's reports (at most 200), the counts and the size dials. */
export const ReportDeskQueueSchema = z.object({
	status: ReportStatus,
	counts: ReportDeskCountsSchema,
	items: z.array(ReportDeskItemSchema),
	defaults: ModerationPenaltyDefaultsSchema,
	max: ModerationPenaltyMaxSchema,
});
export type ReportDeskQueue = z.infer<typeof ReportDeskQueueSchema>;

/** The queue's query: a status, and optionally one source and one detector. */
export const ReportDeskQuerySchema = z.object({
	status: ReportStatus.default("pending"),
	source: ReportSource.optional(),
	detector: ReportDetector.optional(),
});
export type ReportDeskQuery = z.infer<typeof ReportDeskQuerySchema>;
// #endregion

// #region The referenced rows
/** What `ops.read_report_subject` answers: the subject's stored row now, and any rows a finding names by id. */
export const ReportSubjectReadSchema = z.object({
	subject: z.record(z.string(), z.unknown()).nullable(),
	referenced: z.array(z.record(z.string(), z.unknown())),
});
export type ReportSubjectRead = z.infer<typeof ReportSubjectReadSchema>;
// #endregion

// #region Resolve
/** The notes' bounds (`ops.resolve_report` refuses outside them, 22023). */
export const REPORT_NOTES_MAX = 2000;

/** A reviewer's resolution. Severity and days apply to `actioned` only; empty takes the reason's default. */
export const ReportResolveInputSchema = z.object({
	outcome: z.enum(["dismissed", "actioned"]),
	notes: z.string().trim().min(1, "Say what you found.").max(REPORT_NOTES_MAX),
	severity: z.number().positive().nullable().optional(),
	days: z.number().int().positive().nullable().optional(),
});
export type ReportResolveInput = z.infer<typeof ReportResolveInputSchema>;

/** What a resolution answers. */
export const ReportResolvedSchema = z.object({
	id,
	status: z.enum(["dismissed", "actioned"]),
	penaltyId: id.nullable(),
	/** The listing a dismissed copyright claim's hold was lifted from (MARKETPLACE SC8); null otherwise. */
	liftedListingId: id.nullable().default(null),
});
export type ReportResolved = z.infer<typeof ReportResolvedSchema>;
// #endregion

// #region Dev preview
/** The Dev Context Switcher's reviewer-desk preview cookie (`reportsDesk` axis, R3). */
export const REPORT_DESK_OVERRIDE_COOKIE = "pj.dev.reports";

/** What the preview renders instead of the live read: sample reports, or an empty desk. `auto` is no cookie. */
export const ReportDeskOverride = z.enum(["samples", "empty"]);
export type ReportDeskOverride = z.infer<typeof ReportDeskOverride>;

/** The override a cookie value names, or null for none (`auto`, absent, or anything else). */
export function parseReportDeskOverride(
	value: string | undefined | null,
): ReportDeskOverride | null {
	const parsed = ReportDeskOverride.safeParse(value);
	return parsed.success ? parsed.data : null;
}
// #endregion
