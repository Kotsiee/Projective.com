import { fork } from "node:child_process";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * decoder-sandbox — where the media pipeline's decoder runs, on Deno today and on Node after RT11
 * (Decision #756 (E)(d)). A decoder is the component that meets hostile bytes first, so it runs with
 * no environment (the service-role key), no network, no writes and no child processes, and reads
 * only the code it is made of.
 *
 * {@link spawnDecoder} is the one seam. The runtime picks the sandbox:
 *
 *  - **Deno: a module Worker with its own permissions** (`deno.permissions`, which needs
 *    `"unstable": ["worker-options"]` in deno.json). `read` inherits the server's grant: production's
 *    is scoped to the app and Deno's cache (Decision #512 (f)), and a Worker asking for more than its
 *    parent holds is refused at spawn. Everything else is `false`.
 *  - **Node: a child process under Node's permission model.** Node's `worker_threads` have no
 *    per-thread permissions, so the decoder is forked with `--permission` and a read grant scoped to
 *    its own modules, the types package and the installed packages that hold the codec WASM
 *    ({@link nodeDecoderArgv}). Writes, child processes, worker threads, WASI and native addons are
 *    refused by `--permission` alone, and so is the network from Node 25 (`--allow-net`). Node's
 *    permission model has no environment scope, so the child is started with an empty environment:
 *    the server's variables never reach it (Windows adds its own system variables, never the
 *    parent's). On a Node older than 25 the network cannot be refused, so {@link decoderSandboxProblem}
 *    names the gap and the pool refuses to start a decoder at all.
 *
 * Both sandboxes carry the same messages: one structured-clone message in per job, one out. A Worker
 * takes ownership of transferred buffers; a child process receives a copy over its IPC channel
 * (`serialization: "advanced"`, so typed arrays survive). The child side is `decoder-host.ts`.
 *
 * Node's documentation calls its permission model a seat belt, not a boundary against malicious
 * code, and Deno's permissions are checked in the same runtime the code runs in. Both stop a
 * decoder bug or a hostile package reaching the key, the network or the disk through the runtime's
 * APIs; neither contains an exploit of the engine itself.
 */

// #region Seam

/** What the pool hears from one decoder. */
export interface DecoderEvents {
	/** A message arrived from the decoder. */
	onMessage(data: unknown): void;
	/** The decoder died or could not start, and will send nothing more. */
	onCrash(reason: string): void;
}

/** One running decoder: a Deno Worker or a Node child process. */
export interface DecoderHandle {
	/** Send one message. `transfer` moves its buffers into a Worker; a child process gets a copy. */
	post(message: unknown, transfer: ArrayBuffer[]): void;
	/** Stop the decoder at once. A decoder stopped this way reports no crash. */
	terminate(): void;
}

/** Which sandbox this runtime gives a decoder. */
export type DecoderSandbox = "deno-worker" | "node-process";

/** The sandbox this runtime uses: a Deno Worker under Deno, a child process under Node. */
export function decoderSandbox(): DecoderSandbox {
	return typeof process.versions.deno === "string" ? "deno-worker" : "node-process";
}

/**
 * Start one decoder running the module at `entry`, a `file:` URL in this package's media folder
 * (the Node read grant is computed from that location). The caller checks
 * {@link decoderSandboxProblem} first; this function starts whatever sandbox the runtime has.
 */
export function spawnDecoder(entry: URL, events: DecoderEvents): DecoderHandle {
	return decoderSandbox() === "deno-worker"
		? spawnDenoWorker(entry, events)
		: spawnNodeProcess(entry, events);
}

// #endregion

// #region Deno Worker

function spawnDenoWorker(entry: URL, events: DecoderEvents): DecoderHandle {
	// A decoder meets hostile bytes first: it reads its own modules and nothing else — no env (the
	// service-role key), net, write, run, ffi or sys. Needs `"unstable": ["worker-options"]` (deno.json).
	// `read` inherits the server's own grant: production's is scoped to the app and Deno's cache
	// (Decision #512 (f)), and a Worker asking for more than its parent holds is refused at spawn.
	const worker = new Worker(entry, {
		type: "module",
		deno: {
			permissions: {
				read: "inherit",
				env: false,
				net: false,
				write: false,
				run: false,
				ffi: false,
				sys: false,
			},
		},
	} as WorkerOptions);
	worker.onmessage = (event: MessageEvent) => events.onMessage(event.data);
	worker.onerror = (event: ErrorEvent) => {
		event.preventDefault();
		events.onCrash(event.message);
	};
	return {
		post: (message, transfer) => worker.postMessage(message, { transfer }),
		terminate: () => worker.terminate(),
	};
}

// #endregion

// #region Node child process

/** The first Node major whose permission model refuses the network (`--allow-net`, Node 25.0.0). */
export const NODE_NET_PERMISSION_MAJOR = 25;

/** The slice of Node's `process.permission` this module reads (absent without `--permission`). */
interface PermissionApi {
	has(scope: string, reference?: string): boolean;
}

/**
 * Why this process cannot start a sandboxed decoder, or `null` when it can. Always `null` on Deno.
 * On Node: a version whose permission model cannot refuse the network, or a server that itself runs
 * under `--permission` without `--allow-child-process` (the fork would be refused).
 */
export function decoderSandboxProblem(): string | null {
	if (decoderSandbox() === "deno-worker") return null;
	const major = Number(process.versions.node.split(".")[0]);
	if (!(major >= NODE_NET_PERMISSION_MAJOR)) {
		return `Node ${process.versions.node} cannot refuse the decoder the network (Node's permission ` +
			`model gained --allow-net in ${NODE_NET_PERMISSION_MAJOR}.0.0), so no decoder is started.`;
	}
	const permission = (process as { permission?: PermissionApi }).permission;
	if (permission && !permission.has("child")) {
		return "This server runs under Node's permission model without --allow-child-process, so the " +
			"decoder's child process cannot be started.";
	}
	return null;
}

/**
 * The flags a Node decoder is forked with, for the decoder module at `entry` in
 * `<root>/packages/backend/services/media/`: `--permission`, and read access to the media folder,
 * `packages/backend`'s `package.json` (which says its modules are ESM) and its `node_modules` (where
 * the media modules' bare imports resolve first), `packages/types` (the crop model and BlurHash) and
 * the root `node_modules` (the codecs, their WASM and their dependencies). Nothing else is granted:
 * not the app root, its env files, `deploy/` or `supabase/`. A Node that does not strip TypeScript
 * by default (before 22.18 and 23.6) also gets the flag that turns it on. The parent's own
 * `process.features.typescript` cannot say so: it reports the parent's flags, and the child gets
 * only the flags listed here.
 */
export function nodeDecoderArgv(entry: URL): string[] {
	const root = fileURLToPath(new URL("../../../../", entry));
	const reads = [
		fileURLToPath(new URL(".", entry)),
		join(root, "packages", "backend", "package.json"),
		join(root, "packages", "backend", "node_modules"),
		join(root, "packages", "types"),
		join(root, "node_modules"),
	];
	const [major, minor] = process.versions.node.split(".").map(Number);
	const stripsByDefault = major > 23 || (major === 23 && minor >= 6) ||
		(major === 22 && minor >= 18);
	const stripTypes = stripsByDefault
		? []
		: ["--experimental-strip-types", "--disable-warning=ExperimentalWarning"];
	return ["--permission", ...reads.map((path) => `--allow-fs-read=${path}`), ...stripTypes];
}

function spawnNodeProcess(entry: URL, events: DecoderEvents): DecoderHandle {
	let stopped = false;
	let child: ReturnType<typeof fork>;
	try {
		child = fork(fileURLToPath(entry), [], {
			execArgv: nodeDecoderArgv(entry),
			// Node's permission model has no env scope: the decoder starts with none of the server's.
			env: {},
			serialization: "advanced",
			stdio: ["ignore", "inherit", "inherit", "ipc"],
		});
	} catch (error) {
		const reason = error instanceof Error ? error.message : String(error);
		queueMicrotask(() => events.onCrash(`it could not be started: ${reason}`));
		return { post: () => {}, terminate: () => {} };
	}
	const crash = (reason: string) => {
		if (stopped) return;
		stopped = true;
		events.onCrash(reason);
	};
	child.on("message", (data: unknown) => events.onMessage(data));
	child.on("error", (error: Error) => crash(error.message));
	child.on("exit", (code: number | null, signal: string | null) => {
		crash(signal ? `it was stopped by ${signal}` : `it exited with code ${code}`);
	});
	return {
		post: (message) => {
			if (!stopped && child.connected) child.send(message as object);
		},
		terminate: () => {
			stopped = true;
			child.kill();
		},
	};
}

// #endregion
