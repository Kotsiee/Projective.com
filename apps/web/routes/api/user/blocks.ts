import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { BlockRequestSchema } from "@projective/types/org";
import { BlocksBackendService } from "@server/services/user/BlocksBackendService.ts";

/**
 * `/api/user/blocks` — the acting person's blocks (Decision #749, PJ-78).
 *
 *   GET    → the people they have blocked, newest first (Settings → Privacy).
 *   POST   `{ handle }` → block that person.
 *   DELETE `{ handle }` → unblock them.
 *
 * Thin by contract: resolve the actor from the SESSION (never the body), Zod-validate, delegate to the
 * fat {@link BlocksBackendService}, map the result. The blocker is always the caller, so there is no id
 * to forge: `org.block_person` and `org.unblock_person` act for `auth.uid()` only. A guest gets the
 * service's 401.
 */

function invalid(message: string): Response {
	return Response.json({ ok: false, message, errors: { handle: message } }, { status: 422 });
}

async function parse(req: Request) {
	const raw = await req.json().catch(() => null);
	return BlockRequestSchema.safeParse(raw);
}

export const handler = define.handlers({
	async GET(ctx) {
		const result = await BlocksBackendService.list(readActor(ctx));
		return Response.json(
			{ ok: result.ok, message: result.message, ...(result.data ?? {}) },
			{ status: result.status, headers: { "cache-control": "private, no-store" } },
		);
	},

	async POST(ctx) {
		const parsed = await parse(ctx.req);
		if (!parsed.success) {
			return invalid(parsed.error.issues[0]?.message ?? "Choose someone to block.");
		}
		const result = await BlocksBackendService.block(readActor(ctx), parsed.data);
		return Response.json(
			{ ok: result.ok, message: result.message, errors: result.errors, ...(result.data ?? {}) },
			{ status: result.status },
		);
	},

	async DELETE(ctx) {
		const parsed = await parse(ctx.req);
		if (!parsed.success) {
			return invalid(parsed.error.issues[0]?.message ?? "Choose someone to unblock.");
		}
		const result = await BlocksBackendService.unblock(readActor(ctx), parsed.data);
		return Response.json(
			{ ok: result.ok, message: result.message, errors: result.errors, ...(result.data ?? {}) },
			{ status: result.status },
		);
	},
});
