import type { ComponentType, JSX } from "preact";
import { useEffect } from "preact/hooks";
import { signal, useComputed, useSignal, useSignalEffect } from "@preact/signals";
import {
	DOWNLOAD_RISK_ACCEPT,
	DOWNLOAD_RISK_ATTRIBUTE,
	DOWNLOAD_RISK_COPY,
	DownloadRiskSchema,
} from "@projective/types/files/download-risk";
import type { ConfirmDialogProps } from "@ui/feedback/islands/ConfirmDialog.tsx";
import {
	confirmRiskyDownload,
	hostDownloadGate,
	pendingRiskyDownload,
} from "@features/files/core/download-risk-gate.ts";

/**
 * DownloadRiskBridge — the one always-mounted island that asks before a risky download
 * (Decision #662): a password-protected file, a document with macros, or a type that runs code.
 *
 * It renders nothing until a download asks. Then it loads `ConfirmDialog` (a dynamic import, so the
 * dialog never weighs on a route's first load) and shows the question `download-risk-gate.ts` holds.
 * It also catches a click on any anchor carrying `data-download-risk`, so a server-rendered link asks
 * exactly as an island's control does; once answered yes, it clicks the same anchor again, marked so
 * the second click goes through.
 *
 * Mounted in `_app.tsx`, beside the other bridges, so it reaches every surface a file downloads from:
 * the hub, the inspector, a share link, a project's previews and a session's files.
 */

// #region Dialog loading

/** `ConfirmDialog`, once loaded; `null` until the first question. */
const Dialog = signal<ComponentType<ConfirmDialogProps> | null>(null);

/** Load the dialog. A failure leaves `null`, and the question falls back to the browser's prompt. */
async function loadDialog(): Promise<boolean> {
	if (Dialog.peek()) return true;
	try {
		Dialog.value = (await import("@ui/feedback/islands/ConfirmDialog.tsx")).ConfirmDialog;
		return true;
	} catch (error) {
		console.error("[download-risk] the dialog did not load", error);
		return false;
	}
}
// #endregion

// #region Anchor interception

/** The marker a re-dispatched click carries, so the bridge lets it through. */
const CONFIRMED = "data-download-confirmed";

/** Catch a plain left click on a risky download anchor, ask, and click it again on yes. */
function onDocumentClick(event: MouseEvent): void {
	if (event.defaultPrevented || event.button !== 0) return;
	const target = event.target instanceof Element ? event.target : null;
	const anchor = target?.closest<HTMLAnchorElement>(`a[${DOWNLOAD_RISK_ATTRIBUTE}]`);
	if (!anchor || anchor.hasAttribute(CONFIRMED)) return;
	const risk = DownloadRiskSchema.safeParse(anchor.getAttribute(DOWNLOAD_RISK_ATTRIBUTE));
	if (!risk.success) return;
	event.preventDefault();
	event.stopPropagation();
	const name = anchor.getAttribute("download") || anchor.textContent?.trim() || "This file";
	void confirmRiskyDownload(risk.data, name).then((go) => {
		if (!go) return;
		anchor.setAttribute(CONFIRMED, "");
		try {
			anchor.click();
		} finally {
			anchor.removeAttribute(CONFIRMED);
		}
	});
}
// #endregion

/** The bridge: hosts the gate, intercepts risky anchors, and shows the question. */
export default function DownloadRiskBridge(): JSX.Element | null {
	const visible = useSignal(false);
	const pending = pendingRiskyDownload;
	const copy = useComputed(() => pending.value ? DOWNLOAD_RISK_COPY[pending.value.risk] : null);

	// External DOM: a capture-phase listener on the document, and the gate's host count.
	useEffect(() => {
		const release = hostDownloadGate();
		document.addEventListener("click", onDocumentClick, true);
		return () => {
			document.removeEventListener("click", onDocumentClick, true);
			release();
		};
	}, []);

	useSignalEffect(() => {
		const asking = pending.value;
		if (!asking) {
			visible.value = false;
			return;
		}
		void loadDialog().then((loaded) => {
			if (pending.peek() !== asking) return;
			if (loaded) {
				visible.value = true;
				return;
			}
			const words = DOWNLOAD_RISK_COPY[asking.risk];
			asking.settle(globalThis.confirm(`${words.header}\n\n${asking.name}\n\n${words.body}`));
		});
	});

	const Confirm = Dialog.value;
	const asking = pending.value;
	if (!Confirm || !asking || !copy.value) return null;
	return (
		<Confirm
			visible={visible}
			header={copy.value.header}
			message={
				<>
					{asking.name}
					<br />
					{copy.value.body}
				</>
			}
			acceptLabel={DOWNLOAD_RISK_ACCEPT}
			rejectLabel="Cancel"
			acceptSeverity="warning"
			onAccept={() => asking.settle(true)}
			onReject={() => asking.settle(false)}
		/>
	);
}
