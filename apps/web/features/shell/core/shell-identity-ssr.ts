import type { ShellIdentity } from "@projective/types/user";
import { readUserSession, type SessionContext } from "@web/utils/api-session.ts";
import { UserBackendService } from "@server/services/user/UserBackendService.ts";

/**
 * How long a layout waits for the shell identity on a memo miss before rendering without it.
 *
 * The header is chrome: it must never be the reason a page is slow. Inside the budget the first byte
 * carries the photo, the ring and the pip; past it the page renders now, the read finishes in the
 * background and fills the server memo (so the NEXT page has it), and the island paints from its
 * `sessionStorage` snapshot or its own revalidation. It runs beside the lane and band reads, so on a
 * page those already hold up, the budget costs nothing at all.
 */
export const SHELL_IDENTITY_BUDGET_MS = 300;

/**
 * The signed-in reader's {@link ShellIdentity} for the first byte, or `null` — for a guest, for a
 * session the middleware did not verify, for a read that failed, or for one slower than `budgetMs`.
 *
 * Thin by contract: it resolves the session the way every route does and delegates to the fat
 * `UserBackendService.shellIdentity`, vouching `verified` only from `ctx.state.isAuthenticated` (set
 * by the global middleware from a verified JWT).
 */
export async function resolveShellIdentity(
	ctx: SessionContext,
	budgetMs: number = SHELL_IDENTITY_BUDGET_MS,
): Promise<ShellIdentity | null> {
	if (ctx.state.isAuthenticated !== true) return null;
	const read = UserBackendService.shellIdentity({ ...readUserSession(ctx), verified: true })
		.then((res) => (res.ok ? res.data?.identity ?? null : null))
		.catch(() => null);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<null>((resolve) => {
		timer = setTimeout(() => resolve(null), budgetMs);
	});
	try {
		return await Promise.race([read, late]);
	} finally {
		clearTimeout(timer);
	}
}
