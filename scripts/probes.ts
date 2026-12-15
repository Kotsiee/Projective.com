/**
 * `deno task test:probes` — runs every `supabase/probes/*.sql` against the local Supabase database and
 * prints a per-probe pass/fail summary.
 *
 * A probe signals failure by raising: each file sets `\set ON_ERROR_STOP on` and asserts through a
 * `pg_temp` helper that does `RAISE EXCEPTION 'PROBE FAIL: …'`, so psql exits non-zero on the first
 * failed assertion or on any SQL error. The runner treats exit 0 as pass and anything else as fail,
 * and quotes the first `ERROR:` line psql printed.
 *
 * Probes run one at a time through `docker exec -i <container> psql -U postgres -d postgres -X -q`,
 * the invocation every probe header documents, so no host psql is needed. Most probes run inside one
 * transaction that they roll back. `ON_ERROR_STOP=1` is passed on the command line for every probe. The
 * concurrency probes (those gated on `:{?disposable}` or on the `probe.allow_commit` setting) commit
 * their fixtures and races, so they are SKIPPED unless `--disposable` is passed, which supplies both
 * gates — pass it only against a database about to be thrown away, as `deno task test:probes:fresh`
 * does right after `db:reset`.
 *
 *   deno task test:probes [--disposable] [--verbose] [--timeout=<seconds>] [name …]
 *
 * `name` filters by file basename (with or without `.sql`). `--verbose` prints a failing probe's full
 * psql output. `PROBES_DB_CONTAINER` overrides the container (default `supabase_db_Projective`).
 * Every probe gets the psql variable `api_schemas`: config.toml's exposed schemas, comma-joined.
 * Exits 0 when every probe that ran passed, 1 when any failed, 2 when the database is unreachable.
 * `supabase/probes/*.ts` probes need a running app server and are not run here.
 *
 * Runs the same under `npm run test:probes` (Node.js, tsx). What it may touch, which the deno task
 * grants and nothing more: it runs `docker` only, reads `supabase/probes` and `supabase/config.toml`,
 * and reads one variable, `PROBES_DB_CONTAINER`.
 *
 * **A hosted database** (architecture/deployment-runbook.md §3 step 2, the §5 restore drill; OPERATIONS OPS7):
 *
 *   npm run test:probes -- --operator-file <path> [--verbose] [--timeout=<seconds>] [name …]
 *
 * reads `CRON_VAULT_DB_URL` and `CRON_VAULT_DB_CA` from that operator file alone (the same file
 * `cron:vault --operator-file` reads, Decision #514 (j)) and runs only the probes
 * `supabase/probes/hosted-safe.txt` lists: each rolls back and needs no seed persona. A committing
 * probe never runs there, and `--disposable` is refused. psql runs in a throwaway container of the
 * local database's own image (`docker run --rm`, so no host psql is needed), over verified TLS
 * against the CA file, and the connection reaches it as environment variables passed by name, never
 * as an argument. The URL must be a session connection: the direct host or the session pooler (port
 * 5432), never the transaction pooler (6543), which breaks the probes' `pg_temp` helpers and session
 * settings. Every printed line has the password and the URL redacted. Under `deno run` this mode
 * needs `--allow-read` for the operator file as well.
 */

import { readdir, readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import process from "node:process";
import { parse as parseDotenv } from "@std/dotenv";
import { parseDbUrl, PLACEHOLDER, redactor } from "./cron-vault-plan.ts";
import { runCommand } from "./script-runtime.ts";

// #region Options
const PROBES_DIR = "supabase/probes";
const CONTAINER = process.env.PROBES_DB_CONTAINER ?? "supabase_db_Projective";
// ON_ERROR_STOP is forced here, not trusted to each file: a probe without it carries on in autocommit
// after a failed guard and still exits 0.
const PSQL = ["psql", "-d", "postgres", "-X", "-q", "-v", "ON_ERROR_STOP=1"];
// Committing probes open dblink sessions, and only a superuser may open one without a password.
const psqlUser = (commits: boolean) => ["-U", commits ? "supabase_admin" : "postgres"];
// The two markers a committing probe uses to refuse the shared database.
const COMMIT_MARKERS = [":{?disposable}", "probe.allow_commit"];
// The PostgREST-exposed schemas (`[api] schemas` in supabase/config.toml), passed to every probe as
// the psql variable `api_schemas`, so a grant probe derives the app's schemas instead of listing them.
const API_SCHEMAS = apiSchemas(await readFile("supabase/config.toml", "utf8"));

// `--operator-file <path>` and `--operator-file=<path>` both name the hosted database's operator file.
const OPERATOR_FLAG = "--operator-file";
const rawArgs = process.argv.slice(2);
const args: string[] = [];
let operatorFile: string | undefined;
for (let i = 0; i < rawArgs.length; i++) {
	const arg = rawArgs[i];
	if (arg === OPERATOR_FLAG) operatorFile = rawArgs[++i] ?? "";
	else if (arg.startsWith(`${OPERATOR_FLAG}=`)) operatorFile = arg.slice(OPERATOR_FLAG.length + 1);
	else args.push(arg);
}
const flags = args.filter((a) => a.startsWith("--"));
const names = args.filter((a) => !a.startsWith("--")).map((n) => n.replace(/\.sql$/, ""));
const disposable = flags.includes("--disposable");
const verbose = flags.includes("--verbose");
const timeoutSec = Number(flags.find((f) => f.startsWith("--timeout="))?.split("=")[1] ?? 180);
// The hosted-safe list, and where the CA file is mounted in the psql container.
const HOSTED_SAFE = `${PROBES_DIR}/hosted-safe.txt`;
const CA_IN_CONTAINER = "/run/probes-ca.crt";
// #endregion

// #region Config
/** The `schemas` array of config.toml's `[api]` table, comma-joined. */
function apiSchemas(toml: string): string {
	const api = toml.split(/^\[/m).find((table) => table.startsWith("api]"));
	const list = api?.match(/^schemas\s*=\s*\[([^\]]*)\]/m)?.[1];
	if (list === undefined) throw new Error("supabase/config.toml has no [api] schemas list");
	return list.split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean).join(",");
}
// #endregion

// #region Hosted database
/** What a hosted run needs: psql's environment, the CA file to mount, the image, and a redactor. */
interface HostedTarget {
	/** `host:port/database`, the only part of the connection ever printed. */
	label: string;
	/** The libpq variables psql reads; `docker run -e NAME` passes each by name. */
	env: Record<string, string>;
	/** The CA file's absolute path on this machine. */
	caPath: string;
	/** The local database container's image, which carries psql. */
	image: string;
	/** Strips the password and the URL from a line before it is printed. */
	redact: (line: string) => string;
}

/** Prints a refusal and exits 2: the hosted run cannot start. */
function refuse(message: string): never {
	console.error(`test:probes: ${message}`);
	process.exit(2);
}

/**
 * Reads the operator file and vets the connection without echoing it: a postgres URL off loopback,
 * a session connection, and a readable CA file.
 */
async function hostedTarget(path: string): Promise<HostedTarget> {
	if (!path) refuse(`${OPERATOR_FLAG} needs a path.`);
	if (disposable) {
		refuse("--disposable never runs against a hosted database: committing probes stay local.");
	}
	let operator: Record<string, string>;
	try {
		operator = parseDotenv(await readFile(path, "utf8"));
	} catch {
		refuse(
			`cannot read ${path}. Under \`deno task test:probes\` no file outside supabase/ is readable: run \`deno run --allow-run=docker --allow-read --allow-env=PROBES_DB_CONTAINER scripts/probes.ts ${OPERATOR_FLAG} <path>\`.`,
		);
	}
	const conn = parseDbUrl(operator.CRON_VAULT_DB_URL);
	if ("problem" in conn) refuse(`${conn.problem} in ${path}.`);
	if (conn.loopback) {
		refuse(`CRON_VAULT_DB_URL in ${path} is a loopback address: run the local mode instead.`);
	}
	if (conn.port === 6543) {
		refuse(
			`CRON_VAULT_DB_URL in ${path} is the transaction pooler (6543): use the session pooler (5432) or the direct connection.`,
		);
	}
	const ca = operator.CRON_VAULT_DB_CA;
	if (!ca || ca.toUpperCase().includes(PLACEHOLDER)) {
		refuse(
			`a hosted database is reached only over verified TLS: set CRON_VAULT_DB_CA in ${path} to the provider's CA file (Supabase: Database settings → SSL configuration).`,
		);
	}
	const caPath = resolve(ca);
	try {
		if (!(await stat(caPath)).isFile()) throw new Error("not a file");
	} catch {
		refuse(`CRON_VAULT_DB_CA in ${path} names a file that cannot be read.`);
	}
	const inspect = await runCommand("docker", ["inspect", "-f", "{{.Config.Image}}", CONTAINER]);
	const image = inspect.stdout.trim();
	if (inspect.code !== 0 || !image) {
		refuse(
			`psql runs in the local database's image, and container ${CONTAINER} is not here: start the local stack once (\`npx supabase start\`) or set PROBES_DB_CONTAINER.`,
		);
	}
	return {
		label: conn.label,
		env: {
			PGHOST: conn.hostname,
			PGPORT: String(conn.port),
			PGUSER: conn.user,
			PGPASSWORD: conn.password,
			PGDATABASE: conn.database,
			PGSSLMODE: "verify-full",
			PGSSLROOTCERT: CA_IN_CONTAINER,
			PGAPPNAME: "projective-probes",
			PGCONNECT_TIMEOUT: "15",
		},
		caPath,
		image,
		redact: redactor([operator.CRON_VAULT_DB_URL, conn.password]),
	};
}

/** The hosted-safe list: basenames, `#` comments and blank lines ignored. */
async function hostedSafe(): Promise<Set<string>> {
	const text = await readFile(HOSTED_SAFE, "utf8");
	return new Set(
		text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#")),
	);
}

const hosted = operatorFile === undefined ? null : await hostedTarget(operatorFile);
const say = (line: string) => (hosted ? hosted.redact(line) : line);
// #endregion

// #region Probe execution
/** Outcome of one probe file. */
interface ProbeResult {
	name: string;
	status: "pass" | "fail" | "skip";
	ms: number;
	detail: string;
}

async function psql(sql: string, commits = false): Promise<{ code: number; out: string }> {
	if (hosted) {
		// A throwaway container per probe: the connection is passed by name (`-e PGPASSWORD`), so its
		// values live only in this process's and the container's environment, never in an argument.
		const { code, stdout, stderr } = await runCommand(
			"docker",
			[
				"run",
				"--rm",
				"-i",
				"--entrypoint",
				"psql",
				...Object.keys(hosted.env).flatMap((name) => ["-e", name]),
				"--mount",
				`type=bind,source=${hosted.caPath},target=${CA_IN_CONTAINER},readonly`,
				hosted.image,
				"-X",
				"-q",
				"-v",
				"ON_ERROR_STOP=1",
				"-v",
				`api_schemas=${API_SCHEMAS}`,
			],
			{ input: sql, env: hosted.env, timeoutMs: timeoutSec * 1000 },
		);
		return { code, out: stdout + stderr };
	}
	const env = commits ? ["-e", "PGOPTIONS=-c probe.allow_commit=on"] : [];
	const vars = ["-v", `api_schemas=${API_SCHEMAS}`, ...(commits ? ["-v", "disposable=1"] : [])];
	const { code, stdout, stderr } = await runCommand(
		"docker",
		["exec", "-i", ...env, CONTAINER, ...PSQL, ...psqlUser(commits), ...vars],
		{ input: sql, timeoutMs: timeoutSec * 1000 },
	);
	return { code, out: stdout + stderr };
}

/** The line that explains a failure: psql's first `ERROR:` line, else the last non-empty line. */
function reason(out: string): string {
	const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	const err = lines.find((l) => /\bERROR:/.test(l));
	return (err ?? lines.at(-1) ?? "no output").replace(/^psql:<stdin>:\d+:\s*/, "");
}

async function runProbe(name: string, sql: string): Promise<ProbeResult> {
	const commits = COMMIT_MARKERS.some((m) => sql.includes(m));
	if (commits && hosted) {
		return { name, status: "skip", ms: 0, detail: "commits; never on a hosted database" };
	}
	if (commits && !disposable) {
		return { name, status: "skip", ms: 0, detail: "commits; needs --disposable" };
	}
	const started = performance.now();
	const { code, out } = await psql(sql, commits);
	const ms = Math.round(performance.now() - started);
	if (code === 0) return { name, status: "pass", ms, detail: "" };
	if (verbose) console.error(say(`\n--- ${name} (exit ${code}) ---\n${out.trimEnd()}\n`));
	const detail = code === 137 ? `timed out after ${timeoutSec}s` : reason(out);
	return { name, status: "fail", ms, detail };
}
// #endregion

// #region Main
const probe = await psql("SELECT 1;");
if (probe.code !== 0) {
	if (hosted) {
		console.error(say(`Cannot reach ${hosted.label}: ${reason(probe.out)}`));
		console.error(
			"Check the operator file's URL (session pooler on an IPv4 network) and its CA file.",
		);
	} else {
		console.error(`Cannot reach the database in container ${CONTAINER}: ${reason(probe.out)}`);
		console.error("Start the local stack (`npx supabase start`) or set PROBES_DB_CONTAINER.");
	}
	process.exit(2);
}

// A hosted run takes only the hosted-safe list, and a name outside it is refused, not skipped.
const allowed = hosted ? await hostedSafe() : null;
if (allowed) {
	const outside = names.filter((n) => !allowed.has(n));
	if (outside.length > 0) {
		refuse(`not in ${HOSTED_SAFE}, so never run on a hosted database: ${outside.join(", ")}.`);
	}
}
const files: string[] = [];
for (const entry of await readdir(PROBES_DIR, { withFileTypes: true })) {
	if (!entry.isFile() || !entry.name.endsWith(".sql")) continue;
	const name = entry.name.replace(/\.sql$/, "");
	if (allowed && !allowed.has(name)) continue;
	if (names.length === 0 || names.includes(name)) files.push(name);
}
if (files.length === 0) {
	console.error(`No probe matched ${names.join(", ")} in ${PROBES_DIR}.`);
	process.exit(2);
}
if (allowed) {
	// A listed probe that no longer exists would shrink the hosted proof without a word.
	const missing = names.length === 0 ? [...allowed].filter((n) => !files.includes(n)) : [];
	if (missing.length > 0) {
		refuse(`${HOSTED_SAFE} names probes that do not exist: ${missing.join(", ")}.`);
	}
	console.log(say(`Hosted probes against ${hosted!.label}, ${files.length} from ${HOSTED_SAFE}:`));
} else {
	// Said on every local run too, so a hosted run whose flag was lost cannot pass as hosted evidence.
	console.log(`Local probes in container ${CONTAINER}, ${files.length} selected:`);
}
const sources = new Map<string, string>();
for (const name of files) sources.set(name, await readFile(`${PROBES_DIR}/${name}.sql`, "utf8"));
// Committing probes run last: the seed rows they leave behind would break the fixtures of later probes.
const commitsRank = (name: string) =>
	Number(COMMIT_MARKERS.some((m) => sources.get(name)!.includes(m)));
files.sort((a, b) => commitsRank(a) - commitsRank(b) || a.localeCompare(b));

const results: ProbeResult[] = [];
for (const name of files) {
	const result = await runProbe(name, sources.get(name)!);
	results.push(result);
	const tag = { pass: "PASS", fail: "FAIL", skip: "SKIP" }[result.status];
	const time = result.status === "skip" ? "" : ` (${result.ms} ms)`;
	console.log(say(`${tag}  ${name}${time}${result.detail ? `  — ${result.detail}` : ""}`));
}

const count = (s: ProbeResult["status"]) => results.filter((r) => r.status === s).length;
const failed = results.filter((r) => r.status === "fail");
console.log(
	`\n${results.length} probes: ${count("pass")} passed, ${failed.length} failed, ${
		count("skip")
	} skipped.`,
);
if (failed.length > 0) {
	console.log("Failed:");
	for (const r of failed) console.log(say(`  ${r.name}  — ${r.detail}`));
	process.exit(1);
}
// #endregion
