/**
 * The Node test lane's setup (Decision #756, RT8): gives each test file the globals and module
 * resolution `deno test` gives it, so the same file means the same thing on both runtimes. Vitest
 * runs it before every test file (`vitest.config.ts` `setupFiles`); Deno never loads it.
 *
 * - `fetch` reads `file:` URLs from disk, as Deno's does: the media codecs fetch their WASM that way.
 *   It is the decoder's own fetch (`installFileFetch`).
 * - `globalThis` is an EventTarget, as Deno's global scope and a browser window are.
 * - `localStorage` and `sessionStorage` are in-memory Web Storage, fresh for each test file. Node 22
 *   has neither, and Node 26 has `localStorage` only with `--localstorage-file`.
 * - `import.meta.resolve` resolves the workspace aliases (`@ui/…`, `@web/…`, `@projective/…`), as
 *   Deno's does from `deno.json`. Vite resolves them in imports; this hook covers the helpers that
 *   ask for an alias's file. Vite's runner hands each `import.meta.resolve` call to Node wrapped in
 *   its versioned `vite-module-runner:import-meta-resolve/v1/` namespace, so the hook reads that too.
 *
 * Every global is installed only where Node lacks it, and nothing here reaches runtime code.
 */

// #region [Imports]
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { installFileFetch } from "./packages/backend/services/media/decoder-host.ts";
import {
	readWorkspaceAliases,
	toViteAliases,
	type ViteAliasEntry,
} from "./packages/backend/core/workspace-alias.ts";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
// #endregion

// #region [Globals]
/** `addEventListener`, `removeEventListener` and `dispatchEvent` on the global scope. */
function installGlobalEventTarget(): void {
	if (typeof (globalThis as { addEventListener?: unknown }).addEventListener === "function") return;
	const target = new EventTarget();
	Object.assign(globalThis, {
		addEventListener: target.addEventListener.bind(target),
		removeEventListener: target.removeEventListener.bind(target),
		dispatchEvent: target.dispatchEvent.bind(target),
	});
}

/** Web Storage held in memory: the `Storage` methods the app calls, and `length`. */
class MemoryStorage {
	#items = new Map<string, string>();
	get length(): number {
		return this.#items.size;
	}
	key(index: number): string | null {
		return [...this.#items.keys()][index] ?? null;
	}
	getItem(key: string): string | null {
		return this.#items.get(String(key)) ?? null;
	}
	setItem(key: string, value: string): void {
		this.#items.set(String(key), String(value));
	}
	removeItem(key: string): void {
		this.#items.delete(String(key));
	}
	clear(): void {
		this.#items.clear();
	}
}

/**
 * A fresh in-memory store under `name`. The property is replaced without being read: reading Node 26's
 * `localStorage` without `--localstorage-file` prints a warning.
 */
function installMemoryStorage(name: "localStorage" | "sessionStorage"): void {
	Object.defineProperty(globalThis, name, {
		value: new MemoryStorage(),
		configurable: true,
		enumerable: true,
		writable: true,
	});
}
// #endregion

// #region [Alias resolution]
const VITE_RESOLVE_NAMESPACE = "vite-module-runner:import-meta-resolve/v1/";

/** The file an alias names, or `null` when `specifier` is no alias. */
function aliasTarget(specifier: string, aliases: readonly ViteAliasEntry[]): string | null {
	for (const { find, replacement } of aliases) {
		if (find.test(specifier)) return pathToFileURL(specifier.replace(find, replacement)).href;
	}
	return null;
}

function installAliasResolution(aliases: readonly ViteAliasEntry[]): void {
	registerHooks({
		resolve(specifier, context, nextResolve) {
			const plain = specifier.startsWith(VITE_RESOLVE_NAMESPACE)
				? (JSON.parse(specifier.slice(VITE_RESOLVE_NAMESPACE.length)) as [string, string])[0]
				: specifier;
			const url = aliasTarget(plain, aliases);
			return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
		},
	});
}
// #endregion

// #region [Once per worker]
const INSTALLED = Symbol.for("projective.vitest-setup");
const scope = globalThis as typeof globalThis & { [INSTALLED]?: true };

if (!scope[INSTALLED]) {
	scope[INSTALLED] = true;
	installFileFetch();
	installGlobalEventTarget();
	installAliasResolution(toViteAliases(readWorkspaceAliases(ROOT), ROOT));
}
// #endregion

// #region [Per test file]
installMemoryStorage("localStorage");
installMemoryStorage("sessionStorage");
// #endregion
