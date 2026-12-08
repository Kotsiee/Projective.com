/**
 * @projective/ui/calendar — the meeting mark (Decision #700).
 *
 * A card whose entry carries a video meeting ({@link CalendarEvent.meetingMark}) says so with one
 * small mark on a white disc, on a line of its own under the time. The provider's own artwork is the
 * CONSUMER's: the engine holds no provider vocabulary and no brand art, exactly as it does for
 * {@link CalendarEvent.sources}, so the consumer hands it in as an image URL (typically a `data:` SVG,
 * never a hotlink — a grid draws one per meeting on screen). Where it hands none in (a link of the
 * host's own, a provider with no artwork) the engine draws this generic video glyph in the disc's ink
 * (`--on-cal-mark-ground`).
 *
 * Path DATA on the kind marks' 16-unit box (`kinds.ts`), for the same reason the kind marks are: the
 * DOM card feeds it to a `<path>` and the canvas to a `Path2D`, and one set of geometry for both is
 * what keeps the two presentations from drifting.
 */

import type { CalendarMeetingMark } from "./types.ts";

/** A video camera — its body and the lens wedge — on the 16-unit kind box. */
export const CALENDAR_MEETING_PATH =
	"M2.5 4.5h7a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1ZM10.5 7l4-2.25v6.5L10.5 9";

/** What a card says of its meeting aloud: the mark is visual-only, so its words carry the provider. */
export function meetingMarkSpoken(mark: CalendarMeetingMark): string {
	return `meeting on ${mark.label}`;
}
