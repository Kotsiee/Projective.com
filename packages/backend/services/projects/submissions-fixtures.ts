import type {
	FileItem,
	FileKind,
	FileSortDir,
	FileSortKey,
	MessageSender,
	ProjectDetail,
	StageChannel,
	SubmissionCrumb,
	SubmissionListPage,
	SubmissionListParams,
	SubmissionNodeKind,
	SubmissionNote,
	SubmissionReview,
	SubmissionStatus,
	SubmissionTreeNode,
	SubmissionUnit,
	SubmissionUnitKind,
} from "@projective/types/projects";
import { categorizeFile, messageAttachmentFacets } from "@projective/types/files";
import { findProjectDetail } from "./detail-fixtures.ts";
import { findBoardPage } from "./board-fixtures.ts";
import { mockAvatar, mockCover } from "../../mocks/assets.ts";
import {
	expandChannelRef,
	findStageChannel,
	formatAutoApproveDate,
	resolveSubmissionPath,
	stageDisplayLine,
	submissionAutoApproveAt,
	submissionNumberSegment,
	submissionVisibleTo,
	ticketWorkLocked,
} from "@projective/types/projects";

/**
 * projects submissions fixtures — the fat {@link ProjectBackendService}'s in-memory answer for the
 * Submissions explorer read (channel scope `/projects/[projectId]/[channelId]/submissions/…` and
 * project scope `/projects/[projectId]/submissions/…`) while `PROJECTS_BACKEND_LIVE` is off
 * (thin-frontend pattern, root CLAUDE.md §10). Like {@link findFilePage} / {@link findMessagePage} it
 * DERIVES a deterministic deliverable hierarchy from the resolved {@link ProjectDetail} — its stages
 * and its provider-side members become the navigation tree (stages → submitters → units → directories),
 * each unit a stable set of files — so the explorer always agrees with the project that opened it. No
 * RNG: a slug/segment hash seeds the variation and a fixed reference clock keeps SSR and the island's
 * refetch identical. The live path (RLS-scoped `submissions.*` / `files.*` reads) replaces this builder
 * behind the same gate with zero shape churn (the projection is the SSOT {@link SubmissionListPageSchema}).
 */

// #region Reference clock + deterministic helpers
/** Fixed reference "now" (no `Date.now()`), matching the files/messages fixtures. */
const NOW = Date.parse("2026-07-17T16:20:00Z");
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** A tiny stable hash → non-negative int (no RNG; SSR/resume stable). */
function hash(s: string): number {
	let h = 0;
	for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
	return h;
}

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function fmtTime(ms: number): string {
	const d = new Date(ms);
	let h = d.getUTCHours();
	const m = d.getUTCMinutes();
	const ampm = h < 12 ? "AM" : "PM";
	h = h % 12;
	if (h === 0) h = 12;
	return `${h}:${m.toString().padStart(2, "0")} ${ampm}`;
}
function fmtDay(ms: number): string {
	const diff = Math.floor(NOW / DAY) - Math.floor(ms / DAY);
	if (diff <= 0) return "Today";
	if (diff === 1) return "Yesterday";
	const d = new Date(ms);
	return `${WD[d.getUTCDay()]}, ${MO[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
function fmtDateTime(ms: number): string {
	const d = new Date(ms);
	return `${MO[d.getUTCMonth()]} ${d.getUTCDate()} · ${fmtTime(ms)}`;
}
function fmtDuration(ms: number): string {
	const total = Math.round(ms / 1000);
	const m = Math.floor(total / 60);
	const s = total % 60;
	return `${m}:${s.toString().padStart(2, "0")}`;
}
function fmtSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	const kb = bytes / 1024;
	if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
	const mb = kb / 1024;
	if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
	return `${(mb / 1024).toFixed(1)} GB`;
}

/** A URL-safe slug (used for submitter / unit / directory segments). */
function slug(s: string): string {
	return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "item";
}
// #endregion

// #region Media pool (Unsplash crops — open registry, §C.4)
const IMG = (id: string, w: number, h: number) => ({
	url: mockCover(id, w, h),
	w,
	h,
});
const PHOTOS = [
	IMG("photo-1618005182384-a83a8bd57fbe", 1200, 800),
	IMG("photo-1558655146-9f40138edfeb", 900, 1200),
	IMG("photo-1550684848-fac1c5b4e853", 1200, 900),
	IMG("photo-1620121692029-d088224ddc74", 1000, 1000),
	IMG("photo-1611262588024-d12430b98920", 1200, 675),
	IMG("photo-1626785774573-4b799315345d", 800, 1000),
	IMG("photo-1517245386807-bb43f82c33c4", 1200, 800),
	IMG("photo-1499951360447-b19be8fe80f5", 1100, 733),
];

const NAMES: Record<FileKind, string[]> = {
	image: ["concept", "moodboard", "hero-shot", "layout", "wireframe", "banner", "screen"],
	video: ["walkthrough", "demo-reel", "handoff-clip"],
	audio: ["voice-note", "review-call", "feedback"],
	pdf: ["concept-deck", "brand-guidelines", "spec-sheet", "annotations"],
	doc: ["scope-of-work", "content-plan", "changelog"],
	code: ["tokens", "theme", "component", "config"],
	archive: ["source-files", "export-pack", "deliverables"],
	link: ["reference-board", "shared-doc"],
	file: ["attachment", "asset"],
};
const EXTS: Record<FileKind, string[]> = {
	image: ["png", "jpg", "webp"],
	video: ["mp4", "mov"],
	audio: ["mp3", "wav", "m4a"],
	pdf: ["pdf"],
	doc: ["docx", "pages", "rtf"],
	code: ["ts", "tsx", "css", "json"],
	archive: ["zip", "rar"],
	link: [""],
	file: ["bin"],
};

function sizeFor(kind: FileKind, n: number): number {
	const r = n % 1000;
	switch (kind) {
		case "image":
			return 220_000 + r * 3_200;
		case "video":
			return 8_000_000 + r * 42_000;
		case "audio":
			return 900_000 + r * 7_000;
		case "pdf":
			return 180_000 + r * 6_000;
		case "doc":
			return 40_000 + r * 2_000;
		case "code":
			return 1_200 + r * 90;
		case "archive":
			return 2_400_000 + r * 60_000;
		default:
			return 100_000 + r * 1_000;
	}
}
// #endregion

// #region Participants
/** The acting viewer (the client/reviewer perspective in this flow). */
const VIEWER: MessageSender = {
	id: "viewer",
	name: "You",
	avatar: mockAvatar("photo-1531123897727-8f129e1688ce"),
	handle: "you",
};

function senderOf(
	id: string,
	name: string,
	avatar: string | null,
	handle: string | null,
): MessageSender {
	return { id, name, avatar, handle };
}

/**
 * The provider-side people who submit deliverables — the tree's submitter level. Excludes the reviewing
 * client (the owner on a client-architected project). Always ≥1 (falls back to the counterparty/owner).
 */
function submittersOf(detail: ProjectDetail): MessageSender[] {
	const subs = detail.members
		.filter((m) => m.role === "freelancer" || m.role === "member")
		.map((m) => senderOf(m.id, m.party.name, m.party.avatar, m.party.handle));
	if (subs.length > 0) return subs;
	const p = detail.client ?? detail.owner;
	return [senderOf(`${detail.slug}-sole`, p.name, p.avatar, p.handle)];
}
// #endregion

// #region Internal node model
interface FileProvenance {
	channelId: string;
	channelName: string;
	channelKind: FileItem["channelKind"];
}
/**
 * A stage as a fixture unit carries it: its settlement status projected (`status`, which picks the
 * demonstrated submission states) and its display status in words (`word`, PM-S3), the line the
 * tree and the review header show.
 */
interface FixtureStage {
	id: string;
	/** The stage's `stg-…` route slug: its segment in the project-scope tree (Decision #338, ruling P7). */
	slug: string;
	name: string;
	status: string;
	word: string;
}

function fixtureStage(stage: StageChannel): FixtureStage {
	return {
		id: stage.id,
		slug: stage.slug,
		name: stage.name,
		status: stage.status,
		word: stageDisplayLine(stage.display),
	};
}

interface UnitMeta {
	kind: SubmissionUnitKind;
	status: SubmissionStatus;
	submitter: MessageSender;
	stageId: string | null;
	stageName: string | null;
	stageStatus: string | null;
	ticketId: string | null;
	ticketTitle: string | null;
	createdAt: number;
	notes: SubmissionNote[];
}
/** An internal (pre-wire) tree node carrying its own directly-held files + a possible unit descriptor. */
interface Node {
	segment: string;
	kind: SubmissionNodeKind;
	label: string;
	sublabel: string | null;
	avatar: string | null;
	handle: string | null;
	status: SubmissionStatus | null;
	/** A unit's auto-approve label (Decision #599); see {@link fixtureAutoApprove}. */
	autoApproveLabel?: string | null;
	files: FileItem[];
	children: Node[];
	unit: UnitMeta | null;
}

/**
 * The fixtures' auto-approve clock (Decision #599), by the live read's own rule: a unit awaiting review
 * is approved automatically 14 days after it was sent, and a fixture's send time is its `createdAt`
 * (the live rule's fallback for a row with no `sent_at`). The fixtures never auto-approve anything.
 */
function fixtureAutoApprove(
	status: SubmissionStatus,
	createdAt: number,
): { at: string | null; label: string | null } {
	if (status !== "pending_review") return { at: null, label: null };
	const at = submissionAutoApproveAt(new Date(createdAt).toISOString());
	return { at, label: at ? formatAutoApproveDate(at) : null };
}

function recFiles(node: Node): FileItem[] {
	return node.files.concat(...node.children.map(recFiles));
}
function recCount(node: Node): number {
	return node.files.length + node.children.reduce((s, c) => s + recCount(c), 0);
}
// #endregion

// #region File builder
const UNIT_STATUSES: SubmissionStatus[] = [
	"pending_review",
	"revision_requested",
	"accepted",
	"draft",
];
const UNIT_CUSTOM = [
	"Homepage Concepts",
	"Brand System v2",
	"Motion Pass",
	"Component Handoff",
	"Marketing Site",
	"Illustration Set",
];
const POST_SHAPES: FileKind[][] = [
	["image", "image", "image"],
	["image"],
	["video"],
	["pdf"],
	["pdf", "archive"],
	["image", "image"],
	["code", "code"],
	["doc"],
	["audio"],
	["image", "video"],
];
const MSG_TEXT = [
	"Latest direction for review — feedback welcome.",
	"Final export pack for this deliverable.",
	"Source + the compiled deliverable attached.",
	"Concept round two, pushed the type a touch bolder.",
	"Retina assets are in — let me know if the crops work.",
	"",
];

/** Build the files that sit directly inside one directory/unit node. */
function makeFiles(
	seedKey: string,
	count: number,
	submitter: MessageSender,
	prov: FileProvenance,
	baseTs: number,
): FileItem[] {
	const out: FileItem[] = [];
	let ts = baseTs;
	for (let p = 0; p < count; p++) {
		const pseed = hash(`${seedKey}:${p}`);
		const shape = POST_SHAPES[pseed % POST_SHAPES.length];
		const messageId = `${seedKey}-post-${p}`;
		const text = MSG_TEXT[(pseed + p) % MSG_TEXT.length];
		const hasAudioNote = shape.includes("audio") ? false : (pseed % 8 === 0);
		ts += 2 * HOUR + (pseed % 5) * 40 * MIN;

		shape.forEach((kind, i) => {
			const fseed = hash(`${messageId}:${i}`);
			const names = NAMES[kind];
			const exts = EXTS[kind];
			const base = names[(fseed + i) % names.length];
			// Unsigned `>>> 3` — a signed shift could go negative for hashes above 2^31 → a negative
			// array index → an "….undefined" ext. Keep every derived index unsigned.
			const ext = exts[(fseed >>> 3) % exts.length];
			const isVisual = kind === "image" || kind === "video";
			const photo = PHOTOS[(fseed + i) % PHOTOS.length];
			const bytes = sizeFor(kind, fseed);
			const created = ts + i * 20_000;
			const durMs = kind === "video"
				? (30 + (fseed % 210)) * 1000
				: kind === "audio"
				? (12 + (fseed % 180)) * 1000
				: 0;
			out.push({
				id: `${messageId}-${i}`,
				kind,
				category: categorizeFile(`x.${ext}`),
				name: `${base}-${(p % 4) + 1}${
					kind === "image" && shape.filter((k) => k === "image").length > 1 ? `-${i + 1}` : ""
				}.${ext}`,
				ext,
				url: isVisual ? photo.url : "#",
				thumbnailUrl: isVisual ? photo.url : null,
				sizeBytes: bytes,
				sizeLabel: fmtSize(bytes),
				width: isVisual ? photo.w : null,
				height: isVisual ? photo.h : null,
				durationLabel: durMs ? fmtDuration(durMs) : null,
				channelId: prov.channelId,
				channelName: prov.channelName,
				channelKind: prov.channelKind,
				messageId,
				messageText: text,
				messageAudioUrl: hasAudioNote ? "#" : null,
				sender: submitter,
				createdAt: new Date(created).toISOString(),
				timeLabel: fmtTime(created),
				dayLabel: fmtDay(created),
				dateLabel: fmtDateTime(created),
				starred: fseed % 13 === 0,
				// A submission deliverable lives in a semi-private review context — `link`-visible by
				// construction, exactly like a channel attachment.
				...messageAttachmentFacets(submitter.id, { canManage: submitter.id === VIEWER.id }),
			});
		});
	}
	return out;
}

/** The review notes already left on a unit (only revision_requested units carry them, for the demo). */
function notesFor(unitKey: string, status: SubmissionStatus, files: FileItem[]): SubmissionNote[] {
	if (status !== "revision_requested") return [];
	const seed = hash(unitKey);
	const bodies = [
		"The hero crop feels tight on mobile — can we give it more breathing room?",
		"Type hierarchy is close; bump the section headings one step.",
		"Great direction overall. Tighten the export naming before final.",
	];
	const n = 1 + (seed % 2);
	const out: SubmissionNote[] = [];
	for (let i = 0; i < n; i++) {
		const created = NOW - (i + 1) * 5 * HOUR;
		const onFile = i === 0 && files[0] ? files[0].id : null;
		out.push({
			id: `${unitKey}-note-${i}`,
			author: VIEWER,
			text: bodies[(seed + i) % bodies.length],
			fileId: onFile,
			createdAt: new Date(created).toISOString(),
			dateLabel: fmtDateTime(created),
		});
	}
	return out;
}
// #endregion

// #region Tree builders
const DIR_POOL = ["deliverables", "source", "previews", "exports", "documentation"];

/** Build a submission UNIT node (with its directory subtree + files), addressed by its stage number. */
function buildUnit(
	submitter: MessageSender,
	stage: FixtureStage | null,
	prov: FileProvenance,
	index: number,
	keyBase: string,
	number: number,
): Node {
	// Globally-unique per-unit key (keyBase already carries slug + stage + submitter). File ids derive
	// from it, NOT from the unit's local `segment` — two units can share a repeated custom name, and
	// their files must still be uniquely keyed when a subtree renders both (a duplicate-key hazard).
	const unitKey = `${keyBase}:unit:${index}`;
	const seed = hash(unitKey);
	const kind: SubmissionUnitKind = (["custom", "ticket", "timestamp"] as const)[seed % 3];
	// The active stage's first unit is always pending_review so the review flow is demonstrable.
	const status: SubmissionStatus = stage?.status === "active" && index === 0
		? "pending_review"
		: UNIT_STATUSES[seed % UNIT_STATUSES.length];
	const createdAt = NOW - (index + 1) * 11 * HOUR - (seed % 6) * HOUR;

	const ticketId = kind === "ticket" ? `TCK-${100 + (seed % 800)}` : null;
	const ticketTitle = kind === "ticket"
		? ["Revise the landing hero", "Ship the icon set", "Polish the checkout flow"][seed % 3]
		: null;
	const name = kind === "custom"
		? UNIT_CUSTOM[seed % UNIT_CUSTOM.length]
		: kind === "ticket"
		? `${ticketId} · ${ticketTitle}`
		: `Submission · ${fmtDateTime(createdAt)}`;

	// The unit's per-stage number, as the live read addresses it (Decision #338, ruling P7).
	const segment = submissionNumberSegment(number);

	// Directory subtree: two or three directories, one carrying a nested sub-directory (breadcrumbs demo).
	const dirCount = 2 + (seed % 2);
	const dirs: Node[] = [];
	const allFiles: FileItem[] = [];
	for (let d = 0; d < dirCount; d++) {
		const dirName = DIR_POOL[(seed + d) % DIR_POOL.length];
		const dseed = hash(`${keyBase}:unit:${index}:dir:${dirName}`);
		const fileGroups = 1 + (dseed % 2);
		const dirFiles = makeFiles(
			`${unitKey}/${dirName}`,
			fileGroups,
			submitter,
			prov,
			createdAt + d * HOUR,
		);
		const dirChildren: Node[] = [];
		// The first directory of the first unit gets a nested sub-directory to exercise deep paths.
		if (d === 0) {
			const subName = "retina";
			const subFiles = makeFiles(
				`${unitKey}/${dirName}/${subName}`,
				1,
				submitter,
				prov,
				createdAt + d * HOUR + 30 * MIN,
			);
			dirChildren.push({
				segment: slug(subName),
				kind: "dir",
				label: subName,
				sublabel: null,
				avatar: null,
				handle: null,
				status: null,
				files: subFiles,
				children: [],
				unit: null,
			});
			allFiles.push(...subFiles);
		}
		allFiles.push(...dirFiles);
		dirs.push({
			segment: slug(dirName),
			kind: "dir",
			label: dirName,
			sublabel: null,
			avatar: null,
			handle: null,
			status: null,
			files: dirFiles,
			children: dirChildren,
			unit: null,
		});
	}
	// A couple of loose files at the unit root (not in a directory).
	const rootFiles = makeFiles(`${unitKey}/root`, 1, submitter, prov, createdAt);
	allFiles.push(...rootFiles);

	const notes = notesFor(unitKey, status, allFiles);

	const unitMeta: UnitMeta = {
		kind,
		status,
		submitter,
		stageId: stage?.id ?? null,
		stageName: stage?.name ?? null,
		stageStatus: stage?.word ?? null,
		ticketId,
		ticketTitle,
		createdAt,
		notes,
	};

	return {
		segment,
		kind: "unit",
		label: name,
		sublabel: stage ? stage.name : (kind === "ticket" ? "Ticket" : null),
		avatar: null,
		handle: null,
		status,
		autoApproveLabel: fixtureAutoApprove(status, createdAt).label,
		files: rootFiles,
		children: dirs,
		unit: unitMeta,
	};
}

/** How many units a submitter has under one scope key: the draw {@link buildSubmitterUnits} makes. */
function unitCountOf(keyBase: string, submitter: MessageSender): number {
	return 1 + (hash(`${keyBase}:${submitter.id}`) % 2);
}

/**
 * What the builders need to number and show a scope's units. Numbers run per stage in roster order
 * over EVERY submitter, so a unit keeps its number (its address) whether the viewer sees the whole tree
 * or only their own work; `viewerId` is who is looking, for {@link submissionVisibleTo}.
 */
interface UnitScope {
	keyBase: string;
	firstNumbers: Map<string, number>;
	viewerId: string;
}

function unitScope(keyBase: string, roster: readonly MessageSender[], viewerId: string): UnitScope {
	const firstNumbers = new Map<string, number>();
	let next = 1;
	for (const submitter of roster) {
		firstNumbers.set(submitter.id, next);
		next += unitCountOf(keyBase, submitter);
	}
	return { keyBase, firstNumbers, viewerId };
}

/**
 * A submitter's units on one scope — the ones this viewer may see: a draft only by its own submitter
 * (Decision #338, ruling P5 (d)), the live read's rule.
 */
function buildSubmitterUnits(
	submitter: MessageSender,
	stage: FixtureStage | null,
	prov: FileProvenance,
	scope: UnitScope,
): Node[] {
	const unitCount = unitCountOf(scope.keyBase, submitter);
	const first = scope.firstNumbers.get(submitter.id) ?? 1;
	const units: Node[] = [];
	for (let u = 0; u < unitCount; u++) {
		units.push(buildUnit(submitter, stage, prov, u, `${scope.keyBase}:${submitter.id}`, first + u));
	}
	return units.filter((unit) =>
		submissionVisibleTo(
			{ status: unit.status ?? "draft", submittedBy: submitter.id },
			scope.viewerId,
		)
	);
}

/** A submitter node over their visible units, or `null` when this viewer may see none of them. */
function submitterNode(
	submitter: MessageSender,
	stage: FixtureStage | null,
	prov: FileProvenance,
	scope: UnitScope,
): Node | null {
	const units = buildSubmitterUnits(submitter, stage, prov, scope);
	if (units.length === 0) return null;
	return {
		segment: slug(submitter.handle ?? submitter.name),
		kind: "submitter",
		label: submitter.name,
		sublabel: "Freelancer",
		avatar: submitter.avatar,
		handle: submitter.handle,
		status: null,
		files: [],
		children: units,
		unit: null,
	};
}

/**
 * Build the root nodes for a scope.
 * - project scope → Stages are the roots; each stage → submitters (or units directly under the
 *   single-freelancer override, applied per stage).
 * - channel scope → submitters are the roots (or units directly when there is a single freelancer).
 */
function buildRoots(
	detail: ProjectDetail,
	channelId: string | null,
	isolateFreelancer: boolean,
): { roots: Node[]; singleFreelancer: boolean; self: MessageSender } {
	const allSubmitters = submittersOf(detail);
	// Freelancer View & Submission Isolation: a freelancer sees ONLY their own submissions. The acting
	// freelancer is modelled as the first submitter; isolating prunes the tree to that one person so no
	// other submitter's units are ever built or reachable.
	const self = allSubmitters[0];
	const submitters = isolateFreelancer ? [self] : allSubmitters;
	// Who is looking: the self submitter when isolated, else the reviewing client, who reads no draft.
	const viewerId = isolateFreelancer ? self.id : VIEWER.id;

	if (channelId) {
		// Channel scope — one channel's submissions.
		const chan = resolveChannel(detail, channelId);
		const prov: FileProvenance = {
			channelId,
			channelName: chan?.name ?? "Channel",
			channelKind: chan?.kind ?? "general",
		};
		// A stage channel IS a stage, so its units carry that stage's identity — the channel id is a
		// different identifier and is not interchangeable with it. Null on a general channel, which has
		// no stage to anchor to.
		const stage = stageForChannel(detail, channelId);
		const stageMeta = stage ? fixtureStage(stage) : null;
		const scope = unitScope(`${detail.slug}:${channelId}`, allSubmitters, viewerId);
		const single = submitters.length === 1;
		if (single) {
			return {
				roots: buildSubmitterUnits(submitters[0], stageMeta, prov, scope),
				singleFreelancer: true,
				self,
			};
		}
		return {
			roots: submitters
				.map((s) => submitterNode(s, stageMeta, prov, scope))
				.filter((node): node is Node => node !== null),
			singleFreelancer: false,
			self,
		};
	}

	// Project scope — Stages are the roots.
	const roots: Node[] = detail.channels.stages.map((stage, si) => {
		const prov: FileProvenance = {
			channelId: stage.channel.id,
			channelName: stage.name,
			channelKind: "stage",
		};
		// Per-stage submitter subset so the single-freelancer override is demonstrated on some stages.
		const stageSubs = submitters.slice(0, 1 + (si % submitters.length));
		const stageMeta = fixtureStage(stage);
		const scope = unitScope(`${detail.slug}:${stage.id}`, allSubmitters, viewerId);
		const children: Node[] = stageSubs.length === 1
			? buildSubmitterUnits(stageSubs[0], stageMeta, prov, scope)
			: stageSubs
				.map((s) => submitterNode(s, stageMeta, prov, scope))
				.filter((node): node is Node => node !== null);
		return {
			// The stage's `stg-…` slug, as the live read addresses it (#88; Decision #338, ruling P7).
			segment: stage.slug,
			kind: "stage" as const,
			label: stage.name,
			sublabel: stageMeta.word,
			avatar: null,
			handle: null,
			status: null,
			files: [],
			children,
			unit: null,
		};
	});
	// When isolating a freelancer every stage carries only their own units (submitters === [self]).
	return { roots, singleFreelancer: isolateFreelancer, self };
}

/**
 * The stage a routed segment addresses, or null for a general/team/DM channel.
 *
 * The mapping only exists on the server: a URL carries the stage's `stg-…` address while a submission
 * row wants the stage's own id, and a client that treated the two as one would anchor every delivery
 * to an id no stage has.
 */
function stageForChannel(
	detail: ProjectDetail,
	channelId: string,
): ProjectDetail["channels"]["stages"][number] | null {
	// `discussion` on a Task is its stage; on anything else it is the project-wide room, not a stage.
	return findStageChannel(detail.channels.stages, expandChannelRef(detail, channelId));
}

function resolveChannel(
	detail: ProjectDetail,
	ref: string,
): { name: string; kind: FileItem["channelKind"] } | null {
	const channelId = expandChannelRef(detail, ref);
	for (const c of detail.channels.general) {
		if (c.id === channelId) return { name: c.name, kind: "general" };
	}
	const stage = findStageChannel(detail.channels.stages, channelId);
	if (stage) return { name: stage.name, kind: "stage" };
	for (const t of detail.channels.teams) {
		for (const c of t.channels) {
			if (c.id === channelId) return { name: `${t.teamName} · ${c.name}`, kind: "team" };
		}
	}
	for (const d of detail.channels.dms) {
		if (d.chatId === channelId) return { name: d.party.name, kind: "dm" };
	}
	return null;
}
// #endregion

// #region Wire mapping + path resolution
function toWire(node: Node): SubmissionTreeNode {
	return {
		segment: node.segment,
		kind: node.kind,
		label: node.label,
		sublabel: node.sublabel,
		avatar: node.avatar,
		handle: node.handle,
		status: node.status,
		autoApproveLabel: node.autoApproveLabel ?? null,
		autoApproved: false,
		fileCount: recCount(node),
		children: node.children.map(toWire),
	};
}

/**
 * A fixture unit's row id, derived from its address: the stub has no rows, and a review or a send
 * names the unit by id (never by a URL segment), so the stub's verdict overlay can find the unit again
 * from the path it walks (`applyStubReviews`).
 */
export function fixtureSubmissionId(path: readonly string[]): string {
	return `fx:${path.join("/")}`.slice(0, 80);
}

function toUnit(node: Node, path: string[]): SubmissionUnit | null {
	if (node.kind !== "unit" || !node.unit) return null;
	const u = node.unit;
	return {
		id: fixtureSubmissionId(path),
		path,
		name: node.label,
		kind: u.kind,
		status: u.status,
		submitter: u.submitter,
		stageId: u.stageId,
		stageName: u.stageName,
		ticketId: u.ticketId,
		ticketTitle: u.ticketTitle,
		createdAt: new Date(u.createdAt).toISOString(),
		dateLabel: fmtDateTime(u.createdAt),
		fileCount: recCount(node),
		noteCount: u.notes.length,
		paidRevision: false,
		autoApproveAt: fixtureAutoApprove(u.status, u.createdAt).at,
		autoApproveLabel: fixtureAutoApprove(u.status, u.createdAt).label,
		autoApproved: false,
	};
}

function buildReview(unitNode: Node, unit: SubmissionUnit): SubmissionReview {
	const u = unitNode.unit!;
	const stageSummary = u.stageName
		? `Deliverables submitted on the ${u.stageName} stage, sent for the client's review. ` +
			`Escrow for this milestone releases on acceptance; requesting a revision returns it to the ` +
			`freelancer with your notes.`
		: `Deliverables sent for the client's review. Escrow releases on acceptance; requesting a ` +
			`revision returns the work with your notes.`;
	const ticketSummary = u.ticketTitle
		? `This submission fulfils ${u.ticketId} — "${u.ticketTitle}". Confirm the acceptance criteria ` +
			`are met before accepting.`
		: null;
	return {
		unit,
		stageName: u.stageName,
		stageStatus: u.stageStatus,
		stageSummary,
		ticketTitle: u.ticketTitle,
		ticketSummary,
		notes: u.notes,
		// The fixture corpus declares no revision terms, so every stage is unlimited (Decision #167);
		// the Dev Context Switcher's "revisions exhausted" simulates the other side.
		revisions: { used: 0, allowed: null, priceMinor: null, currency: "USD", priceLabel: null },
	};
}
// #endregion

// #region Filter + sort + page (mirrors the File Explorer read)
function matches(item: FileItem, params: SubmissionListParams): boolean {
	if (params.kinds && params.kinds.length > 0 && !params.kinds.includes(item.kind)) return false;
	if (params.query) {
		const q = params.query.trim().toLowerCase();
		if (q && !item.name.toLowerCase().includes(q)) return false;
	}
	return true;
}
const SORTERS: Record<FileSortKey, (a: FileItem, b: FileItem) => number> = {
	name: (a, b) => a.name.localeCompare(b.name),
	date: (a, b) => a.createdAt.localeCompare(b.createdAt),
	size: (a, b) => a.sizeBytes - b.sizeBytes,
	sender: (a, b) => a.sender.name.localeCompare(b.sender.name),
	type: (a, b) => a.kind.localeCompare(b.kind) || a.ext.localeCompare(b.ext),
};
function sortItems(items: FileItem[], sort: FileSortKey, dir: FileSortDir): FileItem[] {
	const cmp = SORTERS[sort];
	const sorted = items.slice().sort((a, b) => cmp(a, b) || a.id.localeCompare(b.id));
	return dir === "desc" ? sorted.reverse() : sorted;
}
const DEFAULT_LIMIT = 60;
// #endregion

// #region Public builder
/**
 * Resolve a page of the submissions explorer. `channelId` unset/null → project scope (Stages as tree
 * roots). Returns `null` when the PROJECT resolves to nothing, or when the path does not resolve whole
 * (a uuid, or a segment naming nothing: {@link resolveSubmissionPath}); the route maps both to a 404.
 */
export function findSubmissionPage(params: SubmissionListParams): SubmissionListPage | null {
	const detail = findProjectDetail(params.projectId);
	if (!detail) return null;

	const channelId = params.channelId ?? null;
	// Isolation: an explicit `asFreelancer` wins; otherwise a non-client viewer auto-isolates to their
	// own submissions (Freelancer View & Submission Isolation).
	const isolateFreelancer = params.asFreelancer ?? !detail.viewerIsClient;
	const { roots, singleFreelancer, self } = buildRoots(detail, channelId, isolateFreelancer);
	const path = params.path ?? [];

	const chain = resolveSubmissionPath(roots, path);
	if (!chain) return null;
	const resolvedPath = chain.map((n) => n.segment);
	const pathStage = !channelId && chain[0]?.kind === "stage"
		? detail.channels.stages.find((stage) => stage.slug === chain[0].segment) ?? null
		: null;
	// The node the workspace is scoped to (deepest matched), or a virtual root over all root nodes.
	const scopedFiles = chain.length > 0
		? recFiles(chain[chain.length - 1])
		: roots.flatMap(recFiles);

	// The active submission unit is the unit node within the resolved chain (self or ancestor).
	let activeUnit: SubmissionUnit | null = null;
	let review: SubmissionReview | null = null;
	for (let i = 0; i < chain.length; i++) {
		if (chain[i].kind === "unit") {
			const unit = toUnit(chain[i], resolvedPath.slice(0, i + 1));
			if (unit) {
				activeUnit = unit;
				review = buildReview(chain[i], unit);
			}
			break;
		}
	}

	// Breadcrumb trail — the scope root plus one crumb per matched node.
	const rootLabel = channelId ? "Submissions" : "All stages";
	const breadcrumbs: SubmissionCrumb[] = [
		{ label: rootLabel, kind: "stage", path: [] },
		...chain.map((n, i) => ({
			label: n.label,
			kind: n.kind,
			path: resolvedPath.slice(0, i + 1),
		})),
	];

	// Filter + sort + page the scoped files.
	const sort = params.sort ?? "date";
	const dir = params.dir ?? (sort === "date" ? "desc" : "asc");
	const matched = scopedFiles.filter((it) => matches(it, params));
	const sorted = sortItems(matched, sort, dir);
	const total = sorted.length;

	const limit = Math.min(200, Math.max(1, params.limit ?? DEFAULT_LIMIT));
	let start = 0;
	if (params.cursor) {
		const idx = sorted.findIndex((it) => it.id === params.cursor);
		start = idx === -1 ? 0 : idx + 1;
	}
	const pageItems = sorted.slice(start, start + limit);
	const hasMore = start + limit < total;

	return {
		scope: channelId ? "channel" : "project",
		projectId: params.projectId,
		projectTitle: detail.title,
		format: detail.format,
		channelId,
		stageId: channelId ? stageForChannel(detail, channelId)?.id ?? null : pathStage?.id ?? null,
		// The stage's own answer is its setup's, which the service overlays with this viewer's edits.
		acceptedKinds: [],
		tree: roots.map(toWire),
		path: resolvedPath,
		breadcrumbs,
		items: pageItems,
		activeUnit,
		review,
		hasMore,
		nextCursor: hasMore && pageItems.length > 0 ? pageItems[pageItems.length - 1].id : null,
		total,
		// When isolated, the acting viewer IS the self submitter (rename own files); else the reviewing client.
		viewerId: isolateFreelancer ? self.id : VIEWER.id,
		viewerIsClient: isolateFreelancer ? false : detail.viewerIsClient,
		singleFreelancer,
		// The claimed, still-open tickets of the same scope's fixture board — the corpus's own tickets.
		tickets: (findBoardPage({ projectId: params.projectId, channelId })?.cards ?? [])
			.filter(ticketWorkLocked)
			.slice(0, 200)
			.map((card) => ({ id: card.id, title: card.title, kind: "ticket" as const })),
	};
}
// #endregion
