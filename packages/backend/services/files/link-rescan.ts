import { getServiceClient, isFilesBackendLive } from "../../core/supabase.ts";
import type { ItemRow } from "./asset-row.ts";
import { type LinkScan, scanLink } from "./link-scan.ts";

/**
 * link-rescan — a stored `unscannable` link verdict is asked again.
 *
 * A link filed in `/files` keeps the verdict `attachLink` wrote (Decision #314). A chat preview is
 * rescanned once its cached verdict lapses (`link-scan.ts`, ten minutes for `unscannable`), but a
 * stored row is not, so a Web Risk outage or a missing key at the moment of filing would leave the
 * link "not checked" for good. Here, a read of a library that finds a stored `unscannable` verdict
 * older than {@link LINK_RESCAN_MINUTES} starts a rescan in the background. The read shows the
 * stored verdict; the next read shows the new one.
 *
 * The rescan writes as the service role, exactly as the first verdict was written. It writes only
 * over the `unscannable` verdict it replaces (compare-and-set on `link_scanned_at`), so two readers
 * racing write once. A `safe`, `suspicious` or `blocked` verdict is never rescanned here, and with
 * the gate down nothing starts, because there is nothing to ask.
 */

// #region Dial
/**
 * Minutes a stored `unscannable` verdict stands before a read of its row rescans it.
 *
 * TODO(LK1): make this the platform param `link_rescan_minutes` (`security.platform_params`, its
 * own region in `00005001_seed_platform_params.sql`, read through `cachedGlobal` like
 * `claim_ttl_minutes`). LK1 kept it a constant because two other SQL sessions held the lane.
 */
export const LINK_RESCAN_MINUTES = 30;

/** The most rescans one read starts, so a library read never bursts into outbound fetches. */
export const MAX_RESCANS_PER_READ = 5;
// #endregion

// #region Due rows
/** The facts of a stored link a rescan reads. */
export type RescanRow = Pick<
	ItemRow,
	"id" | "source" | "link_url" | "link_scan_status" | "link_scanned_at"
>;

/**
 * The rows of a read whose stored verdict is due a rescan: a link, `unscannable`, scanned at least
 * `minutes` ago (or with no scan time at all), at most {@link MAX_RESCANS_PER_READ} of them.
 */
export function dueForRescan<T extends RescanRow>(
	rows: readonly T[],
	now: number,
	minutes: number = LINK_RESCAN_MINUTES,
): T[] {
	const cutoff = now - minutes * 60_000;
	return rows.filter((row) => {
		if (row.source !== "link" || !row.link_url || row.link_scan_status !== "unscannable") {
			return false;
		}
		const scannedAt = row.link_scanned_at ? Date.parse(row.link_scanned_at) : Number.NaN;
		return !Number.isFinite(scannedAt) || scannedAt <= cutoff;
	}).slice(0, MAX_RESCANS_PER_READ);
}

/**
 * The columns a rescan writes over a stored verdict. What the scan read of the page (its title,
 * description and re-hosted pictures) is written only for a `safe` verdict, as on the first write.
 */
export function rescanColumns(scan: LinkScan): Record<string, string | null> {
	const columns: Record<string, string | null> = {
		link_scan_status: scan.verdict,
		link_scanned_at: scan.scannedAt,
	};
	if (scan.verdict === "safe") {
		columns.link_title = scan.title;
		columns.link_description = scan.description;
		columns.link_favicon_url = scan.faviconUrl;
		columns.link_image_url = scan.imageUrl;
	}
	return columns;
}
// #endregion

// #region Rescan
/** Seams for tests; production passes none. */
export interface RescanDeps {
	live?: boolean;
	now?: () => number;
	scan?: (url: string) => Promise<LinkScan>;
	/** Write one row's new verdict over the stored one; true when a row changed. */
	write?: (row: RescanRow, columns: Record<string, string | null>) => Promise<boolean>;
}

/** Compare-and-set the new verdict over the stored `unscannable` one, as the service role. */
async function writeVerdict(
	row: RescanRow,
	columns: Record<string, string | null>,
): Promise<boolean> {
	const update = getServiceClient().schema("files").from("items").update(columns)
		.eq("id", row.id).eq("source", "link").eq("link_scan_status", "unscannable");
	const guarded = row.link_scanned_at
		? update.eq("link_scanned_at", row.link_scanned_at)
		: update.is("link_scanned_at", null);
	const { data, error } = await guarded.select("id");
	if (error) throw new Error(`files.items link rescan write failed: ${error.message}`);
	return (data ?? []).length > 0;
}

/**
 * Rescan the due rows of one read and store each new verdict. Never throws, and a read never waits
 * on it: start it with `void`. Resolves to how many stored verdicts changed. Logs ids and verdicts
 * only, never a URL.
 */
export async function rescanStaleLinks(
	rows: readonly RescanRow[],
	deps: RescanDeps = {},
): Promise<number> {
	try {
		if (!(deps.live ?? isFilesBackendLive())) return 0;
		const due = dueForRescan(rows, (deps.now ?? Date.now)());
		if (due.length === 0) return 0;
		const scan = deps.scan ?? ((url: string) => scanLink(url));
		const write = deps.write ?? writeVerdict;
		const written = await Promise.all(due.map(async (row) => {
			try {
				return await write(row, rescanColumns(await scan(row.link_url!)));
			} catch (error) {
				console.warn(
					`[files:link-rescan] item ${row.id}:`,
					error instanceof Error ? error.message : "failed",
				);
				return false;
			}
		}));
		return written.filter(Boolean).length;
	} catch {
		return 0;
	}
}
// #endregion
