/**
 * Escrow Terms — every version, newest first (Decision #270).
 *
 * DRAFT TEXT pending legal review (owner ruling (e)). Each clause restates what the escrow engine
 * does today; the JSDoc above it names the PRODUCT_SPEC section, the `finance-model.md` section and
 * the decision it comes from. Figures are the seeded platform parameters
 * (`supabase/migrations/00005001_seed_platform_params.sql`): `platform_fee_tiers` (12% to £1,000, 10% to
 * £4,000, 8% above), `min_platform_fee_minor` £1, `client_fee_bp` 350, `client_fee_cap_minor` £50,
 * `min_stage_price_minor` £5, `min_card_payment_minor` £20, `min_withdrawal_minor` £50,
 * `pending_release_days` 7, `session_payout_hours` 24, `session_cancel_notice_hours` 24,
 * `session_late_booking_grace_minutes` 60, `submission_auto_approve_days` 14, `submission_reminder_days` 7 and
 * 13, `deadline_bonus_bp` 1000, `fair_exit_contest_hours` 48, `dispute_response_hours` 48; and the Standing
 * rungs' `clearing_days` (`00005020_seed_standing_levels.sql`).
 *
 * Version 1.0 is a reconstructed, never-published baseline — the engine as it stood on 1 August
 * 2026, so Compare has something to compare with (its `changeSummary` says so on the page); 2.0 folds
 * in the October 2026
 * rulings: the 7-day pending window (#191), the pipeline Chain Reaction (#210), per-sitting session
 * settlement (#211), the dispute timetable (#212) and the Fair Exit choice (#198), and the December
 * 2026 fee ruling (#764): the service fee, the commission and the minimum amounts. Automatic approval
 * (#599), the earned share and its contest (#594, #602), removal by the work done (#605), ticket and product
 * disputes (#548, #470) and deadline bonuses (#468) were written into it in place (#531 (A), #795).
 *
 * @module
 */
import { defineLegalVersions, type LegalClause } from "./define.ts";

// #region Shared clauses
/** PRODUCT_SPEC.md §Escrow, Wallets & Finance #2 ("No hold, no work", Decision #165) · PRODUCT_MANAGEMENT.md §3.6. */
const NO_HOLD_NO_WORK: LegalClause = {
	id: "no-hold-no-work",
	heading: "No hold, no work",
	tldr:
		"Nobody starts work on money that is not held. If the money cannot be held, the work waits.",
	body: [
		{
			type: "p",
			content:
				"A Freelancer may claim or start a ticket only once its escrow is held. If the escrow cannot be held when it falls due — there is no price, no wallet in the project's currency, or the payer cannot cover it — the claim is refused and the ticket waits as Needs funding until the payer funds it.",
		},
		{
			type: "p",
			content:
				"The payer is told when a hold is refused, with the reason and the amount. The payee is told as soon as the escrow is held.",
		},
	],
};

/** PRODUCT_SPEC.md §Escrow, Wallets & Finance #2 (lock triggers) · §Escrow Lifecycle for Tickets · Decision #197 (prepaying). */
const WHEN_ESCROW_LOCKS: LegalClause = {
	id: "when-escrow-locks",
	heading: "When money is locked",
	tldr:
		"When escrow is locked depends on the kind of work: up front for a one-off, at the claim for a pipeline, at booking for a session.",
	body: [
		{
			type: "table",
			caption: "When escrow is locked",
			head: ["Kind of work", "Escrow is locked"],
			rowHeaders: true,
			rows: [
				["One-off project or Task", "Up front, when the project or its first stage begins."],
				[
					"Pipeline",
					"When a Freelancer claims the ticket at the latest — or earlier, when the Client prepays the ticket or its whole stage.",
				],
				["Session", "When the booking is confirmed at checkout."],
			],
		},
	],
};

/** PRODUCT_SPEC.md §Escrow, Wallets & Finance #5 (Business wallets; a short pool is refused — Decision #230 (c); one spend gate — Decision #240). */
const BUSINESS: LegalClause = {
	id: "business-wallets",
	heading: "Paying as a Business",
	tldr:
		"A Business pays only from its own wallet or its own card, within the limits its owner sets. A shortfall is never made up from a person.",
	body: [
		{
			type: "list",
			items: [
				"A Business pays only from its wallet, or with a card saved to the Business by a member with billing rights. A personal card cannot pay for a Business purchase.",
				"When the Business wallet holds less than a payment needs, the payment is refused. Members who may add money are offered a way to contribute; no personal card is charged.",
				"Every payment from a Business wallet checks its business verification, the acting member's spending limit and the approval threshold, and counts against that member once.",
			],
		},
	],
};

// #endregion

// #region Version 2.0 clauses
/**
 * PRODUCT_SPEC.md §Escrow, Wallets & Finance (intro, #2 "Escrow is a Locked state") · Decision #125 (ledger of
 * record) · finance-model.md §1.1 (the service fee held with the price, the commission out of it — Decision #764)
 * and §13 (a deadline bonus held in the same escrow — Decision #468).
 */
const WHAT_ESCROW_IS_V2: LegalClause = {
	id: "what-escrow-is",
	heading: "What escrow means on Projective",
	tldr:
		"Money in escrow belongs to neither side. Projective holds it on its ledger until the work it pays for is approved or the agreement ends.",
	body: [
		{
			type: "p",
			content:
				"Escrow is money set aside for a specific piece of work: its price, Projective's service fee on that price, and any deadline bonus the Client offers. While it is held, it belongs to neither the Client nor the Freelancer: Projective holds it on its own ledger, and releases it only under these terms.",
		},
		{
			type: "p",
			content:
				"Projective is the ledger of record for every wallet, escrow and release. Stripe processes card payments and payouts; it does not decide when escrow is released.",
		},
		{
			type: "dl",
			items: [
				{
					term: "Payer",
					definition:
						"Whoever funds the escrow: the Client, or the Business the work is billed to.",
				},
				{
					term: "Payee",
					definition: "Whoever the escrow is released to: the Freelancer or Team doing the work.",
				},
				{
					term: "Release",
					definition: "Paying the price of the work to the payee, less Projective's commission.",
				},
				{
					term: "Refund",
					definition: "Returning held escrow to the payer's wallet, service fee included.",
				},
			],
		},
	],
};

/**
 * PRODUCT_SPEC.md §Escrow, Wallets & Finance #5 (money leaves only to a verified payout account — Decision
 * #202) · finance-model.md §13 (`min_withdrawal_minor`, no withdrawal fee, no minimum on a closing wallet:
 * `finance.fn_wallet_closing` — Decision #764).
 */
const WITHDRAWALS_V2: LegalClause = {
	id: "withdrawals",
	heading: "Withdrawing your money",
	tldr:
		"Money leaves Projective only to your own verified payout account. There is no withdrawal fee, and the smallest withdrawal is £50.",
	body: [
		{
			type: "p",
			content:
				"You can withdraw available money to a Stripe payout account on file in your name. Projective charges no fee for a withdrawal. The smallest withdrawal is £50, or a fixed amount worth about the same in another currency. While your account is being deleted there is no minimum: you can withdraw everything that is left. Your wallet is debited when the withdrawal starts and credited back if Stripe refuses it.",
		},
	],
};

/**
 * PRODUCT_SPEC.md §Ticket Lifecycle — Deletion Protocol · Freelancer Removal Mid-Ticket · Decision #605
 * (removal and deletion follow the work: `projects.fn_ticket_exit_plan`, `fn_ticket_close_with_history`,
 * `delete_ticket` in `supabase/migrations/00001120_*`; `remove_project_member` and a stage's archive in
 * `00001130_*`) · finance-model.md §3 ("One ticket, not the whole stage").
 */
const REMOVAL_V2: LegalClause = {
	id: "removal-and-deletion",
	heading: "Removing a Freelancer or deleting a ticket",
	tldr:
		"Removing a Freelancer from a ticket, or deleting it, refunds the payer in full if work has not started. Once it has, the Freelancer is paid what the work has earned, as in a Fair Exit.",
	body: [
		{
			type: "list",
			items: [
				"Before work starts on a ticket, any escrow held or prepaid for it is refunded to the payer in full, service fee included, and the Freelancer is paid nothing.",
				"Once work is in progress or waiting for review, the ticket ends with a Fair Exit at the share its work has earned, and the Freelancer has the same 48 hours to contest it. A Client who wants to pay more ends the ticket with a Fair Exit first.",
				"After a removal, the ticket goes back to New for someone else to claim. A deleted ticket closes as cancelled and its history is kept, unless nothing had ever happened on it.",
				"Archiving a stage settles each of its open tickets as if it were deleted.",
				"The Client sees what happens to each ticket's money before confirming. None of this is possible while a dispute about the ticket's payment is open.",
			],
		},
	],
};

/**
 * Decision #479 (one settle-first door, `projects.fn_settle_project_escrow` in
 * `supabase/migrations/00001150_functions_projects_stage_funding_submissions.sql`; `cancel_project`
 * refuses an open dispute (PD409) and a session's held sitting escrow (PF409); `set_project_status`
 * refuses Cancelled or Archived while escrow is held) · Decision #594 ruling 2 (claimed work waits out the
 * contest window, whose money counts as settled: `fn_project_cancel_blocked`) · Decision #602 (the floor).
 */
const CANCELLING_V2: LegalClause = {
	id: "cancelling-a-project",
	heading: "Cancelling a project",
	tldr:
		"Cancelling a project deals with its money first. Money for unclaimed work is refunded at once. Claimed work ends with a Fair Exit, so its payments wait 48 hours before they settle.",
	body: [
		{
			type: "list",
			ordered: true,
			marker: "lower-alpha",
			items: [
				"While any escrow is held for a project, its status cannot simply be changed to cancelled or archived. Cancelling the project deals with the money first, as follows.",
				"Escrow held for a ticket nobody has claimed, and anything prepaid for a later stage, is refunded to the payer in full at once.",
				"Each stage with claimed work ends with a Fair Exit. The person cancelling sees what each share would pay and chooses one for each stage, and no ticket is paid less than its work has earned.",
				"The project then closes as cancelled, with its open tickets and stages. Payments for claimed work stay held for the 48 hours in which they can be contested, and settle after that.",
				"A project cannot be cancelled this way while a dispute about money it holds is open, while a session sitting's escrow is still held, or while a stage is being paid. A payment already waiting out a Fair Exit does not prevent it, contested or not.",
			],
		},
	],
};

/**
 * PRODUCT_SPEC.md §Escrow, Wallets & Finance #5 (card payments kept, Decision #200; chargebacks,
 * Decision #126) · §The Claim-and-Commit Protocol (Pipelines) — Claim Expiry (TTL) (`claim_ttl_minutes`
 * 1440; Decision #516: `projects.fn_release_expired_claims` re-arms an escrow prepaid before the claim
 * and refunds any other) · Decision #428 (`finance.fn_sweep_expired_prepaid_escrows`:
 * `prepaid_project_ttl_hours` 168, `prepaid_service_ttl_hours` 120) · Decision #337 ruling M3 and #532 (a card
 * dispute holds the payee's money still clearing: `finance.fn_open_chargeback`, `record_dispute_closed`; the
 * held escrows of a card-paid checkout are not frozen yet, PRD-F26).
 */
const REFUNDS_V2: LegalClause = {
	id: "refunds-and-chargebacks",
	heading: "Refunds and card disputes",
	tldr:
		"Refunds go back to the payer's wallet. A claim left unstarted for 24 hours lapses. Money prepaid for a ticket nobody claims comes back after a week. A card payment that arrives is always kept.",
	body: [
		{
			type: "list",
			ordered: true,
			marker: "lower-alpha",
			items: [
				"A refund returns held escrow to the payer's wallet, service fee included. Projective keeps nothing from a refund.",
				"If a Freelancer claims a ticket but does not start it within 24 hours, the claim lapses and the Freelancer is paid nothing. If the payer had prepaid the ticket before it was claimed, the money stays held and the ticket goes back to the pool for someone else to claim; otherwise its escrow is refunded to the payer in full.",
				"Money prepaid for a ticket nobody claims is refunded to the payer in full once it has waited 7 days unclaimed, or 5 days on a ticket of a bought service.",
				"A card payment that arrives is always kept. If what it was for can no longer be completed — a price changed, or the stage moved on — the money stays in the payer's wallet and the payer is told so.",
				"If a payer disputes a card payment with their bank, the escrow it funded is frozen until the bank decides. Money it has already paid out can be held too, but only while it is still Pending.",
				"If the bank finds for the payer, escrow still held is refunded to the payer's wallet, and that amount is then taken back from it. Any more that is owed comes first from the payments held for the dispute, then from the payer's wallet.",
				"If the bank does not find for the payer, the escrow is held as before, and the payments go back to Pending and clear on their original dates.",
			],
		},
	],
};

/** PRODUCT_SPEC.md §Escrow, Wallets & Finance #2 (release triggers; the Chain Reaction — Decision #210; per-sitting sessions — Decision #211) · §Session-Based B (a detected no-show refunds; no evidence, no automatic release — Decision #343 ruling C5 (a), Decision #383 ruling R6; `finance.auto_release_session_escrow` in `supabase/migrations/00001155_functions_projects_sessions.sql`) · Decision #599 (automatic approval and its reminders: `projects.fn_auto_approve_stale_submissions`, `00001150_*`) · finance-model.md §13 and Decisions #468, #572 (the deadline bonus: `finance.fn_escrow_bonus_met`, `fn_stamp_bonus_deadline`, `tg_escrow_bonus_exit`, `00001200_*`; a ruling that releases held escrow pays a bonus that was met, #795 (b)). */
const RELEASE_V2: LegalClause = {
	id: "release",
	heading: "When money is released",
	tldr:
		"Escrow is released when the Client approves the work, or automatically if they do not respond within 14 days of it being sent. A session is released 24 hours after each sitting ends, unless a no-show is claimed or the sitting has no attendance record.",
	body: [
		{
			type: "table",
			caption: "When escrow is released",
			head: ["Kind of work", "Escrow is released"],
			rowHeaders: true,
			rows: [
				[
					"One-off project or Task",
					"When the Client approves the final deliverable, or it is approved automatically.",
				],
				[
					"Pipeline",
					"When the Client approves the ticket's work on a stage, or it is approved automatically. The ticket then moves to its next required stage.",
				],
				[
					"Session",
					"24 hours after each sitting ends, unless a no-show is claimed for that sitting or it has no attendance record.",
				],
			],
		},
		{ type: "h3", text: "If the Client does not respond" },
		{
			type: "p",
			content:
				"Work sent for review is approved automatically if 14 days pass after it was sent and the Client has neither approved it nor sent it back for changes. This applies to work whose escrow is held, and not to sessions.",
		},
		{
			type: "list",
			items: [
				"The Client is reminded 7 days and 13 days after the work is sent. On a Business's project, so is every member who may approve it. The 14 days run whether or not a reminder is read.",
				"Sending the work back for changes stops the 14 days. Each time work is sent, its own 14 days begin, and a newer version does not restart the 14 days on an earlier one still waiting for an answer.",
				"Once a stage's included revisions are used, asking for another stops the 14 days only when that revision is paid for.",
				"While a dispute about the payment is open, the work is not approved automatically. The dispute decides it.",
				"Automatic approval has the same effect as the Client's own. The escrow is released less the commission, and a pipeline ticket moves on, so its next stage's escrow may be held from the paying wallet as described under The Chain Reaction.",
				"The payment is then Pending for the full 7 days, and both sides are told.",
			],
		},
		{ type: "h3", text: "The Chain Reaction" },
		{
			type: "p",
			content:
				"When a pipeline ticket arrives at its next stage and that stage has Fund on arrival switched on (the default), its escrow is held at once from the paying wallet's current balance. If it cannot be held, the approval still stands and the earned stage is still paid; the ticket waits in the next stage as Needs funding.",
		},
		{ type: "h3", text: "Deadline bonuses" },
		{
			type: "p",
			content:
				"A Client may offer a bonus for work sent by its due date: 10% of the ticket's price on that stage, held with its escrow. No service fee or commission is charged on it.",
		},
		{
			type: "list",
			items: [
				"The bonus is paid with the release if the approved work was sent by the end of the due date, in UTC. The time the Client takes to review it does not count.",
				"The due date that counts is the one set when the Freelancer claims the ticket.",
				"If the work was sent late, or the escrow ends in a refund, a Fair Exit or a split, the whole bonus goes back to the payer.",
			],
		},
	],
};

/**
 * PRODUCT_SPEC.md §Escrow, Wallets & Finance #5 · finance-model.md §1.1 (the service fee, the commission per
 * payer and payee in brackets, the minimums — Decision #764; `finance.fn_client_fee_minor`,
 * `finance.fn_stage_fee_minor`), §1.4 (the card minimum, `finance.begin_card_payment`) and §16.4 (a negotiated
 * rate) · Decision #198 (fees on the earned share only) · Decision #187 (rounded down) · Decision #531 (A),
 * ruled 2026-11-23 (card processing costs are absorbed; `packages/backend/services/finance/stripe-rails.ts`
 * charges no Stripe fee to anyone).
 */
const FEES_V2: LegalClause = {
	id: "fees",
	heading: "Fees and minimum amounts",
	tldr:
		"The payer pays a service fee of 3.5%, up to £50, already in the total they are shown. The payee pays a commission of 12% on the first £1,000 that payer pays them, 10% from there to £4,000 and 8% above that.",
	body: [
		{
			type: "list",
			items: [
				"The payer pays a service fee of 3.5% of the price of the work, and never more than £50 on one escrow: one stage of a ticket, one session sitting or one seat. Every total shown to the payer includes it, and it is held with the price.",
				"The payee pays a commission, deducted from the price at the moment of release. It depends on how much that payer's escrows have already released to that payee: 12% on the first £1,000, 10% on the part from £1,000 to £4,000, and 8% on the part above £4,000. It is at least £1 on a release, and never more than the release itself.",
				"A rate agreed in writing with Projective may replace the commission for a particular payer. No subscription plan and no Standing changes the service fee or the commission.",
				"On a full refund nobody pays a fee. When an escrow is divided, by a Fair Exit or a ruling, the commission is charged only on the share the payee earns, Projective keeps the same proportion of the service fee, and the rest of the service fee goes back to the payer.",
				"The lowest price work can be held at is £5. The smallest card payment is £20: when less is due, the rest of the payment stays in the payer's wallet.",
				"Fees are rounded down to the smallest unit of the currency. In a currency other than pounds, each amount above is a fixed amount worth about the same.",
				"Projective pays the card processing costs: they are never added to what you pay or taken from what you are paid.",
			],
		},
	],
};

/**
 * PRODUCT_SPEC.md §Escrow, Wallets & Finance #5 (the 7-day safety window) · Decision #191 · `pending_release_days`
 * (7) · finance-model.md §7 (a Client's own approval clears in the payee's Standing days,
 * `org.standing_levels.clearing_days`, `finance.fn_clearing_days` — Decision #764) · Decisions #337 ruling M3,
 * #532 and #548 (money still clearing can be held for a dispute; cleared money is never clawed back).
 */
const PENDING_WINDOW: LegalClause = {
	id: "pending-window",
	heading: "The pending window",
	tldr:
		"Money you earn is Pending for 7 days before you can spend or withdraw it, or for fewer days at a higher Standing when the Client approves the work themselves. Money you put in yourself is available at once.",
	body: [
		{
			type: "p",
			content:
				"Earned money shows as Pending for 7 days and then becomes Available. Until then it can be neither withdrawn nor spent on Projective. This applies to:",
		},
		{
			type: "list",
			items: [
				"a released escrow, including a Team's member shares and its vault cut;",
				"a Fair Exit payout and a session payout;",
				"a product sale.",
			],
		},
		{
			type: "p",
			content:
				"When the Client approves the work themselves, the payee's Standing can shorten the wait: to 5 days at Trusted, 4 days at Expert and 3 days at Elite. Work approved automatically, session payouts, Fair Exits, rulings and product sales always wait the full 7 days.",
		},
		{
			type: "p",
			content:
				"A top-up or card payment you make yourself, a refund, a transfer and a returned payout are Available at once.",
		},
		{
			type: "p",
			content:
				"Money still Pending can be held while a dispute about it, or a card dispute over the payment that funded it, is open. Some or all of it can go back to the payer if that dispute goes against you. Once money is Available, neither kind of dispute can take it back from you.",
		},
	],
};

/** PRODUCT_SPEC.md §Session-Based — Financial Integrity & The 24-Hour Rule (every sitting is its own transaction, Decision #211) · §Session-Based B (the provider no-show refund; the no-evidence hold, Decisions #343 C5 (a), #383 R6, `session_review_hold_days` 7) · finance-model.md §4 (a late cancellation forfeits in full, the late-booking grace and paid calls, Decision #343 rulings C1, C2; leaving over a moved group sitting, Decision #344 (f)) · `projects.fn_cancel_terms` and `cancel_cohort_membership` (a provider's cancel splits a started group seat at the sittings held, #795 (c)). */
const SESSIONS_V2: LegalClause = {
	id: "sessions",
	heading: "Session bookings and cancellations",
	tldr:
		"Each one-to-one sitting is its own payment. Cancel more than 24 hours before it starts, or within an hour of a late booking, for a full refund. Otherwise it is paid to the Freelancer.",
	body: [
		{
			type: "list",
			ordered: true,
			marker: "lower-alpha",
			items: [
				"A one-to-one booking holds one escrow for each sitting, and each sitting is settled on its own times.",
				"If the Client cancels a sitting more than 24 hours before it starts, its escrow is refunded. Inside 24 hours, it is released to the Freelancer for the time they kept free. If the Client booked inside those 24 hours, they can still cancel for a full refund within 60 minutes of booking, as long as the sitting has not started.",
				"If the Freelancer cancels, every sitting not yet started is refunded to the Client at once.",
				"A cancellation never reaches back into a one-to-one sitting that has already started. Cancelling a block can therefore leave the Client partly refunded.",
				"A sitting's escrow is released 24 hours after it ends unless a no-show is claimed for it.",
				"If the attendance records show the Freelancer did not come and the Client did, the sitting is refunded to the Client without anyone having to claim it.",
				"A sitting with no attendance record is never paid out on its own: it is held, the Client is asked whether it happened, a yes releases it and a no is treated as a no-show claim. If the Client does not answer within 7 days, a Projective operator reviews it.",
				"A group seat is one payment for the whole cohort, released after its last sitting. The Client's time to cancel is measured against the cohort's first sitting, so once that has started, cancelling pays the Freelancer for the whole seat.",
				"There is one exception. If the Freelancer moves a later sitting and the Client did not vote for the move, the Client can leave before the new time. They are refunded for the sittings not yet held, and the Freelancer is paid for the others.",
				"If the Freelancer cancels a seat in a group that has already started, the sittings not yet held are refunded to the Client and the Freelancer is paid for the others. Each sitting so far must first have ended, passed its 24-hour review, and been confirmed by an attendance record, the Client or a ruling. If the Freelancer missed one, the whole seat is refunded.",
				"A paid discovery call is settled as a one-to-one sitting. If it is declined, not answered in time, or withdrawn before it is accepted, it is refunded in full.",
			],
		},
	],
};

/**
 * finance-model.md §3 (Fair Exit) · Decision #198 (the reviewer picks from a server-computed preview) ·
 * Decision #338 rulings P1, P2 and #602 (the floor: `projects.fn_fair_exit_floor`; one ticket alone:
 * `cancel_ticket_fair_exit`) · Decision #594 (the 48-hour contest: `contest_fair_exit`,
 * `fn_settle_fair_exit_ticket`) · Decision #764 (the commission on the earned share, the service fee back on
 * the rest).
 */
const FAIR_EXIT_V2: LegalClause = {
	id: "fair-exit",
	heading: "Ending a stage or ticket early (Fair Exit)",
	tldr:
		"The Client can end a stage or a ticket early with a Fair Exit. The Freelancer is paid a share of the price, never less than the work has earned, and has 48 hours to contest it. The rest goes back to the payer.",
	body: [
		{
			type: "p",
			content:
				"Whoever reviews a file-based stage for the Client may end it early, or end one ticket on it. Work stops at once. Before confirming, they see what each share would pay, and choose 0%, 25%, 50%, 75% or 100% of the price held. Each ticket is paid that share or the share its work has earned, whichever is higher.",
		},
		{ type: "h3", text: "What the work has earned" },
		{
			type: "table",
			caption: "The share a ticket has earned",
			head: ["The ticket's work", "With a due date", "Without a due date"],
			rowHeaders: true,
			rows: [
				["Approved by the Client", "100%", "100%"],
				["Waiting for review", "100%", "50%"],
				["Sent back for changes", "By time passed", "50%"],
				["Never sent", "By time passed", "0%"],
			],
		},
		{
			type: "p",
			content:
				"By time passed means 0% in the first quarter of the time, 50% up to three quarters, and 100% after that. The time runs from when work first started on the stage to the ticket's due date, or to the stage's if the ticket has none. Drafts do not count as sent.",
		},
		{ type: "h3", text: "The 48 hours to contest it" },
		{
			type: "list",
			items: [
				"Each payment stays held for 48 hours. In that time the Freelancer, or any member of the Team being paid, can contest it with a statement and files.",
				"Contesting it opens a dispute about the ticket. The payment then waits for an agreement or a ruling, as described under Disputes and no-show claims.",
				"If nobody contests it, the payment settles once the 48 hours end. The Freelancer's share, less the commission on it, is Pending for the full 7 days. The rest goes back to the payer, with the same proportion of the service fee.",
			],
		},
		{ type: "h3", text: "What else happens" },
		{
			type: "p",
			content:
				"A ticket that was prepaid but never claimed is refunded in full at once. Ending a stage closes its remaining tickets as cancelled, and anything prepaid for their later stages is refunded. Ending one ticket leaves the stage open. Both sides are told. Neither can be ended this way while a dispute about the money held for it is open.",
		},
	],
};

/**
 * PRODUCT_SPEC.md §Dispute Resolution 2–3 (the resolution lifecycle, no-show claims) · §Session-Based B
 * (the 15-minute rule) · Decision #212 · `dispute_response_hours` (48). As built in
 * `supabase/migrations/00001260_functions_finance_disputes.sql`: a no-show dispute contests one session seat
 * escrow, opened by `projects.claim_session_no_show` or the no-evidence sweep
 * (`finance.auto_release_session_escrow`); the attendance audit (`finance.fn_dispute_attendance_audit`)
 * refunds a provider no-show (`projects.fn_session_presence`, `session_presence_minutes` 15) and dismisses
 * above `dispute_dismiss_presence_pct` (80) of the time actually in the room; an operator rules
 * release, refund or split (`resolve_dispute`) and both parties are notified (`dispute.resolved`).
 * A ticket's dispute is `finance.open_ticket_dispute` (Decision #548) or a contested Fair Exit (#594), with
 * offers and a ruling settled by `fn_settle_ticket_dispute`; a product's is `open_order_line_dispute`
 * (Decision #470).
 */
const DISPUTES_V2: LegalClause = {
	id: "disputes",
	heading: "Disputes and no-show claims",
	tldr:
		"A dispute can be a no-show claim about a session sitting, a disagreement about the payment for a ticket, or a problem with a digital product. The payment waits until the two sides agree, the attendance records decide it, or a Projective operator rules.",
	body: [
		{
			type: "p",
			content:
				"A Client can claim that the Freelancer did not come to a session sitting. While the claim is open, that sitting's escrow is not released.",
		},
		{
			type: "list",
			ordered: true,
			marker: "lower-alpha",
			items: [
				"When the sitting ends, its attendance records are checked first. If the Freelancer was not in the room within the first 15 minutes and the Client came, or tried to join through Projective, the sitting is refunded. If both were in the room for more than 80% of its length, counting only the time each was actually in it, the claim is dismissed and the escrow released.",
				"Anything else, including a sitting with no attendance record, goes to the other side, who has 48 hours to respond. Once they respond, either side escalates, or the 48 hours pass, a Projective operator reviews the case.",
				"The operator may release the escrow, refund it, or split it between the two sides.",
			],
		},
		{ type: "h3", text: "Disputes about a ticket" },
		{
			type: "p",
			content:
				"Either side can raise a dispute about a ticket's payment while its work is waiting for review, or while the payment is still Pending after approval. A Freelancer who contests a Fair Exit raises one too. The payment does not move while the dispute is open.",
		},
		{
			type: "p",
			content:
				"The other side has 48 hours to respond. Until the dispute is settled, either side can offer a split of the payment, and an offer the other side accepts settles it at once. Otherwise a Projective operator reviews the case once the other side responds, either side escalates, or the 48 hours pass, and may release the payment, refund it, or split it. If escrow still held is refunded or split, the ticket closes as cancelled.",
		},
		{ type: "h3", text: "Problems with a digital product" },
		{
			type: "p",
			content:
				"A buyer can report a downloaded product that is faulty or did not arrive, once for each purchase, while the sale is still Pending. The seller's earnings are held, and the seller can add a statement. A Projective operator then either refunds the buyer in full or lets the earnings clear as usual. Projective's support team handles a sale that has already cleared, or that was paid for on account or in another currency.",
		},
		{ type: "h3", text: "Rulings" },
		{
			type: "p",
			content: "An operator's ruling is final on Projective, and both sides are told it.",
		},
	],
};
// #endregion

// #region Version 1.0 clauses
/** PRODUCT_SPEC.md §Escrow, Wallets & Finance (intro, #2 "Escrow is a Locked state") · Decision #125 (ledger of record). */
const WHAT_ESCROW_IS_V1: LegalClause = {
	id: "what-escrow-is",
	heading: "What escrow means on Projective",
	tldr:
		"Money in escrow belongs to neither side. Projective holds it on its ledger until the work it pays for is approved or the agreement ends.",
	body: [
		{
			type: "p",
			content:
				"Escrow is money set aside for a specific piece of work. While it is held, it belongs to neither the Client nor the Freelancer: Projective holds it on its own ledger, and releases it only under these terms.",
		},
		{
			type: "p",
			content:
				"Projective is the ledger of record for every wallet, escrow and release. Stripe processes card payments and payouts; it does not decide when escrow is released.",
		},
		{
			type: "dl",
			items: [
				{
					term: "Payer",
					definition:
						"Whoever funds the escrow: the Client, or the Business the work is billed to.",
				},
				{
					term: "Payee",
					definition: "Whoever the escrow is released to: the Freelancer or Team doing the work.",
				},
				{
					term: "Release",
					definition: "Paying held escrow to the payee, less the platform fee.",
				},
				{
					term: "Refund",
					definition: "Returning held escrow to the payer's wallet, with no fee.",
				},
			],
		},
	],
};

/** PRODUCT_SPEC.md §Escrow, Wallets & Finance #5 (money leaves only to a verified payout account — Decision #202) · finance-model.md §13 (the minimum as first written). */
const WITHDRAWALS_V1: LegalClause = {
	id: "withdrawals",
	heading: "Withdrawing your money",
	tldr: "Money leaves Projective only to your own verified payout account.",
	body: [
		{
			type: "p",
			content:
				"You can withdraw available money to a Stripe payout account on file in your name. Each currency has a minimum withdrawal of about £10. Your wallet is debited when the withdrawal starts and credited back if Stripe refuses it.",
		},
	],
};

/** PRODUCT_SPEC.md §Escrow, Wallets & Finance #5 (card payments kept, Decision #200; chargebacks, Decision #126) · §The Claim-and-Commit Protocol (Pipelines) — Claim Expiry (TTL) (`claim_ttl_minutes` 1440, as first written: every lapsed claim refunded). */
const REFUNDS_V1: LegalClause = {
	id: "refunds-and-chargebacks",
	heading: "Refunds and card disputes",
	tldr:
		"Refunds go back to the payer's wallet. A claim left unstarted for 24 hours lapses and is refunded. A card payment that arrives is always kept.",
	body: [
		{
			type: "list",
			ordered: true,
			marker: "lower-alpha",
			items: [
				"A refund returns held escrow to the payer's wallet. No platform fee is charged on a refund.",
				"If a Freelancer claims a ticket but does not start it within 24 hours, the claim lapses: the ticket goes back to the backlog, its escrow is refunded to the payer in full, and the Freelancer is paid nothing.",
				"A card payment that arrives is always kept. If what it was for can no longer be completed — a price changed, or the stage moved on — the money stays in the payer's wallet and the payer is told so.",
				"If a payer's bank wins a card dispute, the escrow that card payment funded (if still held) is refunded to the payer's wallet, and the disputed amount is then taken back from that wallet.",
			],
		},
	],
};

/** PRODUCT_SPEC.md §Ticket Lifecycle — Deletion Protocol · Freelancer Removal Mid-Ticket (as first written, before prepaying). */
const REMOVAL_V1: LegalClause = {
	id: "removal-and-deletion",
	heading: "Removing a Freelancer or deleting a ticket",
	tldr:
		"Removing a Freelancer from a ticket they hold, or deleting a ticket they claimed, pays them the escrow already held for it in full. A claim that simply lapses is different: see Refunds.",
	body: [
		{
			type: "list",
			items: [
				"Deleting a ticket nobody has claimed moves no money: no escrow is held for it yet.",
				"Deleting a ticket after it was claimed releases its held escrow to the Freelancer in full, and the payer is charged nothing more.",
				"Removing a Freelancer from a stage or project while they hold a claimed ticket releases that ticket's escrow to them in full, and the ticket goes back to New for someone else to claim.",
			],
		},
	],
};

/** PRODUCT_SPEC.md §Escrow, Wallets & Finance #2 (release triggers as first written). */
const RELEASE_V1: LegalClause = {
	id: "release",
	heading: "When money is released",
	tldr: "Escrow is released when the Client approves the work, or 24 hours after a session ends.",
	body: [
		{
			type: "table",
			caption: "When escrow is released",
			head: ["Kind of work", "Escrow is released"],
			rowHeaders: true,
			rows: [
				["One-off project or Task", "When the Client approves the final deliverable."],
				["Pipeline", "When the Client approves the ticket's work on a stage."],
				["Session", "24 hours after the session ends, unless a no-show is claimed."],
			],
		},
	],
};

/** finance-model.md §1.1 (the 5% service fee as first written). */
const FEES_V1: LegalClause = {
	id: "fees",
	heading: "The platform fee",
	tldr: "Projective keeps 5% of every release, taken from the payee when the money is released.",
	body: [
		{
			type: "list",
			items: [
				"The platform fee is 5% of each release, deducted from the payee at the moment of release.",
				"Card processing costs are passed through at cost.",
				"No fee is charged on a refund.",
			],
		},
	],
};

/** PRODUCT_SPEC.md §Session-Based — The 24-Hour Rule (before per-sitting settlement). */
const SESSIONS_V1: LegalClause = {
	id: "sessions",
	heading: "Session bookings and cancellations",
	tldr:
		"Cancel more than 24 hours before a session for a refund; inside 24 hours it is paid to the Freelancer.",
	body: [
		{
			type: "list",
			ordered: true,
			marker: "lower-alpha",
			items: [
				"If the Client cancels more than 24 hours before the session, the escrow is refunded. Inside 24 hours, it is released to the Freelancer for the time they kept free.",
				"If the Freelancer cancels, the escrow is refunded to the Client at once.",
				"The escrow is released 24 hours after the session ends unless a no-show is claimed.",
			],
		},
	],
};

/** finance-model.md §3 (the duration-based split as first written). */
const FAIR_EXIT_V1: LegalClause = {
	id: "fair-exit",
	heading: "Ending a stage early (Fair Exit)",
	tldr: "A stage ended early is split by how much of its time had passed.",
	body: [
		{
			type: "table",
			caption: "Fair Exit splits",
			head: ["Time passed", "Outcome"],
			rowHeaders: true,
			rows: [
				["Less than 25% of the stage", "The payer is refunded in full."],
				["25% to 75% of the stage", "The held escrow is split 50/50."],
				["More than 75% of the stage", "The held escrow is released to the Freelancer."],
			],
		},
	],
};

/** PRODUCT_SPEC.md §Dispute Resolution (as first written). */
const DISPUTES_V1: LegalClause = {
	id: "disputes",
	heading: "Disputes and no-show claims",
	tldr: "A dispute freezes the evidence. If the two sides cannot settle it, Projective decides.",
	body: [
		{
			type: "p",
			content:
				"When a dispute is raised, Projective takes an unchangeable snapshot of the work. The two sides first try to settle it between them; if they cannot, Projective reviews the snapshot and may release the escrow, refund it, or split it.",
		},
	],
};
// #endregion

/** The Escrow Terms, newest version first. */
export const ESCROW_TERMS_VERSIONS = defineLegalVersions([
	{
		id: "escrow-terms",
		slug: "escrow-terms",
		title: "Escrow Terms",
		summary:
			"How money for work is held, released, refunded and split on Projective: lock points, fees and minimum amounts, the pending window, sessions, Fair Exit and disputes.",
		version: "2.0",
		updatedAt: "2026-12-22",
		effectiveDate: "2026-10-17",
		reviewedAt: null,
		changeSummary:
			"Replaces the platform fee with a service fee for the payer and a commission for the payee, raises the smallest withdrawal to £50, adds the pending window and the Chain Reaction, settles sessions per sitting, lets the reviewer choose a Fair Exit share above what the work has earned, sets the dispute timetable, approves work automatically after 14 days without an answer, refunds a removal made before work starts, and covers disputes about tickets and digital products, deadline bonuses and late-booked sessions.",
		sections: [
			WHAT_ESCROW_IS_V2,
			NO_HOLD_NO_WORK,
			WHEN_ESCROW_LOCKS,
			RELEASE_V2,
			FEES_V2,
			PENDING_WINDOW,
			SESSIONS_V2,
			FAIR_EXIT_V2,
			REMOVAL_V2,
			CANCELLING_V2,
			DISPUTES_V2,
			REFUNDS_V2,
			BUSINESS,
			WITHDRAWALS_V2,
		],
	},
	{
		id: "escrow-terms",
		slug: "escrow-terms",
		title: "Escrow Terms",
		summary:
			"How money for work is held, released, refunded and split on Projective: lock points, the platform fee, sessions, Fair Exit and disputes.",
		version: "1.0",
		updatedAt: "2026-07-28",
		effectiveDate: "2026-08-01",
		reviewedAt: null,
		changeSummary:
			"A reconstructed baseline, never published: the rules as they stood on 1 August 2026, kept so later versions can be compared with it.",
		sections: [
			WHAT_ESCROW_IS_V1,
			NO_HOLD_NO_WORK,
			WHEN_ESCROW_LOCKS,
			RELEASE_V1,
			FEES_V1,
			SESSIONS_V1,
			FAIR_EXIT_V1,
			REMOVAL_V1,
			DISPUTES_V1,
			REFUNDS_V1,
			BUSINESS,
			WITHDRAWALS_V1,
		],
	},
]);
