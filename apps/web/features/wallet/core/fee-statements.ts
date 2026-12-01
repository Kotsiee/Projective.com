/**
 * fee-statements — the monthly platform fee statement links on Wallet's "Invoices & statements" page
 * (LEGAL_COMPLIANCE LG8, Decision #649). A fee is charged to the person or team paid, so a personal or
 * team wallet has them, never a business or enterprise vault. The page is handed the links only while
 * `platform_fee_tax_enabled` is on (`wallet-ssr.ts`). Pure; pinned by `fee-statements.test.ts`.
 *
 * @module
 */

/** One month's statement. */
export interface FeeStatementLink {
	/** `YYYY-MM`, in UTC. */
	month: string;
	/** `December 2026`. */
	label: string;
	/** The PDF, under the finance PDF doors. */
	href: string;
}

/** The PDF door's address for one month of one wallet (`personal` or `team:{id}`). */
export function feeStatementHref(month: string, wallet: string): string {
	return `/api/finance/fee-statements/${month}/pdf?${new URLSearchParams({ w: wallet })}`;
}

/** The addresses the wallet's document download accepts for a fee statement. */
export const FEE_STATEMENT_PATH =
	/^\/api\/finance\/fee-statements\/\d{4}-(0[1-9]|1[0-2])\/pdf\?w=(personal|team%3A[0-9a-f-]{36})$/i;

/** Whether a wallet param names a wallet that is charged platform fees. */
export function hasFeeStatements(wallet: string): boolean {
	return wallet === "personal" || /^team:[0-9a-f-]{36}$/i.test(wallet);
}

function monthOf(d: Date): string {
	return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The current month and the `count - 1` before it, newest first; `null` for a wallet with no fees. */
export function feeStatementLinks(wallet: string, now: Date, count = 3): FeeStatementLink[] | null {
	if (!hasFeeStatements(wallet)) return null;
	const links: FeeStatementLink[] = [];
	for (let i = 0; i < count; i++) {
		const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
		const month = monthOf(d);
		links.push({
			month,
			label: d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }),
			href: feeStatementHref(month, wallet),
		});
	}
	return links;
}
