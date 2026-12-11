import type { JSX } from "preact";
import { type DataColumn, DataTable, displayLocale } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import { Icon } from "@projective/ui/icons";
import type { LedgerLine } from "../types/wallet-types.ts";
import { methodName } from "../core/wallet-home.ts";
import { settlementLabel } from "../core/wallet-model.ts";
import { SETTLEMENT_TONE } from "./LedgerRow.tsx";

/** A line's card, as the row's meta names it. */
function cardOf(line: LedgerLine): string | null {
	return line.instrument
		? methodName({ label: null, brand: line.instrument.brand, last4: line.instrument.last4 })
		: null;
}

/** A line's signed amount, so a sort by amount puts money out below money in. */
function signedMinor(line: LedgerLine): number {
	return line.direction === "credit" ? line.amount.minor : -line.amount.minor;
}

/**
 * The ledger's columns: the same facts a {@link LedgerRow} draws, one per column. Every figure is the
 * server's own `MoneyView`, signed and toned as the row signs it; the settlement state is the row's
 * lifecycle `Tag`, and a cleared line has none. On a narrow sheet the card, then the status, then the
 * date step aside (`priority`), so a phone keeps what each line was and what it moved.
 */
const COLUMNS: readonly DataColumn<LedgerLine>[] = [
	{
		id: "at",
		header: "Date",
		type: "date",
		format: "datetime",
		value: (l) => l.at,
		width: 132,
		priority: 3,
	},
	{
		id: "title",
		header: "Description",
		type: "text",
		value: (l) => l.title,
		secondary: (l) =>
			l.counterparty
				? `${l.counterparty}${l.counterpartyHandle ? ` @${l.counterpartyHandle}` : ""}`
				: null,
		fill: true,
		minWidth: 140,
	},
	{ id: "card", header: "Paid with", type: "text", value: cardOf, width: 132, priority: 1 },
	{
		id: "status",
		header: "Status",
		type: "status",
		value: (l) =>
			l.settlement === "cleared" ? null : {
				label: settlementLabel(l.settlement),
				tone: SETTLEMENT_TONE[l.settlement],
				icon: <Icon name={l.settlement === "disputed" ? "warning" : "clock"} size="2xs" />,
			},
		width: 120,
		priority: 2,
	},
	{
		id: "amount",
		header: "Amount",
		type: "custom",
		align: "end",
		width: 176,
		sortValue: signedMinor,
		render: (l) => (
			<MoneyView
				value={l.amount}
				size="micro"
				sign={l.direction === "credit" ? "+" : "−"}
				tone={l.direction === "credit" ? "credit" : "default"}
				hideOrigin
			/>
		),
	},
];

/** Props for {@link LedgerTable}. */
export interface LedgerTableProps {
	lines: readonly LedgerLine[];
	/** Names the table for assistive tech ("The newest 25 transactions"). */
	label: string;
}

/**
 * The ledger as the shared `DataTable` (Decision #224), for the ledger's Expand: every line on hand,
 * sortable by any column, dates in the viewer's locale (the currency store's) and the browser's zone.
 * It renders every row (no window), as a dialog's body scrolls them.
 */
export function LedgerTable(props: LedgerTableProps): JSX.Element {
	return (
		<DataTable
			rows={props.lines}
			rowKey={(l) => l.id}
			rowLabel={(l) => l.title}
			columns={COLUMNS}
			locale={displayLocale.value}
			virtualize={false}
			columnChooser={false}
			reorderable={false}
			empty={<p class="wlt-empty">No transactions yet.</p>}
			aria-label={props.label}
		/>
	);
}
