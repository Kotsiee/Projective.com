import { signal } from "@preact/signals";
import {
	DOWNLOAD_RISK_COPY,
	type DownloadRisk,
	downloadRisk,
	type DownloadRiskInput,
} from "@projective/types/files/download-risk";

/**
 * download-risk-gate — the one place a download that should ask first waits for its answer
 * (Decision #662). A download control calls {@link confirmRiskyDownload}; the shell's
 * `DownloadRiskBridge` island, mounted once in `_app.tsx`, shows the question and settles it. A
 * server-rendered anchor asks too: it carries `data-download-risk` (`downloadRiskAttributes`), and the
 * bridge intercepts the click.
 *
 * No bridge on the page (a document rendered without `_app.tsx`, or one whose islands have not
 * hydrated) falls back to the browser's own `confirm()`, so a risky download never goes ahead unasked.
 */

// #region State

/** One download waiting on the person's answer. */
export interface PendingRiskyDownload {
	risk: DownloadRisk;
	/** The name the file downloads under, shown in the question. */
	name: string;
	/** Answer it: `true` downloads, `false` cancels. Settling twice is a no-op. */
	settle: (go: boolean) => void;
}

/** The download being asked about, `null` when none. The bridge renders it. */
export const pendingRiskyDownload = signal<PendingRiskyDownload | null>(null);

let hosts = 0;

/** Called by the bridge on mount; the returned function on unmount. */
export function hostDownloadGate(): () => void {
	hosts++;
	return () => {
		hosts = Math.max(0, hosts - 1);
		pendingRiskyDownload.peek()?.settle(false);
	};
}
// #endregion

// #region Asking

/**
 * Ask before a risky download. Resolves `true` at once when `risk` is `null`; otherwise when the person
 * answers. A second question replaces an unanswered first, which is cancelled.
 */
export function confirmRiskyDownload(risk: DownloadRisk | null, name: string): Promise<boolean> {
	if (!risk) return Promise.resolve(true);
	if (hosts === 0) {
		const copy = DOWNLOAD_RISK_COPY[risk];
		return Promise.resolve(globalThis.confirm(`${copy.header}\n\n${name}\n\n${copy.body}`));
	}
	pendingRiskyDownload.peek()?.settle(false);
	return new Promise((resolve) => {
		let done = false;
		const pending: PendingRiskyDownload = {
			risk,
			name,
			settle: (go) => {
				if (done) return;
				done = true;
				if (pendingRiskyDownload.peek() === pending) pendingRiskyDownload.value = null;
				resolve(go);
			},
		};
		pendingRiskyDownload.value = pending;
	});
}

/** {@link confirmRiskyDownload} for a stored file, its reason read by `downloadRisk`. */
export function confirmFileDownload(file: DownloadRiskInput): Promise<boolean> {
	return confirmRiskyDownload(downloadRisk(file), file.name);
}
// #endregion
