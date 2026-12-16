import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { asAuthenticatedContext } from "@projective/types/auth";
import { returnNotice } from "@web/features/settings/core/verification-model.ts";
import { attentionFactsFor } from "@web/features/settings/core/settings-ssr.ts";
import { attentionBySection, attentionItems } from "@web/features/settings/core/attention-model.ts";
import { SettingsBody, settingsStamp } from "@web/features/settings/components/SettingsBody.tsx";
import VerificationConsole from "@web/features/settings/islands/VerificationConsole.island.tsx";
import { PaymentBackendService } from "@server/services/finance/PaymentBackendService.ts";
import { DevVerificationBackendService } from "@server/services/finance/DevVerificationBackendService.ts";
import { TaxReportingService } from "@server/services/finance/TaxReportingService.ts";

/**
 * `/settings/verification` — Verification & payouts (root CLAUDE.md §8 Decision #126): the freelancer's
 * Level-2 identity check, the payout account withdrawals go to, the seller's tax documents (LEGAL LG6,
 * Decision #527), and the Level-3 KYB of every client business the person belongs to. The wallet's
 * verification gate links here.
 *
 * Thin controller: resolve the acting user from the SESSION, read the verification picture through the
 * fat service (`finance.my_verification_status`, statuses only) and the tax documents
 * (`finance.list_tax_documents`), and hand both to the island — with the reason when one could not be
 * read, so an outage is never shown as "not verified" or "no documents". The notice a return out of a
 * Stripe-hosted flow carries (`?identity=`, `?payouts=`, `?kyb=`) is resolved here so it paints in the
 * first byte. A landing back from the identity flow first PULLS the decision from Stripe (Decision
 * #691; the payout and KYB returns already re-read their account in `/api/finance/connect/return`), so
 * the page is current with no webhook. `sandbox` says whether the development mock completions are
 * offered (`DevVerificationBackendService.sandboxAvailable`). The guest bounce is the `(dashboard)`
 * middleware's job. The console renders in `SettingsBody`, the Settings swap frame (Decision #699),
 * with the lane's attention marks and this render's stamp as the island's key.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const actor = readActor(ctx);
		const returning = ctx.url.searchParams.has("identity");
		const [result, taxDocs, facts] = await Promise.all([
			PaymentBackendService.verificationStatus(actor, { sync: returning }),
			TaxReportingService.listTaxDocuments(actor),
			attentionFactsFor(ctx.state, actor),
		]);
		const initial = result.ok && result.data ? result.data : null;
		ctx.state.title = "Verification & payouts · Settings · Projective";
		return page({
			initial,
			error: result.ok ? null : result.message ?? "We couldn't read your verification just now.",
			notice: returnNotice(ctx.url.searchParams, initial),
			sandbox: DevVerificationBackendService.sandboxAvailable(),
			taxDocuments: taxDocs.ok && taxDocs.data ? taxDocs.data : null,
			taxError: taxDocs.ok ? null : taxDocs.message ?? "We couldn't read your tax documents just now.",
			context: asAuthenticatedContext(ctx.state.userContext),
			marks: attentionBySection(attentionItems(facts)),
			stamp: settingsStamp(),
		});
	},
});

export default define.page<typeof handler>(function VerificationSettingsPage({ data }) {
	return (
		<SettingsBody
			stamp={data.stamp}
			section="verification"
			marks={data.marks}
			context={data.context}
		>
			<VerificationConsole
				key={data.stamp}
				initial={data.initial}
				error={data.error}
				notice={data.notice}
				sandbox={data.sandbox}
				taxDocuments={data.taxDocuments}
				taxError={data.taxError}
			/>
		</SettingsBody>
	);
});
