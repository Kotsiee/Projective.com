import { externalLinkHref, type LinkPreview, type LinkTarget } from "@projective/types/links";
import type { LinkScanStatus } from "@projective/types/files";

/**
 * link-safety — ONE reading of what the platform knows about a link, shared by every surface that
 * shows it: the bubble's preview card, the message menu's Safety details and the `/exit` page. Each
 * surface words its own heading, but the state, the status words, the glyph and how a click opens the
 * link come from here, so the three never disagree about the same URL.
 *
 * Kept free of component and stylesheet imports so `deno test` can load it.
 */

// #region Types
/** What is known about a link, from in flight to a verdict. */
export type LinkSafetyState =
	| "checking"
	| "internal"
	| "safe"
	| "suspicious"
	| "blocked"
	| "unscannable"
	| "unchecked";

/** The tone a surface paints the reading in. `warning` and `danger` are the flagged two. */
export type LinkSafetyTone = "neutral" | "safe" | "warning" | "danger";

/** Registry glyphs a reading may name (all in `@projective/ui/icons`). */
export type LinkSafetyIcon = "link" | "globe" | "shield-check" | "warning";

/** One reading of a link. */
export interface LinkSafety {
	state: LinkSafetyState;
	tone: LinkSafetyTone;
	icon: LinkSafetyIcon;
	/** The status in a few words — the first fact of a meta line ("Suspicious link"). */
	status: string;
	/** Why, in one sentence, when the scan said; null otherwise. */
	reason: string | null;
	/** How a click on the link opens it. */
	opens: string;
	/** Suspicious or blocked: no metadata preview, and the warning glyph. */
	flagged: boolean;
	/** `/exit` asks for an explicit "I understand" before the Continue link. */
	needsConsent: boolean;
	/** False only for a blocked link: `/exit` offers no way on. */
	canOpen: boolean;
}

/** Where a link in a message leads when clicked. */
export interface LinkDestination {
	href: string;
	external: boolean;
}
// #endregion

// #region Reading
const VIA_EXIT = "Opens through a safety page first";

/**
 * The reading for a link. `verdict` is `undefined` while its check is in flight and `null` once it
 * settled without one (the server had no card, or could not answer); `internal` is a link to this
 * platform, which is never scanned.
 */
export function linkSafety(
	verdict: LinkScanStatus | null | undefined,
	reason: string | null = null,
	internal = false,
): LinkSafety {
	if (internal) {
		return {
			state: "internal",
			tone: "neutral",
			icon: "link",
			status: "Projective page",
			reason: null,
			opens: "Opens here on Projective",
			flagged: false,
			needsConsent: false,
			canOpen: true,
		};
	}
	switch (verdict) {
		case undefined:
			return {
				state: "checking",
				tone: "neutral",
				icon: "globe",
				status: "Checking link…",
				reason: null,
				opens: VIA_EXIT,
				flagged: false,
				needsConsent: true,
				canOpen: true,
			};
		case "safe":
			return {
				state: "safe",
				tone: "safe",
				icon: "shield-check",
				status: "Checked",
				reason: "No known threats were found.",
				opens: "Opens directly in a new tab",
				flagged: false,
				needsConsent: false,
				canOpen: true,
			};
		case "suspicious":
			return {
				state: "suspicious",
				tone: "warning",
				icon: "warning",
				status: "Suspicious link",
				reason,
				opens: VIA_EXIT,
				flagged: true,
				needsConsent: true,
				canOpen: true,
			};
		case "blocked":
			return {
				state: "blocked",
				tone: "danger",
				icon: "warning",
				status: "Blocked link",
				reason,
				opens: "Won't open: it's listed as dangerous",
				flagged: true,
				needsConsent: false,
				canOpen: false,
			};
		case "unscannable":
			return {
				state: "unscannable",
				tone: "neutral",
				icon: "globe",
				status: "Not verified",
				reason: reason ?? "The link could not be checked.",
				opens: VIA_EXIT,
				flagged: false,
				needsConsent: true,
				canOpen: true,
			};
		default:
			return {
				state: "unchecked",
				tone: "neutral",
				icon: "globe",
				status: "Not checked yet",
				reason,
				opens: VIA_EXIT,
				flagged: false,
				needsConsent: true,
				canOpen: true,
			};
	}
}

/** The scan verdict a preview carries; only an external preview has one. */
export function verdictOf(
	preview: LinkPreview | null | undefined,
): LinkScanStatus | null | undefined {
	if (preview === undefined) return undefined;
	return preview?.kind === "external" ? preview.verdict : null;
}

/** The reading for a classified link and whatever preview has settled for it. */
export function safetyOf(target: LinkTarget, preview: LinkPreview | null | undefined): LinkSafety {
	if (target.kind !== "external") return linkSafety(null, null, true);
	const reason = preview?.kind === "external" ? preview.reason : null;
	return linkSafety(verdictOf(preview), reason);
}
// #endregion

// #region Destination
/** An internal URL as a same-origin path, with a doubled leading slash collapsed (`//evil.com`). */
export function internalPath(url: string): string {
	const parsed = new URL(url);
	return `/${parsed.pathname.replace(/^[/\\]+/, "")}${parsed.search}${parsed.hash}`;
}

/**
 * Where a click on a message's link goes: an external one straight out only when its scan came back
 * safe and through `/exit` otherwise (including before the verdict arrives); an internal one to its
 * path on this origin.
 */
export function destinationFor(
	target: LinkTarget,
	preview: LinkPreview | null | undefined,
): LinkDestination {
	if (target.kind === "external") {
		return { href: externalLinkHref(target.url, verdictOf(preview) ?? null), external: true };
	}
	return { href: internalPath(target.url), external: false };
}

/** The host a link names, lower-cased; empty when the URL does not parse. */
export function hostOf(url: string): string {
	try {
		return new URL(url).hostname.toLowerCase();
	} catch {
		return "";
	}
}

/** Whether the link travels encrypted, in words for the Safety details. */
export function connectionOf(url: string): string {
	return url.startsWith("https:") ? "Encrypted (HTTPS)" : "Not encrypted (HTTP)";
}
// #endregion
