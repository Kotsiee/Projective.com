/**
 * `projective:islands`, the Vite plugin of the page and island layer (Decision #756 (C)(3), (G)(6);
 * RT9). It builds the app without Fresh's plugin when `PAGE_RENDERER=own`:
 *
 * - Discovery: every `.tsx`, `.ts` or `.jsx` file under an `islands/` directory of the roots, tests
 *   excluded, in the order a depth-first directory walk meets them; developer-tools islands are
 *   dropped from a production build. `discoverIslands` and `isDevToolsIsland` are also what Fresh's
 *   build reads, so both renderers see the same islands in the same order.
 * - Names: Fresh's scheme. Each island module gets a unique name from its file name, in discovery
 *   order; each export it marks is named by its export name (a default export by its module's
 *   name), made unique the same way.
 * - Client build: one entry per island module, exports kept (`preserveEntrySignatures: "strict"`),
 *   plus `client-entry` (the app's `client.ts` and the boot module), with a manifest.
 * - Server build: each island module's capitalised, non-class exports are rebound through
 *   `markIsland()` inside the module, so the module's own references and every importer see the same
 *   marked component; a component an island module re-exports from another module is marked where
 *   it is defined, as Fresh marks by function identity.
 * - `@projective/render/assets`: what the renderer needs from the client build: the boot module, the entry's
 *   stylesheets, each island's chunk, export and stylesheet closure (dependencies first, as
 *   `flattenManifestCss` computed it), and the static-file table Fresh's build wrote.
 * - Dev: the server entry runs through Vite's SSR module loader inside the dev server, so routes and
 *   islands load from source; Vite serves the client modules and `static/`.
 *
 * `normalizeModuleIds` lives here too: one module id per file on Windows, for both renderers.
 */

import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import {
	parseAst,
	type Plugin,
	type ResolvedConfig,
	transformWithEsbuild,
	type ViteDevServer,
} from "vite";
import { contentTypeOf, type StaticFileEntry } from "./middlewares.ts";

// #region Types

/** What the plugin is given. Every path is absolute. */
export interface IslandsPluginOptions {
	/** Directories walked for `islands/` folders. */
	roots: readonly string[];
	/** The app's client entry (global stylesheets). */
	clientEntry: string;
	/** The app's server entry (`apps/web/server.ts`); its default export answers requests. */
	serverEntry: string;
	/** Where the build writes (`apps/web/_fresh`): `client/`, `server/` and `server.js`. */
	outDir: string;
	/** True for a production build: developer-tools islands are not islands there. */
	production: boolean;
}

/** One chunk of Vite's client manifest. */
interface ManifestChunk {
	file: string;
	src?: string;
	name?: string;
	isEntry?: boolean;
	css?: string[];
	imports?: string[];
}

/** One island export: the name it renders under and the export the client imports. */
interface IslandName {
	name: string;
	exportName: string;
}

/** The names every island module and re-exported definition gets. */
interface NameTable {
	/** Island module → its export name → its island name. */
	modules: Map<string, Map<string, string>>;
	/** Island module → its module name (`Calendar_3`). */
	moduleNames: Map<string, string>;
	/** A module an island re-exports from → its export name → the island name and island module. */
	definitions: Map<string, Map<string, { name: string; island: string }>>;
}

type AstNode = { type: string; start: number; end: number; [key: string]: unknown };

// #endregion

// #region Discovery

/** The extensions Fresh's island walk keeps. */
const ISLAND_EXTS = [".tsx", ".ts", ".jsx"];
const TEST_FILE = /\.test\.[jt]sx?$/;

/**
 * Every file a depth-first walk of `dir` meets, in the order the file system lists it; symlinks are
 * not followed. `opendirSync` reads entries in that order on Deno and on Node, as `Deno.readDirSync`
 * (what Fresh's walk reads) does; `readdirSync` would not, as Deno's sorts its result.
 */
function* walkFiles(dir: string): Generator<string> {
	const handle = fs.opendirSync(dir);
	const entries: fs.Dirent[] = [];
	try {
		for (let entry = handle.readSync(); entry !== null; entry = handle.readSync()) {
			entries.push(entry);
		}
	} finally {
		handle.closeSync();
	}
	for (const entry of entries) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) yield* walkFiles(full);
		else if (ISLAND_EXTS.some((ext) => entry.name.endsWith(ext))) yield full;
	}
}

/**
 * Every island module under `roots`, as absolute native paths, in walk order: a file under an
 * `islands/` directory that is not a test. Developer-tools islands are included; filter them with
 * {@link isDevToolsIsland} for a production build.
 */
export function discoverIslands(roots: readonly string[]): string[] {
	const islands: string[] = [];
	for (const root of roots) {
		try {
			for (const file of walkFiles(root)) {
				if ((file.includes("/islands/") || file.includes("\\islands\\")) && !TEST_FILE.test(file)) {
					islands.push(file);
				}
			}
		} catch (error) {
			console.warn(`⚠️ Could not walk "${root}" for islands:`, error);
		}
	}
	return islands;
}

/**
 * True for a developer-tools island. A production build drops these, so the dev-only tools (the
 * SpeedDial, the inspector windows, the dev-context switcher) never reach the shipped client.
 */
export function isDevToolsIsland(file: string): boolean {
	return /[/\\]devtools[/\\]/.test(file);
}

/** A path with forward slashes, as Vite's module ids are on every platform. */
function posix(file: string): string {
	return file.replaceAll("\\", "/");
}

// #endregion

// #region Names

/** JavaScript's reserved words and the globals a generated binding must not shadow. */
const RESERVED = new Set(
	("break case catch class const continue debugger default delete do else export extends false finally for " +
		"function if import in instanceof new null return super switch this throw true try typeof var void while " +
		"with yield let static implements interface package private protected public await enum arguments eval " +
		"undefined NaN Infinity Object Function Array String Number Boolean Symbol Error Math Date RegExp JSON " +
		"Promise Map Set WeakMap WeakSet Proxy Reflect globalThis").split(" "),
);

/** Hands out unique identifiers: a second `Foo` becomes `Foo_1`, a third `Foo_2`. */
class UniqueNamer {
	#seen = new Map<string, number>();

	unique(raw: string): string {
		let name = raw.replaceAll(/([^A-Za-z0-9_$]+)/g, "_");
		if (/^\d/.test(name) || RESERVED.has(name)) name = `_${name}`;
		const count = this.#seen.get(name);
		if (count === undefined) {
			this.#seen.set(name, 1);
			return name;
		}
		this.#seen.set(name, count + 1);
		return `${name}_${count}`;
	}
}

/** A module's name from its file: `1.hello-world.tsx` → `_hello_world`. */
function fileExportName(file: string): string {
	const base = path.basename(file, path.extname(file));
	return base.replaceAll(/^[^a-z_$]|[^a-z0-9_$]/gi, "_").replaceAll(/_{2,}/g, "_");
}

/** Whether an export is one the server marks: the default, or a capitalised name. */
function isComponentName(exportName: string): boolean {
	return exportName === "default" || /^[A-Z]/.test(exportName);
}

/** A specifier's exported or local name (a string-literal name included). */
function specName(node: unknown): string {
	const n = node as { name?: string; value?: string };
	return n.name ?? n.value ?? "";
}

/** One export a module marks, and where it comes from when it is a re-export. */
interface ExportCandidate {
	exportName: string;
	via: { source: string; imported: string } | null;
}

/** The exports of an island module the server marks, in source order. */
function componentExports(ast: { body: AstNode[] }): ExportCandidate[] {
	const imports = new Map<string, { source: string; imported: string }>();
	for (const node of ast.body) {
		if (node.type !== "ImportDeclaration") continue;
		const source = (node.source as { value: string }).value;
		for (const spec of node.specifiers as AstNode[]) {
			const local = specName(spec.local);
			if (spec.type === "ImportDefaultSpecifier") {
				imports.set(local, { source, imported: "default" });
			} else if (spec.type === "ImportSpecifier") {
				imports.set(local, { source, imported: specName(spec.imported) });
			}
		}
	}

	const out: ExportCandidate[] = [];
	for (const node of ast.body) {
		if (node.type === "ExportNamedDeclaration" && node.declaration) {
			const decl = node.declaration as AstNode;
			if (decl.type === "FunctionDeclaration") {
				const id = specName(decl.id);
				if (isComponentName(id)) out.push({ exportName: id, via: null });
			} else if (decl.type === "VariableDeclaration") {
				for (const d of decl.declarations as AstNode[]) {
					const id = d.id as AstNode;
					if (id.type === "Identifier" && d.init && isComponentName(specName(id))) {
						out.push({ exportName: specName(id), via: null });
					}
				}
			}
		} else if (node.type === "ExportNamedDeclaration") {
			const source = (node.source as { value: string } | null)?.value ?? null;
			for (const spec of node.specifiers as AstNode[]) {
				const exportName = specName(spec.exported);
				if (!isComponentName(exportName)) continue;
				const local = specName(spec.local);
				out.push({
					exportName,
					via: source !== null ? { source, imported: local } : imports.get(local) ?? null,
				});
			}
		} else if (node.type === "ExportDefaultDeclaration") {
			const decl = node.declaration as AstNode;
			if (decl.type === "ClassDeclaration") continue;
			if (decl.type === "FunctionDeclaration" && decl.id && !/^[A-Z]/.test(specName(decl.id))) {
				continue;
			}
			const via = decl.type === "Identifier" ? imports.get(specName(decl)) ?? null : null;
			out.push({ exportName: "default", via });
		}
	}
	return out;
}

/** Parses a source file as the server build will see it: TypeScript and JSX stripped. */
async function parseSource(file: string): Promise<{ body: AstNode[] }> {
	const code = fs.readFileSync(file, "utf8");
	const js = await transformWithEsbuild(code, file, {
		jsx: "automatic",
		jsxImportSource: "preact",
	});
	return parseAst(js.code) as unknown as { body: AstNode[] };
}

/**
 * Names every island module and the exports it marks, Fresh's way: a module name per module, then
 * an island name per export, both made unique in discovery order.
 */
async function buildNameTable(
	islands: readonly string[],
	resolve: (source: string, importer: string) => Promise<string | null>,
): Promise<NameTable> {
	const moduleNamer = new UniqueNamer();
	const islandNamer = new UniqueNamer();
	const table: NameTable = { modules: new Map(), moduleNames: new Map(), definitions: new Map() };
	const islandSet = new Set(islands.map(posix));

	const parsed = await Promise.all(
		islands.map(async (file) => ({ file, ast: await parseSource(file) })),
	);
	for (const { file, ast } of parsed) {
		const id = posix(file);
		const moduleName = moduleNamer.unique(fileExportName(file));
		table.moduleNames.set(id, moduleName);
		const names = new Map<string, string>();
		for (const candidate of componentExports(ast)) {
			const name = islandNamer.unique(
				candidate.exportName === "default" ? moduleName : candidate.exportName,
			);
			names.set(candidate.exportName, name);
			if (candidate.via === null) continue;
			const definition = await resolve(candidate.via.source, file);
			if (definition === null || islandSet.has(definition)) continue;
			const marks = table.definitions.get(definition) ?? new Map();
			if (!marks.has(candidate.via.imported)) {
				marks.set(candidate.via.imported, { name, island: id });
			}
			table.definitions.set(definition, marks);
		}
		table.modules.set(id, names);
	}
	return table;
}

// #endregion

// #region Export rebinding

interface Edit {
	start: number;
	end: number;
	text: string;
}

/**
 * Rewrites one module so each export `nameOf` names is `markIsland(original, name)`. Returns null
 * when the module exports nothing to mark.
 */
function rebindExports(
	code: string,
	ast: { body: AstNode[] },
	nameOf: (exportName: string) => string | null,
	markerModule: string,
): string | null {
	const edits: Edit[] = [];
	const tail: string[] = [];
	let count = 0;
	const mark = (expr: string, name: string) => `__pjMark(${expr}, ${JSON.stringify(name)})`;

	for (const node of ast.body) {
		if (node.type === "ExportNamedDeclaration" && node.declaration) {
			const decl = node.declaration as AstNode;
			if (decl.type === "FunctionDeclaration") {
				const id = specName(decl.id);
				const name = nameOf(id);
				if (name === null) continue;
				edits.push({ start: node.start, end: decl.start, text: `const ${id} = __pjMark(` });
				edits.push({
					start: decl.end,
					end: decl.end,
					text: `, ${JSON.stringify(name)});\nexport { ${id} };`,
				});
			} else if (decl.type === "VariableDeclaration") {
				for (const d of decl.declarations as AstNode[]) {
					const id = d.id as AstNode;
					const init = d.init as AstNode | null;
					const name = id.type === "Identifier" && init !== null ? nameOf(specName(id)) : null;
					if (name === null || init === null) continue;
					edits.push({ start: init.start, end: init.start, text: "__pjMark(" });
					edits.push({ start: init.end, end: init.end, text: `, ${JSON.stringify(name)})` });
				}
			}
		} else if (node.type === "ExportNamedDeclaration") {
			const specs = node.specifiers as AstNode[];
			const marked = specs.filter((spec) => nameOf(specName(spec.exported)) !== null);
			if (marked.length === 0) continue;
			const source = (node.source as { value: string } | null)?.value ?? null;
			const from = source === null ? "" : ` from ${JSON.stringify(source)}`;
			const kept = specs.filter((spec) => !marked.includes(spec)).map((spec) => {
				const local = specName(spec.local);
				const exported = specName(spec.exported);
				return local === exported ? local : `${local} as ${exported}`;
			});
			edits.push({
				start: node.start,
				end: node.end,
				text: kept.length > 0 ? `export { ${kept.join(", ")} }${from};` : "",
			});
			for (const spec of marked) {
				const local = `__pj_${count++}`;
				const exported = specName(spec.exported);
				const name = nameOf(exported)!;
				if (source !== null) {
					tail.push(
						`import { ${specName(spec.local)} as ${local}_src } from ${JSON.stringify(source)};`,
					);
					tail.push(`const ${local} = ${mark(`${local}_src`, name)};`);
				} else {
					tail.push(`const ${local} = ${mark(specName(spec.local), name)};`);
				}
				tail.push(`export { ${local} as ${exported === "default" ? "default" : exported} };`);
			}
		} else if (node.type === "ExportDefaultDeclaration") {
			const decl = node.declaration as AstNode;
			const name = nameOf("default");
			if (decl.type === "ClassDeclaration" || name === null) continue;
			if (decl.type === "FunctionDeclaration" && decl.id) {
				const id = specName(decl.id);
				edits.push({ start: node.start, end: decl.start, text: `const ${id} = __pjMark(` });
				edits.push({
					start: decl.end,
					end: decl.end,
					text: `, ${JSON.stringify(name)});\nexport default ${id};`,
				});
			} else {
				edits.push({ start: node.start, end: decl.start, text: "export default __pjMark(" });
				edits.push({ start: decl.end, end: node.end, text: `, ${JSON.stringify(name)});` });
			}
		}
	}
	if (edits.length === 0 && tail.length === 0) return null;
	edits.sort((a, b) => b.start - a.start || b.end - a.end);
	let out = code;
	for (const edit of edits) out = out.slice(0, edit.start) + edit.text + out.slice(edit.end);
	return `import { markIsland as __pjMark } from ${JSON.stringify(markerModule)};\n${out}\n${
		tail.join("\n")
	}\n`;
}

// #endregion

// #region Assets

/** The transitive stylesheets of one manifest chunk, dependencies first, each once. */
function cssClosure(manifest: Record<string, ManifestChunk>, key: string): string[] {
	const seen = new Set<string>();
	const visit = (k: string): string[] => {
		if (seen.has(k)) return [];
		seen.add(k);
		const chunk = manifest[k];
		if (chunk === undefined) return [];
		return [...(chunk.imports ?? []).flatMap(visit), ...(chunk.css ?? [])];
	};
	return [...new Set(visit(key))];
}

/** Every file under `dir`, as forward-slashed paths relative to it, `.vite/` skipped. */
function listFiles(dir: string, base = dir): string[] {
	if (!fs.existsSync(dir)) return [];
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		const rel = posix(path.relative(base, full));
		if (rel === ".vite" || rel.startsWith(".vite/")) return [];
		return entry.isDirectory() ? listFiles(full, base) : [rel];
	});
}

/** The client build, as the renderer and static serving read it. */
function buildAssets(config: ResolvedConfig, table: NameTable, outDir: string) {
	const clientDir = path.join(outDir, "client");
	const manifest = JSON.parse(
		fs.readFileSync(path.join(clientDir, ".vite", "manifest.json"), "utf8"),
	) as Record<string, ManifestChunk>;

	let boot = "";
	let entryAssets: string[] = [];
	const bySource = new Map<string, string>();
	const immutable = new Set<string>();
	for (const [key, chunk] of Object.entries(manifest)) {
		immutable.add(chunk.file);
		for (const css of chunk.css ?? []) immutable.add(css);
		if (chunk.src !== undefined) bySource.set(posix(path.resolve(config.root, chunk.src)), key);
		if (chunk.name === "client-entry" && chunk.isEntry) {
			boot = `/${chunk.file}`;
			entryAssets = cssClosure(manifest, key).map((css) => `/${css}`);
		}
	}

	const islands: Record<string, { file: string; exportName: string; css: string[] }> = {};
	for (const [file, names] of table.modules) {
		const key = bySource.get(file);
		if (key === undefined) continue;
		const css = cssClosure(manifest, key).map((c) => `/${c}`);
		for (const [exportName, name] of names) {
			islands[name] = { file: `/${manifest[key].file}`, exportName, css };
		}
	}

	const staticFiles: [string, StaticFileEntry][] = listFiles(clientDir).map((rel) => {
		const bytes = fs.readFileSync(path.join(clientDir, rel));
		const entry: StaticFileEntry = {
			name: `/${rel}`,
			hash: createHash("sha256").update(bytes).digest("hex"),
			filePath: `client/${rel}`,
			contentType: contentTypeOf(rel),
		};
		if (immutable.has(rel)) entry.immutable = true;
		return [entry.name, entry];
	});
	return { boot, entryAssets, islands, staticFiles };
}

/** The dev server's view: modules served from source, stylesheets injected by Vite, no table. */
function devAssets(table: NameTable) {
	const islands: Record<string, { file: string; exportName: string; css: string[] }> = {};
	for (const [file, names] of table.modules) {
		for (const [exportName, name] of names) {
			islands[name] = { file: `/@fs/${file}`, exportName, css: [] };
		}
	}
	return { boot: `/@id/__x00__${CLIENT_ENTRY}`, entryAssets: [], islands, staticFiles: [] };
}

// #endregion

// #region Dev server

/** A Node request as a web `Request`. */
function toRequest(req: IncomingMessage): Request {
	const headers = new Headers();
	for (let i = 0; i < req.rawHeaders.length; i += 2) {
		if (!req.rawHeaders[i].startsWith(":")) {
			headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
		}
	}
	const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
	const method = req.method ?? "GET";
	const body = method === "GET" || method === "HEAD"
		? undefined
		: Readable.toWeb(req) as unknown as ReadableStream;
	return new Request(url, { method, headers, body, duplex: "half" } as RequestInit);
}

/** Writes a web `Response` to a Node response, streaming its body. */
async function writeResponse(
	req: IncomingMessage,
	res: ServerResponse,
	response: Response,
): Promise<void> {
	res.statusCode = response.status;
	if (response.statusText) res.statusMessage = response.statusText;
	for (const [name, value] of response.headers) {
		if (name !== "set-cookie") res.setHeader(name, value);
	}
	const cookies = response.headers.getSetCookie();
	if (cookies.length > 0) res.setHeader("set-cookie", cookies);
	if (response.body === null) {
		res.end();
		return;
	}
	res.flushHeaders();
	const reader = response.body.getReader();
	req.once("close", () => reader.cancel().catch(() => {}));
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			res.write(value);
		}
	} finally {
		res.end();
	}
}

/** Answers every request Vite does not serve with the server entry, loaded through Vite's SSR loader. */
function serveThroughEntry(server: ViteDevServer, serverEntry: string): void {
	server.middlewares.use(async (req, res, next) => {
		try {
			const mod = await server.ssrLoadModule(serverEntry) as {
				default: { fetch(request: Request): Promise<Response> };
			};
			await writeResponse(req, res, await mod.default.fetch(toRequest(req)));
		} catch (error) {
			if (error instanceof Error) server.ssrFixStacktrace(error);
			next(error);
		}
	});
}

// #endregion

// #region Plugins

const CLIENT_ENTRY = "pj:client-entry";
const MARKER_MODULE = posix(fileURLToPath(new URL("./island.ts", import.meta.url)));
const BOOT_MODULE = posix(fileURLToPath(new URL("./boot.ts", import.meta.url)));
const ASSETS_MODULE = posix(fileURLToPath(new URL("./assets.ts", import.meta.url)));
const FACADE_MODULE = posix(fileURLToPath(new URL("./facade.ts", import.meta.url)));
const RUNTIME_MODULE = posix(fileURLToPath(new URL("./runtime.ts", import.meta.url)));

/**
 * Collapses Windows path separators in resolved module ids, so one source file is never built as
 * two modules.
 *
 * Vite's own convention is forward slashes in module ids on every platform, but two resolvers
 * disagree: an import-map alias (`@web/features/shell/islands/ScrollIdle.island.tsx`) resolves to a
 * native `C:\…\ScrollIdle.island.tsx`, while a `file://` island specifier resolves to
 * `C:/…/ScrollIdle.island.tsx`. Rollup keys modules by id string, so the same file would be
 * instantiated twice. For islands that is fatal and silent: a renderer that recognises an island by
 * its component function finds the other copy on every page, renders it as a plain server
 * component, and ships no boot script. The fault is Windows-only; on POSIX the two forms are already
 * the same. Unresolved ids, externals and virtual modules (`\0…`, which may hold a backslash) pass
 * through as they are.
 */
export function normalizeModuleIds(): Plugin {
	return {
		name: "projective:normalize-module-ids",
		enforce: "pre",
		async resolveId(source, importer, options) {
			const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
			if (
				resolved === null || resolved.external || resolved.id.startsWith("\0") ||
				!resolved.id.includes("\\")
			) {
				return resolved;
			}
			return { ...resolved, id: posix(resolved.id) };
		},
	};
}

/**
 * Where the build id outlives a config resolution: `globalThis`, under keys of the symbol registry.
 * Vite resolves the config once per environment (the client's, then the server's), and each
 * resolution may load this module anew, so module state would not carry it.
 */
const BUILD_ID_KEY = Symbol.for("projective.render.buildId");
const DEFINED_BUILD_ID_KEY = Symbol.for("projective.render.definedBuildId");
const held = globalThis as unknown as Record<symbol, string | undefined>;

/**
 * The build's id: 40 hex characters, as Fresh's are. Each resolution runs {@link projectiveIslands}
 * anew, so the first one keeps its id on `globalThis` and every later one reads it back: both
 * bundles carry the same id, which the partial answer's state script and the static file server
 * compare.
 */
function buildIdOfProcess(): string {
	return held[BUILD_ID_KEY] ??= randomBytes(20).toString("hex");
}

/** The global the bundles read the build id from. */
const BUILD_ID_DEFINE = "__PJ_BUILD_ID__";

/**
 * Fails a config resolution whose build id differs from an earlier one in this process. The client
 * and server bundles would then disagree, and every partial answer would read as another build's
 * (Decision #761 (C)(7)), so a build that would ship that never finishes.
 */
function assertOneBuildId(resolved: ResolvedConfig): void {
	const id = resolved.define?.[BUILD_ID_DEFINE];
	if (typeof id !== "string") return;
	const first = held[DEFINED_BUILD_ID_KEY] ??= id;
	if (first !== id) {
		throw new Error(`projectiveIslands: two build ids in one process, ${first} and ${id}`);
	}
}

/** The page and island layer's build: `projective:islands` and the module-id normaliser. */
export function projectiveIslands(options: IslandsPluginOptions): Plugin[] {
	const islands = discoverIslands(options.roots).filter((f) =>
		!options.production || !isDevToolsIsland(f)
	);
	const islandSet = new Set(islands.map(posix));
	const buildId = buildIdOfProcess();
	let config: ResolvedConfig;
	let table: Promise<NameTable> | null = null;

	const nameTable = (resolve: (source: string, importer: string) => Promise<string | null>) =>
		table ??= buildNameTable(islands, resolve);

	const plugin: Plugin = {
		name: "projective:islands",
		enforce: "post",
		sharedDuringBuild: true,

		config() {
			const input: Record<string, string> = { "client-entry": `\0${CLIENT_ENTRY}` };
			const moduleNamer = new UniqueNamer();
			for (const file of islands) {
				input[`island__${moduleNamer.unique(fileExportName(file))}`] = file;
			}
			return {
				appType: "custom",
				publicDir: "static",
				resolve: {
					alias: [
						{ find: /^fresh$/, replacement: FACADE_MODULE },
						{ find: /^fresh\/runtime$/, replacement: RUNTIME_MODULE },
					],
				},
				esbuild: { jsx: "automatic", jsxImportSource: "preact" },
				define: { [BUILD_ID_DEFINE]: JSON.stringify(buildId) },
				builder: {
					async buildApp(builder) {
						await builder.build(builder.environments.client);
						await builder.build(builder.environments.ssr);
						fs.writeFileSync(
							path.join(options.outDir, "server.js"),
							'export { default } from "./server/server-entry.js";\n',
						);
					},
				},
				environments: {
					client: {
						build: {
							outDir: path.join(options.outDir, "client"),
							emptyOutDir: true,
							manifest: true,
							rollupOptions: { input, preserveEntrySignatures: "strict" },
						},
					},
					ssr: {
						build: {
							outDir: path.join(options.outDir, "server"),
							emptyOutDir: true,
							copyPublicDir: false,
							rollupOptions: {
								input: { "server-entry": options.serverEntry },
								output: { entryFileNames: "[name].js" },
							},
						},
					},
				},
			};
		},

		configResolved(resolved) {
			config = resolved;
			assertOneBuildId(resolved);
		},

		configureServer(server) {
			return () => serveThroughEntry(server, options.serverEntry);
		},

		resolveId(id) {
			if (id === CLIENT_ENTRY || id === `\0${CLIENT_ENTRY}`) return `\0${CLIENT_ENTRY}`;
			return null;
		},

		async load(id) {
			if (id === `\0${CLIENT_ENTRY}`) {
				const vite = config.command === "serve" ? `import "/@vite/client";\n` : "";
				return `${vite}import ${
					JSON.stringify(posix(options.clientEntry))
				};\nexport { boot } from ${JSON.stringify(BOOT_MODULE)};\n`;
			}
			if (
				posix(id.split("?")[0]) === ASSETS_MODULE && this.environment?.config.consumer === "server"
			) {
				const names = await nameTable(async (source, importer) => {
					const resolved = await this.resolve(source, importer);
					return resolved === null || resolved.external ? null : posix(resolved.id.split("?")[0]);
				});
				const assets = config.command === "serve"
					? devAssets(names)
					: buildAssets(config, names, options.outDir);
				return `export default ${JSON.stringify(assets)};\n`;
			}
			return null;
		},

		async transform(code, id) {
			if (this.environment?.config.consumer !== "server" || id.startsWith("\0")) return null;
			const file = posix(id.split("?")[0]);
			if (!/\.[cm]?[jt]sx?$/.test(file) || file.includes("/node_modules/")) return null;
			const names = await nameTable(async (source, importer) => {
				const resolved = await this.resolve(source, importer);
				return resolved === null || resolved.external ? null : posix(resolved.id.split("?")[0]);
			});
			const own = islandSet.has(file) ? names.modules.get(file) : undefined;
			const definitions = own === undefined ? names.definitions.get(file) : undefined;
			if (own === undefined && definitions === undefined) return null;
			const nameOf = own !== undefined
				? (e: string) => own.get(e) ?? null
				: (e: string) => definitions!.get(e)?.name ?? null;
			const out = rebindExports(
				code,
				this.parse(code) as unknown as { body: AstNode[] },
				nameOf,
				MARKER_MODULE,
			);
			return out === null ? null : { code: out, map: null };
		},
	};

	return [normalizeModuleIds(), plugin];
}

// #endregion
