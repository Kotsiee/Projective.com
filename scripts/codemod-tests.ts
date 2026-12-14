/**
 * RT3's one-off codemod (Decisions #756, #758): moves every test file off the Deno-only test API
 * onto `@projective/testing` and `node:` built-ins, by syntax tree, never by regex.
 *
 * - `Deno.test(` → `test(`, `Deno.TestContext` → `TestContext`, from `@projective/testing`.
 * - `Deno.env.get(k)` → `process.env[k]`, `Deno.env.set(k, v)` → `process.env[k] = v`,
 *   `Deno.env.delete(k)` → `delete process.env[k]`, from `node:process`.
 * - `Deno.readTextFile(Sync)(p)` → `readFile(Sync)(p, "utf8")`; `readFile(Sync)`, `stat(Sync)`,
 *   `mkdir`, `writeTextFile(Sync)` → their `node:fs` / `node:fs/promises` namesakes;
 *   `Deno.readDirSync(d)` → `readdirSync(d, { withFileTypes: true })` and
 *   `for await (… of Deno.readDir(d))` → `for (… of await readdir(d, { withFileTypes: true }))`;
 *   `Deno.makeTempDirSync({ prefix })` → `mkdtempSync(join(tmpdir(), prefix))`; `Deno.DirEntry` →
 *   `Dirent`. In a file where one of those ran, `.isFile` / `.isDirectory` / `.isSymlink` become
 *   Node's methods and `x instanceof Deno.errors.NotFound` becomes an `ENOENT` check.
 *
 * Every other `Deno.*` reference is listed for hand conversion. Idempotent: a converted file has
 * nothing left to match, so re-running it on the current tree picks up only new tests.
 *
 * Run: `deno run --no-config --no-lock -A scripts/codemod-tests.ts <repo root> [--dry]
 * [--skip <repo-relative path>]...`
 */
import ts from "npm:typescript@5.6.3";

// #region [Arguments]

const args = [...Deno.args];
const DRY = args.includes("--dry");
const skip = new Set<string>();
for (let i = 0; i < args.length; i++) if (args[i] === "--skip") skip.add(args[i + 1]);
const ROOT = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--skip") ?? ".";

// #endregion

// #region [Files]

const TEST_FILE = /(\.(test|spec)|\.testing|_test)\.tsx?$/;

async function git(...argv: string[]): Promise<string[]> {
	const out = await new Deno.Command("git", { args: ["-C", ROOT, ...argv], stdout: "piped" })
		.output();
	return new TextDecoder().decode(out.stdout).split("\n").map((l) => l.trim()).filter(Boolean);
}

const files = [
	...new Set([
		...(await git("ls-files")),
		...(await git("ls-files", "--others", "--exclude-standard")),
	]),
].filter((f) =>
	TEST_FILE.test(f) && !f.startsWith("packages/testing/") && !f.startsWith("documentation/") &&
	!f.includes("node_modules/")
).sort();

// #endregion

// #region [Tables]

/** `Deno.<callee>` whose call keeps its arguments: the Node name and the module it comes from. */
const RENAMES: Record<string, { name: string; from: string; append?: string }> = {
	readTextFileSync: { name: "readFileSync", from: "node:fs", append: `"utf8"` },
	readTextFile: { name: "readFile", from: "node:fs/promises", append: `"utf8"` },
	readFileSync: { name: "readFileSync", from: "node:fs" },
	readFile: { name: "readFile", from: "node:fs/promises" },
	readDirSync: { name: "readdirSync", from: "node:fs", append: "{ withFileTypes: true }" },
	statSync: { name: "statSync", from: "node:fs" },
	stat: { name: "stat", from: "node:fs/promises" },
	mkdir: { name: "mkdir", from: "node:fs/promises" },
	writeTextFile: { name: "writeFile", from: "node:fs/promises" },
	writeTextFileSync: { name: "writeFileSync", from: "node:fs" },
};

/** The renames whose results carry Deno's `isFile`-style booleans, which Node makes methods. */
const FS_SHAPED = new Set(["readDirSync", "readDir", "statSync", "stat"]);
const ENTRY_FLAGS: Record<string, string> = {
	isFile: "isFile",
	isDirectory: "isDirectory",
	isSymlink: "isSymbolicLink",
};

// #endregion

// #region [Transform]

interface Edit {
	start: number;
	end: number;
	text: string;
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const totals: Record<string, number> = {};
const count = (key: string) => (totals[key] = (totals[key] ?? 0) + 1);
const leftovers: string[] = [];
const conflicts: string[] = [];
const aliased: string[] = [];
let changed = 0;

/** The prefix an imported name takes where a local binding of that name would shadow it. */
const ALIAS_PREFIX: Record<string, string> = {
	"node:fs": "fs",
	"node:fs/promises": "fs",
	"node:os": "os",
	"node:path": "path",
	"node:process": "node",
};

/** A placeholder for an imported name, resolved once the file's shadowing is known. */
const MARK = "\u0001";

/**
 * Every name a declaration binds anywhere in the file, each with the node its scope spans:
 * the enclosing block for `let`, `const`, functions and classes, the function for `var` and
 * parameters. Import bindings are not declarations here.
 */
function scopesOf(src: ts.SourceFile): Map<string, ts.Node[]> {
	const out = new Map<string, ts.Node[]>();
	const add = (name: ts.BindingName, scope: ts.Node) => {
		if (ts.isIdentifier(name)) {
			if (!out.has(name.text)) out.set(name.text, []);
			out.get(name.text)!.push(scope);
			return;
		}
		for (const el of name.elements) if (!ts.isOmittedExpression(el)) add(el.name, scope);
	};
	const enclosing = (node: ts.Node, fnOnly: boolean): ts.Node => {
		let at: ts.Node | undefined = node.parent;
		while (
			at && !ts.isSourceFile(at) && !ts.isFunctionLike(at) &&
			(fnOnly || !(ts.isBlock(at) || ts.isModuleBlock(at) || ts.isCaseBlock(at) ||
				ts.isForStatement(at) || ts.isForOfStatement(at) || ts.isForInStatement(at) ||
				ts.isCatchClause(at)))
		) at = at.parent;
		return at ?? src;
	};
	const walk = (node: ts.Node): void => {
		if (ts.isVariableDeclaration(node)) {
			const list = node.parent;
			const isVar = ts.isVariableDeclarationList(list) &&
				!(list.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const));
			add(node.name, enclosing(node, isVar));
		} else if (ts.isParameter(node)) add(node.name, node.parent);
		else if ((ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) && node.name) {
			add(node.name, enclosing(node, false));
		} else if ((ts.isFunctionExpression(node) || ts.isClassExpression(node)) && node.name) {
			add(node.name, node);
		}
		ts.forEachChild(node, walk);
	};
	walk(src);
	return out;
}

/** `Deno.a.b` → ["a", "b"] when `node` is a property chain rooted at the `Deno` identifier. */
function denoPath(node: ts.Node): string[] | null {
	const parts: string[] = [];
	let at: ts.Node = node;
	while (ts.isPropertyAccessExpression(at)) {
		parts.unshift(at.name.text);
		at = at.expression;
	}
	return ts.isIdentifier(at) && at.text === "Deno" && parts.length ? parts : null;
}

/** An identifier-shaped literal key, read as `process.env.KEY`; otherwise `null`. */
function literalKey(arg: ts.Expression): string | null {
	return (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) &&
			IDENT.test(arg.text)
		? arg.text
		: null;
}

function transform(path: string, text: string): string | null {
	const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const src = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind);
	const edits: Edit[] = [];
	/** module → named specifiers to import ("type X" for a type). `node:process` is a default import. */
	const named = new Map<string, Set<string>>();
	const need = (from: string, specifier: string) => {
		if (!named.has(from)) named.set(from, new Set());
		named.get(from)!.add(specifier);
	};
	/** Imported names this file's edits reference, each with the positions it is used at. */
	const uses = new Map<string, number[]>();
	const ref = (name: string, at: number): string => {
		if (!uses.has(name)) uses.set(name, []);
		uses.get(name)!.push(at);
		return `${MARK}${name}${MARK}`;
	};
	let needsProcess = false;
	let fsShaped = false;
	const flagReads: ts.PropertyAccessExpression[] = [];
	const notFound: ts.BinaryExpression[] = [];
	const line = (pos: number) => src.getLineAndCharacterOfPosition(pos).line + 1;
	const leftover = (node: ts.Node, what: string) =>
		leftovers.push(`${path}:${line(node.getStart(src))}  ${what}`);

	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node)) {
			const key = denoPath(node.expression)?.join(".");
			const statement = ts.isExpressionStatement(node.parent);
			const [a, b] = node.arguments;
			// Edits touch only the text around the arguments, so a Deno call nested in an argument
			// is still visited and converted without overlapping this one.
			const start = node.getStart(src);
			if (key === "test") {
				edits.push({ start, end: node.expression.end, text: ref("test", start) });
				need("@projective/testing", "test");
				count("Deno.test");
				node.arguments.forEach(visit);
				return;
			}
			if ((key === "env.get" || key === "env.delete") && node.arguments.length === 1) {
				const lead = `${key === "env.delete" ? "delete " : ""}${ref("process", start)}`;
				const literal = literalKey(a);
				if (literal) edits.push({ start, end: node.end, text: `${lead}.env.${literal}` });
				else {
					edits.push({ start, end: a.getStart(src), text: `${lead}.env[` });
					edits.push({ start: a.end, end: node.end, text: "]" });
					visit(a);
				}
				needsProcess = true;
				count(`Deno.${key}`);
				return;
			}
			if (key === "env.set" && node.arguments.length === 2) {
				const [open, close] = statement ? ["", ""] : ["(", ")"];
				const env = `${open}${ref("process", start)}.env`;
				const literal = literalKey(a);
				if (literal) {
					edits.push({ start, end: b.getStart(src), text: `${env}.${literal} = ` });
				} else {
					edits.push({ start, end: a.getStart(src), text: `${env}[` });
					edits.push({ start: a.end, end: b.getStart(src), text: "] = " });
					visit(a);
				}
				edits.push({ start: b.end, end: node.end, text: close });
				visit(b);
				needsProcess = true;
				count("Deno.env.set");
				return;
			}
			if (
				key && Object.hasOwn(RENAMES, key) && (!RENAMES[key].append || node.arguments.length === 1)
			) {
				const rename = RENAMES[key];
				edits.push({ start, end: node.expression.end, text: ref(rename.name, start) });
				if (rename.append) edits.push({ start: a.end, end: a.end, text: `, ${rename.append}` });
				need(rename.from, rename.name);
				if (FS_SHAPED.has(key)) fsShaped = true;
				count(`Deno.${key}`);
				node.arguments.forEach(visit);
				return;
			}
			if (key === "readDir" && node.arguments.length === 1) {
				const loop = node.parent;
				if (ts.isForOfStatement(loop) && loop.expression === node && loop.awaitModifier) {
					const mod = loop.awaitModifier;
					edits.push({ start: mod.getStart(src), end: mod.end + 1, text: "" });
					edits.push({ start, end: node.expression.end, text: `await ${ref("readdir", start)}` });
					edits.push({ start: a.end, end: a.end, text: ", { withFileTypes: true }" });
					need("node:fs/promises", "readdir");
					fsShaped = true;
					count("Deno.readDir");
					visit(a);
					return;
				}
			}
			if (
				key === "makeTempDirSync" && node.arguments.length === 1 && ts.isObjectLiteralExpression(a)
			) {
				const props = a.properties;
				const prefix = props.length === 1 && ts.isPropertyAssignment(props[0]) &&
						ts.isIdentifier(props[0].name) && props[0].name.text === "prefix"
					? props[0].initializer
					: null;
				if (prefix) {
					edits.push({
						start,
						end: prefix.getStart(src),
						text: `${ref("mkdtempSync", start)}(${ref("join", start)}(${ref("tmpdir", start)}(), `,
					});
					edits.push({ start: prefix.end, end: node.end, text: "))" });
					need("node:fs", "mkdtempSync");
					need("node:os", "tmpdir");
					need("node:path", "join");
					count("Deno.makeTempDirSync");
					visit(prefix);
					return;
				}
			}
		}
		if (ts.isTypeReferenceNode(node) && ts.isQualifiedName(node.typeName)) {
			const q = node.typeName;
			if (ts.isIdentifier(q.left) && q.left.text === "Deno") {
				const swap = q.right.text === "TestContext"
					? { name: "TestContext", from: "@projective/testing" }
					: q.right.text === "DirEntry"
					? { name: "Dirent", from: "node:fs" }
					: null;
				if (swap) {
					edits.push({ start: q.getStart(src), end: q.end, text: swap.name });
					need(swap.from, `type ${swap.name}`);
					count(`Deno.${q.right.text}`);
				} else leftover(node, `type Deno.${q.right.text}`);
				return;
			}
		}
		if (
			ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InstanceOfKeyword &&
			denoPath(node.right)?.join(".") === "errors.NotFound"
		) {
			notFound.push(node);
			visit(node.left);
			return;
		}
		if (
			ts.isPropertyAccessExpression(node) && Object.hasOwn(ENTRY_FLAGS, node.name.text) &&
			!(ts.isCallExpression(node.parent) && node.parent.expression === node)
		) {
			flagReads.push(node);
		}
		if (ts.isPropertyAccessExpression(node) && !ts.isPropertyAccessExpression(node.parent)) {
			const p = denoPath(node);
			if (p) {
				leftover(node, `Deno.${p.join(".")}`);
				return;
			}
		}
		ts.forEachChild(node, visit);
	};
	visit(src);

	// Node's directory entries and stats answer isFile() and friends as methods, and its errors
	// carry a code, so the reads that pair with a converted call change with it.
	if (fsShaped) {
		for (const read of flagReads) {
			const method = ENTRY_FLAGS[read.name.text];
			edits.push({ start: read.name.getStart(src), end: read.name.end, text: `${method}()` });
			count(`.${read.name.text}`);
		}
	}
	for (const check of notFound) {
		if (!fsShaped && !named.has("node:fs") && !named.has("node:fs/promises")) {
			leftover(check, "Deno.errors.NotFound (no paired node:fs call)");
			continue;
		}
		const paren = check.parent;
		const negated =
			ts.isParenthesizedExpression(paren) && ts.isPrefixUnaryExpression(paren.parent) &&
				paren.parent.operator === ts.SyntaxKind.ExclamationToken
				? paren.parent
				: null;
		const whole = negated ?? check;
		const op = negated ? "!==" : "===";
		edits.push({ start: whole.getStart(src), end: check.left.getStart(src), text: "(" });
		edits.push({
			start: check.left.end,
			end: whole.end,
			text: ` as { code?: string }).code ${op} "ENOENT"`,
		});
		count("Deno.errors.NotFound");
	}
	if (!edits.length) return null;

	// #region [Imports]
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const imports = src.statements.filter(ts.isImportDeclaration);
	const namedImport = (module: string) =>
		imports.find((d) =>
			ts.isStringLiteral(d.moduleSpecifier) && d.moduleSpecifier.text === module &&
			!d.importClause?.isTypeOnly &&
			d.importClause?.namedBindings && ts.isNamedImports(d.importClause.namedBindings)
		);
	const hasBinding = (name: string): boolean =>
		imports.some((d) => {
			const c = d.importClause;
			if (!c) return false;
			if (c.name?.text === name) return true;
			const nb = c.namedBindings;
			return !!nb && ts.isNamedImports(nb) && nb.elements.some((e) => e.name.text === name);
		});
	// A name a local binding would shadow at any of its uses is imported under an alias instead,
	// so `const stat = await stat(p)` never reads its own uninitialised binding.
	const scopes = scopesOf(src);
	const shadowed = (name: string, at: number) =>
		(scopes.get(name) ?? []).some((s) => s.pos <= at && at < s.end);
	const local = new Map<string, string>();
	for (const [name, at] of uses) {
		if (!at.some((p) => shadowed(name, p))) {
			local.set(name, name);
			continue;
		}
		const module = name === "process"
			? "node:process"
			: [...named].find(([, specs]) => specs.has(name))?.[0] ?? "";
		const prefix = Object.hasOwn(ALIAS_PREFIX, module) ? ALIAS_PREFIX[module] : null;
		const alias = prefix && `${prefix}${name[0].toUpperCase()}${name.slice(1)}`;
		if (!alias || scopes.has(alias)) {
			conflicts.push(`${path}: a local "${name}" shadows the import its converted calls need`);
			local.set(name, name);
			continue;
		}
		local.set(name, alias);
		aliased.push(`${path}: ${name} as ${alias}`);
	}
	const binding = (bare: string) => local.get(bare) ?? bare;
	const specifier = (s: string) => {
		const bare = s.replace(/^type /, "");
		return binding(bare) === bare ? s : `${bare} as ${binding(bare)}`;
	};
	const lines: string[] = [];
	const order = ["@projective/testing", "node:fs", "node:fs/promises", "node:os", "node:path"];
	for (const module of [...named.keys()].sort((x, y) => order.indexOf(x) - order.indexOf(y))) {
		const missing = [...named.get(module)!]
			.filter((s) => !hasBinding(binding(s.replace(/^type /, ""))))
			.map(specifier);
		if (!missing.length) continue;
		const existing = namedImport(module);
		if (existing) {
			const nb = existing.importClause!.namedBindings as ts.NamedImports;
			const last = nb.elements[nb.elements.length - 1];
			edits.push({ start: last.end, end: last.end, text: `, ${missing.join(", ")}` });
		} else lines.push(`import { ${missing.join(", ")} } from "${module}";`);
	}
	if (needsProcess && !hasBinding(binding("process"))) {
		lines.splice(
			named.has("@projective/testing") ? 1 : 0,
			0,
			`import ${binding("process")} from "node:process";`,
		);
	}
	if (lines.length) {
		const block = lines.join(eol);
		if (imports.length) {
			const end = imports[imports.length - 1].end;
			edits.push({ start: end, end, text: eol + block });
		} else {
			const start = src.statements[0]?.getStart(src) ?? text.length;
			edits.push({ start, end: start, text: block + eol + eol });
		}
	}
	// #endregion

	edits.sort((x, y) => y.start - x.start || y.end - x.end);
	for (let i = 1; i < edits.length; i++) {
		if (edits[i].end > edits[i - 1].start && edits[i].start !== edits[i - 1].start) {
			conflicts.push(`${path}: overlapping edits at ${line(edits[i].start)}`);
			return null;
		}
	}
	let out = text;
	for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
	return out.replace(new RegExp(`${MARK}(\\w+)${MARK}`, "g"), (_, name: string) => binding(name));
}

// #endregion

// #region [Run]

for (const path of files) {
	if (skip.has(path)) continue;
	const abs = `${ROOT}/${path}`;
	let text: string;
	try {
		text = await Deno.readTextFile(abs);
	} catch {
		continue;
	}
	const out = transform(path, text);
	if (out === null || out === text) continue;
	changed++;
	if (!DRY) await Deno.writeTextFile(abs, out);
}

console.log(
	JSON.stringify({ scanned: files.length, skipped: [...skip], changed, totals }, null, 2),
);
if (conflicts.length) console.log(`\nCONFLICTS (${conflicts.length}):\n${conflicts.join("\n")}`);
if (aliased.length) console.log(`\nALIASED (${aliased.length}):\n${aliased.join("\n")}`);
console.log(`\nLEFT FOR HAND (${leftovers.length}):\n${leftovers.join("\n")}`);

// #endregion
