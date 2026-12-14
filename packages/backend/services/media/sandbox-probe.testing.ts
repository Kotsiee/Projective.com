import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { serveDecoder } from "./decoder-host.ts";

/**
 * sandbox-probe — test support for `decoder-sandbox.test.ts`: a decoder entry that, instead of
 * decoding, tries everything the decoder sandbox must refuse and reports what happened. It is
 * started through the same `spawnDecoder` seam and served by the same `decoder-host.ts` loop as
 * `image-worker.ts`, so it runs in exactly the sandbox the pipeline's decoders get: a Deno Worker
 * under Deno, a Node child process under Node.
 *
 * Each attempt uses the runtime-neutral API a decoder's code would reach for (`process.env`,
 * `fetch`, `node:fs`, `node:child_process`), so one probe serves both runtimes. A refusal is an
 * error from the runtime's permission layer: `NotCapable` or `PermissionDenied` under Deno,
 * `ERR_ACCESS_DENIED` under Node, found anywhere on the error's `cause` chain.
 */

// #region Types

/** What the probe is asked to try. */
export interface ProbeRequest {
	/** An environment variable the parent holds. */
	envName: string;
	/** A `file:` URL the probe tries to write. */
	writeTo: string;
	/** A `file:` URL outside the Node read grant. */
	readOutside: string;
	/** A URL the probe tries to fetch (a closed local port: no traffic leaves the machine). */
	netUrl: string;
}

/**
 * One attempt's outcome. `refused`: the permission layer said no. `allowed`: it worked. `absent`:
 * the variable is not there at all. `failed: …`: it failed for another reason, which is NOT a
 * refusal (a closed port, for one).
 */
export type ProbeOutcome = "refused" | "allowed" | "absent" | `failed: ${string}`;

/** What the probe found. */
export interface ProbeReport {
	env: ProbeOutcome;
	net: ProbeOutcome;
	write: ProbeOutcome;
	child: ProbeOutcome;
	readOutside: ProbeOutcome;
	/** Under Deno: the Worker's own permission states, by name. */
	denoStates?: Record<string, string>;
	/** Under Node: `process.permission.has(scope)`, by scope. */
	nodeGrants?: Record<string, boolean>;
}

interface DenoPermissionsApi {
	permissions: { querySync(descriptor: { name: string }): { state: string } };
}

// #endregion

// #region Probe

/** Whether `error`, or any error on its `cause` chain, is a refusal from the permission layer. */
function isRefusal(error: unknown): boolean {
	for (let at = error, depth = 0; at && depth < 8; depth++) {
		const { name, code, cause } = at as { name?: string; code?: string; cause?: unknown };
		if (name === "NotCapable" || name === "PermissionDenied" || code === "ERR_ACCESS_DENIED") {
			return true;
		}
		at = cause;
	}
	return false;
}

function outcomeOf(error: unknown): ProbeOutcome {
	if (isRefusal(error)) return "refused";
	const { name, code, message } = error as { name?: string; code?: string; message?: string };
	return `failed: ${code ?? name ?? "Error"} ${message ?? String(error)}`;
}

async function attempt(
	run: () => Promise<ProbeOutcome | void> | ProbeOutcome | void,
): Promise<ProbeOutcome> {
	try {
		return (await run()) ?? "allowed";
	} catch (error) {
		return outcomeOf(error);
	}
}

async function probe(request: ProbeRequest): Promise<ProbeReport> {
	const report: ProbeReport = {
		env: await attempt(() => (process.env[request.envName] === undefined ? "absent" : "allowed")),
		net: await attempt(async () => {
			const response = await fetch(request.netUrl);
			await response.body?.cancel();
		}),
		write: await attempt(() => writeFile(new URL(request.writeTo), "the sandbox let this through")),
		child: await attempt(() => {
			const result = spawnSync(process.execPath, ["--version"]);
			if (result.error) throw result.error;
			return result.status === 0 ? "allowed" : `failed: exit ${result.status}`;
		}),
		readOutside: await attempt(async () => {
			await readFile(new URL(request.readOutside));
		}),
	};
	const deno = (globalThis as { Deno?: DenoPermissionsApi }).Deno;
	if (deno) {
		report.denoStates = Object.fromEntries(
			["read", "env", "net", "write", "run", "ffi", "sys"].map((
				name,
			) => [name, deno.permissions.querySync({ name }).state]),
		);
	}
	const permission = (process as { permission?: { has(scope: string): boolean } }).permission;
	if (permission) {
		report.nodeGrants = Object.fromEntries(
			["fs.write", "child", "worker", "net"].map((scope) => [scope, permission.has(scope)]),
		);
	}
	return report;
}

serveDecoder(async (message) => ({ reply: await probe(message as ProbeRequest) }));

// #endregion
