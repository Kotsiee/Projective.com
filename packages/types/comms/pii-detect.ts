/**
 * comms.pii-detect — Tier 1 of the leakage pipeline (PRODUCT_SPEC §Messaging 1.A; Decision #147;
 * Decision #340, ruling T2.1; SEC §2.3): the in-process pre-filter the one send door runs before a
 * protected-phase message is written. Pure and isomorphic, no I/O, well under 2 ms for a message.
 *
 * It refuses what the database would mask, never less and never more than the floor can follow:
 *
 * 1. The shared categoriser (`pii.ts`), which `comms.mask_pii` runs too: NFKC, format characters
 *    stripped, confusables folded, `at` / `dot` spellings collapsed; then emails, payment and contact
 *    links, social handles, `$cashtags`, crypto addresses, IBANs (mod-97), cards (Luhn) and phones.
 * 2. The links themselves, read the way a browser reads them: every `http(s)://` / `www.` link
 *    (`segmentLinks`, the renderer's own segmenter) and every bare domain, resolved to its registrable
 *    domain against the public-suffix list (`tldts`, pinned exactly in the import map). A host is a
 *    payment or contact link when its own label (`paypal` on any suffix) or its whole registrable
 *    domain (`wa.me`) is listed. The database matches the same lists by pattern on any suffix, so it
 *    masks at least every host this finds; `pii_corpus.sql` holds the two to it.
 *
 * Not re-exported from `@projective/types/comms`: the public-suffix list stays out of client bundles.
 * Import it as `@projective/types/comms/pii-detect`.
 */
import { parse } from "tldts";
import { segmentLinks } from "../links/links.ts";
import {
	CONTACT_HOST_DOMAINS,
	CONTACT_HOST_NAMES,
	normalizePii,
	PAYMENT_HOST_DOMAINS,
	PAYMENT_HOST_NAMES,
	PII_CATEGORIES,
	piiCategories,
	type PiiCategory,
} from "./pii.ts";

/** Tier 1's answer: refuse, and the categories that made it refuse (pass order, each once). */
export interface PiiDetection {
	refused: boolean;
	categories: PiiCategory[];
}

/**
 * A bare domain: dotted labels ending in letters, not part of a longer host, an address or a word.
 * The `@` on either side keeps an email's domain (and a local part shaped like a host) out: the email
 * pass already answers for it.
 */
const BARE_DOMAIN = /(?<![A-Za-z0-9.@-])(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?![A-Za-z0-9@-])/g;

const PAYMENT_NAMES: ReadonlySet<string> = new Set(PAYMENT_HOST_NAMES);
const PAYMENT_DOMAINS: ReadonlySet<string> = new Set(PAYMENT_HOST_DOMAINS);
const CONTACT_NAMES: ReadonlySet<string> = new Set(CONTACT_HOST_NAMES);
const CONTACT_DOMAINS: ReadonlySet<string> = new Set(CONTACT_HOST_DOMAINS);

/** Every host a normalised text names: its links' hostnames, then its bare domains. */
function hostsIn(normalized: string): string[] {
	const hosts: string[] = [];
	for (const segment of segmentLinks(normalized)) {
		if (segment.kind === "link") hosts.push(new URL(segment.href).hostname);
	}
	for (const match of normalized.matchAll(BARE_DOMAIN)) hosts.push(match[0].toLowerCase());
	return hosts;
}

/** The link category a host falls in by its registrable domain, or null for any other host. */
export function hostCategory(host: string): PiiCategory | null {
	const parsed = parse(host);
	if (!parsed.domain || !parsed.isIcann) return null;
	const name = parsed.domainWithoutSuffix ?? "";
	if (PAYMENT_NAMES.has(name) || PAYMENT_DOMAINS.has(parsed.domain)) return "payment_link";
	if (CONTACT_NAMES.has(name) || CONTACT_DOMAINS.has(parsed.domain)) return "contact_link";
	return null;
}

/**
 * Tier 1: would this text carry a contact detail into a protected conversation? The caller asks the
 * phase first (`comms.fn_send_is_protected`) and refuses with `422` when `refused` is true; nothing
 * of the text is kept anywhere, only the categories are counted (`ops.fn_count_refusal`).
 */
export function detectPii(text: string): PiiDetection {
	const found = new Set<PiiCategory>(piiCategories(text));
	for (const host of hostsIn(normalizePii(text))) {
		const category = hostCategory(host);
		if (category) found.add(category);
	}
	const categories = PII_CATEGORIES.filter((c) => found.has(c));
	return { refused: categories.length > 0, categories };
}
