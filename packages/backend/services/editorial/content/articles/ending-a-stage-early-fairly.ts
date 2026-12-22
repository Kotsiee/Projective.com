import type { EditorialArticleRecord } from "@projective/types/editorial";
import { COVER_IN_MOTION } from "./covers.ts";

/** "Ending a stage early, fairly" — escrow & trust. */
export const ENDING_A_STAGE_EARLY_FAIRLY: EditorialArticleRecord = {
	slug: "ending-a-stage-early-fairly",
	title: "Ending a stage early, fairly",
	standfirst:
		"Not every stage should be finished. Priorities change, briefs turn out to be wrong, people get ill. A Fair Exit lets a client end a stage in the open, with a split set by the work already done and time for the freelancer to contest it.",
	topics: ["escrow-and-trust", "agile-delivery"],
	cover: COVER_IN_MOTION,
	authorSlug: "projective-editorial",
	status: "published",
	publishedAt: "2026-10-14T08:00:00Z",
	updatedAt: "2026-12-22T08:00:00Z",
	sections: [
		{
			id: "stopping-is-normal",
			heading: "Stopping is normal",
			body: [
				{
					type: "p",
					content:
						"Projects change shape. A client discovers halfway through a design stage that the product is being renamed; a pilot is cancelled; a freelancer's circumstances change. None of this is anyone's fault, and treating every early ending as a dispute poisons a working relationship that might otherwise continue on the next stage.",
				},
				{
					type: "p",
					content:
						"What makes an early ending fair is that the work already done sets the least the freelancer is paid, by a rule both sides can read, and that the freelancer has time to disagree. Nobody chases an invoice or argues over a refund request.",
				},
			],
		},
		{
			id: "the-three-tiers",
			heading: "How the split works",
			body: [
				{
					type: "p",
					content: [
						"The person reviewing a stage can end it from the stage's Submissions with ",
						{ type: "strong", text: "End Stage (Fair Exit)" },
						", or end one ticket from its menu with ",
						{ type: "strong", text: "End this ticket" },
						". They choose 0%, 25%, 50%, 75% or 100%, after a preview of what each would pay. Each ticket is paid that share or the share its work has already earned, whichever is higher.",
					],
				},
				{
					type: "table",
					head: ["The ticket's work", "With a due date", "Without a due date"],
					rows: [
						["Approved by the client", "100%", "100%"],
						["Waiting for review", "100%", "50%"],
						["Sent back for changes", "By time passed", "50%"],
						["Never sent", "By time passed", "0%"],
					],
					caption: "The share each ticket has earned: the least it is paid.",
					rowHeaders: true,
				},
				{
					type: "p",
					content:
						"By time passed means 0% in the first quarter of the time, 50% up to three quarters, and 100% after that. The time runs from when work first started on the stage to the ticket's due date, or to the stage's if the ticket has none.",
				},
				{
					type: "callout",
					tone: "note",
					title: "A worked example",
					body: [
						{
							type: "p",
							content:
								"A client and a freelancer are on their first stage together. Its price is £1,000, and the client paid £1,035 with the 3.5% service fee in it. It is ended at 50%. The freelancer's earned share is £500; the 12% commission on it is £60, so £440 reaches them. The client gets back £517.50: the other £500, and £17.50 of the service fee. Both fees are only ever charged on the share that was earned.",
						},
					],
				},
				{
					type: "p",
					content:
						"Work stops at once, but the money waits 48 hours. In that time the freelancer can contest the share, which opens a dispute on that payment. If they don't, their share is paid out as Pending, less the commission, and the rest goes back to the client.",
				},
				{
					type: "p",
					content:
						"A team's share is split by its own stored rule, exactly as a normal release would be. A ticket that was prepaid but never claimed comes back to the client whole, because nobody earned any of it. The stage's remaining tickets close as cancelled, and both sides are told.",
				},
			],
		},
		{
			id: "choosing-a-tier-honestly",
			heading: "Choosing a share honestly",
			body: [
				{
					type: "p",
					content:
						"The work sets the least you pay. Paying more is your judgement, and a few questions make it a fair one:",
				},
				{
					type: "list",
					items: [
						"How far did the work get? Count delivered drafts and checked-off checklist items, not hours.",
						"What can you keep using? Drafts and files you will build on are value received.",
						"Whose change of plan was it? An ending caused by the client's change of direction deserves a more generous share.",
						"What did the stage cost the freelancer in time they could have sold elsewhere?",
					],
				},
				{
					type: "p",
					content:
						"Say which share you intend in the stage's room before you confirm it. The preview makes the numbers transparent; a sentence of reasoning makes the decision feel like a conversation rather than a verdict.",
				},
			],
		},
		{
			id: "other-ways-work-ends",
			heading: "Other ways work ends",
			body: [
				{
					type: "p",
					content:
						"A Fair Exit is the deliberate ending. The platform has fixed rules for the others:",
				},
				{
					type: "dl",
					items: [
						{
							term: "A parked claim",
							definition:
								"A ticket claimed but never started expires after its time limit (24 hours by default), and the freelancer is paid nothing. Escrow held when it was claimed is refunded to the client in full and the ticket returns to the backlog. Escrow the client paid before anyone claimed it stays held, and the ticket goes back on the board, still funded, for the next freelancer.",
						},
						{
							term: "Removal mid-ticket",
							definition:
								"If the freelancer has not started work, the escrow goes back to the client in full. If they have, they are paid the share the work has earned, with the same 48 hours to contest it. Either way, the ticket returns to the backlog for someone else.",
						},
						{
							term: "A deleted ticket",
							definition:
								"The same rule applies: a full refund to the client before work starts, and the share the work has earned to the freelancer after that.",
						},
						{
							term: "A cancelled session",
							definition:
								"Cancelled by the client more than 24 hours ahead, or within an hour of a late booking: refunded. Inside 24 hours: paid to the freelancer for the time they reserved. Cancelled by the freelancer: every session not yet held is refunded.",
						},
					],
				},
			],
		},
		{
			id: "when-you-disagree",
			heading: "When you disagree",
			body: [
				{
					type: "p",
					content:
						"For a session, disagreement has a defined path. An attendee who reports a no-show opens a dispute, and the sitting's payment stays held while it runs. The conferencing logs are checked first: if the provider never joined, the attendee is refunded; if both were present for most of the session, the claim is dismissed. When the logs cannot settle it, the provider has 48 hours to respond before the case goes to a Projective reviewer, who can release the payment, refund it or split it.",
				},
				{
					type: "quote",
					content:
						"A dispute is never deleted, and a ruling is final: the record of what happened stays with the work.",
				},
				{
					type: "p",
					content:
						"For a deliverable stage, the honest first step is the stage's own room. Most disagreements about a stage are disagreements about its checklist, and most of those end in a revision or a Fair Exit both sides can live with. If talking doesn't settle it, either side can raise a dispute while the work is waiting for review or its payment is still Pending.",
				},
			],
		},
		{
			id: "ending-well",
			heading: "Ending well",
			body: [
				{
					type: "list",
					ordered: true,
					items: [
						"Decide early. A stage ended at a quarter of the way through costs everyone less than one ended at the deadline.",
						"Explain the share in the stage's room before you confirm it.",
						"Agree in writing what happens to the drafts already delivered.",
						"If the relationship is sound, say so — the next stage can start the same day.",
					],
				},
				{
					type: "p",
					content: [
						"Ending a stage fairly depends on the money having been held properly from the start. ",
						{ type: "link", href: "/articles/no-hold-no-work", text: "No hold, no work" },
						" explains how.",
					],
				},
			],
		},
	],
};
