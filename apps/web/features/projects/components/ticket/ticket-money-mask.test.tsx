import { assert, assertEquals, assertFalse } from "@std/assert";
import type { ComponentChildren } from "preact";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { SCREEN_SHARE_MASK, setScreenShareActive } from "@projective/ui/utils/screen-share";
import type { BoardCard } from "../../types/projects-types.ts";
import { newTicketCard } from "../../core/ticket-model.ts";
import { ticketMoney } from "../../core/ticket-view.ts";
import { TicketListView } from "../TicketListView.tsx";
import { TicketFinanceTab } from "./tabs/TicketFinanceTab.tsx";
import { TicketFooter } from "./TicketFooter.tsx";

/**
 * A ticket opens after the page has loaded, where the bridge's one text scrub no longer reaches, and it
 * prints its money as formatted text. So the ticket masks its own figures while screen sharing mode is
 * on: stage prices, the total, the fee, what the reader pays and every movement (§B.14 tier A).
 */

const CARD = {
	...newTicketCard(null, [], "USD"),
	budgetCents: 240_000,
	stages: [{ stageId: "a", name: "Site build", costCents: 240_000, order: 0 }],
	payments: [{
		id: "m1",
		kind: "hold",
		state: "held",
		label: "Escrow hold",
		amountCents: -246_400,
		party: null,
		dateLabel: "Dec 16",
	}],
} as unknown as BoardCard;

function render(active: boolean, node: ComponentChildren): string {
	setScreenShareActive(active);
	try {
		return renderToString(<div>{node}</div>);
	} finally {
		setScreenShareActive(false);
	}
}

for (const payer of [true, false]) {
	test(`TicketFinanceTab: figures are masked while sharing (${payer ? "client" : "seller"})`, () => {
		const tab = () => <TicketFinanceTab card={CARD} payer={payer} />;
		const shown = render(false, tab());
		assert(shown.includes("$2,400") && shown.includes("−$2,464"), "real figures while it is off");
		const html = render(true, tab());
		assertFalse(/\$\d/.test(html), "no figure is left while it is on");
		assert(html.includes(`−$${SCREEN_SHARE_MASK}`), "a movement keeps its sign");
	});
}

test("TicketFooter: the cost, its fee and what was spent are masked while sharing", () => {
	const foot = () => (
		<TicketFooter
			money={ticketMoney(CARD, true)}
			creating={false}
			metrics={[]}
			onOpenTab={() => {}}
			status={null}
			actions={null}
		/>
	);
	assert(/\$\d/.test(render(false, foot())), "real figures while it is off");
	const html = render(true, foot());
	assertFalse(/\$\d/.test(html), "no figure is left while it is on");
	assertEquals(html.split(SCREEN_SHARE_MASK).length - 1, 3);
});

test("TicketListView: the board's list masks each ticket's price while sharing", () => {
	const list = () => (
		<TicketListView
			cards={[CARD]}
			laneOf={() => "Site build"}
			onOpen={() => {}}
			payer
		/>
	);
	assert(render(false, list()).includes("$2,464"), "the real price while it is off");
	const html = render(true, list());
	assertFalse(/\$\d/.test(html), "no price is left while it is on");
	assert(html.includes(`$${SCREEN_SHARE_MASK}`), "the price keeps its symbol");
});
