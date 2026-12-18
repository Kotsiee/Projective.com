import type { JSX } from "preact";
import { useEffect } from "preact/hooks";
import "../styles/files-chrome.css";
import { Icon } from "@projective/ui/icons";
import { ViewZoomRig } from "@web/features/shell/components/ViewZoomRig.tsx";
import { filesZoom } from "@web/features/projects/core/view-state.ts";
import { QuotaRing } from "../components/QuotaRing.tsx";
import { UploadProgress } from "../components/UploadProgress.tsx";
import { quota, readOnly, seeded } from "../core/files-state.ts";
import { uploadReport } from "../core/upload-drawer-state.ts";
import type { StorageQuota } from "../types/file-types.ts";

/**
 * FilesFooterRig — the file surface's footer band: the density `ViewZoomRig` and, at a read-only
 * location, why; in its centre the upload report or the library's allowance.
 *
 * ## The zoom alone, as on every zoomed surface (Decision #775)
 *
 * Catalogue, Files, Teams and Businesses draw ONE band: the shared rig at the inline start, the same
 * height, its slider on the same pixels. The library's actions are about the folder on screen, so they
 * close the card's crumb bar instead (`FilesActions` in `FilesHub`), which also mounts their
 * action layer and the upload drawer. Nothing right-aligned rides this band any more.
 *
 * The centre is a track of its own between two equal side tracks, so whatever stands in it is truly
 * centred. While a batch uploads it holds {@link UploadProgress}, the report that opens the upload
 * drawer when pressed; otherwise a host that hands the rig an allowance (`quota`) gets the storage
 * {@link QuotaRing} there.
 *
 * `container-type: inline-size` on the root still stops the band bidding for the lane's space (the
 * `/wallet` 739px min-content defect) and makes the narrow tiers a container query.
 *
 * Dumb island: it reads `files-state` signals the body seeds; no database, no fixtures.
 */

// #region Props
export interface FilesFooterRigProps {
	/**
	 * Why the whole library takes nothing new, when the host knows it does not (an archived entity's
	 * drive). Set, it is the rig's note, as a read-only location's own line is.
	 */
	lockedNote?: string | null;
	/**
	 * The library's allowance as the server read it, when the rig carries it as the {@link QuotaRing}
	 * in its centre (a console drive, whose allowance has no other home). Painted until the body seeds,
	 * then the live `files-state` figure after every re-read. Omitted, the rig has no centre.
	 */
	quota?: StorageQuota | null;
	/** Whose allowance it is — the ring's popover title. */
	quotaOwner?: string;
}
// #endregion

export default function FilesFooterRig(props: FilesFooterRigProps): JSX.Element {
	useEffect(() => filesZoom.restoreZoom(), []);

	const lockedNote = props.lockedNote ?? null;
	const locked = readOnly.value || lockedNote !== null;
	const hasRing = props.quota !== undefined;
	const allowance = seeded.value ? quota.value : props.quota ?? null;

	return (
		<div class="fh-rig" data-readonly={locked ? "true" : undefined}>
			<div class="fh-rig__status">
				<ViewZoomRig
					store={filesZoom}
					label="File view zoom"
					class="fh-rig__density"
					listIcon={<Icon name="list" />}
					gridIcon={<Icon name="grid" />}
				/>

				{locked && (
					<span class="fh-rig__note">
						{lockedNote ?? "Read-only here — this location is mounted, not stored in your library."}
					</span>
				)}
			</div>

			{
				/* The centre is a grid cell of its own, present even while it is empty, so the status never
				   moves when a batch starts or the report fades. A batch in flight takes the ring's place:
				   the drawer it opens carries the full allowance meter. */
			}
			<div class="fh-rig__centre">
				<UploadProgress />
				{hasRing && uploadReport.value.tone === "idle" && (
					<QuotaRing quota={allowance} ownerLabel={props.quotaOwner} />
				)}
			</div>
		</div>
	);
}
