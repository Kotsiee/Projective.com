/**
 * What the scripts under `scripts/` share. Each runs through tsx, as the `npm run` script of its name
 * (Decision #756).
 *
 * - {@link isEntryPoint} answers "was this file started, or imported?": `import.meta.main`, else a
 *   comparison with `process.argv[1]` where a loader hides it, so a guard such as `deploy:check` never
 *   exits 0 having checked nothing.
 * - {@link load} and {@link loadSync} are `@std/dotenv`'s loaders with the same options and the same
 *   rules: a missing file reads as `{}`, `export` never overwrites a variable already set, and the
 *   text is UTF-8 with a byte-order mark kept. `@std/dotenv`'s own loaders call Deno's APIs; its
 *   `parse` is plain TypeScript and stays the parser.
 * - {@link serveFlags} names the permission flags the production server runs under.
 * - {@link runCommand} runs a child process and collects its output. A signal that ended it reads as
 *   128 plus its number, so a timeout's `SIGKILL` reads 137.
 * - {@link readText} and {@link writeText} give a failure a name that says what it was (`NotFound`,
 *   not `Error`), so a script can print `error.name` without printing a path or a value.
 *
 * Node.js enforces no permission flags on a script, so each script's header names what it may touch.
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
 * Whether the module whose `import.meta` this is was started as the program, not imported. Node.js
 * answers it itself; under a loader that hides the answer, the module is the entry when its path is
 * `process.argv[1]`, the script tsx was handed.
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
/** Whether `error` is a missing file or command (`ENOENT`). */
export function isNotFound(error: unknown): boolean {
	return (error as { code?: unknown } | null)?.code === "ENOENT";
}

/** What each `node:fs` error code is called in a script's output. */
const ERROR_NAMES: Readonly<Record<string, string>> = {
	ENOENT: "NotFound",
	EACCES: "PermissionDenied",
	EPERM: "PermissionDenied",
	EEXIST: "AlreadyExists",
	EISDIR: "IsADirectory",
	ENOTDIR: "NotADirectory",
	EBUSY: "Busy",
};

/** Names a `node:fs` error after its code (`NotFound`, not `Error`). */
function named(error: unknown): unknown {
	const code = (error as { code?: unknown } | null)?.code;
	const name = typeof code === "string" ? ERROR_NAMES[code] : undefined;
	if (name !== undefined && error instanceof Error) error.name = name;
	return error;
}

/** Reads a file as UTF-8 text. A failure carries its {@link ERROR_NAMES} name. */
export async function readText(path: string | URL): Promise<string> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		throw named(error);
	}
}

/**
 * Writes UTF-8 text. `mode` is applied to the file whether it was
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
		throw named(error);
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
 * not already hold. The same contract as `@std/dotenv`'s `load`.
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

// #region Serving a build
/**
 * The flags `npm run serve` starts the server with (Node's permission model), read from package.json,
 * so a script that serves a build itself runs it under the same grants.
 */
export async function serveFlags(): Promise<string[]> {
	const manifest = fileURLToPath(new URL("../package.json", import.meta.url));
	const { scripts } = JSON.parse(await readText(manifest)) as { scripts: { serve: string } };
	return scripts.serve.split(/\s+/).filter((word) => word.startsWith("--"));
}
// #endregion

// #region Child processes
/** How {@link runCommand} starts its child. */
export interface RunOptions {
	/** The working directory, a path or a `file:` URL; default the caller's. */
	cwd?: string | URL;
	/** Variables added to the caller's environment (never a replacement for it). */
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
// #endregion
