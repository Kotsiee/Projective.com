import { define } from "@web/utils/state.ts";
import { FeeStatementMonthSchema } from "@projective/types/finance";
import { readActor } from "@web/utils/api-session.ts";
import { pdfResponse } from "@features/payments/core/respond.ts";
import { fail } from "@server/services/ServiceResult.ts";
import { FeeTaxBackendService } from "@server/services/finance/FeeTaxBackendService.ts";

const TEAM = /^team:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * `GET /api/finance/fee-statements/[month]/pdf?w=personal|team:{id}` — one month's platform fee
 * statement (LEGAL LG8, Decision #649): each fee charged to the wallet's owner with the tax inside it,
 * Projective as the supplier (details pending, so not a VAT invoice).
 *
 * Thin: validate the month and the wallet, then delegate. {@link FeeTaxBackendService} reads it under the
 * caller's session (`finance.get_fee_statement`: the owner, a member who may see the team's finances, or
 * an operator); anyone else, an unknown month or wallet, and a month with nothing recorded while the
 * switch is off are a 404. A refusal is JSON `{ code, message }` ({@link pdfResponse}), never a file.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const notFound = () =>
			pdfResponse(fail(404, { message: "That fee statement wasn't found.", details: { code: "not_found" } }));
		const month = FeeStatementMonthSchema.safeParse(ctx.params.month);
		if (!month.success) return notFound();
		const actor = readActor(ctx);
		const w = ctx.url.searchParams.get("w") ?? "personal";
		const team = w.match(TEAM);
		const owner = w === "personal"
			? (actor.userId ? { type: "user" as const, id: actor.userId } : null)
			: team
			? { type: "team" as const, id: team[1].toLowerCase() }
			: null;
		if (!owner) return notFound();
		return pdfResponse(await FeeTaxBackendService.statementPdf(actor, owner, month.data));
	},
});
