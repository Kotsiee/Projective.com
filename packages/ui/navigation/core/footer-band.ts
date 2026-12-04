/** The custom property carrying the footer band's live height, published on `.ui-middle-nav`. */
export const FOOTER_BAND_HEIGHT_VAR = "--shell-midnav-footer-cur-h";

/**
 * The custom property a bottom-anchored Toast stack adds to its offset (`toast.css`). Published on
 * the document ROOT, not the frame, because a stack may be mounted by any island on the page, inside
 * the middle-nav frame or not, and must clear the band either way.
 */
export const TOAST_CLEARANCE_VAR = "--toast-inset-block-end";

/**
 * Publishes the middle-nav footer band's live border-box height onto its frame as
 * {@link FOOTER_BAND_HEIGHT_VAR}, and onto the document root as {@link TOAST_CLEARANCE_VAR}, and keeps
 * both current as the band's content resizes.
 *
 * The canvas surface is a viewport-fixed `::before` outside the band's subtree, so it can only end at
 * the band's top edge (and round its bottom corners there) by reading the band height from an
 * ancestor. The `--shell-midnav-footer-h` token is the band's floor, not its height: a chat composer
 * stands 90px tall and grows with its draft, which buried the canvas's bottom corners under the band.
 * A bottom toast stack meets the same band from the other side: pinned to the viewport edge, it sat on
 * top of the composer it was reporting on.
 *
 * Returns a cleanup that disconnects the observer and removes both properties. A no-op without a band.
 */
export function publishFooterBandHeight(root: ParentNode = document): () => void {
	const band = root.querySelector<HTMLElement>(".ui-middle-nav > .ui-middle-nav__footer");
	const frame = band?.parentElement;
	if (!band || !frame || typeof ResizeObserver === "undefined") return () => {};
	const page = band.ownerDocument.documentElement;

	const publish = () => {
		const height = `${band.getBoundingClientRect().height}px`;
		frame.style.setProperty(FOOTER_BAND_HEIGHT_VAR, height);
		page.style.setProperty(TOAST_CLEARANCE_VAR, height);
	};
	publish();
	const observer = new ResizeObserver(publish);
	observer.observe(band);
	return () => {
		observer.disconnect();
		frame.style.removeProperty(FOOTER_BAND_HEIGHT_VAR);
		page.style.removeProperty(TOAST_CLEARANCE_VAR);
	};
}
