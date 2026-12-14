import { assert, assertEquals } from "@std/assert";
import {
	SESSION_FILE_POLICY_HINT,
	SESSION_FILE_POLICY_LABEL,
	sessionFileHref,
	SessionFileLocationSchema,
	SessionFilesSchema,
	SessionPlanVersionFileSchema,
} from "./session-files.ts";
import { SessionFileRevealPolicy } from "../explore/stored.ts";
import { test } from "@projective/testing";

// The shapes below are what projects.session_files, projects.session_file_location and a frozen
// manifest hold (00001155 region 17, 00001170; Decision #638), key for key.
const FILE_ID = "11111111-1111-4111-8111-111111111111";

test("a frozen manifest entry parses as the freeze writes it", () => {
	assert(
		SessionPlanVersionFileSchema.safeParse({
			fileId: FILE_ID,
			name: "Workbook.pdf",
			extension: "pdf",
			bytes: 2048,
			mime: "application/pdf",
			position: 0,
			revealPolicy: "on_booking",
		}).success,
	);
});

test("an attendee's list and a host's list parse as the door answers them", () => {
	const attendee = SessionFilesSchema.parse({
		role: "attendee",
		files: [{
			fileId: FILE_ID,
			name: "Workbook.pdf",
			extension: "pdf",
			bytes: 2048,
			mime: "application/pdf",
			position: 1,
			sessionTitle: null,
			revealPolicy: "at_session_start",
			open: false,
			opensAt: "2026-12-03T18:00:00+00:00",
			refunded: false,
		}],
	});
	assertEquals(attendee.role, "attendee");
	const host = SessionFilesSchema.parse({
		role: "host",
		sittings: [{
			eventId: FILE_ID,
			title: "Answers",
			startsAt: "2026-12-03T18:00:00+00:00",
			position: 3,
			manualFiles: 1,
			revealedAt: null,
		}],
	});
	assertEquals(host.role, "host");
});

test("a location names its frozen version and the file", () => {
	assert(
		SessionFileLocationSchema.safeParse({
			versionId: FILE_ID,
			blueprintId: FILE_ID,
			ready: false,
			file: {
				fileId: FILE_ID,
				name: "Workbook.pdf",
				extension: "pdf",
				bytes: 2048,
				mime: "application/pdf",
			},
		}).success,
	);
});

test("every policy has its label and its hint, and the file address is the route's", () => {
	for (const policy of SessionFileRevealPolicy.options) {
		assert(SESSION_FILE_POLICY_LABEL[policy].length > 0);
		assert(SESSION_FILE_POLICY_HINT[policy].length > 0);
	}
	assert(SESSION_FILE_POLICY_HINT.on_booking.includes("cancel"));
	assertEquals(
		sessionFileHref("prj-abcdefghjk", FILE_ID),
		`/api/sessions/prj-abcdefghjk/files/${FILE_ID}`,
	);
});
