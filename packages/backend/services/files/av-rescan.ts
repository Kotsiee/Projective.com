import {
	AV_RESCAN_DAYS_PARAM,
	MALWARE_SCAN_LOG_SCOPE,
	type MalwareScanRecord,
	SafetyNodeHealthSchema,
} from "@projective/types/files";
import { fail, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient, mocksForcedResult } from "../../core/supabase.ts";
import { downloadObject, removeObjects } from "../../core/storage-signed.ts";
import { isBearerAuthorised } from "../../core/bearer.ts";
import { serverEnv } from "../../core/env.ts";
import {
	callSafetyNode,
	SAFETY_NODE_TIMEOUT_MS,
	safetyNodeConfig,
} from "../../core/safety-node.ts";
import { type MalwareScanOutcome, scanForMalware } from "./malware-scan.ts";

/**
 * av-rescan — files admitted clean are scanned again once the node's signatures move on (T&S SN1,
 * SEC AV-3; EPI §6.4). A file clean on Monday can match Tuesday's signatures.
 *
 * - {@link rescanRecentOriginals} is the `files-av-rescan` job (daily, `00005060`): originals whose
 *   `metadata.av` was written within the last `av_rescan_days` (`00005001`) under a signature database
 *   other than the node's current one.
 * - {@link backfillUnscanned} is the one-off `deno task files:av-backfill`: stored originals with no
 *   `metadata.av` at all, admitted before the scan existed.
 *
 * A hit is handled as at admission: the object and its WebP tiers leave storage, the row becomes
 * `quarantined` with the scan's record, and one `files.malware_scan` warn row names the file's id and
 * the signature (never its name or a byte of it). The same database write tells the file's owner, once,
 * with the mandatory `file.quarantined` notice that names the file and never the signature (PRD-D16,
 * Decision #732; nothing restricts a person silently, Decision #147 (d)). A clean answer refreshes
 * `metadata.av`. Both runs need the gate on and the node configured; without them they scan nothing.
 */

// #region Types
/** One stored original the run scans. */
export interface RescanRow {
	id: string;
	bucket_id: string;
	storage_path: string;
	/** The row's stored envelope, kept whole and given a new `av`. */
	metadata: Record<string, unknown> | null;
}

/** What one run did. */
export interface AvRescanRun {
	/** Files the run looked at. */
	scanned: number;
	clean: number;
	/** Files found infected, now quarantined and gone from storage. */
	infected: number;
	/** Files whose object was missing, or past the scanner's limit: left as they are. */
	skipped: number;
	/** The node's signature database the run scanned against; `null` when it could not run. */
	dbVersion: string | null;
	/** Why nothing ran, when nothing did. */
	idle?: "gate_off";
	/** The backfill's cursor: the last row id this batch read, `null` when it read none. */
	lastId?: string | null;
	/** The backfill read a full batch, so another may follow. */
	more?: boolean;
}

/** The run's seams; the live service by default. A test supplies each. */
export interface AvRescanDeps {
	/** The node's current `db_version`, `null` when it did not answer. Absent: the gate is off. */
	currentDbVersion: () => Promise<string | null | undefined>;
	rescanDays: () => Promise<number>;
	/** Rows scanned since `since` under a database other than `dbVersion`, newest scan first. */
	listStale: (since: string, dbVersion: string, limit: number) => Promise<RescanRow[]>;
	/** Stored originals with no `metadata.av`, by id, after `afterId` when given (a cursor). */
	listUnscanned: (limit: number, afterId?: string) => Promise<RescanRow[]>;
	download: (bucket: string, path: string) => Promise<Uint8Array | null>;
	scan: (bytes: Uint8Array, id: string) => Promise<MalwareScanOutcome>;
	/** Write a clean answer's `metadata` to the row. */
	update: (id: string, patch: { metadata: Record<string, unknown> }) => Promise<void>;
	/**
	 * Quarantine a stored file the scan found infected, with `record` as its `metadata.av`, and tell
	 * its owner (`files.quarantine_rescanned_file`). `false` when the row was no longer `uploaded`, so
	 * an earlier run or another writer already acted and nobody is told twice.
	 */
	quarantine: (id: string, record: MalwareScanRecord) => Promise<boolean>;
	/** The row's WebP tier objects. */
	tierPaths: (id: string) => Promise<string[]>;
	remove: (bucket: string, paths: readonly string[]) => Promise<boolean>;
	logHit: (row: RescanRow, record: MalwareScanRecord) => Promise<void>;
	now: () => Date;
}
// #endregion

// #region Limits
/** Files per run by default, and at most. */
export const DEFAULT_AV_RESCAN_LIMIT = 200;
export const MAX_AV_RESCAN_LIMIT = 1000;
/** The window when `av_rescan_days` is missing or not a positive whole number. */
export const DEFAULT_AV_RESCAN_DAYS = 7;
/** The buckets that hold uploaded originals: what the backfill reads. Renditions are re-encodes. */
export const ORIGINAL_BUCKETS = [
	"personal",
	"workspace",
	"contact",
	"project",
	"messages",
	"originals",
] as const;
// #endregion

// #region The node's signature database
/**
 * The clamd signature database a `GET /healthz` answer names, `null` when clamd is not up (PRD-D22).
 * Since contract 0.5.0 (TRUST N7) `/healthz` is a `503` while any engine is down, and its body still
 * carries `details`: which engines answered, and clamd's database while clamd does. A Presidio outage
 * leaves clamd scanning, so a `503` whose `details.engines.clamd` is up still names the database; the
 * run stops only when clamd itself is down or its block is absent.
 */
export function clamdDbVersion(status: number, body: unknown): string | null {
	if (status !== 200 && status !== 503) return null;
	const health = SafetyNodeHealthSchema.safeParse(body);
	if (!health.success) return null;
	const details = health.data.details;
	if (!details?.engines.clamd || !details.clamd) return null;
	return details.clamd.db_version;
}
// #endregion

// #region Live seams
const ROW_COLUMNS = "id, bucket_id, storage_path, metadata";

const LIVE: AvRescanDeps = {
	currentDbVersion: async () => {
		const config = safetyNodeConfig();
		if (!serverEnv().malwareScanLive || !config) return undefined;
		const response = await callSafetyNode(config, {
			method: "GET",
			path: "/healthz",
			timeoutMs: SAFETY_NODE_TIMEOUT_MS.health,
		});
		if (!response) return null;
		return clamdDbVersion(response.status, await response.json().catch(() => null));
	},
	rescanDays: async () => {
		const { data } = await getServiceClient().schema("security").from("platform_params")
			.select("value").eq("key", AV_RESCAN_DAYS_PARAM).maybeSingle();
		const days = Number((data as { value?: unknown } | null)?.value);
		return Number.isInteger(days) && days > 0 ? days : DEFAULT_AV_RESCAN_DAYS;
	},
	listStale: async (since, dbVersion, limit) => {
		const { data, error } = await getServiceClient().schema("files").from("items")
			.select(ROW_COLUMNS)
			.eq("status", "uploaded").eq("source", "supabase").is("deleted_at", null)
			.gte("metadata->av->>at", since)
			.neq("metadata->av->>db_version", dbVersion)
			.order("updated_at", { ascending: false })
			.limit(limit);
		if (error) throw new Error(`files.items rescan list failed: ${error.message}`);
		return (data ?? []) as RescanRow[];
	},
	listUnscanned: async (limit, afterId) => {
		let query = getServiceClient().schema("files").from("items")
			.select(ROW_COLUMNS)
			.eq("status", "uploaded").eq("source", "supabase").is("deleted_at", null)
			.in("bucket_id", [...ORIGINAL_BUCKETS])
			.is("metadata->av", null);
		if (afterId) query = query.gt("id", afterId);
		const { data, error } = await query.order("id", { ascending: true }).limit(limit);
		if (error) throw new Error(`files.items backfill list failed: ${error.message}`);
		return (data ?? []) as RescanRow[];
	},
	download: downloadObject,
	scan: (bytes, id) => scanForMalware(bytes, { requestId: id }, { development: false }),
	update: async (id, patch) => {
		const { error } = await getServiceClient().schema("files").from("items")
			.update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
		if (error) throw new Error(`files.items rescan write failed: ${error.message}`);
	},
	quarantine: async (id, record) => {
		const { data, error } = await getServiceClient().schema("files")
			.rpc("quarantine_rescanned_file", { p_item_id: id, p_av: record });
		if (error) throw new Error(`files.items rescan quarantine failed: ${error.message}`);
		return data === true;
	},
	tierPaths: async (id) => {
		const { data } = await getServiceClient().schema("files").from("item_variants")
			.select("storage_path").eq("item_id", id);
		return ((data ?? []) as Array<{ storage_path: string }>).map((v) => v.storage_path);
	},
	remove: removeObjects,
	logHit: async (row, record) => {
		const { error } = await getServiceClient().schema("ops").from("log_entries").insert({
			client_id: `malware-scan:rescan:${row.id}`,
			level: "warn",
			message: `A stored file matched ${record.signature ?? "a malware signature"} on a rescan ` +
				`(database ${record.db_version}); its bytes were removed and the file quarantined.`,
			occurred_at: record.at,
			source: "server",
			scope: MALWARE_SCAN_LOG_SCOPE,
			data: {
				item_id: row.id,
				bucket: row.bucket_id,
				signature: record.signature ?? null,
				db_version: record.db_version,
			},
		});
		if (error) console.error("[files:av-rescan] hit not logged", error.message);
	},
	now: () => new Date(),
};
// #endregion

// #region Runs

function clampLimit(limit: number): number {
	return Math.min(Math.max(Math.trunc(limit) || DEFAULT_AV_RESCAN_LIMIT, 1), MAX_AV_RESCAN_LIMIT);
}

/**
 * Scan each row's stored bytes and act on the verdict. Stops at the first answer the node did not give
 * (the rest wait for the next run) and reports it as `unavailable`.
 */
async function scanRows(
	rows: RescanRow[],
	deps: AvRescanDeps,
): Promise<{ run: Omit<AvRescanRun, "dbVersion">; unavailable: boolean }> {
	const run = { scanned: 0, clean: 0, infected: 0, skipped: 0 };
	for (const row of rows) {
		const bytes = await deps.download(row.bucket_id, row.storage_path);
		if (!bytes || bytes.byteLength === 0) {
			run.skipped++;
			continue;
		}
		const outcome = await deps.scan(bytes, row.id);
		if (outcome.kind === "unavailable") return { run, unavailable: true };
		run.scanned++;
		if (outcome.kind === "too_large" || outcome.kind === "skipped") {
			run.skipped++;
			continue;
		}
		if (outcome.kind === "clean") {
			await deps.update(row.id, { metadata: { ...(row.metadata ?? {}), av: outcome.record } });
			run.clean++;
			continue;
		}
		const tiers = await deps.tierPaths(row.id);
		if (!await deps.remove(row.bucket_id, [row.storage_path, ...tiers])) {
			console.error("[files:av-rescan] Storage refused a removal for", row.id);
		}
		if (await deps.quarantine(row.id, outcome.record)) await deps.logHit(row, outcome.record);
		run.infected++;
	}
	return { run, unavailable: false };
}

/**
 * The daily rescan: up to `limit` originals scanned in the last `av_rescan_days` under an older
 * signature database. 503 when the node does not answer, so the job reads as failing.
 */
export async function rescanRecentOriginals(
	limit: number,
	deps: AvRescanDeps = LIVE,
): Promise<ServiceResult<AvRescanRun>> {
	try {
		const dbVersion = await deps.currentDbVersion();
		if (dbVersion === undefined) {
			return ok({
				scanned: 0,
				clean: 0,
				infected: 0,
				skipped: 0,
				dbVersion: null,
				idle: "gate_off",
			});
		}
		if (dbVersion === null) return fail(503, { message: "The safety node did not answer." });
		const days = await deps.rescanDays();
		const since = new Date(deps.now().getTime() - days * 86_400_000).toISOString();
		const rows = await deps.listStale(since, dbVersion, clampLimit(limit));
		const { run, unavailable } = await scanRows(rows, deps);
		if (unavailable) {
			return fail(503, {
				message: `The safety node stopped answering after ${run.scanned} files.`,
			});
		}
		return ok({ ...run, dbVersion });
	} catch (error) {
		const mocked = mocksForcedResult(error);
		if (mocked) return mocked;
		throw error;
	}
}

/**
 * One backfill batch: up to `limit` stored originals with no scan record, after `afterId`. A file it
 * cannot scan (its object missing, or past the scanner's limit) keeps no record, so the caller walks
 * on with the answered `lastId` rather than reading the same rows again.
 */
export async function backfillUnscanned(
	limit: number,
	afterId?: string,
	deps: AvRescanDeps = LIVE,
): Promise<ServiceResult<AvRescanRun>> {
	const dbVersion = await deps.currentDbVersion();
	if (dbVersion === undefined) {
		return ok({ scanned: 0, clean: 0, infected: 0, skipped: 0, dbVersion: null, idle: "gate_off" });
	}
	if (dbVersion === null) return fail(503, { message: "The safety node did not answer." });
	const batch = clampLimit(limit);
	const rows = await deps.listUnscanned(batch, afterId);
	const { run, unavailable } = await scanRows(rows, deps);
	if (unavailable) {
		return fail(503, { message: `The safety node stopped answering after ${run.scanned} files.` });
	}
	return ok({ ...run, dbVersion, lastId: rows.at(-1)?.id ?? null, more: rows.length === batch });
}

/** Whether the scan can run here: `MALWARE_SCAN_LIVE` on and the node's settings usable. */
export function isMalwareScanReady(): boolean {
	return serverEnv().malwareScanLive && safetyNodeConfig() !== null;
}

/** Whether a request carries the scheduler's bearer for this job (`FILES_CRON_SECRET`). */
export function isAvRescanCronAuthorised(authorization: string | null): boolean {
	return isBearerAuthorised(authorization, serverEnv().filesCronSecret);
}
// #endregion
