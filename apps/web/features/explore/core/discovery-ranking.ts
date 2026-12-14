import { IS_DEV } from "@web/utils/dev.ts";
import { clientKey } from "@web/utils/client-key.ts";
import type { RemoteAddr } from "@web/utils/remote-addr.ts";
import {
	embeddingsStatus,
	isContextRankingLive,
	isEmbeddingsLive,
} from "@projective/backend/core/supabase.ts";
import {
	DISCOVERY_RANKING_HEADER,
	DISCOVERY_RANKING_REASON_HEADER,
	type DiscoveryRanking,
	type DiscoveryRankingReason,
	type EmbeddingsStatus,
} from "@projective/types/explore";
import type { FxRateTable } from "@projective/types/finance";

/**
 * discovery-ranking — the request-scoped embeddings switch for the discovery routes (Decision #179).
 * Server-only (route handlers and middleware); islands reach discovery through `/api/explore/*`.
 *
 * The request is handed to the gate only from a development build — the same `IS_DEV` guard as the
 * `pj.dev.landing` cookie — so only there can the Dev Context Switcher's `pj.dev.embeddings` cookie
 * reach it; a production build passes nothing and the environment alone decides.
 */

/** Whether discovery may rank with voyage-4 vectors for `req`. */
export function semanticRankingFor(req: Request): boolean {
	return isEmbeddingsLive(IS_DEV ? req : undefined);
}

/**
 * Whether a signed-in viewer's own context may re-rank their discovery orders for `req` (Decision
 * #585). The same `IS_DEV` guard: only a development build hands the request, and with it the
 * `pj.dev.context-ranking` cookie, to the gate.
 */
export function contextRankingFor(req: Request): boolean {
	return isContextRankingLive(IS_DEV ? req : undefined);
}

/** The effective switch with its inputs, for the development status endpoint. */
export function embeddingsStatusFor(req: Request): EmbeddingsStatus {
	return embeddingsStatus(IS_DEV ? req : undefined);
}

/**
 * The key a caller's query embeddings are counted under (COMMS SR2, CAS S30): the signed-in user,
 * else the client address `client-key.ts` resolves for the request.
 */
export function discoveryClientFor(
	remote: RemoteAddr,
	req: Request,
	userId: string | null | undefined,
): string {
	return userId ? `user:${userId}` : `ip:${clientKey(remote, req.headers)}`;
}

/**
 * The money context a discovery search reads its money facets in: the request's resolved display
 * currency and platform FX table (`ctx.state.currency`, set site-wide by the middleware). The
 * sidebar printed the `price` / `budget` figures in that currency, so the query projects every
 * listing into it before comparing. `undefined` when the request resolved none.
 */
export function discoveryMoneyFor(
	currency: { displayCurrency: string; table: FxRateTable } | undefined,
): { currency: string; table: FxRateTable } | undefined {
	return currency ? { currency: currency.displayCurrency, table: currency.table } : undefined;
}

/**
 * The development-only `x-discovery-ranking` header, and `x-discovery-ranking-reason` when a search
 * fell back for a reason, as `page()` / `Response` header pairs.
 */
export function rankingHeaders(
	ranking: DiscoveryRanking,
	reason?: DiscoveryRankingReason,
): Array<[string, string]> {
	if (!IS_DEV) return [];
	const headers: Array<[string, string]> = [[DISCOVERY_RANKING_HEADER, ranking]];
	if (reason) headers.push([DISCOVERY_RANKING_REASON_HEADER, reason]);
	return headers;
}
