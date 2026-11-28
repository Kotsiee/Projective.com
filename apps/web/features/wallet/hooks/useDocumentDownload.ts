import { type Signal, useSignal } from "@preact/signals";
import { WalletService } from "../core/WalletService.ts";

// #region Save
/** Hands a downloaded file to the browser's save flow, then lets go of it. */
export function saveBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.rel = "noopener";
	document.body.appendChild(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 0);
}
// #endregion

// #region Hook
/** One page's document downloads: what is in flight, the last refusal, and the way to try again. */
export interface DocumentDownload {
	/** The document being fetched (its `href`), or `null`. */
	busy: Signal<string | null>;
	/** The last refusal, in the API's own words, or `null`. */
	error: Signal<string | null>;
	/** Fetches a statement, bill or receipt PDF and saves it; a refusal lands in {@link error}. */
	run: (href: string) => Promise<void>;
	/** Runs the last refused download again. */
	retry: () => void;
}

/**
 * The wallet's document downloads (Audit R10, R11): a statement's, a bill's or a receipt's PDF is a
 * request, not a followed link, so only a PDF answer reaches the disk — through {@link saveBlob}, as
 * the CSV export does — and a refusal is said in its own words where the reader pressed, never opened
 * as raw JSON. One download runs at a time.
 */
export function useDocumentDownload(): DocumentDownload {
	const busy = useSignal<string | null>(null);
	const error = useSignal<string | null>(null);
	const last = useSignal<string | null>(null);

	const run = async (href: string) => {
		if (busy.peek()) return;
		busy.value = href;
		last.value = href;
		error.value = null;
		const res = await WalletService.document(href);
		busy.value = null;
		if (res.ok) saveBlob(res.blob, res.filename);
		else error.value = res.message;
	};

	return {
		busy,
		error,
		run,
		retry: () => {
			const href = last.peek();
			if (href) void run(href);
		},
	};
}
// #endregion
