import { type Signal, useSignal } from "@preact/signals";
import {
	PUBLISH_INCOMPLETE_REASON,
	type WorkspaceDetail,
	type WorkspaceKind,
} from "@projective/types/workspace";
import { armTargetFlash } from "@features/discovery/core/target-flash.ts";
import { WorkspaceService } from "../core/WorkspaceService.ts";
import { type PublishConfirm, publishStep } from "../core/publish-model.ts";

/** What a refusal says when the server gives no sentence of its own. */
export const PUBLISH_FAILED = "That couldn't be published. Nothing was changed.";

/** What {@link usePublishFlow} hands its control. */
export interface PublishFlow {
	/** Reading or writing — the control shows its spinner. */
	busy: Signal<boolean>;
	/** The last refusal's sentence, said beside the control; `null` when there is none. */
	failure: Signal<string | null>;
	/** The confirm's visibility — a `ConfirmDialog`'s `visible`. */
	open: Signal<boolean>;
	/** The confirm's words, from the read that opened it. */
	confirm: Signal<PublishConfirm | null>;
	/** Press Publish: read the entity fresh, then open the next part's editor or the confirm. */
	start: () => Promise<void>;
	/** Confirm: write `active`. */
	accept: () => Promise<void>;
}

/**
 * usePublishFlow — what pressing Publish does, the same wherever it is offered (Decision #720): the
 * lane's header and the hero (`PublishWorkspaceButton`) and Settings' page-head commit.
 *
 * Pressing it reads the entity fresh (an editor saved in another tab, or a moment ago on this page,
 * is not in the page's read), then follows {@link publishStep}: a profile part left opens its editor
 * on the console Profile (`…/profile#photo`, armed to flash); nothing left opens the confirm; already
 * live re-reads the page. Confirming writes `active`; a `publish_incomplete` refusal (a part was
 * cleared since the read) opens the part the server named. `onPublished` adopts the re-read detail;
 * without it the page reloads, so every server-drawn surface reads the live entity.
 */
export function usePublishFlow(opts: {
	kind: WorkspaceKind;
	id: string;
	onPublished?: (detail: WorkspaceDetail) => void;
}): PublishFlow {
	const busy = useSignal(false);
	const failure = useSignal<string | null>(null);
	const open = useSignal(false);
	const confirm = useSignal<PublishConfirm | null>(null);

	function go(href: string): void {
		armTargetFlash(href);
		globalThis.location.assign(href);
	}

	async function start(): Promise<void> {
		busy.value = true;
		failure.value = null;
		const res = await WorkspaceService.detail(opts.kind, opts.id);
		busy.value = false;
		if (!res.ok || !res.data) {
			failure.value = res.message ?? PUBLISH_FAILED;
			return;
		}
		const ws = res.data;
		const step = publishStep({
			kind: ws.kind,
			name: ws.name,
			handle: ws.handle,
			status: ws.status,
			visibility: ws.visibility,
			memberCount: ws.members.length,
			publishBlocker: ws.publishBlocker,
		});
		if (step.kind === "live") {
			if (opts.onPublished) opts.onPublished(ws);
			else globalThis.location.reload();
			return;
		}
		if (step.kind === "finish") {
			go(step.next.href);
			return;
		}
		confirm.value = step.confirm;
		open.value = true;
	}

	async function accept(): Promise<void> {
		busy.value = true;
		failure.value = null;
		const res = await WorkspaceService.update({ kind: opts.kind, id: opts.id, status: "active" });
		if (res.ok && res.data) {
			if (opts.onPublished) {
				busy.value = false;
				opts.onPublished(res.data);
			} else globalThis.location.reload();
			return;
		}
		busy.value = false;
		const href = res.details?.reason === PUBLISH_INCOMPLETE_REASON ? res.details.href : null;
		if (typeof href === "string" && href.startsWith("/")) {
			go(href);
			return;
		}
		failure.value = res.message ?? PUBLISH_FAILED;
	}

	return { busy, failure, open, confirm, start, accept };
}
