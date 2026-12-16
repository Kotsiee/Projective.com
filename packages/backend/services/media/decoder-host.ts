import { readFile } from "node:fs/promises";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * decoder-host — the decoder's side of the sandbox `decoder-sandbox.ts` starts: a forked Node child
 * that receives one message per job over its IPC channel and answers it.
 *
 * It first proves its own sandbox: it exits, before it reads any message, unless Node's permission
 * model is on and refuses it writes, child processes, worker threads and the app root
 * ({@link sandboxBreach}). A server running under `--permission` hands its own grants to a forked child
 * through `NODE_OPTIONS`, so the child checks rather than trusts its flags. From Node 25 it also checks
 * that the network is refused; on an older Node the pool never starts it (`decoderSandboxProblem`).
 *
 * Inside the child, `fetch` reads `file:` URLs from disk ({@link installFileFetch}): the codecs fetch
 * their own WASM beside their modules, and Node's `fetch` does not serve a file.
 */

// #region Types

/** Answers one message with its reply. Expected failures are part of the reply; a throw is a crash. */
export type DecoderHandler = (message: unknown) => Promise<object>;

interface PermissionApi {
	has(scope: string, reference?: string): boolean;
}

// #endregion

// #region Host

/** The first Node major whose permission model refuses the network (`decoder-sandbox.ts`). */
const NODE_NET_PERMISSION_MAJOR = 25;

/**
 * Serve `handler` as this decoder's message loop. Exits with code 78 when the child's sandbox is not
 * what the pool asked for.
 */
export function serveDecoder(handler: DecoderHandler): void {
	const breach = sandboxBreach();
	if (breach) {
		console.error(`[media] the decoder refused to start: ${breach}`);
		process.exit(78);
	}
	installFileFetch();
	process.on("message", async (message: unknown) => {
		process.send?.(await handler(message));
	});
	process.on("disconnect", () => process.exit(0));
}

/**
 * What is wrong with this child's sandbox, or `null` when it is the one the pool asked for:
 * the permission model on, with no write, child-process or worker grant, no read of the app root,
 * and (from Node 25) no network.
 */
export function sandboxBreach(): string | null {
	const permission = (process as { permission?: PermissionApi }).permission;
	if (!permission) return "Node's permission model is off (--permission was not passed).";
	const granted = ["fs.write", "child", "worker"].filter((scope) => permission.has(scope));
	const major = Number(process.versions.node.split(".")[0]);
	if (major >= NODE_NET_PERMISSION_MAJOR && permission.has("net")) granted.push("net");
	const root = fileURLToPath(new URL("../../../../", import.meta.url));
	if (permission.has("fs.read", root)) granted.push(`fs.read of ${root}`);
	return granted.length > 0 ? `it holds ${granted.join(", ")}.` : null;
}

/**
 * Make `fetch` read `file:` URLs from disk, so the codecs load their WASM unchanged. Every other URL
 * goes to Node's own `fetch`, where the permission model refuses it. The test setup installs the same
 * fetch (`vitest.setup.ts`).
 */
export function installFileFetch(): void {
	const networkFetch = globalThis.fetch;
	globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.protocol !== "file:") return networkFetch(input, init);
		const type = url.pathname.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
		return new Response(new Uint8Array(await readFile(url)), { headers: { "content-type": type } });
	};
}

// #endregion
