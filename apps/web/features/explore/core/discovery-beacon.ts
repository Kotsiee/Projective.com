import type { DiscoveryEventBatch, PromotionEventBatch } from "@projective/types/explore";
import { logger } from "@web/utils/logger.ts";
import { readStored, SessionKeys, writeStored } from "@web/utils/storage-keys.ts";
import { DISCOVERY_EVENTS_URL } from "./discovery-telemetry.ts";
import { PROMOTION_EVENTS_URL } from "./promotion-telemetry.ts";

/**
 * discovery-beacon — the browser half of discovery telemetry's transport, shared by the
 * `ImpressionTracker` (discovery surfaces), the `ListingViewBeacon` (a listing's own page) and the
 * `PromotionTracker` (promoted cards).
 * Browser-only: both are called from an island's effect, never during SSR.
 */

/**
 * This tab's anonymous key (`search.interest_events.session_id`): `sessionStorage`, so it lives as
 * long as the tab and is never shared between tabs or sent anywhere but the two events routes.
 */
export function discoverySessionId(): string {
	const stored = readStored("session", SessionKeys.DISCOVERY_SESSION);
	if (stored) return stored;
	const fresh = crypto.randomUUID();
	writeStored("session", SessionKeys.DISCOVERY_SESSION, fresh);
	return fresh;
}

/**
 * Send one batch to `POST /api/explore/events` with `navigator.sendBeacon` (same-origin, so the
 * session cookie rides along), falling back to a keep-alive `fetch` the offline guard never blocks.
 * Fire-and-forget: the route's answer is for logs, and a failure is only warned about.
 */
export function sendDiscoveryBatch(body: DiscoveryEventBatch): void {
	send(DISCOVERY_EVENTS_URL, body);
}

/** Send one batch of promoted-card events to `POST /api/explore/promotions`, the same way. */
export function sendPromotionBatch(body: PromotionEventBatch): void {
	send(PROMOTION_EVENTS_URL, body);
}

function send(url: string, body: { events: readonly unknown[] }): void {
	const json = JSON.stringify(body);
	if (navigator.sendBeacon?.(url, new Blob([json], { type: "application/json" }))) return;
	fetch(url, {
		method: "POST",
		body: json,
		keepalive: true,
		headers: { "content-type": "application/json", "x-pj-background": "1" },
	}).catch((error: unknown) =>
		logger.warn("Discovery telemetry could not be sent", {
			url,
			events: body.events.length,
			reason: error instanceof Error ? error.message : String(error),
		})
	);
}
