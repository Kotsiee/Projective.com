/**
 * Where the availability editor sends a reader for help (Decision #698): the help centre's
 * availability guide, at the section the editor's question is about. The guide lives under Getting
 * started (`/help/<category>/<slug>`), and `availability-help.test.ts` pins every address here to an
 * article and section that exist, so a renamed slug or section fails a test, not a reader.
 */

/** The availability guide's address. */
export const AVAILABILITY_HELP_HREF = "/help/getting-started/set-your-availability";

/** The guide's RRULE reference: the rule editor's "Learn how to set RRULEs →". */
export const RRULE_HELP_HREF = `${AVAILABILITY_HELP_HREF}#rrule`;
