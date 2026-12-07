import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { fieldErrors, invalidBody } from "@web/utils/service-response.ts";
import { toProfileResponse } from "@features/profile/core/respond.ts";
import { DirectoryKind, DirectoryLookupQuerySchema } from "@projective/types/profile";
import { lookupDirectory } from "@server/services/profile/directory.ts";

/**
 * `GET /api/lookup/:kind?q=&issuer=&limit=` — thin route: the suggestions one field of the Add
 * education ⁄ Add a role ⁄ Add a certification dialogs offers as the owner types (Decision #694).
 * `kind` is one of `DIRECTORY_KINDS`; `issuer` narrows `certifications` to one issuer's catalogue.
 * Signed-in only, read as the caller. Answers the profile envelope `{ ok, data: { kind, options } }`.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const kind = DirectoryKind.safeParse(ctx.params.kind);
		if (!kind.success) return invalidBody("kind", "Unknown directory.");
		const q = ctx.url.searchParams;
		const parsed = DirectoryLookupQuerySchema.safeParse({
			q: q.get("q") ?? "",
			issuer: q.get("issuer") || undefined,
			limit: q.get("limit") || undefined,
		});
		if (!parsed.success) {
			const errors = fieldErrors(parsed.error.issues);
			const [field, message] = Object.entries(errors)[0] ?? ["form", "Check the request."];
			return invalidBody(field, message);
		}
		const response = toProfileResponse(
			await lookupDirectory(kind.data, parsed.data, readActor(ctx)),
		);
		// An answer is per person (it is read as them) and short-lived: the directories change only with
		// a migration. A refusal is never kept, or the retry after a renewed session would read it back.
		response.headers.set("Cache-Control", response.ok ? "private, max-age=300" : "no-store");
		return response;
	},
});
