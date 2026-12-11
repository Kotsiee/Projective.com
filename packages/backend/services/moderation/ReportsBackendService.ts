import {
	type AutomatedFindingInput,
	AutomatedFindingInputSchema,
	type FiledReport,
	type FileReportInput,
	FileReportInputSchema,
	REPORT_SUBJECT_ROWS,
	type ReportDeskQuery,
	type ReportDeskQueue,
	ReportDeskQueueSchema,
	type ReportResolved,
	ReportResolvedSchema,
	type ReportResolveInput,
	type ReportSnapshot,
	type ReportSubjectRead,
	ReportSubjectReadSchema,
	type ReportSubjectType,
} from "@projective/types/ops";
import { evidenceLocation } from "@projective/types/files";
import { fail, type FieldErrors, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient, getUserClient, mocksForcedResult } from "../../core/supabase.ts";
import { copyObject } from "../../core/storage-signed.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";

// #region Subjects
/**
 * Where each subject type lives and whose it is. The columns read are the keys of its
 * {@link REPORT_SUBJECT_ROWS} schema, so the read and the snapshot's type cannot drift apart.
 */
const SUBJECT_TABLES: Readonly<
	Record<ReportSubjectType, { schema: string; table: string; key: string; author: string | null }>
> = {
	project_message: {
		schema: "comms",
		table: "project_messages",
		key: "id",
		author: "sender_user_id",
	},
	dm_message: { schema: "comms", table: "dm_messages", key: "id", author: "sender_user_id" },
	stage_submission: {
		schema: "projects",
		table: "stage_submissions",
		key: "id",
		author: "submitted_by",
	},
	file: { schema: "files", table: "items", key: "id", author: "owner_user_id" },
	conversation: { schema: "comms", table: "dm_threads", key: "id", author: "created_by_user_id" },
	// A ticket keeps no author: a person's report names no one, and the reviewer reads its history.
	ticket: { schema: "projects", table: "tickets", key: "id", author: null },
	submission_feedback: {
		schema: "projects",
		table: "stage_submissions",
		key: "id",
		author: "reviewed_by",
	},
	revision_request: {
		schema: "projects",
		table: "stage_revision_requests",
		key: "id",
		author: "requested_by",
	},
	scheduling_event: { schema: "scheduling", table: "events", key: "id", author: "created_by" },
	profile: { schema: "org", table: "users_public", key: "user_id", author: "user_id" },
	listing: { schema: "catalogue", table: "listings", key: "id", author: "owner_user_id" },
	service: {
		schema: "marketplace",
		table: "service_blueprints",
		key: "id",
		author: "freelancer_profile_id",
	},
	project: { schema: "projects", table: "projects", key: "id", author: "owner_user_id" },
	review: { schema: "reviews", table: "entity_reviews", key: "id", author: "reviewer_user_id" },
	workload_report: {
		schema: "projects",
		table: "ticket_workload_reports",
		key: "id",
		author: "reporter_user_id",
	},
};
// #endregion

// #region Dependencies
/** A PostgREST-shaped answer: the doors and the read all reply this way. */
export interface DbAnswer<T> {
	data: T | null;
	error: { code?: string; message?: string } | null;
}

/** The live edges, swapped out by the unit tests. */
export interface ReportsDeps {
	/** Read one subject row under the reporter's own JWT: `data: null` when RLS hides it. */
	readSubject(
		accessToken: string,
		subjectType: ReportSubjectType,
		subjectId: string,
	): Promise<DbAnswer<Record<string, unknown>>>;
	/** Call a filing door as the service role. */
	callDoor(
		fn: "file_report" | "file_automated_finding",
		args: Record<string, unknown>,
	): Promise<DbAnswer<{ id: string; status: string; created_at: string }>>;
	/** Freeze a reported file's bytes at `evidence/{reportId}/{fileId}`. */
	copyEvidence(bucket: string, path: string, reportId: string, fileId: string): Promise<boolean>;
	/**
	 * Read what a `/view` page's item slug names, under the viewer's own JWT: a service's blueprint, a
	 * product's published listing, or a project, with its author. `data: null` when RLS hides it or
	 * the slug names nothing reportable.
	 */
	readViewItem(accessToken: string, slug: string): Promise<DbAnswer<ViewItemRow>>;
	now(): Date;
}

/** A `/view` item's report subject and its author, as `readViewItem` finds them. */
export interface ViewItemRow {
	subjectType: "service" | "listing" | "project";
	subjectId: string;
	authorId: string;
}

/** What a page hands its Report entry point: the subject alone, never a person's id. */
export interface ReportTarget {
	subjectType: ReportSubjectType;
	subjectId: string;
}

const LIVE: ReportsDeps = {
	async readSubject(accessToken, subjectType, subjectId) {
		const t = SUBJECT_TABLES[subjectType];
		const columns = Object.keys(REPORT_SUBJECT_ROWS[subjectType].shape).join(", ");
		const { data, error } = await getUserClient(accessToken).schema(t.schema).from(t.table)
			.select(columns).eq(t.key, subjectId).maybeSingle();
		return { data: data as Record<string, unknown> | null, error };
	},
	async callDoor(fn, args) {
		const { data, error } = await getServiceClient().schema("ops").rpc(fn, args);
		return { data, error };
	},
	copyEvidence(bucket, path, reportId, fileId) {
		const to = evidenceLocation(reportId, fileId);
		return copyObject(bucket, path, to.bucket, to.path);
	},
	async readViewItem(accessToken, slug) {
		const db = getUserClient(accessToken);
		if (slug.startsWith("svc-")) {
			const { data, error } = await db.schema("marketplace").from("service_blueprints")
				.select("id, freelancer_profile_id").eq("slug", slug).maybeSingle();
			const row = data as { id: string; freelancer_profile_id: string } | null;
			return {
				data: row
					? { subjectType: "service", subjectId: row.id, authorId: row.freelancer_profile_id }
					: null,
				error,
			};
		}
		if (slug.startsWith("prd-")) {
			const product = await db.schema("catalogue").from("products").select("id").eq("slug", slug)
				.maybeSingle();
			const productId = (product.data as { id: string } | null)?.id;
			if (product.error || !productId) return { data: null, error: product.error };
			const { data, error } = await db.schema("catalogue").from("listings")
				.select("id, owner_user_id").eq("product_id", productId).eq("status", "published").limit(1)
				.maybeSingle();
			const row = data as { id: string; owner_user_id: string } | null;
			return {
				data: row
					? { subjectType: "listing", subjectId: row.id, authorId: row.owner_user_id }
					: null,
				error,
			};
		}
		if (slug.startsWith("prj-")) {
			const { data, error } = await db.schema("projects").from("projects")
				.select("id, owner_user_id").eq("slug", slug).maybeSingle();
			const row = data as { id: string; owner_user_id: string } | null;
			return {
				data: row
					? { subjectType: "project", subjectId: row.id, authorId: row.owner_user_id }
					: null,
				error,
			};
		}
		return { data: null, error: null };
	},
	now: () => new Date(),
};
// #endregion

// #region Helpers
function fieldErrors(issues: readonly { path: PropertyKey[]; message: string }[]): FieldErrors {
	const errors: FieldErrors = {};
	for (const issue of issues) errors[String(issue.path[0] ?? "input")] ??= issue.message;
	return errors;
}

/** A door's refusal as a status: the codes `00001665` raises. */
function doorRefusal(error: { code?: string; message?: string }): ServiceResult<never> {
	switch (error.code) {
		case "23505":
			return fail(409, { message: "You've already reported this. A reviewer will look at it." });
		case "PR429":
			return fail(429, { message: "You've sent a lot of reports today. Try again tomorrow." });
		case "22023":
		case "23514":
			return fail(422, { message: error.message ?? "The report could not be filed." });
		default:
			console.error("[reports] door failed", error.code);
			return fail(503, { message: "Reports can't be filed right now. Try again in a moment." });
	}
}

function filed(data: { id: string; status: string; created_at: string }): FiledReport {
	return { id: data.id, status: data.status as FiledReport["status"], createdAt: data.created_at };
}
// #endregion

/**
 * ReportsBackendService — the FAT filing side of `ops.reports`, the one review sink (T&S R1;
 * Decisions #148, #340 ruling T4, #533).
 *
 * **A person's report** ({@link ReportsBackendService.fileReport}). The subject is read with the
 * REPORTER's own client, so RLS decides: a subject they cannot read answers 404 and nothing is filed
 * (a report is never a way to read something, SA §Content moderation). The snapshot is built from
 * that stored row, never from client text, then `ops.file_report` files it as the service role. A
 * reported file's bytes are copied to `evidence/{report_id}/{file_id}`, so deleting the original
 * changes nothing a reviewer sees.
 *
 * **A detector's finding** ({@link ReportsBackendService.fileAutomatedFinding}): ids, categories and
 * scores only, through `ops.file_automated_finding`. No finding penalises anyone until a reviewer
 * actions it (R3).
 *
 * Nothing here logs or returns a subject's text. Thin routes (R2's `/api/reports`) call it.
 */
export class ReportsBackendService {
	/** File one person's report. 201 on success; 404 when the reporter cannot read the subject. */
	static async fileReport(
		actor: ReadActor,
		input: unknown,
		deps: ReportsDeps = LIVE,
	): Promise<ServiceResult<FiledReport>> {
		const parsed = FileReportInputSchema.safeParse(input);
		if (!parsed.success) {
			return fail(422, { message: "Check the report.", errors: fieldErrors(parsed.error.issues) });
		}
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to report something." });
		const { subjectType, subjectId, reason }: FileReportInput = parsed.data;

		try {
			const read = await deps.readSubject(actor.accessToken, subjectType, subjectId);
			if (read.error) {
				console.error("[reports] subject read failed", subjectType, read.error.code);
				return fail(503, { message: "Reports can't be filed right now. Try again in a moment." });
			}
			if (!read.data) return fail(404, { message: "We couldn't find that." });

			const row = REPORT_SUBJECT_ROWS[subjectType].safeParse(read.data);
			if (!row.success) {
				console.error("[reports] subject row did not match its snapshot schema", subjectType);
				return fail(503, { message: "Reports can't be filed right now. Try again in a moment." });
			}
			const snapshot = {
				subjectType,
				capturedAt: deps.now().toISOString(),
				row: row.data,
			} as ReportSnapshot;
			const authorColumn = SUBJECT_TABLES[subjectType].author;
			const author = authorColumn ? read.data[authorColumn] : null;

			const door = await deps.callDoor("file_report", {
				p_reporter: actor.userId,
				p_subject_type: subjectType,
				p_subject_id: subjectId,
				p_reason: reason,
				p_reported_user: typeof author === "string" ? author : null,
				p_snapshot: snapshot,
			});
			if (door.error || !door.data) return doorRefusal(door.error ?? {});

			if (snapshot.subjectType === "file") {
				const f = snapshot.row;
				// A link or connector row has no bytes of ours to copy.
				if (!f.link_url && f.bucket_id && f.storage_path) {
					const copied = await deps.copyEvidence(f.bucket_id, f.storage_path, door.data.id, f.id);
					if (!copied) console.error("[reports] evidence copy failed", door.data.id);
				}
			}
			return ok(filed(door.data), { status: 201 });
		} catch (error) {
			return mocksForcedResult(error) ?? doorRefusal({});
		}
	}

	/**
	 * The Report entry point a `/view` page's item offers its viewer (T&S R2, Decision #635): the item's
	 * stored row, read by its slug under the viewer's own JWT (a service, a product's listing, a
	 * project), when a signed-in viewer can read it and did not make it; null for a guest, an article,
	 * a row they cannot read and their own. The author's id is compared here and never returned, so the
	 * page carries no person's id. A failed read offers no Report rather than failing the page.
	 */
	static async viewTarget(
		slug: string,
		actor: ReadActor,
		deps: ReportsDeps = LIVE,
	): Promise<ServiceResult<ReportTarget | null>> {
		if (!canReadLive(actor)) return ok(null);
		try {
			const read = await deps.readViewItem(actor.accessToken, slug);
			if (read.error) {
				console.error("[reports] view item read failed", read.error.code);
				return ok(null);
			}
			if (!read.data || read.data.authorId === actor.userId) return ok(null);
			return ok({ subjectType: read.data.subjectType, subjectId: read.data.subjectId });
		} catch (error) {
			return mocksForcedResult(error) ?? ok(null);
		}
	}

	/** File one detector finding (SN3, SN4, SN6). 201 on success. */
	static async fileAutomatedFinding(
		input: unknown,
		deps: ReportsDeps = LIVE,
	): Promise<ServiceResult<FiledReport>> {
		const parsed = AutomatedFindingInputSchema.safeParse(input);
		if (!parsed.success) {
			return fail(422, { message: "Check the finding.", errors: fieldErrors(parsed.error.issues) });
		}
		const f: AutomatedFindingInput = parsed.data;
		try {
			const door = await deps.callDoor("file_automated_finding", {
				p_detector: f.detector,
				p_subject_type: f.subjectType,
				p_subject_id: f.subjectId,
				p_reported_user: f.reportedUserId,
				p_reason: f.reason,
				p_evidence: f.evidence,
			});
			if (door.error || !door.data) return doorRefusal(door.error ?? {});
			return ok(filed(door.data), { status: 201 });
		} catch (error) {
			return mocksForcedResult(error) ?? doorRefusal({});
		}
	}
}

// #region The reviewer's desk (T&S R3)
/** The reviewer doors' live edge: an `ops` RPC under the operator's own JWT, swapped out by the tests. */
export interface ReviewDeps {
	rpc(accessToken: string, fn: string, args: Record<string, unknown>): Promise<DbAnswer<unknown>>;
}

const LIVE_REVIEW: ReviewDeps = {
	async rpc(accessToken, fn, args) {
		const { data, error } = await getUserClient(accessToken).schema("ops").rpc(fn, args);
		return { data, error };
	},
};

/** A reviewer door's refusal as a status. A `field: sentence` message names the field it is about. */
function reviewRefusal(error: { code?: string; message?: string }): ServiceResult<never> {
	const message = error.message ?? "That couldn't be done just now.";
	switch (error.code) {
		case "42501":
			return fail(403, { message: "Only a platform operator can do that." });
		case "P0002":
			return fail(404, { message: "That report doesn't exist." });
		case "55000":
			return fail(409, { message: "Someone has already resolved this report." });
		case "22023": {
			const m = /^(\w+): (.+)$/.exec(message);
			return fail(422, m ? { message: m[2], errors: { [m[1]]: m[2] } } : { message });
		}
		default:
			console.error("[reports] review door failed", error.code);
			return fail(503, {
				message: "The review desk can't be reached right now. Try again in a moment.",
			});
	}
}

/**
 * ReviewBackendService — the FAT reviewing side of `ops.reports` (T&S R3; Decisions #148, #340 T4,
 * #533, #632), behind `/admin/reports`. Every call runs under the OPERATOR's own JWT: the doors refuse
 * anyone but `security.is_admin()` (403 here, a 404 on the page), so nothing here decides who may
 * review. The queue's evidence and the opened rows are returned to the desk and never logged.
 */
export class ReviewBackendService {
	/** One status's reports (pending: child_safety first), the counts and the penalty dials. */
	static async queue(
		actor: ReadActor,
		query: ReportDeskQuery,
		deps: ReviewDeps = LIVE_REVIEW,
	): Promise<ServiceResult<ReportDeskQueue>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to continue." });
		try {
			const res = await deps.rpc(actor.accessToken, "list_reports_for_review", {
				p_status: query.status,
				p_source: query.source ?? null,
				p_detector: query.detector ?? null,
			});
			if (res.error) return reviewRefusal(res.error);
			const parsed = ReportDeskQueueSchema.safeParse(res.data);
			if (!parsed.success) {
				console.error("[reports] the queue did not match its schema");
				return fail(503, {
					message: "The review desk can't be reached right now. Try again in a moment.",
				});
			}
			return ok(parsed.data);
		} catch (error) {
			return mocksForcedResult(error) ?? reviewRefusal({});
		}
	}

	/** The rows a report names, read now (audited in the database). */
	static async subject(
		actor: ReadActor,
		reportId: string,
		deps: ReviewDeps = LIVE_REVIEW,
	): Promise<ServiceResult<ReportSubjectRead>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to continue." });
		try {
			const res = await deps.rpc(actor.accessToken, "read_report_subject", { p_report: reportId });
			if (res.error) return reviewRefusal(res.error);
			const parsed = ReportSubjectReadSchema.safeParse(res.data);
			if (!parsed.success) return reviewRefusal({});
			return ok(parsed.data);
		} catch (error) {
			return mocksForcedResult(error) ?? reviewRefusal({});
		}
	}

	/** Resolve a pending report: dismissed, or actioned with the author's penalty and notice. Final. */
	static async resolve(
		actor: ReadActor,
		reportId: string,
		input: ReportResolveInput,
		deps: ReviewDeps = LIVE_REVIEW,
	): Promise<ServiceResult<ReportResolved>> {
		if (!canReadLive(actor)) return fail(401, { message: "Sign in to continue." });
		try {
			const actioned = input.outcome === "actioned";
			const res = await deps.rpc(actor.accessToken, "resolve_report", {
				p_report: reportId,
				p_outcome: input.outcome,
				p_notes: input.notes,
				p_severity: actioned ? input.severity ?? null : null,
				p_days: actioned ? input.days ?? null : null,
			});
			if (res.error) return reviewRefusal(res.error);
			const parsed = ReportResolvedSchema.safeParse(res.data);
			if (!parsed.success) return reviewRefusal({});
			return ok(parsed.data, {
				message: parsed.data.status === "actioned"
					? "Report actioned. The author has been told, and their Standing reflects the penalty."
					: "Report dismissed. The person who reported it has been told it was reviewed.",
			});
		} catch (error) {
			return mocksForcedResult(error) ?? reviewRefusal({});
		}
	}
}
// #endregion
