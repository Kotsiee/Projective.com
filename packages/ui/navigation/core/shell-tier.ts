/**
 * The shell's three width tiers (DESIGN_SYSTEM.md §D.3), as the media queries script reads.
 *
 * - below 768px, a **phone**: no rail and no lane, a bottom bar in their place;
 * - 768–1023px, a **tablet** or an unfolded phone: the 64px rail and the 56px lane rail, both fixed,
 *   with the lane opening over the page on demand;
 * - from 1024px, a **desktop**: the rail and the lane at the widths the reader chose.
 *
 * Each bound is the stylesheets' own, so script and CSS change tier at the same width. A desktop is
 * neither of the two queries, which leaves no width without a layout.
 */

/** The widths a phone's bars are drawn at. */
export const PHONE_QUERY = "(max-width: 767px)";

/** The widths the rail is fixed at and the lane is a drawer. */
export const TABLET_QUERY = "(min-width: 768px) and (max-width: 1023px)";

/**
 * Where the page itself has no more room than a phone's: on a phone, and on a tablet folded like a book,
 * whose page is one of two panes (§D.16). The shell around it is still that of its own tier.
 *
 * A list, because each part of one is judged alone: a browser that does not know the segments still answers
 * for the phone.
 */
export const NARROW_PAGE_QUERY =
	"(max-width: 767px), (max-width: 1023px) and (horizontal-viewport-segments: 2)";
