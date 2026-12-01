import type { InspectAsset } from "@projective/types/files";
import { FilesService } from "@features/files/core/FilesService.ts";
import { confirmRiskyDownload } from "@features/files/core/download-risk-gate.ts";

/**
 * Hand the original over as an attachment. A locked file, macros or a type that runs code asks first
 * (`downloadRisk`, Decision #662), and a no downloads nothing. A signed-in viewer's copy is recorded
 * first, exactly as the files hub does; the proxy itself never counts. A failed record never blocks the
 * download.
 */
export async function downloadAsset(asset: InspectAsset, signedIn: boolean): Promise<void> {
	if (!(await confirmRiskyDownload(asset.downloadRisk, asset.name))) return;
	if (signedIn) {
		await FilesService.recordDownload({
			assetId: asset.id,
			via: asset.access === "share" ? "share" : "preview",
			shareSlug: asset.access === "share" ? asset.share : null,
		});
	}
	globalThis.location.assign(asset.downloadHref);
}
