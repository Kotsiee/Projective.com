/**
 * The production image's files (OPS6 step 4, RT11; Decisions #512 (f), (g), (h), #756, #768): the
 * Dockerfile, its build context's ignore list, package.json's `serve`, the serve entry, the listener
 * and the liveness answer. Reads the committed files as text and calls the pure liveness function;
 * builds nothing and opens no port. The image itself is proved by building it and running it once
 * (architecture/deployment-runbook.md §Smoke).
 */
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { HTTP_PORT } from "../deploy/digitalocean/app-spec.ts";
import { answerLiveness, LIVENESS_PATH } from "../deploy/liveness.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";
import { serveFlags } from "./script-runtime.ts";

// #region Harness
const read = (path: string) =>
	readFile(new URL(path, import.meta.url), "utf8").then((text) => text.replaceAll("\r", ""));

const DOCKERFILE = await read("../Dockerfile");
const DOCKERIGNORE = (await read("../.dockerignore")).split("\n").map((line) => line.trim());
const MANIFEST = JSON.parse(await read("../package.json")) as {
	scripts: { serve: string };
	engines: { node: string };
};
const SERVER_ENTRY = await read("../deploy/server.ts");
const LISTENER = await read("../deploy/listen.ts");

/** The Dockerfile's CMD, as its exec-form JSON array. */
function dockerCmd(): string[] {
	const line = DOCKERFILE.split("\n").filter((l) => l.startsWith("CMD ")).at(-1);
	assert(line, "the Dockerfile has a CMD");
	return JSON.parse(line.slice("CMD ".length));
}

/** Arguments with the read scope's value blanked, so the image's path and the checkout's compare. */
function comparable(args: string[]): string[] {
	return args.map((arg) => arg.replace(/^--allow-fs-read=.*/, "--allow-fs-read=<scoped>"));
}

/** A module's import specifiers, sorted. */
function importsOf(source: string): string[] {
	return [...source.matchAll(/^import\s.*?from\s+"([^"]+)";$/gm)].map((m) => m[1]).sort();
}

/** Permissions the server never takes: no write, worker, addon, WASI or inspector grant. */
const FORBIDDEN =
	/^(--allow-fs-write|--allow-worker|--allow-addons|--allow-wasi|--allow-inspector|--allow-fs-read=\*)(=|$)/;
// #endregion

// #region Permissions (#512 (f))
test("serve and the image's CMD run one entry with one explicit permission set", async () => {
	const cmd = dockerCmd();
	const serve = MANIFEST.scripts.serve.split(/\s+/);
	assertEquals(cmd[0], "node");
	assertEquals(cmd.at(-1), "deploy/server.ts");
	assertEquals(comparable(cmd), comparable(serve));
	assertEquals(await serveFlags(), serve.filter((arg) => arg.startsWith("--")));
	assert(cmd.includes("--permission"), "Node's permission model is on");
	for (const flag of ["--allow-net", "--allow-child-process"]) {
		assert(cmd.includes(flag), `${flag} is in the set (the network; the media decoder's child)`);
	}
	for (const arg of cmd) assertFalse(FORBIDDEN.test(arg), `${arg} is not in the ruled set`);
	assertEquals(cmd.filter((arg) => arg.startsWith("--disable-warning")), [
		"--disable-warning=DEP0040",
	]);
});

test("read is scoped in both: the image to its app, the checkout to itself", async () => {
	const readScopes = (args: string[]) => args.filter((arg) => arg.startsWith("--allow-fs-read"));
	assertEquals(readScopes(dockerCmd()), ["--allow-fs-read=/app"]);
	assertEquals(readScopes(await serveFlags()), ["--allow-fs-read=."]);
	assertMatch(DOCKERFILE, /^WORKDIR \/app$/m);
});
// #endregion

// #region Image
test("the image runs one Node 26 or later, an even (LTS) line, pinned by digest", () => {
	const node = DOCKERFILE.match(/^ARG NODE_IMAGE=(\S+)$/m)?.[1] ?? "";
	const match = node.match(/^node:(\d+)\.\d+\.\d+-bookworm-slim@sha256:[0-9a-f]{64}$/);
	assert(match, `${node} is pinned by tag and digest`);
	const major = Number(match[1]);
	assert(major >= 26 && major % 2 === 0, `Node ${major} is an LTS line, 26 or later`);
	assertEquals(MANIFEST.engines.node, ">=26", "package.json asks for the Node the app needs");
	const stages = DOCKERFILE.match(/^FROM .*$/gm) ?? [];
	assertEquals(stages.length, 3, "a build, a dependency and a runtime stage");
	for (const stage of stages) assertMatch(stage, /^FROM \$\{NODE_IMAGE\}/);
});

test("the image builds from the lockfile, ships production dependencies and runs unprivileged", () => {
	assertMatch(DOCKERFILE, /^RUN npm ci$/m);
	assertMatch(DOCKERFILE, /^RUN npm run build$/m);
	assertMatch(DOCKERFILE, /^RUN npm ci --omit=dev --ignore-scripts$/m);
	assertMatch(DOCKERFILE, /^USER node$/m);
	assertMatch(DOCKERFILE, new RegExp(`^EXPOSE ${HTTP_PORT}$`, "m"));
	assertFalse(
		/^\s*(ENV|ARG)\s+\S*(SECRET|KEY|TOKEN|PASSWORD)/m.test(DOCKERFILE),
		"no secret is built in",
	);
	assertFalse(/^\s*ENV\s+NODE_ENV\b/m.test(DOCKERFILE), "NODE_ENV stays unset");
});

test(".dockerignore keeps every env file, agent state and development data out (#512 (h))", () => {
	for (
		const line of [
			"**/.env",
			"**/.env.*",
			".claude",
			".git",
			"supabase",
			"**/node_modules",
			"**/_fresh",
		]
	) {
		assert(DOCKERIGNORE.includes(line), `.dockerignore lists ${line}`);
	}
	assertFalse(DOCKERIGNORE.some((line) => line.startsWith("!")), "no exception re-admits a path");
});
// #endregion

// #region Server
test("the serve entry imports the build, the listener and the liveness answer, nothing else", () => {
	assertEquals(importsOf(SERVER_ENTRY), [
		"../apps/web/_fresh/server.js",
		"./listen.ts",
		"./liveness.ts",
	]);
	assertMatch(SERVER_ENTRY, new RegExp(`^const PORT = ${HTTP_PORT};$`, "m"));
	assertMatch(
		SERVER_ENTRY,
		/listen\(\(request, info\) => answerLiveness\(request\) \?\? app\.fetch\(request, info\), PORT\)/,
	);
});

test("the listener serves IPv4, keeps the Web-standard globals and drains on SIGTERM", () => {
	assertEquals(importsOf(LISTENER), ["@hono/node-server", "@hono/node-server", "node:process"]);
	assertMatch(LISTENER, /^const HOSTNAME = "0\.0\.0\.0";$/m);
	assertMatch(LISTENER, /overrideGlobalObjects: false,/);
	assertMatch(LISTENER, /for \(const signal of \["SIGTERM", "SIGINT"\] as const\)/);
	assertMatch(
		LISTENER,
		/process\.once\(signal, \(\) => server\.close\(\(\) => process\.exit\(0\)\)\)/,
	);
});
// #endregion

// #region Liveness (#512 (g))
test("GET /api/healthz answers 200 {ok:true}, uncached, whatever the query", async () => {
	for (const url of [`http://app${LIVENESS_PATH}`, `https://x.example${LIVENESS_PATH}?probe=1`]) {
		const response = answerLiveness(new Request(url));
		assert(response);
		assertEquals(response.status, 200);
		assertEquals(await response.json(), { ok: true });
		assertEquals(response.headers.get("cache-control"), "no-store");
		assertEquals(response.headers.get("content-type"), "application/json");
	}
	const head = answerLiveness(new Request(`http://app${LIVENESS_PATH}`, { method: "HEAD" }));
	assertEquals(head?.status, 200);
	assertEquals(await head?.text(), "");
});

test("any other method on the liveness path answers 405; any other path is the app's", () => {
	const post = answerLiveness(
		new Request(`http://app${LIVENESS_PATH}`, { method: "POST", body: "{}" }),
	);
	assertEquals(post?.status, 405);
	assertEquals(post?.headers.get("allow"), "GET, HEAD");
	for (
		const path of [
			"/",
			"/api/ops/health",
			"/api/healthz/",
			"/api/healthz/x",
			"/API/HEALTHZ",
			"/healthz",
		]
	) {
		assertEquals(answerLiveness(new Request(`http://app${path}`)), null, path);
	}
});
// #endregion
