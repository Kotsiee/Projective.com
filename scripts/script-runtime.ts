/**
 * What a script under `scripts/` needs from its runtime, written against `node:` built-ins so every
 * script runs unchanged under `deno run` (its `deno task`) and under Node.js through tsx (its
 * `npm run` script of the same name) (Decision #756, RT8).
 *
 * - {@link isEntryPoint} answers "was this file started, or imported?": `import.meta.main` where the
 *   runtime has it (Deno, Node.js 24.2 and later), else a comparison with `process.argv[1]`, so a
 *   guard such as `deploy:check` never exits 0 on an older Node having checked nothing.
 * - {@link load} and {@link loadSync} are `@std/dotenv`'s loaders with the same options and the same
 *   rules: a missing file reads as `{}`, `export` never overwrites a variable already set, and the
 *   text is read as `Deno.readTextFile` reads it (UTF-8, a byte-order mark kept). `@std/dotenv`'s
 *   own loaders call `Deno.*`; its `parse` is plain TypeScript and stays the parser.
 * - {@link runCommand} runs a child process and collects its output, reporting the exit code as Deno
 *   does: 128 plus the signal's number when a signal ended it, so a timeout's `SIGKILL` reads 137 on
 *   both runtimes. On Node.js it is `node:child_process`; on Deno it is still `Deno.Command`, this
 *   module's one Deno call, until RT11 removes the deno tasks (Decision #756 (E)(g)): Deno's
 *   `node:child_process` reads the whole environment to hand it to the child, which the narrow
 *   `--allow-env` grants of `test:probes`, `cron:vault` and `budget:landing` refuse.
 * - {@link isNotFound} is the `ENOENT` test that replaces `instanceof Deno.errors.NotFound`. Deno's
 *   `node:fs` and `node:child_process` raise the same codes as Node's.
 * - {@link readText} and {@link writeText} read and write as `Deno.readTextFile` and
 *   `Deno.writeTextFile` do, and give a failure the name Deno's own APIs give it (`NotFound`, not
 *   `Error`), so a script that prints `error.name` prints the same line on both runtimes.
 *
 * Node does not enforce a `deno task`'s `--allow-*` flags, so each script's header names what it may
 * touch, and the `deno task` keeps enforcing it on Deno until RT11.
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { constants } from "node:os";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { parse } from "@std/dotenv";

// #region Entry point
/**
 * Whether the module whose `import.meta` this is was started as the program, not imported. Deno and
 * Node.js 24.2+ answer it themselves; on an older Node (or under a loader that hides it) the module
 * is the entry when its path is `process.argv[1]`, the script tsx or node was handed.
 */
export function isEntryPoint(meta: ImportMeta): boolean {
	const main = (meta as { main?: unknown }).main;
	if (typeof main === "boolean") return main;
	const entry = process.argv[1];
	if (entry === undefined || !meta.url.startsWith("file:")) return false;
	const self = fileURLToPath(meta.url);
	const started = resolve(entry);
	return process.platform === "win32"
		? self.toLowerCase() === started.toLowerCase()
		: self === started;
}
// #endregion

// #region Errors
/** Whether `error` is a missing file or command (`ENOENT`), the case `Deno.errors.NotFound` named. */
export function isNotFound(error: unknown): boolean {
	return (error as { code?: unknown } | null)?.code === "ENOENT";
}

/** The `Deno.errors` class name Deno's own file APIs throw for each `node:fs` error code. */
const DENO_ERROR_NAMES: Readonly<Record<string, string>> = {
	ENOENT: "NotFound",
	EACCES: "PermissionDenied",
	EPERM: "PermissionDenied",
	EEXIST: "AlreadyExists",
	EISDIR: "IsADirectory",
	ENOTDIR: "NotADirectory",
	EBUSY: "Busy",
};

/**
 * Renames a `node:fs` error to the name `Deno.readTextFile` would have given it (`NotFound`, not
 * `Error`), so a script that reports `error.name` prints the same line on both runtimes.
 */
function withDenoName(error: unknown): unknown {
	const code = (error as { code?: unknown } | null)?.code;
	const name = typeof code === "string" ? DENO_ERROR_NAMES[code] : undefined;
	if (name !== undefined && error instanceof Error) error.name = name;
	return error;
}

/** Reads a file as UTF-8 text, as `Deno.readTextFile` does, with Deno's error names. */
export async function readText(path: string | URL): Promise<string> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		throw withDenoName(error);
	}
}

/**
 * Writes UTF-8 text, as `Deno.writeTextFile` does: `mode` is applied to the file whether it was
 * created or already there (Node's `writeFile` applies it only on creation, so it is set again).
 */
export async function writeText(
	path: string | URL,
	text: string,
	options: { mode?: number } = {},
): Promise<void> {
	try {
		await writeFile(path, text, { encoding: "utf8", mode: options.mode });
		if (options.mode !== undefined) await chmod(path, options.mode);
	} catch (error) {
		throw withDenoName(error);
	}
}
// #endregion

// #region .env files
/** `@std/dotenv`'s `LoadOptions`, the two the scripts use. */
export interface LoadOptions {
	/** The file to read; `null` or `""` reads nothing. Default `.env`. */
	envPath?: string | null;
	/** Also set each variable in the process environment unless it is already set. Default false. */
	export?: boolean;
}

/** Sets each parsed variable that the environment does not already hold, as `@std/dotenv` does. */
function exportMissing(conf: Record<string, string>): void {
	for (const [key, value] of Object.entries(conf)) {
		if (process.env[key] !== undefined) continue;
		process.env[key] = value;
	}
}

/** Parses `path`, or `{}` when it does not exist. Any other read error is thrown. */
function parseOrEmpty(read: () => string): Record<string, string> {
	try {
		return parse(read());
	} catch (error) {
		if (isNotFound(error)) return {};
		throw error;
	}
}

/**
 * Reads a `.env` file and returns its variables, optionally exporting the ones the environment does
 * not already hold. The same contract as `@std/dotenv`'s `load`, on either runtime.
 */
export async function load(options: LoadOptions = {}): Promise<Record<string, string>> {
	const { envPath = ".env", export: exportVars = false } = options;
	let conf: Record<string, string> = {};
	if (envPath) {
		try {
			conf = parse(await readFile(envPath, "utf8"));
		} catch (error) {
			if (!isNotFound(error)) throw error;
		}
	}
	if (exportVars) exportMissing(conf);
	return conf;
}

/** {@link load}, synchronously: the same contract as `@std/dotenv`'s `loadSync`. */
export function loadSync(options: LoadOptions = {}): Record<string, string> {
	const { envPath = ".env", export: exportVars = false } = options;
	const conf = envPath ? parseOrEmpty(() => readFileSync(envPath, "utf8")) : {};
	if (exportVars) exportMissing(conf);
	return conf;
}
// #endregion

// #region Child processes
/** How {@link runCommand} starts its child. */
export interface RunOptions {
	/** The working directory, a path or a `file:` URL; default the caller's. */
	cwd?: string | URL;
	/** Variables added to the caller's environment (never a replacement for it, as on Deno). */
	env?: Record<string, string>;
	/** Text written to the child's stdin, which is then closed; without it stdin is closed at once. */
	input?: string;
	/** Kill the child with `SIGKILL` after this many milliseconds; its code then reads 137. */
	timeoutMs?: number;
}

/** How a child ended and what it printed. */
export interface RunResult {
	/** The exit code, or 128 plus the signal's number when a signal ended the child. */
	code: number;
	stdout: string;
	stderr: string;
}

/**
 * Runs `command` with `args` (no shell), writes {@link RunOptions.input} to its stdin, and resolves
 * once it has exited and closed its output. Rejects only when the command cannot start (not on
 * `PATH`: {@link isNotFound}); a child that runs and fails resolves with its code. A child that
 * exits without reading its stdin is not an error either: its code says what happened.
 */
export function runCommand(
	command: string,
	args: readonly string[],
	options: RunOptions = {},
): Promise<RunResult> {
	if (typeof Deno !== "undefined") return runOnDeno(command, args, options);
	return new Promise((done, fail) => {
		const child = spawn(command, args, {
			cwd: options.cwd,
			env: options.env ? { ...process.env, ...options.env } : process.env,
			stdio: ["pipe", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
		child.stdin.on("error", () => {});
		const timer = options.timeoutMs === undefined
			? undefined
			: setTimeout(() => child.kill("SIGKILL"), options.timeoutMs);
		child.once("error", (error) => {
			clearTimeout(timer);
			fail(error);
		});
		child.once("close", (code, signal) => {
			clearTimeout(timer);
			const signalled = signal ? 128 + (constants.signals[signal] ?? 0) : 1;
			done({ code: code ?? signalled, stdout, stderr });
		});
		child.stdin.end(options.input ?? "");
	});
}

/**
 * {@link runCommand} on Deno, until RT11 (Decision #756 (E)(g)): `Deno.Command` hands the child the
 * environment under `--allow-run` alone, as these scripts' own calls did before RT8, where Deno's
 * `node:child_process` would need `--allow-env` for every variable. Same contract: `env` adds to the
 * environment, stdin gets `input` and is closed, a failed write to a child that quit is ignored.
 */
async function runOnDeno(
	command: string,
	args: readonly string[],
	options: RunOptions,
): Promise<RunResult> {
	const child = new Deno.Command(command, {
		args: [...args],
		cwd: options.cwd,
		env: options.env,
		stdin: "piped",
		stdout: "piped",
		stderr: "piped",
	}).spawn();
	const timer = options.timeoutMs === undefined
		? undefined
		: setTimeout(() => child.kill("SIGKILL"), options.timeoutMs);
	try {
		const writer = child.stdin.getWriter();
		await writer.write(new TextEncoder().encode(options.input ?? "")).catch(() => {});
		await writer.close().catch(() => {});
		const { code, stdout, stderr } = await child.output();
		const decoder = new TextDecoder();
		return { code, stdout: decoder.decode(stdout), stderr: decoder.decode(stderr) };
	} finally {
		clearTimeout(timer);
	}
}
// #endregion
