/**
 * `npm run start`: builds the app and serves that build as production does, on the image's port.
 *
 * The build goes to a folder of its own, {@link START_BUILD_DIR}, and not to the `apps/web/_fresh` that
 * `npm run build` writes. A server imports each page's chunk from disk the first time the page is
 * asked for, and reads every script and stylesheet from disk on each request, while a build empties
 * the folder it writes to and names its chunks after their contents. So one `npm run build`, for a
 * budget check or from another terminal, would leave a server that shares its folder answering 500
 * `ERR_MODULE_NOT_FOUND` on every page it had not loaded yet.
 *
 * For the same reason it refuses to build while the port is taken: the server holding it is most
 * likely an earlier `npm run start`, whose folder this build would replace.
 *
 * What it may touch: it runs Node.js only (Vite's build, then `scripts/serve-build.ts` under the
 * permission flags of `npm run serve`), writes `apps/web/_fresh/start/` through that build, and
 * listens on {@link HTTP_PORT}.
 */
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { HTTP_PORT } from "../deploy/digitalocean/app-spec.ts";
import { isEntryPoint, serveFlags } from "./script-runtime.ts";

// #region Settings
/** Where this script's build lives: under `_fresh`, so every scan that skips build output skips it. */
export const START_BUILD_DIR = "apps/web/_fresh/start";

/** Every interface, as the image listens. */
const HOSTNAME = "0.0.0.0";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
// #endregion

// #region Helpers
/** Whether `port` can be listened on at `hostname` now. Any error but "in use" is thrown. */
export function portIsFree(port: number, hostname = HOSTNAME): Promise<boolean> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once("error", (error: NodeJS.ErrnoException) => {
			if (error.code === "EADDRINUSE") resolve(false);
			else reject(error);
		});
		probe.listen(port, hostname, () => probe.close(() => resolve(true)));
	});
}

/** Runs `node <args>` in this terminal and resolves with its exit code once it ends. */
function run(args: readonly string[], env: Record<string, string> = {}): Promise<number> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, args, {
			cwd: ROOT,
			env: { ...process.env, ...env },
			stdio: "inherit",
		});
		// Ctrl+C reaches the child from the terminal itself; this process waits for it to finish.
		const ignore = () => {};
		const forward = () => child.kill("SIGTERM");
		process.on("SIGINT", ignore);
		process.on("SIGTERM", forward);
		child.once("error", reject);
		child.once("exit", (code) => {
			process.off("SIGINT", ignore);
			process.off("SIGTERM", forward);
			resolve(code ?? 1);
		});
	});
}
// #endregion

// #region Main
async function main(): Promise<number> {
	if (!(await portIsFree(HTTP_PORT))) {
		console.error(
			`Port ${HTTP_PORT} is in use, so nothing was built. Stop the server on it (Ctrl+C in its ` +
				"terminal), then run `npm run start` again.",
		);
		return 1;
	}
	const built = await run(["node_modules/vite/bin/vite.js", "build"], {
		PAGE_BUILD_OUT_DIR: START_BUILD_DIR,
	});
	if (built !== 0) return built;
	return await run([
		...await serveFlags(),
		"scripts/serve-build.ts",
		`${START_BUILD_DIR}/server.js`,
		String(HTTP_PORT),
		HOSTNAME,
	]);
}

if (isEntryPoint(import.meta)) process.exit(await main());
// #endregion
