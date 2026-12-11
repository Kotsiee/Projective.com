/**
 * projects.deep-link — the ticket deep link's pure rules: its query-string key, a ticket's board
 * address, and the ONE set of routes that refuse it, with the auth and landing route sets the public
 * layout branches on. A dependency-free leaf: `board.ts` re-exports every name, and `linked.ts`,
 * which `board.ts` imports, reads {@link ticketHref} here without a cycle. `ticket-link.ts` (the
 * host island's pure half) re-exports the key and {@link ticketDeepLinkAllowed}.
 */

// #region Ticket deep link (`?tkv=`, Decision #95)
/**
 * The ticket deep link's query-string key: `?tkv=tkt-…` opens a ticket's modal over the page it is
 * on. Short on purpose: it is typed by hand and pasted into chat. The ONE statement of it (Decision
 * #338, ruling P5 (e)); `ticket-link.ts` re-exports it for the host island.
 */
export const TICKET_PARAM = "tkv";

/**
 * A ticket's address on its engagement's board, `/projects/<project>/board?tkv=<ticket>`, or the
 * board itself when `ticketSlug` is `null`. Both slugs are encoded. The address a server-built
 * link (a notice, a calendar entry, a provenance line) gives out, so every one opens the modal the
 * same way.
 */
export function ticketHref(projectSlug: string, ticketSlug: string | null): string {
	const board = `/projects/${encodeURIComponent(projectSlug)}/board`;
	return ticketSlug === null ? board : `${board}?${TICKET_PARAM}=${encodeURIComponent(ticketSlug)}`;
}

/**
 * The auth flow's full-window pages in the `(public)` group: they own a split-screen shell, so the
 * public layout mounts neither shell for them, and a ticket modal has nothing behind it to sit on.
 */
export const AUTH_ROUTES: ReadonlySet<string> = new Set([
	"/join",
	"/login",
	"/forgot-password",
	"/verify",
	"/verify/confirm",
]);

/**
 * The off-system marketing pages (Decision #280), rendered in `LandingShell` whatever the auth
 * state; a `?tkv=` there is answered with a `303` before the page renders (Decision #286 (A)).
 */
export const LANDING_ROUTES: ReadonlySet<string> = new Set(["/features"]);

/**
 * The ONE set of routes on which a `?tkv=` parameter is NOT honoured: the modal never opens and the
 * parameter is stripped. `exact` covers only the path itself; a `prefixes` entry covers the path and
 * everything beneath it.
 *
 * Home and About, and the {@link LANDING_ROUTES}, because a ticket modal over a public page is a
 * product surface leaking into it; help and the anonymous share landing; the {@link AUTH_ROUTES};
 * and the two COMMITTING checkout steps, where a modal over a payment form is a distraction at
 * exactly the wrong moment (the basket before them and the confirmation after are ordinary pages).
 */
export const TICKET_LINK_EXCLUDED: {
	readonly exact: ReadonlySet<string>;
	readonly prefixes: readonly string[];
} = {
	exact: new Set(["/", "/about", "/checkout/details", "/checkout/payment", ...LANDING_ROUTES]),
	prefixes: ["/help", "/share", ...AUTH_ROUTES],
};

/** Whether a `?tkv=` parameter on `pathname` may open the ticket modal ({@link TICKET_LINK_EXCLUDED}). */
export function ticketDeepLinkAllowed(pathname: string): boolean {
	const path = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
	if (TICKET_LINK_EXCLUDED.exact.has(path)) return false;
	return !TICKET_LINK_EXCLUDED.prefixes.some((prefix) =>
		path === prefix || path.startsWith(`${prefix}/`)
	);
}
// #endregion
