import { assertEquals } from "@std/assert";
import { MocksForcedError } from "../../core/supabase.ts";
import { signInviteMailToken, verifyInviteMailToken } from "../mail/invite-mail-notice.ts";
import {
	INVITE_MAIL_COPY,
	type InviteMailDoor,
	type InviteMailDoorAnswer,
	InviteMailLinkService,
} from "./InviteMailLinkService.ts";
import { test } from "@projective/testing";

const SECRET = "k".repeat(48);
const MAIL = "5d0c1a52-93f4-4c7e-8a1b-0f6e2d9c4b31";
const verify = (token: string | null | undefined) => verifyInviteMailToken(token, SECRET);

function door(answer: InviteMailDoorAnswer | Error) {
	const calls: { door: InviteMailDoor; mailId: string; action: string }[] = [];
	return {
		calls,
		call: (d: InviteMailDoor, mailId: string, action: string) => {
			calls.push({ door: d, mailId, action });
			return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
		},
	};
}

test("act — a link this server did not sign is refused before the database", async () => {
	const d = door("done");
	for (
		const token of [
			null,
			"",
			"abc.def",
			(await signInviteMailToken("project_invitation", MAIL, "x".repeat(40)))!,
		]
	) {
		const result = await InviteMailLinkService.act(token, "stop", { verify, call: d.call });
		assertEquals([result.ok, result.status, result.message], [
			false,
			404,
			INVITE_MAIL_COPY.invalid,
		]);
	}
	assertEquals(d.calls.length, 0);
});

test("act — a seat link's report goes to the seat-link door and says it was withdrawn", async () => {
	const d = door("done");
	const seat = await signInviteMailToken("seat_share", MAIL, SECRET);
	const result = await InviteMailLinkService.act(seat, "wrong_recipient", { verify, call: d.call });
	assertEquals(d.calls, [{
		door: { schema: "projects", fn: "act_on_seat_link_mail" },
		mailId: MAIL,
		action: "wrong_recipient",
	}]);
	assertEquals([result.ok, result.message], [true, INVITE_MAIL_COPY.reported]);
});

test("act — stop hands the signed row to the project door and says the mail has stopped", async () => {
	const d = door("done");
	const token = await signInviteMailToken("project_invitation", MAIL, SECRET);
	const result = await InviteMailLinkService.act(token, "stop", { verify, call: d.call });
	assertEquals(d.calls, [{
		door: { schema: "projects", fn: "act_on_invitation_mail" },
		mailId: MAIL,
		action: "stop",
	}]);
	assertEquals([result.ok, result.data?.answer, result.message], [
		true,
		"done",
		INVITE_MAIL_COPY.stopped,
	]);
});

test("act — a report says it was withdrawn, unless an account had already taken it", async () => {
	const token = await signInviteMailToken("project_invitation", MAIL, SECRET);
	const done = await InviteMailLinkService.act(token, "wrong_recipient", {
		verify,
		call: door("done").call,
	});
	assertEquals(done.message, INVITE_MAIL_COPY.reported);
	const taken = await InviteMailLinkService.act(token, "wrong_recipient", {
		verify,
		call: door("taken").call,
	});
	assertEquals([taken.ok, taken.message], [true, INVITE_MAIL_COPY.reportedTaken]);
	const stopTaken = await InviteMailLinkService.act(token, "stop", {
		verify,
		call: door("taken").call,
	});
	assertEquals(stopTaken.message, INVITE_MAIL_COPY.stopped);
});

test("act — a mail the door does not know is gone (410), naming nothing", async () => {
	const token = await signInviteMailToken("project_invitation", MAIL, SECRET);
	const result = await InviteMailLinkService.act(token, "stop", {
		verify,
		call: door("gone").call,
	});
	assertEquals([result.ok, result.status, result.message], [false, 410, INVITE_MAIL_COPY.gone]);
});

test("act — a failing door answers 503, and no database answers the environment's 503", async () => {
	const token = await signInviteMailToken("project_invitation", MAIL, SECRET);
	const broken = await InviteMailLinkService.act(token, "stop", {
		verify,
		call: door(new Error("boom")).call,
	});
	assertEquals([broken.status, broken.message], [503, INVITE_MAIL_COPY.unavailable]);
	const mocks = await InviteMailLinkService.act(token, "stop", {
		verify,
		call: door(new MocksForcedError("getServiceClient")).call,
	});
	assertEquals([mocks.ok, mocks.status], [false, 503]);
});

test("check — offers the button for a signed link of a kind with a door, and reads nothing", async () => {
	const token = await signInviteMailToken("project_invitation", MAIL, SECRET);
	assertEquals((await InviteMailLinkService.check(token, { verify })).data, {
		kind: "project_invitation",
	});
	assertEquals((await InviteMailLinkService.check("nope", { verify })).status, 404);
	const seat = await signInviteMailToken("seat_share", MAIL, SECRET);
	assertEquals((await InviteMailLinkService.check(seat, { verify })).data, { kind: "seat_share" });
});
