import { defineConfig, normalizePath, type Plugin } from "npm:vite@7.2.2";
import { fresh } from "@fresh/plugin-vite";
import { walkSync } from "jsr:@std/fs@^1/walk";
import { loadSync } from "jsr:@std/dotenv@^0.225.6";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import process from "node:process";
import { VENDOR_TREES, type VendorTree } from "./apps/web/features/inspector/core/vendor-paths.ts";
import { EMOJI_VENDOR_TREES } from "./packages/ui/fields/core/emoji-vendor.ts";
import {
	discoverIslands,
	isDevToolsIsland,
	normalizeModuleIds,
	projectiveIslands,
} from "./packages/render/core/vite-plugin.ts";

// #region Helper Functions
const ROOT = process.cwd();

/**
 * The dev server's port: the shell's `PORT`, else `.env.local` (untracked, per machine), else
 * `.env` (untracked), else 3000. Read without exporting, so the app's own `.env` loading in
 * `apps/web/main.ts` is unaffected. `APP_URL` defaults from the same `PORT`, which keeps auth and
 * email links on the origin the browser actually reaches.
 */
function devServerPort(): number {
	const raw = process.env.PORT ??
		loadSync({ envPath: path.join(ROOT, ".env.local") }).PORT ??
		loadSync({ envPath: path.join(ROOT, ".env") }).PORT;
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
 * `packages/ui` is NOT optional. A component only hydrates if Fresh knows it is an island, and the
 * SSR renderer decides that by looking the component function up in the island registry this list
 * builds. An unregistered island still renders — it just renders as a plain server component and
 * never receives its client bundle, so it is inert with no error anywhere. That is invisible for a
 * package component used INSIDE an app island (it hydrates as part of that island's subtree), and
 * fatal for one a server component or route renders directly, which is why the failure looks
 * page-dependent rather than component-dependent.
 */
const ISLAND_ROOTS = ["apps/web/features", "packages/ui"] as const;

/**
 * Dynamically discovers all Island components across {@link ISLAND_ROOTS}.
 *
 * Formats discovered paths as explicit file:// URLs so the Deno module loader
 * can resolve them correctly without looking for them in the import map.
 *
 * On Windows those URLs resolve to a forward-slashed id while the import-map alias an app module
 * uses for the same file resolves to a backslashed one — which built each island twice and broke
 * hydration in production until `normalizeModuleIds()` below collapsed the two. Keep that plugin
 * ahead of `fresh()` if this discovery ever changes shape.
 *
 * NOTE the coupling this creates: Fresh's server snapshot does `import * as` over EVERY specifier
 * returned here, so a single island module that throws while evaluating — a missing stylesheet, a
 * top-level `document` reference — takes down the whole app rather than one page.
 *
 * The walk itself is `discoverIslands()` in `@projective/render/vite`, which the `own` renderer's
 * plugin reads too, so both renderers see the same islands in the same order. A test colocated
 * beside its island (`islands/…/*.test.ts`) is never an island: as an entry it drags `@std/assert`
 * into the client graph and fails the build. A production build drops the developer-tools islands
 * (`isDevToolsIsland()`), so the dev-only tools never enter the shipped client bundle.
 *
 * @returns {string[]} An array of file:// URL strings for island components.
 */
function discoverFeatureIslands(): string[] {
	return discoverIslands(ISLAND_ROOTS.map((root) => path.resolve(ROOT, root)))
		.map((file) => pathToFileURL(file).href);
}

/**
 * Flattens each manifest entry's `css` to the transitive closure of its static imports.
 *
 * Fresh links an island's stylesheets from the client manifest entry's OWN `css` array, and does not
 * walk `imports`. Vite only lists CSS on the chunk that actually contains the importing module, so
 * the moment a component is shared by several islands and Rollup hoists it into its own chunk, its
 * stylesheet moves onto THAT chunk and Fresh stops linking it — the component renders with no rules.
 *
 * This is latent until chunking gets finer. With {@link uiModuleSideEffects} off, every island
 * carried one fat chunk that happened to contain the CSS directly; switching it on split shared
 * components (`Avatar`, `RatingStars`, `Icon`) into their own chunks and `ui-avatar` lost its rules
 * on nearly every page. Precise chunking and non-recursive CSS collection are individually fine and
 * fatal together, so the two must land as a pair.
 *
 * Order is dependencies-first, matching ES module evaluation order — an imported module's CSS side
 * effect runs before its importer's — so the cascade a component relies on is preserved.
 */
function flattenManifestCss(): Plugin {
	return {
		name: "projective:flatten-manifest-css",
		enforce: "post",
		applyToEnvironment(env) {
			return env.config.consumer === "client";
		},
		// `writeBundle`, not `generateBundle`: Vite's own manifest plugin emits the asset during
		// `generateBundle`, so an earlier hook may not see it at all. The rewrite must also reach
		// DISK — the SSR build is a separate Rollup run that reads the client manifest as a file.
		writeBundle(options, bundle) {
			const entry = bundle[".vite/manifest.json"];
			if (
				!entry || entry.type !== "asset" || typeof entry.source !== "string"
			) {
				return;
			}

			const manifest = JSON.parse(entry.source) as Record<
				string,
				{ css?: string[]; imports?: string[] }
			>;

			const cssFor = (key: string, seen: Set<string>): string[] => {
				if (seen.has(key)) return [];
				seen.add(key);

				const chunk = manifest[key];
				if (!chunk) return [];

				const collected: string[] = [];
				// Dependencies first: their CSS side effects evaluate before the importer's.
				for (const imported of chunk.imports ?? []) {
					collected.push(...cssFor(imported, seen));
				}
				collected.push(...(chunk.css ?? []));
				return collected;
			};

			let widened = 0;
			for (const [key, chunk] of Object.entries(manifest)) {
				const flattened = [...new Set(cssFor(key, new Set()))];
				if (flattened.length > (chunk.css?.length ?? 0)) widened++;
				if (flattened.length > 0) chunk.css = flattened;
			}

			if (widened === 0) return;

			const serialised = JSON.stringify(manifest);
			entry.source = serialised;
			if (options.dir) {
				fs.writeFileSync(
					path.join(options.dir, ".vite", "manifest.json"),
					serialised,
				);
			}
		},
	};
}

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

/**
 * Collects every bare specifier the Deno import maps point at a REGISTRY (`jsr:` / `https:`),
 * across the root `deno.json` and each workspace member's.
 *
 * Derived rather than hard-coded so a version bump in `deno.json` never has to be mirrored here.
 * A specifier mapped to two different targets by two files is skipped — the correct answer then
 * depends on the importer, which is the Deno resolver's job, not ours.
 *
 * `npm:` targets are deliberately excluded: those DO legitimately live in `node_modules`, and
 * Vite's own resolution of them is correct.
 */
function collectDenoRegistrySpecifiers(): Map<string, string> {
	const collected = new Map<string, string>();
	const ambiguous = new Set<string>();

	const rootManifest = JSON.parse(
		fs.readFileSync(path.resolve(ROOT, "deno.json"), "utf8"),
	) as { workspace?: string[]; imports?: Record<string, string> };

	const manifests = [
		"deno.json",
		...(rootManifest.workspace ?? []).map(
			(member) => path.join(member, "deno.json"),
		),
	];

	for (const relative of manifests) {
		let imports: Record<string, string>;
		try {
			const raw = fs.readFileSync(path.resolve(ROOT, relative), "utf8");
			imports = (JSON.parse(raw) as { imports?: Record<string, string> }).imports ?? {};
		} catch {
			continue;
		}

		for (const [specifier, target] of Object.entries(imports)) {
			if (!/^(jsr|https):/.test(target)) continue;

			const existing = collected.get(specifier);
			if (existing !== undefined && existing !== target) {
				ambiguous.add(specifier);
				continue;
			}
			collected.set(specifier, target);
		}
	}

	for (const specifier of ambiguous) collected.delete(specifier);
	return collected;
}

/**
 * Pins the import map's registry-backed bare specifiers to their `jsr:`/`https:` target, so Node
 * resolution can never answer for one.
 *
 * `@fresh/plugin-vite`'s `deno` plugin already tries to be first (`enforce: "pre"`) and to discard
 * anything `vite:resolve` hands back — but its guard is `tmp.resolvedBy !== "vite:resolve"`, and
 * Vite's DEV plugin container returns a resolution with **no `resolvedBy` field at all**. The guard
 * therefore never fires in `vite dev`: the deno plugin adopts Vite's answer as its own input and
 * re-resolves that, so whatever Node resolution found wins.
 *
 * That is harmless for a specifier whose npm copy is the intended one (`preact`, `zod` — the repo's
 * own `node_modules` answers first and answers correctly), and fatal for a JSR-ONLY name that also
 * exists on npm. `fresh` is exactly that: the framework lives only on JSR, while npm's `fresh` is
 * jshttp's CommonJS HTTP-freshness helper. With no copy inside the repo, Node resolution walks the
 * ancestor chain PAST the project root and will happily bind to one in a parent directory or the
 * user's home — `C:\Users\<user>\node_modules\fresh` on the machine this was diagnosed on. The
 * module then loads as CJS interop exporting `{ default, __require }`, and `apps/web/utils/state.ts`
 * dies on `createDefine is not a function` before a single route renders.
 *
 * Rewriting to the explicit registry target closes it by construction: `jsr:@fresh/core@^2.2.2` is
 * not a package name, so Vite's resolver cannot claim it and the deno plugin is the only thing left
 * that can answer.
 *
 * Keep this ahead of `fresh()` in the plugin list — it only works while it runs before the `deno`
 * plugin it is protecting.
 */
function pinDenoRegistrySpecifiers(): Plugin {
	const pinned = collectDenoRegistrySpecifiers();
	// Longest first, so `fresh/` is tested before `fresh` can prefix-match the same specifier.
	const prefixes = [...pinned.entries()]
		.filter(([specifier]) => specifier.endsWith("/"))
		.sort(([a], [b]) => b.length - a.length);

	return {
		name: "projective:pin-deno-registry-specifiers",
		enforce: "pre",
		async resolveId(source, importer, options) {
			let target = pinned.get(source);

			if (target === undefined) {
				const prefix = prefixes.find(([specifier]) => source.startsWith(specifier));
				if (prefix === undefined) return null;
				target = prefix[1] + source.slice(prefix[0].length);
			}

			return await this.resolve(target, importer, {
				...options,
				skipSelf: true,
			});
		},
	};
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
 * Works around a duplicate-rename crash in `@fresh/plugin-vite` (1.1.2,
 * `src/plugins/server_entry.ts` → `writeBundle`).
 *
 * That hook walks the SSR build's `.vite/manifest.json`, collects **every** `item.css[]` /
 * `item.assets[]` reference, and `Deno.rename`s each one from `_fresh/server/` into
 * `_fresh/client/` under a `Promise.all`. It never dedupes. A stylesheet imported by more than one
 * SSR entry is listed once per entry, so the first rename moves the file and the rest reject with
 * `NotFound`, failing the whole build after ~40s of work. Here `explore-results.css` is shared by
 * `/explore`, `/view/[entity]`, `/[handle]/view/[item]` and the `EntityViewScreen` chunk — 4
 * references, 1 file, 3 guaranteed failures.
 *
 * The fix is to hand that hook a manifest in which each physical asset appears exactly once.
 * Dropping the surplus references cannot lose a stylesheet: Vite bakes the href into the route
 * chunk itself (`const routeCss = ["/assets/…css"]`), and the built server never reads the manifest
 * at runtime — it is consumed only to move and register the files.
 *
 * Deliberately **synchronous** and `enforce: "pre"`: Rollup invokes `writeBundle` hooks in plugin
 * order but awaits them together, so the rewrite must complete during the call rather than after an
 * `await`. Scoped to the server environment so the client manifest — which *does* drive asset
 * injection — is left untouched.
 */
function dedupeFreshStaticAssets(): Plugin {
	interface ManifestChunk {
		css?: string[];
		assets?: string[];
	}

	return {
		name: "projective:dedupe-fresh-static-assets",
		enforce: "pre",
		applyToEnvironment(env) {
			return env.config.consumer === "server";
		},
		writeBundle(_options, bundle) {
			const entry = bundle[".vite/manifest.json"];
			if (
				!entry || entry.type !== "asset" || typeof entry.source !== "string"
			) {
				return;
			}

			const manifest = JSON.parse(entry.source) as Record<
				string,
				ManifestChunk
			>;
			const seen = new Set<string>();
			let dropped = 0;

			for (const chunk of Object.values(manifest)) {
				for (const key of ["assets", "css"] as const) {
					const ids = chunk[key];
					if (!Array.isArray(ids)) continue;

					const unique = ids.filter((id) => {
						if (seen.has(id)) {
							dropped++;
							return false;
						}
						seen.add(id);
						return true;
					});

					if (unique.length > 0) chunk[key] = unique;
					else delete chunk[key];
				}
			}

			if (dropped > 0) entry.source = JSON.stringify(manifest);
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
				`${tree.packageName} is not installed (run \`deno install\`): ${errorText(error)}`,
			);
			continue;
		}
		if (installed !== tree.version) {
			problems.push(
				`${tree.packageName}@${installed ?? "?"} is installed but vendor-paths.ts serves ` +
					`${tree.version}; keep the deno.json pin and vendor-paths.ts in step.`,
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
			for (const entry of walkSync(sourceDir, { includeDirs: false, followSymlinks: true })) {
				const contentType = vendorContentType(entry.name);
				if (contentType === null) continue;
				const relative = path.relative(sourceDir, entry.path).split(path.sep).join("/");
				files.push({ publicPath: tree.publicPath + relative, filePath: entry.path, contentType });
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
 *    the allowlist, so there is no path traversal to guard. It must run before `fresh()`'s dev
 *    middleware, which would otherwise hand `/vendor/*` to the router and 404.
 *  - **build**: emits each file into the CLIENT environment only (`_fresh/client/vendor/…`), named
 *    and with an `originalFileName`, so Vite lists it in the client manifest. Fresh's server
 *    snapshot registers every client-manifest file as an `immutable` static file — one year of
 *    cache, which the version in the path makes safe — and `staticFiles()` serves it under
 *    `deno task serve`. Production content types are Fresh's (by extension; `.bcmap` falls back to
 *    `text/plain`, harmless since pdf.js reads it as an ArrayBuffer).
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

// #region Browser CommonJS
/** npm packages whose `browser` field swaps a CommonJS entry for a self-contained browser bundle. */
const BROWSER_ENTRY_PACKAGES: ReadonlySet<string> = new Set(["jszip"]);

/** The `browser`-field replacement for a resolved package file, or `null` when it has none. */
function browserEntryFor(file: string): string | null {
	let dir = path.dirname(file);
	while (!fs.existsSync(path.join(dir, "package.json"))) {
		const parent = path.dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
	const manifest: unknown = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
	if (typeof manifest !== "object" || manifest === null || !("browser" in manifest)) return null;
	const browser = manifest.browser;
	if (typeof browser !== "object" || browser === null) return null;
	const relative = `./${path.relative(dir, file).replaceAll("\\", "/")}`;
	const target = Reflect.get(browser, relative) ??
		Reflect.get(browser, relative.replace(/\.js$/, ""));
	return typeof target === "string" ? path.join(dir, target).replaceAll("\\", "/") : null;
}

/**
 * Client environment only: resolves the packages in {@link BROWSER_ENTRY_PACKAGES} to the file their
 * `browser` field names, which Fresh's Deno resolver does not read.
 *
 * Without it the client build bundles jszip (docx-preview's dependency, the file inspector's `.docx`
 * canvas) from its CommonJS `lib/`, and the CommonJS-to-ESM conversion breaks it: `JSZip.prototype =
 * require("./object")` becomes a frozen ES namespace, so `JSZip.prototype.loadAsync = …` throws
 * "object is not extensible" the moment the chunk loads. The dev server is unaffected; only a
 * production build failed. The browser bundle is self-contained.
 */
function browserEntries(): Plugin {
	return {
		name: "projective:browser-entries",
		enforce: "pre",
		applyToEnvironment(env) {
			return env.config.consumer === "client";
		},
		async resolveId(source, importer, options) {
			if (!BROWSER_ENTRY_PACKAGES.has(source)) return null;
			const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
			if (resolved === null || resolved.external || resolved.id.startsWith("\0")) return resolved;
			const entry = browserEntryFor(resolved.id);
			return entry === null ? resolved : { ...resolved, id: entry };
		},
	};
}
// #endregion

// #region Dev client address
/**
 * Hands each dev request's TCP peer address to the app. Fresh's dev middleware calls the app's
 * `fetch(req)` without connection info, so `ctx.info.remoteAddr` is Fresh's placeholder
 * (`localhost:1234`) for every caller and every per-IP limiter shares one bucket. This middleware
 * (serve only, listed ahead of `fresh()`) OVERWRITES `x-projective-dev-remote` with the socket's
 * peer — a client's own copy never survives — and `clientKey` (`apps/web/utils/client-key.ts`)
 * reads it only while the address is that placeholder, which `deno serve` never reports.
 *
 * Fresh builds its `Request` from `rawHeaders` (node-fetch-server), not `headers`, so both are
 * rewritten: every incoming copy is removed from `rawHeaders` before the peer is appended.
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

// #region Dev worker entries
/**
 * Serve a module worker's entry in dev. Vite addresses one as `…/x.ts?worker_file&type=module`, but
 * Fresh's dev middleware sends anything not yet in Vite's module graph to the app, which is every
 * worker on its first request, so the worker gets the app's 404 page. `/@fs/` is the prefix Fresh
 * leaves to Vite, so the entry is re-addressed under it. Build is unaffected: Rollup bundles workers.
 */
function devWorkerEntries(): Plugin {
	return {
		name: "projective:dev-worker-entries",
		apply: "serve",
		configureServer(server) {
			server.middlewares.use((req, _res, next) => {
				if (req.url?.includes("worker_file") && !req.url.startsWith("/@")) {
					req.url = `/@fs/${encodeURI(normalizePath(server.config.root))}${req.url}`;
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
 * The first request after start-up evaluates `fresh:server_entry`, whose snapshot imports every
 * island (see {@link discoverFeatureIslands}) — about 3,600 modules, fetched one at a time over the
 * module runner's transport, and each fetch has a fixed 60s timeout that Vite exposes no option
 * for. On a loaded machine one fetch can miss that window ("transport invoke timed out after
 * 60000ms"). The timer counts wall-clock time, so a machine that sleeps mid-load fails this way the
 * moment it wakes. The transform itself still finishes and is cached; what does not recover is the
 * import chain above it. Vite records the error as `ssrError` on every module in that chain,
 * `ssrLoadModule` rethrows the entry's `ssrError` before importing anything, and the runner keeps
 * each module's rejected promise. Every later request then fails with the original error — the
 * same `send:<id>` — until a restart, or until an edit happens to invalidate the right file.
 *
 * The runner drops a module's promise only when a fetch answers `invalidate: true`, which Vite
 * sends when it had to transform the module afresh. So after a failed load, every SSR module that
 * was transformed but never evaluated — the failed chain, plus any module whose re-fetch was itself
 * the one that timed out — is invalidated: Vite drops the error and the transform, the next fetch
 * tells the runner to drop its promise, and the import re-runs. What already evaluated stays
 * cached, so the retry resumes where the failed load stopped; a deterministic failure (an island
 * that throws on import) just fails again with the same error.
 *
 * The reset runs inside `server.ssrLoadModule` — the call Fresh's dev middleware makes for every
 * page — immediately before the retry, not when the failure is reported: a transform still in
 * flight when the fetch timed out may land in between, and resetting first would miss it. Doing it
 * only after a failure matters too, because while a load is evaluating, its modules look exactly
 * like this (transformed, not yet evaluated) and must not be reset.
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

// #region Page renderer switch
/**
 * Which page and island layer builds the app (Decision #756 (C)(3), RT9): `fresh` (the default, and
 * what production runs until RT10) or `own` (`@projective/render`). Read once, at build time, from
 * `PAGE_RENDERER`, and handed to the bundles as the `PAGE_RENDERER` define. Under `own`, Fresh's
 * plugin is not in the build and its router is not in the bundle: the app's `fresh` and
 * `fresh/runtime` imports resolve to the layer's facade, and `apps/web/server.ts` is the server entry.
 */
type PageRenderer = "fresh" | "own";

function pageRenderer(): PageRenderer {
	const value = process.env.PAGE_RENDERER ?? "fresh";
	if (value !== "fresh" && value !== "own") {
		throw new Error(`PAGE_RENDERER must be "fresh" or "own", got "${value}".`);
	}
	return value;
}

/**
 * The workspace's path aliases as Vite aliases, read from the root `tsconfig.json` (RT4 keeps it
 * equal to the deno.json workspace). Fresh's plugin resolves these through Deno's import map; the
 * `own` build has no Deno resolver, so it reads the mirror. Exact keys first, then prefixes, longest
 * first.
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

// #region Vite Configuration
export default defineConfig(({ command, mode }) => {
	const isProduction = mode === "production";
	const renderer = pageRenderer();
	// Where a build is written: `apps/web/_fresh` unless `PAGE_BUILD_OUT_DIR` names another directory
	// (the parity harness builds both renderers side by side). Unset, Fresh's config is untouched.
	const outDir = process.env.PAGE_BUILD_OUT_DIR
		? path.resolve(ROOT, process.env.PAGE_BUILD_OUT_DIR)
		: null;

	const plugins = renderer === "own"
		? [
			browserEntries(),
			...projectiveIslands({
				roots: ISLAND_ROOTS.map((root) => path.resolve(ROOT, root)),
				clientEntry: path.resolve(ROOT, "apps/web/client.ts"),
				serverEntry: path.resolve(ROOT, "apps/web/server.ts"),
				outDir: outDir ?? path.resolve(ROOT, "apps/web/_fresh"),
				production: isProduction,
			}),
			stripVendorSourcemaps(),
			vendorAssets(),
			devClientAddress(),
			devWorkerEntries(),
			recoverFailedSsrLoad(),
		]
		: [
			pinDenoRegistrySpecifiers(),
			browserEntries(),
			normalizeModuleIds(),
			stripVendorSourcemaps(),
			dedupeFreshStaticAssets(),
			flattenManifestCss(),
			vendorAssets(),
			devClientAddress(),
			devWorkerEntries(),
			recoverFailedSsrLoad(),
			fresh({
				// Drop the developer-tools islands from production builds entirely (see isDevToolsIsland).
				islandSpecifiers: discoverFeatureIslands().filter(
					(url) => !isProduction || !isDevToolsIsland(url),
				),
			}),
		];

	return {
		root: "apps/web",

		plugins,

		define: { PAGE_RENDERER: JSON.stringify(renderer) },

		...(renderer === "own" ? { resolve: { alias: tsconfigAliases() } } : {}),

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
				],
			},
		},

		/*
		 * Every dependency is bundled into the server. Under `own` in development there is no Fresh
		 * loader to turn a CommonJS package into ESM, so Vite's dev runner cannot inline one: there a
		 * package under node_modules is left to the runtime's own import, as Node will load it.
		 */
		ssr: renderer === "own" && command === "serve" ? {} : { noExternal: true },

		/*
		 * There is deliberately no `optimizeDeps` here, and it is not an oversight — Vite's dependency
		 * pre-bundler CANNOT be enabled in this repo.
		 *
		 * Turning it on (even pinned with `noDiscovery` and an explicit `include`) makes Vite append a
		 * `?v=<hash>` cache key to every bare dependency URL it rewrites. Those specifiers are resolved
		 * by @fresh/plugin-vite's Deno loader, which hands the path straight to the file system — so it
		 * tries to open `…/preact/hooks/dist/hooks.module.js?v=1b4765e3` literally and dies with ENOENT.
		 * Verified by execution: every route 500s, on preact, @preact/signals, zod, @material and
		 * @prefresh alike, i.e. the failure is not specific to whatever was named in `include`.
		 *
		 * The consequence is worth stating plainly, because it is invisible until someone profiles a
		 * page: in DEVELOPMENT every npm dependency is served unbundled, one HTTP request per module.
		 * The project setup surface measured ~3,400 requests, of which ~700 are Quill and its
		 * `lodash-es` tail (640 of those are lodash alone). That cost is a property of this Deno/Vite
		 * pairing rather than of any one library, it does not exist in production (Rollup emits one
		 * chunk per dynamic import), and the fix is not a per-library workaround — it is either an
		 * upstream loader that tolerates the cache key, or a decision to pre-bundle deliberately.
		 * Until then, do not reach for `optimizeDeps`: it has been tried and it breaks the app.
		 */

		build: {
			...(outDir !== null && renderer === "fresh" ? { outDir } : {}),
			sourcemap: false,
			commonjsOptions: {
				include: [/packages\//, /node_modules/],
			},
			rollupOptions: {
				/*
				 * `@redis/client` (the shared tier's Valkey adapter, Decision #757) stays a bare import that
				 * the runtime resolves from node_modules (package.json declares it; the image's
				 * `deno install --frozen` installs it).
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
