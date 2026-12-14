/**
 * The production image's files (OPS6 step 4; Decision #512 (f), (g), (h)): the Dockerfile, its
 * build context's ignore list, deno.json's `serve`, the serve entry and the liveness answer. Reads
 * the committed files as text and calls the pure liveness function; builds nothing and opens no port.
 * The image itself is proved by building it and running it once (DEPLOYMENT_RUNBOOK.md §Smoke).
 */
import { assert, assertEquals, assertFalse, assertMatch } from "@std/assert";
import { HTTP_PORT } from "../deploy/digitalocean/app-spec.ts";
import { answerLiveness, LIVENESS_PATH } from "../deploy/liveness.ts";
import { test } from "@projective/testing";
import { readFile } from "node:fs/promises";

// #region Harness
const read = (path: string) =>
	readFile(new URL(path, import.meta.url), "utf8").then((text) => text.replaceAll("\r", ""));

const DOCKERFILE = await read("../Dockerfile");
const DOCKERIGNORE = (await read("../.dockerignore")).split("\n").map((line) => line.trim());
const SERVE: string = JSON.parse(await read("../deno.json")).tasks.serve;
const SERVER_ENTRY = await read("../deploy/server.ts");

/** The Dockerfile's last CMD, as its exec-form JSON array. */
function dockerCmd(): string[] {
	const line = DOCKERFILE.split("\n").filter((l) => l.startsWith("CMD ")).at(-1);
	assert(line, "the Dockerfile has a CMD");
	return JSON.parse(line.slice("CMD ".length));
}

/** `deno serve`'s arguments from the `serve` task, without the leading `deno`. */
function serveArgs(): string[] {
	const words = SERVE.trim().split(/\s+/);
	assertEquals(words[0], "deno");
	return words.slice(1);
}

/** Flags with the read scope's value blanked, so the image's paths and the checkout's compare. */
function comparable(args: string[]): string[] {
	return args.map((arg) => arg.startsWith("--allow-read=") ? "--allow-read=<scoped>" : arg);
}

const FORBIDDEN = /^(-A|--allow-all|--allow-run|--allow-ffi|--allow-write|--allow-hrtime|--allow-import)(=|$)/;
// #endregion

// #region Permissions (#512 (f))
test("serve and the image's CMD run one entry with one explicit permission set", () => {
	const cmd = dockerCmd();
	const serve = serveArgs();
	assertEquals(cmd[0], "serve");
	assertEquals(comparable(cmd), comparable(serve));
	assertEquals(cmd.at(-1), "deploy/server.ts");
	assertEquals(cmd[cmd.indexOf("--port") + 1], String(HTTP_PORT));
	for (const arg of cmd) assertFalse(FORBIDDEN.test(arg), `${arg} is not in the ruled set`);
	for (const flag of ["--allow-net", "--allow-env", "--unstable-kv", "--unstable-worker-options"]) {
		assert(cmd.includes(flag), `${flag} is in the set`);
	}
});

test("read is scoped in both: the image to its app and Deno's cache, the checkout to itself", () => {
	const imageRead = dockerCmd().filter((arg) => arg.startsWith("--allow-read"));
	assertEquals(imageRead, ["--allow-read=/app,/deno-dir"]);
	const serveRead = serveArgs().filter((arg) => arg.startsWith("--allow-read"));
	assertEquals(serveRead, ["--allow-read=."]);
	assertMatch(DOCKERFILE, /^WORKDIR \/app$/m);
});

test("--allow-sys, if present, names its calls; never a bare grant", () => {
	for (const arg of dockerCmd()) {
		if (arg.startsWith("--allow-sys")) assertMatch(arg, /^--allow-sys=[a-zA-Z]+(,[a-zA-Z]+)*$/);
	}
});
// #endregion

// #region Image
test("the image is pinned by digest, runs as deno and exposes the serve port", () => {
	const from = DOCKERFILE.match(/^ARG DENO_IMAGE=(\S+)$/m)?.[1] ?? "";
	assertMatch(from, /^denoland\/deno:debian-2\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
	assertEquals(DOCKERFILE.match(/^FROM /gm)?.length, 2, "a build stage and a runtime stage");
	assertMatch(DOCKERFILE, /^USER deno$/m);
	assertMatch(DOCKERFILE, new RegExp(`^EXPOSE ${HTTP_PORT}$`, "m"));
	assertMatch(DOCKERFILE, /^RUN deno install --frozen$/m);
	assertMatch(DOCKERFILE, /^RUN deno task build$/m);
	assertFalse(/^\s*(ENV|ARG)\s+\S*(SECRET|KEY|TOKEN|PASSWORD)/m.test(DOCKERFILE), "no secret is built in");
});

test(".dockerignore keeps every env file, agent state and development data out (#512 (h))", () => {
	for (const line of ["**/.env", "**/.env.*", ".claude", ".git", "supabase", "**/node_modules", "**/_fresh"]) {
		assert(DOCKERIGNORE.includes(line), `.dockerignore lists ${line}`);
	}
	assertFalse(DOCKERIGNORE.some((line) => line.startsWith("!")), "no exception re-admits a path");
});
// #endregion

// #region Liveness (#512 (g))
test("the serve entry imports the Fresh build and the liveness answer, nothing else", () => {
	const imports = [...SERVER_ENTRY.matchAll(/^import\s.*?from\s+"([^"]+)";$/gm)].map((m) => m[1]);
	assertEquals(imports.sort(), ["../apps/web/_fresh/server.js", "./liveness.ts"]);
	assertMatch(SERVER_ENTRY, /answerLiveness\(request\) \?\? fresh\.fetch\(request, info\)/);
});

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
	const post = answerLiveness(new Request(`http://app${LIVENESS_PATH}`, { method: "POST", body: "{}" }));
	assertEquals(post?.status, 405);
	assertEquals(post?.headers.get("allow"), "GET, HEAD");
	for (const path of ["/", "/api/ops/health", "/api/healthz/", "/api/healthz/x", "/API/HEALTHZ", "/healthz"]) {
		assertEquals(answerLiveness(new Request(`http://app${path}`)), null, path);
	}
});
// #endregion
