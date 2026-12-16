import { HttpError, page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { IpTransferDeedBackendService } from "@server/services/legal/IpTransferDeedBackendService.ts";
import { LegalWorkspaceView } from "../../components/TransferRecordViews.tsx";
import LegalStyleAnchor from "../../islands/LegalStyleAnchor.island.tsx";

/** How many records the index shows before "All transfer records". */
const LATEST = 5;

/**
 * `/legal/workspace` — the IP workspace's index (LEGAL LG4, Decision #643; Decision #270 ruling (a)),
 * re-exported by `routes/(dashboard)/legal/workspace/index.tsx`. Thin controller: the `(dashboard)`
 * guard has admitted a signed-in adult (a 13–17 account is sent home first, and the records' policy
 * refuses one anyway); the newest records the viewer is party to come from
 * {@link IpTransferDeedBackendService.listForViewer}, read under RLS with the viewer's own session.
 * Without the live database the page is a 503; any other failed read is said in place of the list.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const result = await IpTransferDeedBackendService.listForViewer(readActor(ctx), {
			limit: LATEST + 1,
		});
		if (result.status === 503) throw new HttpError(503);
		ctx.state.title = "IP workspace · Projective";
		const latest = result.ok && result.data
			? result.data.slice(0, LATEST)
			: { error: result.message ?? "Your transfer records couldn't be read just now." };
		return page({ latest, more: !!(result.ok && result.data && result.data.length > LATEST) });
	},
});

export default define.page<typeof handler>(function WorkspaceScreen({ data }) {
	return (
		<LegalWorkspaceView latest={data.latest} more={data.more} styleAnchor={<LegalStyleAnchor />} />
	);
});
