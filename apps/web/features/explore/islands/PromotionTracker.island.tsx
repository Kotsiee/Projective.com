import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import { type Signal, useSignal } from "@preact/signals";
import {
	PROMOTION_BATCH_MAX,
	type PromotionEventBatch,
	type PromotionEventKind,
} from "@projective/types/explore";
import { LocalKeys, readStored, writeStored } from "@web/utils/storage-keys.ts";
import {
	FLUSH_AT,
	FLUSH_EVERY_MS,
	IMPRESSION_DWELL_MS,
	IMPRESSION_RATIO,
} from "../core/discovery-telemetry.ts";
import { discoverySessionId, sendPromotionBatch } from "../core/discovery-beacon.ts";
import { parseHidden, withHidden } from "../core/promotion-telemetry.ts";

const CARD = "[data-promo-token]";
const HIDE = "[data-promo-hide]";
const LINK = ".ex-promo__open";
/** What holds a card in its rail, in the feed, or on the page: the box that goes when it is hidden. */
const CELL = ".ex-rail__cell, .ex-uni__promoted";

/**
 * PromotionTracker — measures the promoted cards on an Explore page and makes their "Hide" work (Decision
 * #770). It draws nothing but a line for screen readers.
 *
 * Like `ImpressionTracker`, it finds its cards by attribute, so they stay server components. A card at
 * least half on screen for a full second, in a visible tab, is one view; a press on its link is a click and
 * is sent at once, because navigation follows. Each event names the card only by the signed token the
 * server put on it, and one token counts once however often it is sent. Organic cards are never read here,
 * and the organic trackers never read a promoted one.
 *
 * "Hide" takes the card out of the page, moves focus on, and keeps the listing hidden on this device; for a
 * signed-in viewer the server stops choosing it too.
 */
export default function PromotionTracker(): JSX.Element {
	const said = useSignal("");
	useEffect(() => track(said), []);
	return <p class="ui-visually-hidden" role="status">{said.value}</p>;
}

function track(said: Signal<string>): () => void {
	const sessionId = discoverySessionId();
	const queue: PromotionEventBatch["events"] = [];
	const seen = new Set<string>();
	const visible = new Set<HTMLElement>();
	const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
	let hidden = parseHidden(readStored("local", LocalKeys.EXPLORE_HIDDEN_PROMOTIONS), Date.now());

	function flush(): void {
		while (queue.length > 0) {
			sendPromotionBatch({ sessionId, events: queue.splice(0, PROMOTION_BATCH_MAX) });
		}
	}

	function push(card: HTMLElement, kind: PromotionEventKind): void {
		const token = card.dataset.promoToken;
		if (!token || seen.has(`${kind} ${token}`)) return;
		seen.add(`${kind} ${token}`);
		queue.push({ token, kind });
		if (kind !== "view" || queue.length >= FLUSH_AT) flush();
	}

	function arm(card: HTMLElement): void {
		if (document.visibilityState !== "visible" || timers.has(card)) return;
		timers.set(
			card,
			setTimeout(() => {
				timers.delete(card);
				if (card.isConnected && visible.has(card)) push(card, "view");
			}, IMPRESSION_DWELL_MS),
		);
	}

	function disarm(card: HTMLElement): void {
		clearTimeout(timers.get(card));
		timers.delete(card);
	}

	const io = new IntersectionObserver((entries) => {
		for (const entry of entries) {
			const card = entry.target as HTMLElement;
			if (entry.isIntersecting && entry.intersectionRatio >= IMPRESSION_RATIO) {
				visible.add(card);
				arm(card);
			} else {
				visible.delete(card);
				disarm(card);
			}
		}
	}, { threshold: [0, IMPRESSION_RATIO] });

	/** Watch a card, or hide it if this device asked to. A refined search can put a new card in the same element. */
	function adopt(card: HTMLElement): void {
		const cell = card.closest<HTMLElement>(CELL) ?? card;
		cell.hidden = (hidden[card.dataset.promoItem ?? ""] ?? 0) > Date.now();
		disarm(card);
		visible.delete(card);
		// Observing again reports the card's place afresh, so a new card in view is timed from now.
		io.unobserve(card);
		if (!cell.hidden) io.observe(card);
	}

	function drop(card: HTMLElement): void {
		io.unobserve(card);
		visible.delete(card);
		disarm(card);
	}

	const cardsIn = (node: Node): HTMLElement[] => {
		if (!(node instanceof HTMLElement)) return [];
		const found = Array.from(node.querySelectorAll<HTMLElement>(CARD));
		return node.matches(CARD) ? [node, ...found] : found;
	};

	for (const card of cardsIn(document.body)) adopt(card);

	const mo = new MutationObserver((records) => {
		for (const record of records) {
			if (record.type === "attributes") adopt(record.target as HTMLElement);
			for (const node of Array.from(record.removedNodes)) cardsIn(node).forEach(drop);
			for (const node of Array.from(record.addedNodes)) cardsIn(node).forEach(adopt);
		}
	});
	mo.observe(document.body, {
		childList: true,
		subtree: true,
		attributes: true,
		attributeFilter: ["data-promo-token"],
	});

	function hide(card: HTMLElement): void {
		push(card, "hide");
		const now = Date.now();
		hidden = withHidden(hidden, card.dataset.promoItem ?? "", now);
		writeStored("local", LocalKeys.EXPLORE_HIDDEN_PROMOTIONS, JSON.stringify(hidden));
		const cell = card.closest<HTMLElement>(CELL) ?? card;
		const next = cell.nextElementSibling?.querySelector<HTMLElement>("a[href], button");
		for (const other of cardsIn(document.body)) adopt(other);
		next?.focus({ preventScroll: true });
		said.value = "Hidden. We won't promote this listing to you again for a while.";
	}

	const onPress = (e: MouseEvent) => {
		if (e.type === "auxclick" && e.button !== 1) return;
		const target = e.target;
		if (!(target instanceof Element)) return;
		const card = target.closest<HTMLElement>(CARD);
		if (!card) return;
		if (e.type === "click" && target.closest(HIDE)) hide(card);
		else if (target.closest(LINK)) push(card, "click");
	};

	const onVisibility = () => {
		if (document.visibilityState === "hidden") {
			for (const card of Array.from(timers.keys())) disarm(card);
			flush();
			return;
		}
		for (const card of visible) arm(card);
	};

	document.addEventListener("click", onPress);
	document.addEventListener("auxclick", onPress);
	document.addEventListener("visibilitychange", onVisibility);
	globalThis.addEventListener("pagehide", flush);
	const heartbeat = setInterval(flush, FLUSH_EVERY_MS);

	return () => {
		flush();
		clearInterval(heartbeat);
		io.disconnect();
		mo.disconnect();
		for (const card of Array.from(timers.keys())) disarm(card);
		document.removeEventListener("click", onPress);
		document.removeEventListener("auxclick", onPress);
		document.removeEventListener("visibilitychange", onVisibility);
		globalThis.removeEventListener("pagehide", flush);
	};
}
