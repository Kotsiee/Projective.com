import type { JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { type ListingAction, runListingAction } from "../core/console-actions.ts";
import type { ListingMenuActions } from "../core/listing-menu.ts";
import type { ListingSummary } from "../types/catalogue-types.ts";
import { ListingRemovalDialog, type RemovalKind } from "../components/ListingRemovalDialog.tsx";

/** What {@link useListingActions} gives its host. */
export interface ListingActionsApi {
	/** What `listingMenu` runs. Archive and Delete ask first; the rest run at once. */
	menu: ListingMenuActions;
	/** What the last action said, or `null`. The host draws it and clears it. */
	notice: Signal<string | null>;
	/** The removal confirmation. Render it once, anywhere in the host. */
	dialog: JSX.Element | null;
}

interface PendingRemoval {
	kind: RemovalKind;
	listing: ListingSummary;
}

/**
 * useListingActions — what a listing's menu does, held once so the console's cards and rows and the
 * lane's rows confirm and run the same actions. `onDone` follows an action that stayed on the page.
 */
export function useListingActions(onDone?: () => void): ListingActionsApi {
	const notice = useSignal<string | null>(null);
	const pending = useSignal<PendingRemoval | null>(null);
	const confirming = useSignal(false);

	async function run(action: ListingAction, listing: ListingSummary): Promise<void> {
		notice.value = null;
		const outcome = await runListingAction(action, listing);
		if (outcome.notice) notice.value = outcome.notice;
		if (outcome.openTab) globalThis.open(outcome.openTab, "_blank", "noopener,noreferrer");
		if (outcome.navigate) globalThis.location.assign(outcome.navigate);
		else onDone?.();
	}

	function confirm(): void {
		const removal = pending.peek();
		pending.value = null;
		if (removal) void run(removal.kind, removal.listing);
	}

	return {
		menu: {
			run: (action, listing) => {
				if (action === "archive" || action === "delete") {
					pending.value = { kind: action, listing };
					confirming.value = true;
					return;
				}
				void run(action, listing);
			},
			copied: (ok) => (notice.value = ok ? "Link copied" : "Couldn't copy the link"),
		},
		notice,
		dialog: pending.value && (
			<ListingRemovalDialog
				visible={confirming}
				kind={pending.value.kind}
				subject={`“${pending.value.listing.title}”`}
				onConfirm={confirm}
				onCancel={() => (pending.value = null)}
			/>
		),
	};
}
