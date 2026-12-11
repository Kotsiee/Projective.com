/**
 * The facts a profile's Block controls render from (Decision #749, PJ-78): who the person is, and
 * whether the viewer has blocked them. Resolved on the server (`core/blocks-ssr.ts`) for a signed-in
 * visitor of another person's profile only.
 */
export interface ProfileBlockFacts {
	/** The person's handle, without `@`. */
	handle: string;
	name: string;
	/** The viewer's OWN block; a block the other person holds is never read or sent. */
	blocked: boolean;
}
