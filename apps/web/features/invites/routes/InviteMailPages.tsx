import { define } from "@web/utils/state.ts";
import InviteMailPanel from "../islands/InviteMailPanel.island.tsx";
import { stopMailHandler, wrongRecipientHandler } from "./invite-mail-handler.ts";

/**
 * The pages behind an invitation email's two links (PJ-17, Decision #753), with no shell:
 * `/mail/stop` and `/mail/wrong-recipient`. Their handlers live in `invite-mail-handler.ts`, apart from
 * the pages, so they load under `deno test`.
 */
export { stopMailHandler, wrongRecipientHandler };

/** `/mail/stop?token=`. */
export const StopMailPage = define.page<typeof stopMailHandler>(function StopMailPage({ data }) {
	return <InviteMailPanel {...data} />;
});

/** `/mail/wrong-recipient?token=`. */
export const WrongRecipientPage = define.page<typeof wrongRecipientHandler>(
	function WrongRecipientPage({ data }) {
		return <InviteMailPanel {...data} />;
	},
);
