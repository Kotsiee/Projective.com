/**
 * `deno task deploy:spec` writes the DigitalOcean App Platform spec a hosted release applies
 * (OPERATIONS_BUILD_PROMPTS.md OPS6 step 4, PRD-G8; Decision #512 (a), ruled 2026-12-11; the order
 * it runs in is documentation/architecture/DEPLOYMENT_RUNBOOK.md §Release):
 *
 *   deno task deploy:spec --env-file .env.staging --target staging \
 *     --digest sha256:<64 hex> --vpc-id <uuid> --out .env.staging.app.json
 *
 * It renders `deploy/digitalocean/app-spec.ts` with the image digest, the VPC and the env file's app
 * keys, and refuses to write anything unless the env file passes every `deploy:check` rule for the
 * target first, so a spec that reaches `doctl` carries only a checked environment.
 *
 * The output holds the env file's values, so it obeys the env file's rules: its name must start with
 * `.env.` (git- and docker-ignored), it is written owner-only where the OS allows, and the operator
 * deletes it after `doctl apps create|update`. Nothing it prints is a value: rule ids, key counts, the
 * digest, the host and the path.
 *
 * Which keys reach the host: every key in the env file that the manifest lists as read by the app
 * (`reader: "app"`) and live. A key only the Supabase CLI reads (`supabase config push`), an
 * operator's credential, a planned key or a key the manifest does not know stays out and is listed
 * as a note. A `secret` goes as App Platform `SECRET` (encrypted on submission); the rest as `GENERAL`.
 *
 * Exit codes: 0 written · 1 the env file breaks a `deploy:check` rule · 2 cannot run (a bad argument,
 * an unreadable file, an output name that is not `.env.*`).
 *
 * What it may touch, which the deno task grants (`--allow-read --allow-write`) and `npm run
 * deploy:spec` (Node.js, tsx) leaves to the script: it reads the env file and the gates file, writes
 * the one `--out` file, and makes no network call and no `process.env` read.
 */
import process from "node:process";
import { parse as parseDotenv } from "@std/dotenv";
import {
	HOSTED_TARGETS,
	type HostedTarget,
	manifestEntry,
} from "@projective/backend/core/env-manifest.ts";
import { type AppEnv, appSpec } from "../deploy/digitalocean/app-spec.ts";
import { checkEnv, GATES_FILE, gatesFor } from "./deploy-check.ts";
import { isEntryPoint, readText, writeText } from "./script-runtime.ts";

// #region Pure rules
/** A container image digest as DOCR reports it. */
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/** A VPC id as `doctl vpcs list` prints it. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A key the env file holds that does not reach the host, and why. Never a value. */
export interface Omitted {
	key: string;
	reason: string;
}

/**
 * Splits a checked env file into what the host receives and what stays behind. Pure; keys keep the
 * env file's order, so two renders of one file are byte-identical.
 */
export function hostEnvs(env: Readonly<Record<string, string>>): {
	envs: AppEnv[];
	omitted: Omitted[];
} {
	const envs: AppEnv[] = [];
	const omitted: Omitted[] = [];
	for (const [key, value] of Object.entries(env)) {
		const entry = manifestEntry(key);
		if (!entry) omitted.push({ key, reason: "is not in the env manifest" });
		else if (entry.confine) omitted.push({ key, reason: `is confined (${entry.confine})` });
		else if (entry.status !== "live") omitted.push({ key, reason: "is planned; the app reads nothing" });
		else if (entry.reader !== "app") omitted.push({ key, reason: `is read by ${entry.reader}, not the app` });
		else {
			envs.push({
				key,
				value,
				scope: "RUN_TIME",
				type: entry.kind === "secret" ? "SECRET" : "GENERAL",
			});
		}
	}
	return { envs, omitted };
}

/** Whether an output path is one the env file's ignore rules already cover (`.env.*`). */
export function isEnvNamed(path: string): boolean {
	const base = path.replaceAll("\\", "/").split("/").pop() ?? "";
	return base.startsWith(".env.") && base.length > ".env.".length;
}
// #endregion

// #region CLI
/** What {@link run} needs from the outside world. Tests pass fakes. */
export interface DeploySpecDeps {
	args: readonly string[];
	readText: (path: string) => Promise<string>;
	/** Writes the rendered spec, owner-only where the OS allows. */
	writeText: (path: string, text: string) => Promise<void>;
	print: (line: string) => void;
}

const USAGE = [
	"usage: deno task deploy:spec --env-file <path> --target staging|production \\",
	"         --digest sha256:<hex> --vpc-id <uuid> --out .env.<target>.app.json [--gates <path>]",
	"  --env-file <path>  the env file the host will receive (read only; never printed)",
	"  --target <name>    staging or production",
	"  --digest <digest>  the image's DOCR digest (immutable; a rollback names the previous one)",
	"  --vpc-id <uuid>    the lon1 VPC the safety node's Droplet is in (doctl vpcs list)",
	"  --out <path>       where to write the spec; must be named .env.* (it holds the values)",
	`  --gates <path>     the release's gate declaration (default ${GATES_FILE})`,
	"  exit 0 written · 1 the env file breaks a deploy:check rule · 2 cannot run",
];

const FLAGS = ["--env-file", "--target", "--digest", "--vpc-id", "--out", "--gates"] as const;
type Flag = typeof FLAGS[number];

function parseArgs(
	args: readonly string[],
): { values: Partial<Record<Flag, string>>; help?: boolean; error?: string } {
	const values: Partial<Record<Flag, string>> = {};
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--help" || arg === "-h") return { values, help: true };
		if (!(FLAGS as readonly string[]).includes(arg)) {
			return { values, error: `unknown argument ${arg.startsWith("-") ? arg : "(positional)"}` };
		}
		const value = args[++i];
		if (!value || value.startsWith("--")) return { values, error: `${arg} needs a value` };
		values[arg as Flag] = value;
	}
	return { values };
}

function isHostedTarget(value: string | undefined): value is HostedTarget {
	return (HOSTED_TARGETS as readonly string[]).includes(value ?? "");
}

/** Renders and writes the spec; returns the exit code. */
export async function run(deps: DeploySpecDeps): Promise<number> {
	const say = deps.print;
	const fail = (message: string) => {
		say(`deploy:spec: ${message}`);
		USAGE.forEach(say);
		return 2;
	};
	const parsed = parseArgs(deps.args);
	if (parsed.help) {
		USAGE.forEach(say);
		return 0;
	}
	if (parsed.error) return fail(parsed.error);
	const v = parsed.values;
	if (!v["--env-file"]) return fail("--env-file is required");
	if (!isHostedTarget(v["--target"])) return fail("--target must be staging or production");
	if (!v["--digest"] || !DIGEST.test(v["--digest"])) {
		return fail("--digest must be sha256: and 64 lowercase hex digits");
	}
	if (!v["--vpc-id"] || !UUID.test(v["--vpc-id"])) return fail("--vpc-id must be a VPC UUID");
	if (!v["--out"] || !isEnvNamed(v["--out"])) {
		return fail("--out must be named .env.* so git and docker ignore it (it holds the values)");
	}
	const target = v["--target"];

	let env: Record<string, string>;
	try {
		env = parseDotenv((await deps.readText(v["--env-file"])).replaceAll("\r", ""));
	} catch (error) {
		say(`deploy:spec: cannot read the env file ${v["--env-file"]} (${(error as Error).name})`);
		return 2;
	}
	const gatesPath = v["--gates"] ?? GATES_FILE;
	let gates;
	try {
		const result = gatesFor(JSON.parse(await deps.readText(gatesPath)), target);
		if ("error" in result) {
			say(`deploy:spec: ${result.error} (${gatesPath})`);
			return 2;
		}
		gates = result.gates;
	} catch (error) {
		say(`deploy:spec: cannot read the gates file ${gatesPath} (${(error as Error).name})`);
		return 2;
	}

	const { findings } = checkEnv({ env, target, gates });
	if (findings.length > 0) {
		const rules = [...new Set(findings.map((finding) => finding.rule))];
		say(
			`deploy:spec: the env file breaks ${findings.length} deploy:check finding(s) ` +
				`(${rules.join(", ")}); nothing written. Run deno task deploy:check first.`,
		);
		return 1;
	}

	// deploy:check's app-url rule has already held APP_URL to a bare https origin on a public host.
	const host = new URL(env.APP_URL).hostname;
	const { envs, omitted } = hostEnvs(env);
	const spec = appSpec({ target, digest: v["--digest"], vpcId: v["--vpc-id"], host, envs });
	try {
		await deps.writeText(v["--out"], `${JSON.stringify(spec, null, "\t")}\n`);
	} catch (error) {
		say(`deploy:spec: cannot write ${v["--out"]} (${(error as Error).name})`);
		return 2;
	}
	const secrets = envs.filter((entry) => entry.type === "SECRET").length;
	say(`deploy:spec · target ${target} · projective-${target} · ${host}`);
	say(`  image   ${v["--digest"]}`);
	say(`  envs    ${envs.length} (${secrets} secret, ${envs.length - secrets} general)`);
	for (const entry of omitted) say(`  · left out  ${entry.key}  ${entry.reason}`);
	say(`deploy:spec: wrote ${v["--out"]}; delete it once doctl has applied it`);
	return 0;
}

if (isEntryPoint(import.meta)) {
	process.exit(
		await run({
			args: process.argv.slice(2),
			readText,
			writeText: (path, text) => writeText(path, text, { mode: 0o600 }),
			print: (line) => console.log(line),
		}),
	);
}
// #endregion
