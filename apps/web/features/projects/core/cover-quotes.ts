import { signal } from "@preact/signals";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import type { QuotedPrice } from "./fee-cover-model.ts";

/**
 * cover-quotes — what the owner quoted before "Cover seller commission" raised the prices (Decision
 * #794). The raised prices are saved as ordinary stage prices, so without this a reload would read them
 * as the quote, and the switch would raise them a second time.
 *
 * Kept on this device, for the projects it was last used on. It is a memory and never a claim:
 * `commissionCoverOf` ignores any entry whose stage no longer carries the price written for it, so a
 * stale or tampered one can only fail to match.
 */

/** How many projects are remembered, newest first. */
const KEPT = 20;

interface ProjectQuotes {
	id: string;
	quotes: QuotedPrice[];
}

/** The quotes of the project open in the form. Empty until {@link recallQuotes} has read them. */
export const coverQuotes = signal<readonly QuotedPrice[]>([]);

function isQuote(value: unknown): value is QuotedPrice {
	const quote = value as QuotedPrice | null;
	return typeof quote?.id === "string" &&
		[quote.position, quote.baseCents, quote.coveredCents].every(Number.isSafeInteger);
}

function stored(): ProjectQuotes[] {
	try {
		const list: unknown = JSON.parse(readStored("local", LocalKeys.PROJECT_COVER_QUOTES) ?? "[]");
		if (!Array.isArray(list)) return [];
		return list.filter((entry): entry is ProjectQuotes =>
			typeof entry?.id === "string" && Array.isArray(entry.quotes) && entry.quotes.every(isQuote)
		);
	} catch {
		return [];
	}
}

/** Read this device's quotes for a project. Client-only: call it from an event, never in render. */
export function recallQuotes(projectId: string): void {
	coverQuotes.value = stored().find((entry) => entry.id === projectId)?.quotes ?? [];
}

/** Remember a project's quotes, or forget them when there are none. */
export function rememberQuotes(projectId: string, quotes: readonly QuotedPrice[]): void {
	coverQuotes.value = quotes;
	const others = stored().filter((entry) => entry.id !== projectId);
	const next = quotes.length === 0 ? others : [{ id: projectId, quotes: [...quotes] }, ...others];
	writeStored("local", LocalKeys.PROJECT_COVER_QUOTES, JSON.stringify(next.slice(0, KEPT)));
}
