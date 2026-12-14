/**
 * `deno task files:av-backfill [--limit N]` — scan, once, every stored original admitted before the
 * upload malware scan existed (T&S SN1, SEC AV-3): rows `uploaded` in an originals bucket with no
 * `metadata.av`. Each is scanned on the safety node exactly as the daily `files-av-rescan` job scans
 * (`services/files/av-rescan.ts`): clean writes `metadata.av`; infected removes the bytes and their
 * WebP tiers, quarantines the row, writes one `files.malware_scan` warn row and tells the file's owner
 * with the mandatory `file.quarantined` notice (PRD-D16, Decision #732).
 *
 * Needs `MALWARE_SCAN_LIVE=true`, a usable `SAFETY_NODE_URL` + `SAFETY_NODE_TOKEN` and the service-role
 * key, read from `.env.local` then `.env`. Idempotent: a second run finds only what the first could not
 * scan (an object missing from storage). Prints counts, never a file's name or bytes.
 * Exit 0 done · 1 the node stopped answering · 2 cannot run.
 *
 * Runs the same under `npm run files:av-backfill` (Node.js, tsx). What it may touch, as the deno
 * task grants: it reads `.env.local`, `.env` and the environment, and calls the database's API, its
 * storage and the safety node.
 */
import process from "node:process";
import { serverEnv } from "@projective/backend/core/env.ts";
import { isSupabaseConfigured } from "@projective/backend/core/supabase.ts";
import {
	backfillUnscanned,
	DEFAULT_AV_RESCAN_LIMIT,
	isMalwareScanReady,
} from "@server/services/files/av-rescan.ts";
import { load } from "./script-runtime.ts";

await load({ envPath: ".env.local", export: true });
await load({ export: true });

const args = process.argv.slice(2);
let limit = DEFAULT_AV_RESCAN_LIMIT;
const at = args.indexOf("--limit");
if (at !== -1) {
	limit = Number(args[at + 1]);
	args.splice(at, 2);
}
if (args.length > 0 || !Number.isInteger(limit) || limit < 1) {
	console.error("Usage: deno task files:av-backfill [--limit N]");
	process.exit(2);
}
if (!isSupabaseConfigured() || !serverEnv().supabaseServiceRoleKey) {
	console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set — nothing to read.");
	process.exit(2);
}
if (!isMalwareScanReady()) {
	console.error(
		"MALWARE_SCAN_LIVE is off, or SAFETY_NODE_URL / SAFETY_NODE_TOKEN are not usable — nothing scanned.",
	);
	process.exit(2);
}

const total = { scanned: 0, clean: 0, infected: 0, skipped: 0 };
let afterId: string | undefined;
for (;;) {
	const result = await backfillUnscanned(limit, afterId);
	if (!result.ok) {
		console.error(`Stopped: ${result.message}`);
		console.error(
			`So far: scanned ${total.scanned} · clean ${total.clean} · infected ${total.infected} · skipped ${total.skipped}`,
		);
		process.exit(1);
	}
	const run = result.data!;
	total.scanned += run.scanned;
	total.clean += run.clean;
	total.infected += run.infected;
	total.skipped += run.skipped;
	console.log(
		`batch: scanned ${run.scanned} · clean ${run.clean} · infected ${run.infected} · skipped ${run.skipped} (database ${run.dbVersion})`,
	);
	if (!run.more || !run.lastId) break;
	afterId = run.lastId;
}
console.log(
	`Done: scanned ${total.scanned} · clean ${total.clean} · infected ${total.infected} · skipped ${total.skipped}`,
);
