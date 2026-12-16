/**
 * Which server `page:parity` and `hydration:walk` ask, and who they ask it as.
 *
 * Both walk this machine's servers by default. `--url` also takes a hosted origin, so the page layer
 * can be proved on a real host (documentation/architecture/deployment-runbook.md §3). A hosted origin
 * differs from a local one in two ways, and both scripts read them here:
 * - It is asked over HTTPS under its own name. Plain HTTP is for this machine only, because a
 *   session cookie may travel with the request.
 * - It has no seed persona and no test captcha (`deploy:check` refuses Cloudflare's test keys), so
 *   nothing can sign in by itself. A person signs in there in a browser and saves the session as a
 *   Playwright storage state, and `--session <file>` reads it. The file is a credential: keep it
 *   outside the repository and delete it after the walk.
 */
import { readFile } from "node:fs/promises";

// #region Target
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether `url` is a server on this machine. */
export function isLocal(url: URL): boolean {
	return LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith(".localhost");
}

/** The origin a flag names, or a thrown message for exit 2. */
export function walkTarget(flag: string, value: string): URL {
	if (!URL.canParse(value)) throw new Error(`${flag} must be a URL`);
	const url = new URL(value);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal(url))) {
		throw new Error(`${flag} must be an https origin, or a local http server`);
	}
	if (url.username || url.password) throw new Error(`${flag} must not carry a user or password`);
	if (url.pathname !== "/" || url.search || url.hash) {
		throw new Error(`${flag} must be an origin, with no path`);
	}
	return url;
}
// #endregion

// #region Session
/** One cookie of a Playwright storage state, the fields both scripts need. */
export interface SessionCookie {
	name: string;
	value: string;
	domain: string;
	path: string;
	expires: number;
	httpOnly: boolean;
	secure: boolean;
	sameSite: "Strict" | "Lax" | "None";
}

/** The cookies in a storage state's text that `url` would be sent, or a thrown message for exit 2. */
export function cookiesFor(text: string, url: URL): SessionCookie[] {
	let state: { cookies?: unknown };
	try {
		state = JSON.parse(text);
	} catch {
		throw new Error("--session is not a Playwright storage state (JSON)");
	}
	if (!Array.isArray(state?.cookies)) {
		throw new Error("--session is not a Playwright storage state: it has no cookies");
	}
	const cookies = (state.cookies as SessionCookie[]).filter(({ domain }) => {
		const host = String(domain).replace(/^\./, "");
		return url.hostname === host ||
			(String(domain).startsWith(".") && url.hostname.endsWith(`.${host}`));
	});
	if (cookies.length === 0) throw new Error(`--session holds no cookie for ${url.hostname}`);
	return cookies;
}

/** {@link cookiesFor} of the file at `path`. */
export async function readSession(path: string, url: URL): Promise<SessionCookie[]> {
	const text = await readFile(path, "utf8").catch(() => {
		throw new Error("--session names a file that cannot be read");
	});
	return cookiesFor(text, url);
}
// #endregion
