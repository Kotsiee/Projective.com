import {
	MODERATION_PENALTY_MAX_FALLBACK,
	type ModerationPenaltyDefaults,
	type ModerationPenaltyMax,
} from "@projective/types/security";
import {
	REPORT_DESK_TABS,
	REPORT_REASON_LABELS,
	type ReportDeskItem,
	type ReportDeskOverride,
	type ReportDeskQueue,
	type ReportDeskTab,
	type ReportDetector,
	type ReportReason,
	type ReportSource,
	type ReportSubjectType,
} from "@projective/types/ops";

/**
 * reports-desk — the pure, DOM-free model behind the reviewer desk (`/admin/reports`, T&S R3, Decision
 * #632). The database decides every fact: who may review, the order (pending `child_safety` first),
 * what a resolution writes and who is told. This module names those facts for the reviewer (tabs and
 * counts, what a report is about, the author's record), checks the resolve form exactly as the route's
 * Zod and the door will, and builds the Dev Context Switcher's `reportsDesk` preview. Pinned by
 * `reports-desk.test.ts`.
 */

// #region Tabs and filters
export { REPORT_DESK_TABS };

/** Each tab's label. */
export const REPORT_DESK_TAB_LABEL: Record<ReportDeskTab, string> = {
	pending: "Pending",
	actioned: "Actioned",
	dismissed: "Dismissed",
};

/** A tab's count, from the server's counts over the whole sink. */
export function reportTabCount(tab: ReportDeskTab, counts: ReportDeskQueue["counts"]): number {
	return counts[tab];
}

/** What an empty tab says. */
export function reportEmptyCopy(tab: ReportDeskTab): { title: string; description: string } {
	switch (tab) {
		case "pending":
			return {
				title: "Nothing waiting for review",
				description:
					"People's reports and the screens' findings arrive here. Nothing penalises anyone until you action it.",
			};
		case "actioned":
			return {
				title: "No actioned reports",
				description: "A report you uphold lands here, with the penalty it wrote on its author.",
			};
		case "dismissed":
			return {
				title: "No dismissed reports",
				description:
					"A report you find no violation in lands here; the person who reported it is told it was reviewed.",
			};
	}
}

/** Where a report came from, as a filter option. */
export const SOURCE_LABEL: Record<ReportSource, string> = {
	user: "A person's report",
	automated: "A screen's finding",
	notice: "A copyright notice",
};

/** Each detector's name. */
export const DETECTOR_LABEL: Record<ReportDetector, string> = {
	nudenet: "Image screen (nudity)",
	ocr: "Image text screen",
	sightengine: "Sightengine",
	presidio: "Text screen (Presidio)",
	fragmentation: "Split-contact detector",
};

/** The source filter's options; `""` is every source. */
export const SOURCE_OPTIONS = [
	{ label: "Every source", value: "" },
	...(Object.keys(SOURCE_LABEL) as ReportSource[]).map((s) => ({
		label: SOURCE_LABEL[s],
		value: s,
	})),
];

/** The detector filter's options; `""` is every detector. */
export const DETECTOR_OPTIONS = [
	{ label: "Every detector", value: "" },
	...(Object.keys(DETECTOR_LABEL) as ReportDetector[]).map((d) => ({
		label: DETECTOR_LABEL[d],
		value: d,
	})),
];
// #endregion

// #region One report
/** What a subject type is, in a sentence's words. */
export const SUBJECT_LABEL: Record<ReportSubjectType, string> = {
	project_message: "a project message",
	dm_message: "a direct message",
	stage_submission: "a stage submission",
	file: "a file",
	profile: "a profile",
	listing: "a listing",
	service: "a service",
	project: "a project brief",
	review: "a review",
	workload_report: "a workload report",
	conversation: "a conversation's name",
	ticket: "a ticket",
	submission_feedback: "review feedback",
	revision_request: "a revision request",
	scheduling_event: "a calendar entry",
};

/** A report's title: its reason, as the reporter chose it. */
export function reportTitle(item: Pick<ReportDeskItem, "reason">): string {
	return REPORT_REASON_LABELS[item.reason];
}

/** "A person's report on a direct message · 3 h ago" — where it came from, what it names, when. */
export function reportOrigin(item: ReportDeskItem, now: number): string {
	const from = item.source === "automated" && item.detector
		? `${DETECTOR_LABEL[item.detector]} finding`
		: SOURCE_LABEL[item.source];
	return `${from} on ${SUBJECT_LABEL[item.subjectType]} · ${ago(item.createdAt, now)}`;
}

/** "@maya · Maya Patel" or the erased-account line. */
export function authorLine(item: ReportDeskItem): string {
	const a = item.author;
	if (!a) return "The author's account was erased; no penalty can be written.";
	const who = [a.handle ? `@${a.handle}` : null, a.displayName].filter(Boolean).join(" · ");
	return who || "An account with no public name";
}

/** The author's record in one line: their Standing penalty now and their recent refusals. */
export function recordLine(item: ReportDeskItem): string {
	const refused = item.refusals.reduce((n, r) => n + r.refusals, 0);
	const kinds = [...new Set(item.refusals.map((r) => r.category))];
	const refusals = refused === 0
		? "no refused messages in 30 days"
		: `${refused} refused message${refused === 1 ? "" : "s"} in 30 days (${kinds.join(", ")})`;
	const active = item.penalties.filter((p) => p.status === "active").length;
	const standing = item.standingPenalty > 0
		? `Standing lowered by ${fmt(item.standingPenalty)} points now`
		: "no Standing penalty now";
	return `${standing} · ${active} active penalt${active === 1 ? "y" : "ies"} · ${refusals}`;
}

/** The frozen evidence as reviewer-readable lines: a row's text fields, or a finding's categories and scores. */
export function evidenceLines(item: ReportDeskItem): { label: string; value: string }[] {
	const s = item.snapshot;
	const lines: { label: string; value: string }[] = [];
	const row = s.row;
	if (row && typeof row === "object") {
		const r = row as Record<string, unknown>;
		for (const key of TEXT_FIELDS) {
			const v = r[key];
			if (typeof v === "string" && v.trim()) {
				lines.push({ label: FIELD_LABEL[key] ?? key, value: v });
			}
		}
	}
	if (Array.isArray(s.categories)) {
		lines.push({ label: "Categories", value: s.categories.join(", ") });
	}
	if (s.scores && typeof s.scores === "object") {
		const scores = Object.entries(s.scores as Record<string, unknown>)
			.map(([k, v]) => `${k} ${typeof v === "number" ? v.toFixed(2) : String(v)}`);
		if (scores.length) lines.push({ label: "Scores", value: scores.join(" · ") });
	}
	if (Array.isArray(s.ids)) lines.push({ label: "Rows named", value: `${s.ids.length}` });
	if (typeof s.capturedAt === "string") {
		lines.push({ label: "Frozen at", value: stamp(s.capturedAt) });
	}
	return lines;
}

const TEXT_FIELDS = [
	"body",
	"title",
	"notes",
	"comment",
	"reply_comment",
	"display_name",
	"headline",
	"username",
	"description_text",
	"reason",
	"link_url",
] as const;
const FIELD_LABEL: Record<string, string> = {
	body: "Message",
	title: "Title",
	notes: "Notes",
	comment: "Review",
	reply_comment: "Reply",
	display_name: "File name",
	headline: "Headline",
	username: "Handle",
	description_text: "Description",
	reason: "Reason given",
	link_url: "Link",
};
// #endregion

// #region Resolving
/** The size and lapse a reason starts from, and the ceiling (the database's `moderation_penalty_*`). */
export function penaltyStart(
	reason: ReportReason,
	defaults: ModerationPenaltyDefaults,
): { severity: number; days: number | null } {
	const d = defaults[reason];
	return { severity: d?.severity ?? 5, days: d === undefined ? 90 : d.days };
}

/** The resolve form as the desk holds it. Empty severity or days take the reason's default. */
export interface ResolveForm {
	outcome: "dismissed" | "actioned" | null;
	notes: string;
	severity: number | null;
	days: number | null;
}

/** Why the form cannot be sent yet, or null — the route's Zod and the door's checks, in a sentence. */
export function resolveProblem(
	form: ResolveForm,
	max: ModerationPenaltyMax = MODERATION_PENALTY_MAX_FALLBACK,
): string | null {
	if (!form.outcome) return "Choose whether the report is upheld.";
	const notes = form.notes.trim();
	if (!notes) return "Say what you found.";
	if (notes.length > 2000) return "Keep the notes under 2,000 characters.";
	if (form.outcome === "actioned") {
		if (form.severity !== null && (form.severity <= 0 || form.severity > max.severity)) {
			return `The size must be above 0 and at most ${max.severity} points.`;
		}
		if (
			form.days !== null && (!Number.isInteger(form.days) || form.days < 1 || form.days > max.days)
		) {
			return `The lapse must be between 1 and ${max.days} days.`;
		}
	}
	return null;
}

/** What the penalty will do, for the confirm step. */
export function effectSentence(severity: number, days: number | null): string {
	return days === null
		? `Lowers the author's Standing by ${fmt(severity)} points, with no lapse.`
		: `Lowers the author's Standing by ${fmt(severity)} points for ${days} day${
			days === 1 ? "" : "s"
		}.`;
}

/** The confirm step's sentence. */
export function confirmLine(
	form: ResolveForm,
	item: ReportDeskItem,
	start: { severity: number; days: number | null },
): string {
	if (form.outcome === "dismissed") {
		return item.source === "user"
			? "Dismiss: no violation. The person who reported it is told it was reviewed; the author is told nothing."
			: "Dismiss: no violation. Nobody is told.";
	}
	const severity = form.severity ?? start.severity;
	const days = form.days ?? start.days;
	return item.author
		? `Action: ${
			effectSentence(severity, days)
		} The author is told what was upheld, never who reported it.`
		: "Action: the author's account was erased, so no penalty is written.";
}
// #endregion

// #region Formatting
function fmt(n: number): string {
	return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

function stamp(iso: string): string {
	const d = new Date(iso);
	return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		timeZone: "UTC",
	}) + " UTC";
}

/** "just now", "12 min ago", "3 h ago", "4 days ago". */
export function ago(iso: string, now: number): string {
	const t = new Date(iso).getTime();
	if (Number.isNaN(t)) return iso;
	const min = Math.max(0, Math.round((now - t) / 60000));
	if (min < 1) return "just now";
	if (min < 60) return `${min} min ago`;
	const h = Math.round(min / 60);
	if (h < 48) return `${h} h ago`;
	return `${Math.round(h / 24)} days ago`;
}

/** When a resolved report was resolved, for its row. */
export function resolvedLine(item: ReportDeskItem, now: number): string | null {
	return item.resolvedAt ? `Resolved ${ago(item.resolvedAt, now)}` : null;
}
// #endregion

// #region Copyright claims (MARKETPLACE SC8, Decision #496)
/** Whether a report is a copyright claim about something sold: the desk can take the listing down. */
export function isListingClaim(item: Pick<ReportDeskItem, "reason" | "subjectType">): boolean {
	return item.reason === "intellectual_property" &&
		(item.subjectType === "listing" || item.subjectType === "service");
}

/** A stored block's text at a dotted path, or null. */
function at(block: Record<string, unknown> | null, path: string): string | null {
	let cur: unknown = block;
	for (const key of path.split(".")) {
		cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[key] : undefined;
	}
	return typeof cur === "string" && cur.trim() ? cur : null;
}

/** A notice's block as the desk shows it: who sent it, how to reach them, the work and the claim. */
export function noticeLines(
	item: Pick<ReportDeskItem, "notice">,
): { label: string; value: string }[] {
	const n = item.notice;
	if (!n) return [];
	const role = at(n, "complainant.role") === "agent" ? " (for the owner)" : "";
	const org = at(n, "complainant.organisation");
	const lines = [
		{ label: "From", value: [at(n, "complainant.name"), org].filter(Boolean).join(" · ") + role },
		{ label: "Email", value: at(n, "complainant.email") },
		{ label: "Address", value: at(n, "complainant.address") },
		{ label: "The work", value: at(n, "work.description") },
		{ label: "Seen at", value: at(n, "work.url") },
		{ label: "The claim", value: at(n, "infringement.description") },
		{ label: "Signed", value: at(n, "signature") },
	];
	return lines.filter((l): l is { label: string; value: string } => !!l.value);
}

/** A counter-notice as the desk shows it. */
export function counterNoticeLines(
	item: Pick<ReportDeskItem, "counterNotice" | "counterNoticedAt">,
): { label: string; value: string }[] {
	const c = item.counterNotice;
	if (!c) return [];
	const lines = [
		{ label: "From", value: at(c, "name") },
		{ label: "Address", value: at(c, "address") },
		{ label: "Why", value: at(c, "explanation") },
		{ label: "Signed", value: at(c, "signature") },
		{ label: "Sent", value: item.counterNoticedAt ? stamp(item.counterNoticedAt) : null },
	];
	return lines.filter((l): l is { label: string; value: string } => !!l.value);
}

/**
 * The repeat counts on a claim, as one meta line (#496 (b), ruled both): the person who created the
 * listing, and the workspace that owns it. Counts only; nothing acts on them until counsel's rule.
 */
export function strikesLine(item: Pick<ReportDeskItem, "strikes" | "author">): string | null {
	const s = item.strikes;
	if (!s) return null;
	const n = (k: number) => `${k} upheld ${k === 1 ? "claim" : "claims"}`;
	const who = item.author?.handle ? `@${item.author.handle}` : "The listing's creator";
	const parts = [`${who}: ${n(s.person)}`];
	if (s.workspace) {
		parts.push(
			`${s.workspace.name ?? s.workspace.handle ?? "Their team"}: ${n(s.workspace.count)}`,
		);
	}
	return parts.join(" · ");
}

/** The hold a claim took, as one line; null with none. */
export function takedownLine(item: Pick<ReportDeskItem, "takedown">, now: number): string | null {
	return item.takedown
		? `Taken down ${ago(item.takedown.takenDownAt, now)} · the listing is ${item.takedown.status}`
		: null;
}
// #endregion

// #region Dev preview
const SAMPLE_DEFAULTS = Object.fromEntries(
	(Object.keys(REPORT_REASON_LABELS) as ReportReason[]).map((
		r,
	) => [r, { severity: 10, days: 180 }]),
) as ModerationPenaltyDefaults;

/** Whether an item is one of the preview's samples: resolving one would only meet the database's refusal. */
export function isPreviewReport(item: Pick<ReportDeskItem, "id">): boolean {
	return item.id.startsWith("00000000-0000-4000-8000-0000000000");
}

/** The Dev Context Switcher's `reportsDesk` queue: sample reports, or an empty desk. */
export function previewReportQueue(override: ReportDeskOverride, now: number): ReportDeskQueue {
	const at = (h: number) => new Date(now - h * 3600_000).toISOString();
	const items: ReportDeskItem[] = override === "empty" ? [] : [
		{
			id: "00000000-0000-4000-8000-000000000001",
			source: "user",
			detector: null,
			reason: "child_safety",
			subjectType: "file",
			subjectId: "00000000-0000-4000-8000-000000000101",
			status: "pending",
			createdAt: at(1),
			resolvedAt: null,
			resolutionNotes: null,
			snapshot: {
				subjectType: "file",
				capturedAt: at(1),
				row: { display_name: "sample-upload.png" },
			},
			notice: null,
			author: {
				userId: "00000000-0000-4000-8000-000000000201",
				handle: "sample.author",
				displayName: "Sample Author",
			},
			reporter: {
				userId: "00000000-0000-4000-8000-000000000202",
				handle: "sample.reporter",
				displayName: "Sample Reporter",
			},
			refusals: [],
			penalties: [],
			standingPenalty: 0,
			counterNotice: null,
			counterNoticedAt: null,
			takedown: null,
			strikes: null,
		},
		{
			id: "00000000-0000-4000-8000-000000000002",
			source: "user",
			detector: null,
			reason: "harassment",
			subjectType: "dm_message",
			subjectId: "00000000-0000-4000-8000-000000000102",
			status: "pending",
			createdAt: at(5),
			resolvedAt: null,
			resolutionNotes: null,
			snapshot: {
				subjectType: "dm_message",
				capturedAt: at(5),
				row: { body: "A sample message the reporter flagged as threatening." },
			},
			notice: null,
			author: {
				userId: "00000000-0000-4000-8000-000000000203",
				handle: "sample.freelancer",
				displayName: "Sample Freelancer",
			},
			reporter: {
				userId: "00000000-0000-4000-8000-000000000202",
				handle: "sample.reporter",
				displayName: "Sample Reporter",
			},
			refusals: [{ day: at(24).slice(0, 10), surface: "message", category: "phone", refusals: 3 }],
			penalties: [{
				penaltyType: "trust_score",
				sourceType: "no_show",
				severity: 2,
				status: "active",
				issuedAt: at(240),
				expiresAt: at(-1900),
			}],
			standingPenalty: 2,
			counterNotice: null,
			counterNoticedAt: null,
			takedown: null,
			strikes: null,
		},
		{
			id: "00000000-0000-4000-8000-000000000003",
			source: "automated",
			detector: "fragmentation",
			reason: "evasion_fragmentation",
			subjectType: "dm_message",
			subjectId: "00000000-0000-4000-8000-000000000103",
			status: "pending",
			createdAt: at(30),
			resolvedAt: null,
			resolutionNotes: null,
			snapshot: {
				ids: ["00000000-0000-4000-8000-000000000103", "00000000-0000-4000-8000-000000000104"],
				categories: ["phone"],
				scores: { phone: 0.93 },
			},
			notice: null,
			author: {
				userId: "00000000-0000-4000-8000-000000000204",
				handle: "sample.client",
				displayName: "Sample Client",
			},
			reporter: null,
			refusals: [],
			penalties: [],
			standingPenalty: 0,
			counterNotice: null,
			counterNoticedAt: null,
			takedown: null,
			strikes: null,
		},
		{
			id: "00000000-0000-4000-8000-000000000004",
			source: "notice",
			detector: null,
			reason: "intellectual_property",
			subjectType: "listing",
			subjectId: "00000000-0000-4000-8000-000000000105",
			status: "pending",
			createdAt: at(52),
			resolvedAt: null,
			resolutionNotes: null,
			snapshot: {
				subjectType: "listing",
				capturedAt: at(52),
				row: {
					title: "Sample illustration pack",
					description_text: "Forty hand-drawn tide charts.",
				},
			},
			notice: {
				complainant: {
					name: "Sample Rights Ltd",
					email: "claims@example.com",
					role: "owner",
					organisation: null,
					address: "1 Sample Street, London",
				},
				work: { description: "The illustration series “Tides”, first published 2021.", url: null },
				infringement: { description: "The listing sells my illustrations as its own files." },
				statements: { goodFaith: true, accurate: true, authorised: true },
				signature: "Sample Rights Ltd",
			},
			author: {
				userId: "00000000-0000-4000-8000-000000000205",
				handle: "sample.seller",
				displayName: "Sample Seller",
			},
			reporter: null,
			refusals: [],
			penalties: [],
			standingPenalty: 0,
			counterNotice: {
				name: "Sample Seller",
				address: "2 Sample Road, Leeds",
				explanation: "I drew these myself; the files carry my working layers.",
				statements: { mistake: true, consent: true },
				signature: "Sample Seller",
			},
			counterNoticedAt: at(20),
			takedown: {
				listingId: "00000000-0000-4000-8000-000000000105",
				takenDownAt: at(48),
				reason: "A rights-holder's notice says these files are their illustrations.",
				status: "paused",
			},
			strikes: {
				person: 1,
				workspace: {
					teamId: "00000000-0000-4000-8000-000000000301",
					handle: "samplestudio",
					name: "Sample Studio",
					count: 2,
				},
			},
		},
	];
	return {
		status: "pending",
		counts: { pending: items.length, actioned: 0, dismissed: 0, childSafety: items.length ? 1 : 0 },
		items,
		defaults: SAMPLE_DEFAULTS,
		max: MODERATION_PENALTY_MAX_FALLBACK,
	};
}
// #endregion
