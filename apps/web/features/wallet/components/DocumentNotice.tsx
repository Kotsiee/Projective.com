import type { JSX } from "preact";
import { InlineNotice } from "@projective/ui/feedback";
import type { DocumentDownload } from "../hooks/useDocumentDownload.ts";

/**
 * Why a document did not download — the API's own sentence, announced at once, with Try again —
 * beside the list the reader pressed in. Nothing renders while every download has landed.
 */
export function DocumentNotice({ download }: { download: DocumentDownload }): JSX.Element | null {
	const error = download.error.value;
	if (!error) return null;
	return (
		<InlineNotice
			text={error}
			assertive
			align="start"
			actionLabel="Try again"
			onAction={download.retry}
			busy={download.busy.value !== null}
			class="wlt-notice"
		/>
	);
}
