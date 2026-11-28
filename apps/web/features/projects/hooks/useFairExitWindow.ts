import { untracked, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { FairExitState } from "../types/projects-types.ts";
import { readDevSeam, subscribeDevSeam } from "@web/utils/dev-seam.ts";
import { SettlementService } from "../core/SettlementService.ts";
import { devFairExitState, parseForcedWindow } from "../core/fair-exit-model.ts";

/** What {@link useFairExitWindow} reads a ticket's contest window for. */
export interface FairExitWindowInput {
	/** The engagement's route address (`prj-…`). */
	projectId: string;
	/** The ticket's route address (`tkt-…`); null (a ticket not created yet) has no window. */
	ticketSlug: string | null;
	/** The reader's side, for the dev axis's sample window. */
	side: "payer" | "payee";
	/** The ticket's currency, for the dev axis's sample figures. */
	currency: string;
}

/** A ticket's contest window, and how to read it again. */
export interface FairExitWindow {
	/** The window to draw — the server's, or the dev axis's sample; null for none. */
	state: FairExitState | null;
	/** Read the server's window again (after an exit or a contest). */
	reload: () => void;
}

/**
 * useFairExitWindow — a ticket's Fair Exit contest window for either side (Decision #594,
 * `GET /api/projects/:id/tickets/:ticketId/contest`), read on mount and on {@link FairExitWindow.reload};
 * a superseded answer is dropped. The Dev Context Switcher's `fairExitWindow` axis stands in for the
 * server's answer (`none` hides it; `open` · `contested` · `settled` draw a sample on the reader's side),
 * client-side only. The dev seam is the one external subscription, so it is the one `useEffect`.
 */
export function useFairExitWindow(input: FairExitWindowInput): FairExitWindow {
	const server = useSignal<FairExitState | null>(null);
	const forced = useSignal(readDevSeam()?.fairExitWindow);
	const nonce = useSignal(0);
	const args = useRef(input);
	args.current = input;
	const request = useRef(0);

	useEffect(() => subscribeDevSeam((seam) => (forced.value = seam?.fairExitWindow)), []);

	async function read(): Promise<void> {
		const { projectId, ticketSlug } = args.current;
		const my = ++request.current;
		if (!ticketSlug) {
			server.value = null;
			return;
		}
		const res = await SettlementService.readFairExitState(projectId, ticketSlug);
		if (my !== request.current) return;
		server.value = res.ok ? res.data ?? null : null;
	}

	useSignalEffect(() => {
		if (nonce.value < 0) return;
		untracked(() => void read());
	});

	const kind = parseForcedWindow(forced.value);
	const state = kind === "none"
		? null
		: kind
		? devFairExitState(kind, { side: input.side, currency: input.currency, now: Date.now() })
		: server.value;
	return { state, reload: () => nonce.value++ };
}
