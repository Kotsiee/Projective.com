import { assertEquals } from "@std/assert";
import {
	reviewRefusal,
	toClientTrustWarning,
	toReviewables,
	toReviewViewers,
} from "./reviews-model.ts";
import { test } from "@projective/testing";

// #region Refusals
test("reviews: every door refusal maps to its own status and keeps the database's sentence", () => {
	const cases: Array<[string, number]> = [
		["PT404", 404],
		["PT403", 403],
		["PM403", 403],
		["42501", 403],
		["PT409", 409],
		["PT410", 410],
		["PT422", 422],
		["22023", 422],
		["PT428", 428],
	];
	for (const [code, status] of cases) {
		const r = reviewRefusal({ code, message: "review refused: the review window closed" });
		assertEquals(r.ok, false);
		assertEquals(r.status, status, code);
		assertEquals(r.message, "The review window closed.", code);
	}
});

test("reviews: an unknown failure is a 503, never the raw error", () => {
	const r = reviewRefusal({ code: "XX000", message: "relation does not exist" });
	assertEquals(r.status, 503);
	assertEquals(r.message, "We couldn't reach reviews just now. Try again in a moment.");
});
// #endregion

// #region Reads
test("reviews: the viewer's actions are keyed by review and recased", () => {
	const out = toReviewViewers([{
		id: "11111111-1111-4111-8111-111111111111",
		can_edit: true,
		can_withdraw: true,
		can_reply: false,
		can_edit_reply: false,
		edit_href: "/projects/prj-abcdefghjk?review=prj-abcdefghjk",
	}]);
	assertEquals(out["11111111-1111-4111-8111-111111111111"], {
		canEdit: true,
		canReply: false,
		canEditReply: false,
		editHref: "/projects/prj-abcdefghjk?review=prj-abcdefghjk",
		canReport: false,
	});
});

test("reviews: Report is offered on a review the viewer did not write, never on their own (T&S R2)", () => {
	const row = {
		id: "11111111-1111-4111-8111-111111111111",
		can_edit: false,
		can_reply: true,
		can_edit_reply: false,
		edit_href: null,
	};
	const theirs = toReviewViewers([{ ...row, can_withdraw: false }]);
	const mine = toReviewViewers([{ ...row, can_withdraw: true }]);
	assertEquals(theirs[row.id].canReport, true);
	assertEquals(mine[row.id].canReport, false);
});

test("reviews: a reviewable with no avatar maps to a null avatar, and junk input to nothing", () => {
	const items = toReviewables([{
		anchor_kind: "project",
		anchor_id: "22222222-2222-4222-8222-222222222222",
		target_type: "freelancer",
		target_id: "33333333-3333-4333-8333-333333333333",
		target: { name: "Juno Park", handle: "@juno", avatar: null },
		opened_at: "2026-11-16T10:00:00Z",
		closes_at: "2026-12-16T10:00:00Z",
		open: true,
		review: null,
	}]);
	assertEquals(items.length, 1);
	assertEquals(items[0].target?.avatar, null);
	assertEquals(toReviewables(null), []);
});
// #endregion

test("reviews-model: the trust warning maps both answers, and the missing consent is a 428", () => {
	assertEquals(toClientTrustWarning({ warned: false }), {
		warned: false,
		score: null,
		reviewCount: null,
		reviewsHref: null,
		acknowledged: false,
	});
	assertEquals(
		toClientTrustWarning({
			warned: true,
			score: 2.71,
			review_count: 5,
			reviews_href: "/@atlaslabs/reviews",
			acknowledged: false,
		}),
		{
			warned: true,
			score: 2.71,
			reviewCount: 5,
			reviewsHref: "/@atlaslabs/reviews",
			acknowledged: false,
		},
	);
	assertEquals(reviewRefusal({ code: "PT428", message: "refused: acknowledge first" }).status, 428);
});

// #region Public copy (T&S P2a, #634)
test("reviewRefusal: public copy in a review or a reply is a 422 on its field", () => {
	const review = reviewRefusal({
		code: "22023",
		message: "comment: Public text can't include email addresses.",
		details: "comment",
		hint: "public_copy",
	});
	assertEquals([review.status, review.errors], [422, {
		comment: "Public text can't include email addresses.",
	}]);
	assertEquals(
		reviewRefusal({
			code: "22023",
			message: "reply_comment: Public text can't include phone numbers.",
			details: "reply_comment",
			hint: "public_copy",
		}).errors,
		{ body: "Public text can't include phone numbers." },
	);
});
// #endregion
