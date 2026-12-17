import { parse } from "@std/dotenv";
import { defineConfig, normalizePath, type Plugin } from "vite";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { VENDOR_TREES, type VendorTree } from "./apps/web/features/inspector/core/vendor-paths.ts";
import { EMOJI_VENDOR_TREES } from "./packages/ui/fields/core/emoji-vendor.ts";
import { projectiveIslands } from "./packages/render/core/vite-plugin.ts";

// #region Helper Functions
const ROOT = process.cwd();

/** An env file's values, or none when the file is not there. Nothing is exported. */
function readEnvFile(name: string): Record<string, string> {
	const file = path.join(ROOT, name);
	return fs.existsSync(file) ? parse(fs.readFileSync(file, "utf8")) : {};
}

/**
 * The dev server's port: the shell's `PORT`, else `.env.local` (untracked, per machine), else
 * `.env` (untracked), else 3000. Read without exporting, so the app's own `.env` loading in
 * `apps/web/server.ts` is unaffected. `APP_URL` defaults from the same `PORT`, which keeps auth and
 * email links on the origin the browser actually reaches.
 */
function devServerPort(): number {
	const raw = process.env.PORT ?? readEnvFile(".env.local").PORT ?? readEnvFile(".env").PORT;
	if (raw === undefined) return 3000;
	const port = Number(raw);
	if (!Number.isInteger(port) || port <= 0 || port > 65535) {
		throw new Error(`PORT must be an integer between 1 and 65535, got "${raw}".`);
	}
	return port;
}

/**
 * Every root that may contain an `islands/` directory.
 *
 * `packages/ui` is NOT optional. A component only mounts in the browser if the build marked its
 * module as an island, and `projectiveIslands()` marks the modules it finds under this list. An
 * unregistered island still renders — it just renders as a plain server component and
 * never receives its client bundle, so it is inert with no error anywhere. That is invisible for a
 * package component used INSIDE an app island (it mounts as part of that island's subtree), and
 * fatal for one a server component or route renders directly, which is why the failure looks
 * page-dependent rather than component-dependent.
 */
const ISLAND_ROOTS = ["apps/web/features", "packages/ui"] as const;

/**
 * Declares `@projective/ui` component modules side-effect free, so a barrel import only drags in
 * the CSS of components a page actually uses.
 *
 * The package's public API is its sub-path barrels (`@projective/ui/display` etc.), and app code
 * imports through them — `ProfileHeader` takes `{ Avatar }` from `@projective/ui/display`. That
 * barrel re-exports ~40 components, and each component module opens with a side-effecting
 * `import "../styles/<name>.css"`. Rollup will not drop a module that has a side effect even when
 * none of its exports are used, so ONE named import pinned every component in the barrel and
 * every stylesheet with it: `/explore` was served `orgchart.css`, `gmap.css`, `galleria.css` and
 * `treetable.css` for components it never renders, and 61 island entries each carried 80+ sheets.
 *
 * Marking these modules side-effect free lets normal tree-shaking remove the unused re-exports, and
 * their CSS imports go with them. Deliberately scoped:
 *  - `.css` ids keep their side effect — the stylesheet IS the effect, and dropping it would strip
 *    the styling of components that ARE used, including `client.ts`'s global token sheet.
 *  - only `packages/ui` is claimed. App and backend modules keep Rollup's default, because a
 *    feature module may legitimately register something on import.
 *  - island modules stay entry points regardless, so a package island still emits its own chunk and
 *    its own CSS; this changes only what a DIFFERENT entry is forced to carry.
 */
function uiModuleSideEffects(id: string): boolean {
	const normalised = id.replaceAll("\\", "/");

	if (!normalised.includes("/packages/ui/")) return true;
	// The stylesheet is the side effect worth keeping.
	if (/\.(css|scss|sass)$/.test(normalised)) return true;

	return false;
}

/** A `//# sourceMappingURL=…` (or legacy `//@`) comment on a line of its own. */
const SOURCE_MAPPING_URL_RE = /^[ \t]*\/\/[#@][ \t]*sourceMappingURL=.*$/gm;

/**
 * Serves third-party (`node_modules`) scripts in development WITHOUT their published source maps.
 *
 * When no plugin claims a module, Vite's dev server reads it from disk and follows its
 * `sourceMappingURL` comment, then tries to inline every file the map lists. Many packages publish
 * maps that point at sources they never ship — `stripe` maps each `esm/*.js` to `../src/*.ts` — so
 * the dev server logs "Sourcemap for … points to missing source files" once per module, dozens of
 * lines for Stripe alone. `build.sourcemap` cannot silence it: the warning comes from the DEV
 * transform pipeline, not from Rollup, and there is no Vite option to skip vendor input maps.
 *
 * Claiming the load for vendor files and returning the code with the comment stripped and
 * `map: null` removes the lookup at its source. Deliberately narrow:
 *  - `apply: "serve"` — `vite build` never reads input maps this way and keeps its own config.
 *  - only real files under a `node_modules` directory; first-party code (`apps/`, `packages/`)
 *    keeps Vite's normal loading, so its source maps are untouched.
 *  - only plain script extensions; CSS, JSON and assets fall through to Vite as before.
 *
 * The cost is that a vendor frame in a dev stack trace points at the published JS rather than the
 * package's original TypeScript — which, for these packages, was never available anyway.
 */
function stripVendorSourcemaps(): Plugin {
	return {
		name: "projective:strip-vendor-sourcemaps",
		apply: "serve",
		enforce: "pre",
		async load(id) {
			if (id.startsWith("\0")) return null;

			const file = id.split("?", 1)[0];
			const normalised = file.replaceAll("\\", "/");
			if (!normalised.includes("/node_modules/")) return null;
			if (!/\.(?:m|c)?js$/.test(normalised)) return null;

			let code: string;
			try {
				code = await fs.promises.readFile(file, "utf-8");
			} catch {
				// Let Vite produce its usual "Failed to load url" error for a genuinely missing file.
				return null;
			}

			return { code: code.replace(SOURCE_MAPPING_URL_RE, ""), map: null };
		},
	};
}

/**
 * Content type per vendored file extension. A file whose extension is not listed (a README) is not
 * published; licence files are, as plain text.
 */
const VENDOR_CONTENT_TYPES: Readonly<Record<string, string>> = {
	".wasm": "application/wasm",
	".js": "text/javascript; charset=utf-8",
	".bcmap": "application/octet-stream",
	".pfb": "application/x-font-type1",
	".ttf": "font/ttf",
	".icc": "application/octet-stream",
	".json": "application/json; charset=utf-8",
};

/** Every vendored tree the app fetches at runtime: the inspector's engines and the emoji dataset. */
const ALL_VENDOR_TREES: readonly VendorTree[] = [...VENDOR_TREES, ...EMOJI_VENDOR_TREES];

/** One vendored file: where it is served, where it is read from, and as what. */
interface VendorFile {
	publicPath: string;
	filePath: string;
	contentType: string;
}

function vendorContentType(name: string): string | null {
	if (name.startsWith("LICENSE")) return "text/plain; charset=utf-8";
	return VENDOR_CONTENT_TYPES[path.extname(name).toLowerCase()] ?? null;
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Every file under `dir`, at any depth. A package's own tree holds no directory links. */
function filesUnder(dir: string): string[] {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		return entry.isDirectory() ? filesUnder(full) : [full];
	});
}

/**
 * Lists every file of every {@link ALL_VENDOR_TREES} entry (or only its `include` list) from the
 * repo's `node_modules`, plus the
 * reasons a tree could not be listed (package missing, installed version differs from the version
 * baked into its public path, directory missing or empty).
 */
function collectVendorFiles(): { files: VendorFile[]; problems: string[] } {
	const files: VendorFile[] = [];
	const problems: string[] = [];

	for (const tree of ALL_VENDOR_TREES) {
		const packageRoot = path.join(ROOT, "node_modules", tree.packageName);

		let installed: string | undefined;
		try {
			const manifest = fs.readFileSync(path.join(packageRoot, "package.json"), "utf8");
			installed = (JSON.parse(manifest) as { version?: string }).version;
		} catch (error) {
			problems.push(
				`${tree.packageName} is not installed (run \`npm ci\`): ${errorText(error)}`,
			);
			continue;
		}
		if (installed !== tree.version) {
			problems.push(
				`${tree.packageName}@${installed ?? "?"} is installed but vendor-paths.ts serves ` +
					`${tree.version}; keep the package.json pin and vendor-paths.ts in step.`,
			);
			continue;
		}

		let sourceDir: string;
		try {
			sourceDir = fs.realpathSync(path.join(packageRoot, ...tree.source.split("/")));
		} catch (error) {
			problems.push(`${tree.packageName}/${tree.source} is missing: ${errorText(error)}`);
			continue;
		}

		let listed = 0;
		if (tree.include) {
			for (const relative of tree.include) {
				const filePath = path.join(sourceDir, ...relative.split("/"));
				const contentType = vendorContentType(path.basename(relative));
				if (contentType === null || !fs.existsSync(filePath)) {
					problems.push(`${tree.packageName}/${tree.source}/${relative} is missing or unservable.`);
					continue;
				}
				files.push({ publicPath: tree.publicPath + relative, filePath, contentType });
				listed++;
			}
		} else {
			for (const filePath of filesUnder(sourceDir)) {
				const contentType = vendorContentType(path.basename(filePath));
				if (contentType === null) continue;
				const relative = path.relative(sourceDir, filePath).split(path.sep).join("/");
				files.push({ publicPath: tree.publicPath + relative, filePath, contentType });
				listed++;
			}
		}
		if (listed === 0) problems.push(`${tree.packageName}/${tree.source} has no servable files.`);
	}

	return { files, problems };
}

/**
 * Publishes the file inspector's engine assets — pdf.js `wasm/`, `cmaps/`, `standard_fonts/` and
 * `iccs/`, three's Draco (`draco/gltf`) and Basis decoders — at the fixed, versioned public paths
 * in `apps/web/features/inspector/core/vendor-paths.ts`, and the emoji picker's `emojibase-data`
 * JSON (`packages/ui/fields/core/emoji-vendor.ts`), without committing ~5 MB of vendor files.
 *
 * These are runtime fetches by URL (pdf.js resolves `${cMapUrl}${name}.bcmap`, DRACOLoader
 * `${decoderPath}draco_decoder.wasm`), not imports, so no module graph ever reaches them and Vite
 * would otherwise ship none of them.
 *  - **dev** (`configureServer`): streams the exact listed files from `node_modules`. The map is
 *    the allowlist, so there is no path traversal to guard. The app answers after every middleware
 *    here (`projectiveIslands()`), so `/vendor/*` never reaches its router.
 *  - **build**: emits each file into the CLIENT environment only (`_fresh/client/vendor/…`), named
 *    and with an `originalFileName`, so Vite lists it in the client manifest. Every file the
 *    client manifest lists is served by `staticFiles()` as `immutable`: one year of cache, which
 *    the version in the path makes safe. Production content types go by extension; `.bcmap` falls
 *    back to `text/plain`, harmless since pdf.js reads it as an ArrayBuffer.
 *
 * A missing package or a version that disagrees with `vendor-paths.ts` fails the build and warns in
 * dev.
 */
function vendorAssets(): Plugin[] {
	return [
		{
			name: "projective:vendor-assets:serve",
			apply: "serve",
			configureServer(server) {
				const { files, problems } = collectVendorFiles();
				for (const problem of problems) {
					server.config.logger.warn(`[vendor-assets] ${problem}`);
				}
				const byPath = new Map(files.map((file) => [file.publicPath, file]));

				server.middlewares.use((req, res, next) => {
					const pathname = (req.url ?? "").split("?", 1)[0];
					if (!pathname.startsWith("/vendor/")) return next();

					let decoded: string;
					try {
						decoded = decodeURIComponent(pathname);
					} catch {
						return next();
					}
					const file = byPath.get(decoded);
					if (file === undefined) return next();

					if (req.method !== "GET" && req.method !== "HEAD") {
						res.statusCode = 405;
						res.setHeader("allow", "GET, HEAD");
						res.end();
						return;
					}

					fs.stat(file.filePath, (statError, stat) => {
						if (statError !== null) return next(statError);
						res.statusCode = 200;
						res.setHeader("content-type", file.contentType);
						res.setHeader("content-length", String(stat.size));
						res.setHeader("cache-control", "no-cache");
						res.setHeader("x-content-type-options", "nosniff");
						if (req.method === "HEAD") {
							res.end();
							return;
						}
						fs.createReadStream(file.filePath)
							.on("error", (readError) => {
								if (res.headersSent) res.destroy(readError);
								else next(readError);
							})
							.pipe(res);
					});
				});
			},
		},
		{
			name: "projective:vendor-assets:emit",
			apply: "build",
			applyToEnvironment(env) {
				return env.config.consumer === "client";
			},
			async buildStart() {
				const { files, problems } = collectVendorFiles();
				if (problems.length > 0) {
					this.error(`[vendor-assets]\n${problems.join("\n")}`);
				}

				const sources = await Promise.all(
					files.map((file) => fs.promises.readFile(file.filePath)),
				);
				files.forEach((file, index) => {
					const fileName = file.publicPath.slice(1);
					this.emitFile({
						type: "asset",
						fileName,
						name: path.posix.basename(fileName),
						originalFileName: fileName,
						source: new Uint8Array(sources[index]),
					});
				});
			},
		},
	];
}
// #endregion

// #region Dev client address
/**
 * Hands each dev request's TCP peer address to the app. The dev server calls the app's `fetch(req)`
 * without connection info, so `ctx.info.remoteAddr` is the placeholder (`localhost:1234`) for every
 * caller and every per-IP limiter would share one bucket. This middleware (serve only) OVERWRITES
 * `x-projective-dev-remote` with the socket's peer — a client's own copy never survives — and
 * `clientKey` (`apps/web/utils/client-key.ts`) reads it only while the address is that placeholder,
 * which the production server never reports.
 *
 * The dev server builds its `Request` from `rawHeaders`, not `headers`, so both are rewritten:
 * every incoming copy is removed from `rawHeaders` before the peer is appended.
 */
function devClientAddress(): Plugin {
	const header = "x-projective-dev-remote";
	return {
		name: "projective:dev-client-address",
		apply: "serve",
		configureServer(server) {
			server.middlewares.use((req, _res, next) => {
				const raw = req.rawHeaders;
				for (let i = raw.length - 2; i >= 0; i -= 2) {
					if (raw[i].toLowerCase() === header) raw.splice(i, 2);
				}
				const peer = req.socket.remoteAddress;
				if (peer) {
					raw.push(header, peer);
					req.headers[header] = peer;
				} else {
					delete req.headers[header];
				}
				next();
			});
		},
	};
}
// #endregion

// #region Dev SSR recovery
/**
 * Lets `vite dev` recover from a failed server-entry load on the next request, instead of serving
 * the same error until it is restarted.
 *
 * The first request after start-up evaluates `apps/web/server.ts` and the page's own graph —
 * hundreds of modules, fetched one at a time over the module runner's transport, and each fetch has
 * a fixed 60s timeout that Vite exposes no option for. On a loaded machine one fetch can miss that
 * window ("transport invoke timed out after 60000ms"). The timer counts wall-clock time, so a
 * machine that sleeps mid-load fails this way the moment it wakes. The transform itself still
 * finishes and is cached; what does not recover is the import chain above it. Vite records the
 * error as `ssrError` on every module in that chain, `ssrLoadModule` rethrows the entry's
 * `ssrError` before importing anything, and the runner keeps each module's rejected promise. Every
 * later request then fails with the original error — the same `send:<id>` — until a restart, or
 * until an edit happens to invalidate the right file.
 *
 * The runner drops a module's promise only when a fetch answers `invalidate: true`, which Vite
 * sends when it had to transform the module afresh. So after a failed load, every SSR module that
 * was transformed but never evaluated — the failed chain, plus any module whose re-fetch was itself
 * the one that timed out — is invalidated: Vite drops the error and the transform, the next fetch
 * tells the runner to drop its promise, and the import re-runs. What already evaluated stays
 * cached, so the retry resumes where the failed load stopped; a deterministic failure (a module
 * that throws on import) just fails again with the same error.
 *
 * The reset runs inside `server.ssrLoadModule` — the call the dev server makes for every request —
 * immediately before the retry, not when the failure is reported: a transform still in flight when
 * the fetch timed out may land in between, and resetting first would miss it. Doing it only after a
 * failure matters too, because while a load is evaluating, its modules look exactly like this
 * (transformed, not yet evaluated) and must not be reset.
 */
function recoverFailedSsrLoad(): Plugin {
	return {
		name: "projective:recover-failed-ssr-load",
		apply: "serve",
		configureServer(server) {
			const load = server.ssrLoadModule.bind(server);
			let failed = false;

			server.ssrLoadModule = async (url, opts) => {
				if (failed) {
					failed = false;
					const graph = server.environments.ssr.moduleGraph;
					for (const mod of graph.idToModuleMap.values()) {
						const unevaluated = mod.transformResult !== null && mod.ssrModule === null;
						if (unevaluated || mod.ssrError !== null) graph.invalidateModule(mod);
					}
				}
				try {
					return await load(url, opts);
				} catch (error) {
					failed = true;
					throw error;
				}
			};
		},
	};
}
// #endregion

// #region Path aliases
/**
 * The workspace's path aliases as Vite aliases, read from the root `tsconfig.json`
 * (`workspace-alias.contract.test.ts` keeps it equal to the members' `exports`), so the build
 * resolves them as `tsc` does. Exact keys first, then prefixes, longest first.
 */
function tsconfigAliases(): { find: RegExp; replacement: string }[] {
	const tsconfig = JSON.parse(fs.readFileSync(path.join(ROOT, "tsconfig.json"), "utf8")) as {
		compilerOptions: { paths: Record<string, string[]> };
	};
	const abs = (file: string) => normalizePath(path.resolve(ROOT, file));
	const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
	const entries = Object.entries(tsconfig.compilerOptions.paths);
	const exact = entries.filter(([key]) => !key.endsWith("/*")).map(([key, [target]]) => ({
		find: new RegExp(`^${escape(key)}$`),
		replacement: abs(target),
	}));
	const prefixes = entries.filter(([key]) => key.endsWith("/*"))
		.sort(([a], [b]) => b.length - a.length)
		.map(([key, [target]]) => ({
			find: new RegExp(`^${escape(key.slice(0, -2))}/(.*)$`),
			replacement: `${abs(target.slice(0, -2))}/$1`,
		}));
	return [...exact, ...prefixes];
}
// #endregion

// #region Dev modes
/**
 * The two dev modes: `vite` (`dev`) serves the database, as far as each `*_BACKEND_LIVE` gate
 * allows, and `vite --mode mock` (`dev:mock`) serves no database at all. Set here, over whatever
 * the shell holds, so the script's name is a guarantee, and before the app loads its env files,
 * which never overwrite a name already set.
 */
function setDevEnvironment(mode: string): void {
	process.env.DENO_ENV = "development";
	process.env.USE_MOCKS = mode === "mock" ? "true" : "false";
}
// #endregion

// #region Vite Configuration
export default defineConfig(({ command, mode, isPreview }) => {
	if (command === "serve" && !isPreview) setDevEnvironment(mode);

	// Where a build is written: `apps/web/_fresh` unless `PAGE_BUILD_OUT_DIR` names another directory
	// (the parity harness keeps two builds side by side).
	const outDir = path.resolve(ROOT, process.env.PAGE_BUILD_OUT_DIR || "apps/web/_fresh");

	return {
		root: "apps/web",

		plugins: [
			...projectiveIslands({
				roots: ISLAND_ROOTS.map((root) => path.resolve(ROOT, root)),
				clientEntry: path.resolve(ROOT, "apps/web/client.ts"),
				serverEntry: path.resolve(ROOT, "apps/web/server.ts"),
				outDir,
				// The developer-tools islands never enter a production bundle.
				production: mode === "production",
			}),
			stripVendorSourcemaps(),
			vendorAssets(),
			devClientAddress(),
			recoverFailedSsrLoad(),
		],

		resolve: { alias: tsconfigAliases() },

		server: {
			port: devServerPort(),
			// Fail loudly rather than drift to the next free port: the auth callbacks and email links
			// are built for the configured origin, so a silent 3001 would sign people in to nowhere.
			strictPort: true,
			// pg_cron's http jobs reach the dev server from inside the database container.
			allowedHosts: ["host.docker.internal"],
			fs: {
				allow: [ROOT],
			},
			watch: {
				ignored: [
					"**/coverage/**",
					"**/dist/**",
					"**/.git/**",
					// Whole checkouts of this repo. Anchored to ROOT, so a dev server started inside one
					// of them still watches its own files.
					`${normalizePath(ROOT)}/.claude/worktrees/**`,
				],
			},
		},

		/*
		 * A build bundles every dependency into the server. The dev server does not: Vite's module
		 * runner cannot inline a CommonJS package, so one under node_modules is left to the
		 * runtime's own import.
		 */
		ssr: command === "serve" ? {} : { noExternal: true },

		/*
		 * No `optimizeDeps`: Vite's defaults are right here. It scans from the client entry, which
		 * reaches every island, and pre-bundles the npm packages it finds on the first start, so a page
		 * in development asks for one file per package and not one per module of it.
		 */

		build: {
			sourcemap: false,
			commonjsOptions: {
				include: [/packages\//, /node_modules/],
			},
			rollupOptions: {
				/*
				 * `@redis/client` (the shared tier's Valkey adapter, Decision #757) stays a bare import that
				 * the runtime resolves from node_modules (package.json declares it; the image's
				 * `npm ci` installs it).
				 * Bundled, the CommonJS transform reads one of its circular requires before the binding
				 * exists and the adapter cannot load. Only `core/shared-store-valkey.ts` imports it, behind
				 * a dynamic import that runs when `SHARED_STORE_URL` is set.
				 */
				external: [/node:/, "node:process", "@redis/client"],
				treeshake: {
					preset: "recommended",
					moduleSideEffects: uiModuleSideEffects,
				},
			},
		},
	};
});
// #endregion
