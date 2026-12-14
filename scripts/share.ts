/**
 * `deno task share` — let an external tester use this machine's Projective from a browser, over
 * Cloudflare quick tunnels. The tester installs nothing; this machine needs `cloudflared` on PATH.
 *
 *   1. Builds the production bundle and serves it on a free loopback port. Not the dev server: it
 *      serves every npm module unbundled (thousands of requests per cold page), which a tunnel turns
 *      into minutes.
 *   2. Opens a quick tunnel to it; its URL becomes `APP_URL` (links, callbacks, share URLs).
 *   3. When the Supabase API answers, opens a second tunnel to a storage-only proxy; its URL becomes
 *      `SUPABASE_PUBLIC_URL`. Islands never call Supabase (root CLAUDE.md §2): the only Supabase URLs a
 *      browser is handed are storage objects — public reads and signed uploads
 *      (packages/backend/core/storage-url.ts, storage-signed.ts). Kong itself is never exposed: it
 *      also routes /rest, /auth and /pg, and the local stack's service-role key is a published default.
 *   4. Everything server-side — `SUPABASE_URL`, the service-role key, every secret — still comes from
 *      `.env.local` / `.env` and stays on 127.0.0.1. An optional, untracked `.env.share` overrides any
 *      of them for the shared server only (`.env.example` §Share mode).
 *
 * Not over the tunnel: Google sign-in (GoTrue's redirect allow-list is localhost), email (Mailpit is
 * local), Stripe webhooks. Testers sign in with a seed persona. Ctrl+C stops the server and tunnels.
 *
 * `npm run share` runs it on Node.js (tsx). The server it starts is still `deno serve` and the build
 * `deno task build`, on either runtime, until RT11 moves the server. What it may touch, as the deno
 * task grants: it runs `deno` and `cloudflared` only, reads `.env`, `.env.local`, `.env.share` and the
 * environment, listens on loopback and reaches the local Supabase API.
 */
import { type ChildProcess, spawn as spawnChild } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import { type AddressInfo, createServer } from "node:net";
import { constants } from "node:os";
import process from "node:process";
import { Readable } from "node:stream";
import { isEntryPoint, isNotFound, loadSync, runCommand } from "./script-runtime.ts";

// #region Pure helpers

/** A quick-tunnel URL in cloudflared's log; never its own `api.trycloudflare.com`, which its errors name. */
const TUNNEL_URL = /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/;

/** The quick-tunnel URL cloudflared assigned, once it appears in its log output. */
export function tunnelUrl(log: string): string | null {
	return log.match(TUNNEL_URL)?.[0] ?? null;
}

/** The only Supabase routes a browser is sent to, and the methods it uses on each. */
const STORAGE_ROUTES: readonly [prefix: string, methods: readonly string[]][] = [
	["/storage/v1/object/public/", ["GET", "HEAD"]],
	["/storage/v1/object/upload/sign/", ["PUT"]],
];

/**
 * Whether the storage proxy forwards `method` on `path` (OPTIONS for the CORS preflight). An encoded
 * slash or backslash is refused: an upstream that decodes it could resolve `..` out of the prefix.
 */
export function storageAllowed(method: string, path: string): boolean {
	if (/%2f|%5c/i.test(path)) return false;
	return STORAGE_ROUTES.some(([prefix, methods]) =>
		path.startsWith(prefix) && (method === "OPTIONS" || methods.includes(method))
	);
}

/**
 * Forwards allowed storage requests to `upstream` without any credential: public and signed URLs
 * carry their own authority, so an `authorization` or `apikey` header could only be someone trying
 * the published local keys.
 */
export function storageProxy(upstream: string): (req: Request) => Promise<Response> {
	return async (req) => {
		const url = new URL(req.url);
		if (!storageAllowed(req.method, url.pathname)) {
			return new Response("Not found", { status: 404 });
		}
		const headers = new Headers(req.headers);
		for (const name of ["authorization", "apikey", "cookie", "host"]) headers.delete(name);
		// Identity, so the body passes through byte-for-byte under the upstream's own headers.
		headers.set("accept-encoding", "identity");
		// `duplex` is what Node's fetch needs to send a streamed body; Deno ignores it.
		return await fetch(new URL(url.pathname + url.search, upstream), {
			method: req.method,
			headers,
			body: req.body,
			redirect: "manual",
			duplex: "half",
		} as RequestInit);
	};
}

// #endregion

// #region Processes

const INSTALL_HINT =
	`cloudflared is not on PATH. Install it once on this machine (testers need nothing):
  Windows  winget install --id Cloudflare.cloudflared
  macOS    brew install cloudflared
  Linux    https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
Then open a new terminal and run \`deno task share\` again.`;

/** How a child ended: its code, or 128 plus the signal's number, as Deno reports it. */
interface ExitStatus {
	success: boolean;
	code: number;
}

/** A process this script started, with how it ended, watched from the moment it starts. */
interface Started {
	name: string;
	child: ChildProcess;
	status: Promise<ExitStatus>;
}

/** Every process this script started, killed on exit. */
const children: Started[] = [];

function shutdown(code: number): never {
	for (const { child } of children) {
		try {
			child.kill();
		} catch {
			// Already exited.
		}
	}
	process.exit(code);
}

/** Registers `child` for {@link shutdown} and watches its exit before any event can be missed. */
function track(name: string, child: ChildProcess): Started {
	const status = new Promise<ExitStatus>((resolve) => {
		child.once("error", (error) => {
			console.error(`${name}: ${error.message}`);
			resolve({ success: false, code: 1 });
		});
		child.once("exit", (code, signal) => {
			const value = code ?? 128 + (signal ? constants.signals[signal] ?? 0 : 0);
			resolve({ success: value === 0, code: value });
		});
	});
	const started = { name, child, status };
	children.push(started);
	return started;
}

/** Runs `deno <args>` with this script's output, its environment plus `env`. */
function spawn(name: string, args: string[], env?: Record<string, string>): Started {
	const child = spawnChild("deno", args, {
		env: { ...process.env, ...env },
		stdio: ["ignore", "inherit", "inherit"],
	});
	return track(name, child);
}

async function hasCloudflared(): Promise<boolean> {
	try {
		await runCommand("cloudflared", ["--version"]);
		return true;
	} catch (error) {
		if (isNotFound(error)) return false;
		throw error;
	}
}

/** Starts a quick tunnel to a loopback port and resolves with its public URL. */
function openTunnel(name: string, port: number): Promise<string> {
	const child = spawnChild(
		"cloudflared",
		["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${port}`],
		{ stdio: ["ignore", "ignore", "pipe"] },
	);
	const { status } = track(name, child);
	return new Promise((resolve, reject) => {
		let log = "";
		let found = false;
		// Read to the end even after the URL: a full stderr pipe would stall cloudflared.
		child.stderr!.setEncoding("utf8").on("data", (chunk: string) => {
			if (found) return;
			log += chunk;
			const url = tunnelUrl(log);
			if (url) {
				found = true;
				resolve(url);
			}
		});
		void status.then(() => {
			if (!found) {
				reject(
					new Error(`cloudflared (${name}) exited before assigning a URL:\n${log.slice(-2000)}`),
				);
			}
		});
	});
}

/** Whether anything answers HTTP at `url` (any status: Kong answers 404 at its root). */
async function reachable(url: string): Promise<boolean> {
	try {
		const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
		await res.body?.cancel();
		return true;
	} catch {
		return false;
	}
}

/** A loopback port nothing listens on, found by binding port 0 and letting it go. */
function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as AddressInfo;
			server.close(() => resolve(port));
		});
	});
}

/**
 * Serves `handler` on a free loopback port through `node:http`, on either runtime, and resolves with
 * the port. A request reaches it as a Web `Request` (its body streamed); a thrown error answers 500.
 */
function serveLoopback(handler: (req: Request) => Promise<Response>): Promise<number> {
	const server = createHttpServer(async (incoming, outgoing) => {
		try {
			const headers = new Headers();
			for (const [name, value] of Object.entries(incoming.headers)) {
				for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) {
					headers.append(name, one);
				}
			}
			const method = incoming.method ?? "GET";
			const body = method === "GET" || method === "HEAD"
				? undefined
				: Readable.toWeb(incoming) as unknown as ReadableStream<Uint8Array>;
			const request = new Request(`http://127.0.0.1${incoming.url ?? "/"}`, {
				method,
				headers,
				body,
				duplex: "half",
			} as RequestInit);
			const response = await handler(request);
			const flat: string[] = [];
			response.headers.forEach((value, name) => flat.push(name, value));
			outgoing.writeHead(response.status, flat);
			if (response.body) {
				for await (const chunk of response.body) outgoing.write(chunk);
			}
			outgoing.end();
		} catch {
			if (!outgoing.headersSent) outgoing.writeHead(500);
			outgoing.end();
		}
	});
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
	});
}

// #endregion

// #region Main

async function main(): Promise<void> {
	process.on("SIGINT", () => shutdown(130));
	if (process.platform !== "win32") process.on("SIGTERM", () => shutdown(143));

	// The server's own precedence, with `.env.share` on top: it reaches the server as process env.
	const shareEnv = loadSync({ envPath: ".env.share" });
	const files = { ...loadSync(), ...loadSync({ envPath: ".env.local" }) };
	const setting = (key: string) => shareEnv[key] || process.env[key] || files[key] || undefined;

	if (!(await hasCloudflared())) {
		console.error(INSTALL_HINT);
		process.exit(1);
	}

	const supabaseUrl = setting("SUPABASE_URL");
	const upstream = supabaseUrl && (await reachable(supabaseUrl)) ? supabaseUrl : null;
	if (!upstream) {
		console.warn(
			`⚠ Supabase is not answering at ${
				supabaseUrl ?? "SUPABASE_URL (unset)"
			}. Is Docker running? ` +
				"Start the stack with `npx supabase start`.\n" +
				"  Sharing the app alone: live (*_BACKEND_LIVE) pages will fail, fixture pages (USE_MOCKS=true) work.",
		);
	}

	const build = await spawn("build", ["task", "build"]).status;
	if (!build.success) shutdown(build.code);
	children.pop(); // The finished build; only long-running processes from here.

	const appPort = await freePort();
	const proxyPort = upstream ? await serveLoopback(storageProxy(upstream)) : null;
	const [appUrl, storageUrl] = await Promise.all([
		openTunnel("app tunnel", appPort),
		proxyPort ? openTunnel("storage tunnel", proxyPort) : null,
	]);

	spawn(
		"server",
		[
			"serve",
			"-A",
			"--unstable-kv",
			"--host",
			"127.0.0.1",
			"--port",
			String(appPort),
			"apps/web/_fresh/server.js",
		],
		{ ...shareEnv, APP_URL: appUrl, ...(storageUrl ? { SUPABASE_PUBLIC_URL: storageUrl } : {}) },
	);

	const deadline = Date.now() + 60_000;
	while (!(await reachable(`http://127.0.0.1:${appPort}/`))) {
		if (Date.now() > deadline) {
			console.error("The server did not answer within a minute; stopping.");
			shutdown(1);
		}
		await new Promise((resolve) => setTimeout(resolve, 500));
	}

	console.log(`
  Projective is shared.

    Testers open   ${appUrl}
    Storage        ${storageUrl ?? "not shared (Supabase is down)"}
    Sign in as     any seed persona: <username>@projective.dev / password123 (documentation/database/Seed.md)

  Anyone with the link reaches this machine's server and database. Ctrl+C stops everything.
`);

	const ended = await Promise.race(
		children.map(async ({ name, status }) => ({ name, status: await status })),
	);
	console.error(`${ended.name} exited (code ${ended.status.code}); stopping.`);
	shutdown(ended.status.success ? 0 : 1);
}

if (isEntryPoint(import.meta)) await main();

// #endregion
