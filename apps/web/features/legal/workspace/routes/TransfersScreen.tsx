import { HttpError, page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { IpTransferDeedBackendService } from "@server/services/legal/IpTransferDeedBackendService.ts";
import { TransferRecordsView } from "../../components/TransferRecordViews.tsx";
import LegalStyleAnchor from "../../islands/LegalStyleAnchor.island.tsx";

/**
 * `/legal/workspace/transfers` — every transfer record the viewer is party to (LEGAL LG4, Decision
 * #643), re-exported by `routes/(dashboard)/legal/workspace/transfers.tsx`. Thin controller over
 * {@link IpTransferDeedBackendService.listForViewer} (RLS decides who is a party; never a 13–17
 * account). Without the live database the page is a 503; any other failed read is said in place.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const result = await IpTransferDeedBackendService.listForViewer(readActor(ctx));
		if (result.status === 503) throw new HttpError(503);
		ctx.state.title = "Transfer records · Projective";
		return page({
			records: result.ok && result.data
				? result.data
				: { error: result.message ?? "Your transfer records couldn't be read just now." },
		});
	},
});

export default define.page<typeof handler>(function TransfersScreen({ data }) {
	return <TransferRecordsView records={data.records} styleAnchor={<LegalStyleAnchor />} />;
});
