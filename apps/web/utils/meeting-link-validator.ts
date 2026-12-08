/**
 * meeting-link-validator — the one rule a pasted meeting link must pass, for the app (Decision #700).
 *
 * The rule itself is pure and lives in `@projective/types/scheduling` (`meeting-links.ts`), because the
 * save door in `@server/services/scheduling` enforces the same allow-list and the backend never
 * imports from the app. This module is the app's entry point to it: the composer judges a link as it
 * is typed, and the server judges it again on save, where a live-stream link is also checked against
 * its platform (`/api/scheduling/meeting-link`).
 */
export {
	checkMeetingLink,
	type LiveStreamRef,
	MEETING_LINK_REFUSAL,
	MEETING_PLATFORMS,
	type MeetingLinkCheck,
	meetingLinkLabel,
	type MeetingPlatform,
	type MeetingPlatformInfo,
} from "@projective/types/scheduling";
