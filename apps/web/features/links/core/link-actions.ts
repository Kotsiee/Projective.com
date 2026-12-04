import { classifyLink, type LinkPreview } from "@projective/types/links";
import { adoptPageHost, linkPreviews, pageHosts } from "./link-previews.ts";
import { destinationFor, hostOf, type LinkSafety, safetyOf } from "./link-safety.ts";

/**
 * link-actions — what the message menu's link section acts on. A right-clicked link is named by its
 * written URL (`data-message-link`); this resolves it against the page-wide preview cache exactly as
 * the anchor did, so "Open link" takes the same road a click takes — straight out only when the scan
 * came back safe, through `/exit` otherwise — and the Safety details read the same verdict the card
 * shows.
 */

// #region Types
/** One message link, resolved for the menu. */
export interface MessageLinkInfo {
	/** The link as written, normalised (what "Copy link" copies). */
	url: string;
	/** Its host, lower-cased (what "Copy domain" copies). */
	host: string;
	/** Where a click goes: the URL, its `/exit` page, or a same-origin path. */
	href: string;
	external: boolean;
	safety: LinkSafety;
	/** The settled preview, `null` when none, `undefined` while in flight. */
	preview: LinkPreview | null | undefined;
}
// #endregion

/** Resolve a message link against the page's hosts and its settled preview. */
export function messageLinkInfo(url: string): MessageLinkInfo {
	adoptPageHost();
	const target = classifyLink(url, pageHosts.value);
	const preview = linkPreviews.value[url];
	const to = destinationFor(target, preview);
	return {
		url,
		host: target.kind === "external" ? target.host : hostOf(url),
		href: to.href,
		external: to.external,
		safety: safetyOf(target, preview),
		preview,
	};
}

/**
 * Open a message link as its anchor would: an external one in a new tab with no opener and no
 * referrer (`/exit` when not known safe), an internal one in place.
 */
export function openMessageLink(url: string): void {
	const link = messageLinkInfo(url);
	if (link.external) {
		globalThis.open(link.href, "_blank", "noopener,noreferrer");
		return;
	}
	globalThis.location.assign(link.href);
}
