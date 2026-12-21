import type { HelpCentreArticle } from "@projective/types/editorial";
import { helpArticle } from "./define.ts";

/** The `getting-started` category's articles, in reading order. */

/**
 * What Projective is. Grounded in PRODUCT_SPEC §Features → Stage-Based Projects (stages, escrow,
 * CREATE), §Projects & Services and §Escrow, Wallets & Finance.
 */
const whatIsProjective = helpArticle({
	slug: "what-is-projective",
	category: "getting-started",
	position: 0,
	title: "What is Projective?",
	summary:
		"Projective is a place to hire freelancers and teams, or to work as one, where every project is split into stages and the money for each stage is held safely until the work is approved.",
	roles: ["client", "freelancer", "team", "business"],
	startHere: ["client", "freelancer", "business"],
	related: ["choose-a-project-type", "what-is-escrow", "hire-your-first-freelancer"],
	sections: [
		{
			id: "the-idea",
			heading: "The idea in one minute",
			body: [
				{
					type: "p",
					content:
						"Most freelance work goes wrong in the middle: the brief drifts, nobody is sure what has been paid for, and the person doing the work carries all the risk. Projective breaks every project into stages — a design stage, a build stage, a launch stage — and treats each one as its own small agreement.",
				},
				{
					type: "p",
					content: [
						"Before work on a stage starts, the client's money for it is put in ",
						{ type: "strong", text: "escrow" },
						": Projective holds it, and it belongs to neither side yet. When the client accepts the work, the money is released to the freelancer. Nobody works for free, and nobody pays for work they have not seen.",
					],
				},
			],
		},
		{
			id: "who-it-is-for",
			heading: "Who it is for",
			body: [
				{
					type: "dl",
					items: [
						{
							term: "Client",
							definition:
								"Anyone who hires: post a project, invite people to it, or buy a service a freelancer has packaged up.",
						},
						{
							term: "Freelancer",
							definition:
								"Anyone who works: apply to projects, sell services and digital products, and get paid stage by stage.",
						},
						{
							term: "Team",
							definition:
								"Freelancers who work together under one name, with earnings split between members automatically.",
						},
						{
							term: "Business",
							definition:
								"A company that hires: several colleagues share one wallet, with roles that decide who can hire and who can spend.",
						},
					],
				},
				{
					type: "p",
					content:
						"One account can be more than one of these. A client can become a freelancer at any time, and anyone aged 18 or over can create or join a business.",
				},
			],
		},
		{
			id: "what-a-stage-is-for",
			heading: "What every stage is for",
			body: [
				{
					type: "p",
					content:
						"Each stage is labelled with what it sets out to do, so both sides agree on what “done” means:",
				},
				{
					type: "list",
					items: [
						"Create — making something: a design, code, copy.",
						"Run — keeping something going: hosting, posting, monitoring.",
						"Educate — teaching: tutoring or lessons.",
						"Advise — guidance: a review, a strategy, a second opinion.",
						"Test — checking something works: QA, audits, user tests.",
						"Empower — handing over: documentation, onboarding, training.",
					],
				},
			],
		},
	],
});

/**
 * The three project types. Grounded in PRODUCT_SPEC §Projects & Services → The Three Work Flows
 * (Decisions #117, #143). Read from the code: the create modal (`ProjectCreateModal.tsx`) offers
 * Task · One-off · Pipeline, the three types the owner confirmed (Decision #275 (c)).
 */
const chooseAProjectType = helpArticle({
	slug: "choose-a-project-type",
	category: "getting-started",
	position: 1,
	title: "Task, One-off or Pipeline: which project type fits?",
	summary:
		"A Task is one deliverable for one price, a One-off is a finite piece of work carried through a few milestone stages, and a Pipeline is a board of tickets for continuous work.",
	roles: ["client", "business"],
	startHere: ["client"],
	related: [
		"delivery-models",
		"create-a-project",
		"stages-and-tickets",
		"what-locks-after-hiring",
	],
	sections: [
		{
			id: "the-three-types",
			heading: "The three types",
			body: [
				{
					type: "table",
					head: ["Type", "Use it for", "How it looks"],
					rowHeaders: true,
					rows: [
						[
							"Task",
							"One deliverable for one price — a logo, a bug fix, a short article.",
							"One stage holding one ticket, and one shared Discussion room. No timeline or calendar.",
						],
						[
							"One-off",
							"A finite project carried through milestones — a website in design, build and launch stages.",
							"One master ticket moving through a run of stages, shown on a timeline.",
						],
						[
							"Pipeline",
							"Ongoing work that keeps arriving — content production, maintenance, a product backlog.",
							"Many tickets moving through stages on a board.",
						],
					],
				},
			],
		},
		{
			id: "how-to-choose",
			heading: "How to choose",
			body: [
				{
					type: "list",
					items: [
						"If you can describe the whole job in one sentence and pay for it once, choose a Task.",
						"If the job has a clear end but happens in steps you want to approve one at a time, choose a One-off.",
						"If you will keep adding work for weeks or months, choose a Pipeline.",
					],
				},
				{
					type: "callout",
					tone: "note",
					title: "Sessions are sold, not posted",
					body: [
						{
							type: "p",
							content:
								"Live calls, lessons and consultations are sessions. A freelancer packages them as a service, and you book them from their listing — you do not create a session project yourself.",
						},
					],
				},
			],
		},
		{
			id: "changing-your-mind",
			heading: "Changing your mind later",
			body: [
				{
					type: "p",
					content: [
						"You can change a project's type while you are setting it up. Once the first freelancer has joined, the type is fixed, because they agreed to that shape of work. See ",
						{
							type: "link",
							href: "/help/projects-and-stages/what-locks-after-hiring",
							text: "what you can still change after someone is hired",
						},
						".",
					],
				},
			],
		},
	],
});

/**
 * The three discovery paths. Grounded in PRODUCT_SPEC §The Hiring Process → 1. Discovery Paths
 * (applications, invitations — the 48-day re-invitation lockout and the 10-per-10-minutes cap — and
 * Discovery & Courtesy Calls), and §Proposal allowances.
 */
const hireYourFirstFreelancer = helpArticle({
	slug: "hire-your-first-freelancer",
	category: "getting-started",
	position: 2,
	title: "How hiring works: invitations, applications and calls",
	summary:
		"You can invite someone you found on Explore, accept a freelancer who applied to your project, or book a short call first — and every hire is agreed one stage at a time.",
	roles: ["client", "business"],
	startHere: ["client"],
	related: ["invite-people-to-a-stage", "how-stage-funding-works", "create-a-project"],
	sections: [
		{
			id: "three-ways-in",
			heading: "Three ways to start",
			body: [
				{ type: "h3", text: "Invite someone", id: "invite-someone" },
				{
					type: "p",
					content:
						"Find a freelancer or a team on Explore and invite them to a stage of your project. If you wrote an introduction, it opens a conversation with them; they accept or decline the stage.",
				},
				{ type: "h3", text: "Accept an application", id: "accept-an-application" },
				{
					type: "p",
					content:
						"Once your project is published, freelancers can apply to its stages with a short note. You'll find every application under Requests on the project's Members page, with Accept and Reject on each.",
				},
				{ type: "h3", text: "Talk first", id: "talk-first" },
				{
					type: "p",
					content:
						"Many freelancers offer a free courtesy call on their availability page. It is just a conversation: it creates no project, holds no money and commits nobody to anything.",
				},
			],
		},
		{
			id: "one-stage-at-a-time",
			heading: "Hiring happens one stage at a time",
			body: [
				{
					type: "p",
					content:
						"Joining a project never puts someone on every stage. A freelancer holds exactly the stages they were invited to and accepted, at the price set for each stage — so you can bring in a designer for the design stage and a developer for the build.",
				},
			],
		},
		{
			id: "fair-play",
			heading: "Fair-play limits",
			body: [
				{
					type: "list",
					items: [
						"If someone declines your invitation, you can't invite them to the same project again for 48 days.",
						"You can send up to 10 invitations in any 10 minutes, across all your projects.",
						"Freelancers' proposals are paced with a weekly allowance, so the same few people can't apply to everything — which makes your shortlist better.",
					],
				},
			],
		},
	],
});

/**
 * Becoming a freelancer. Grounded in PRODUCT_SPEC §Freelancers & Teams → Additive, Unlockable
 * Personas (Decisions #149, #150) and §Escrow, Wallets & Finance #5 "payout-ready before they earn"
 * (Decision #196); the menu label is `SETUP_STEP_LABEL.become_partner` ("Become a Freelancer").
 */
const startWorkingAsAFreelancer = helpArticle({
	slug: "start-working-as-a-freelancer",
	category: "getting-started",
	position: 3,
	title: "Start working as a freelancer",
	summary:
		"Unlock a freelancer profile from Become a Freelancer, finish the basics of your profile, and get payout-ready — you need a verified identity and payout account before you can take paid work.",
	roles: ["freelancer", "team"],
	startHere: ["freelancer", "team"],
	related: ["get-payout-ready", "claim-and-start-a-ticket", "create-a-team"],
	sections: [
		{
			id: "unlock-the-profile",
			heading: "Unlock your freelancer profile",
			body: [
				{
					type: "p",
					content: [
						"If you signed up to hire, you can still work: open ",
						{ type: "link", href: "/become-partner", text: "Become a Freelancer" },
						" from the account menu. It is free, and you pick between one and ten starting skills. Your reviews and reputation stay with the same account, and you switch between hiring and working from the account menu.",
					],
				},
			],
		},
		{
			id: "go-live",
			heading: "Reach the go-live milestone",
			body: [
				{
					type: "p",
					content:
						"Your profile can go public once it has a photo, a headline, a short story about you and at least three skills. That is enough to publish services and apply to work, even before every section is complete.",
				},
				{
					type: "p",
					content:
						"The ring around your avatar in the account menu shows how complete your profile is, and lists the steps left.",
				},
			],
		},
		{
			id: "get-paid",
			heading: "Get ready to be paid",
			body: [
				{
					type: "callout",
					tone: "important",
					title: "Payout-ready before you earn",
					body: [
						{
							type: "p",
							content: [
								"Before you can apply for paid work, accept an invitation, claim a ticket or join a team, you need a verified identity and a verified payout account. Set both up in ",
								{
									type: "link",
									href: "/settings/verification",
									text: "Settings → Verification & payouts",
								},
								". This is what guarantees that money held for you can always be paid out.",
							],
						},
					],
				},
			],
		},
	],
});

/**
 * Setting the hours clients can book. Grounded in PRODUCT_SPEC §Sessions & Scheduling → The Proactive
 * Calendar (an entry's colour, Decision #408) and §Profiles → account-level settings (the default
 * availability template is the one source of weekly working hours, Decision #408), and
 * `documentation/flows/catalogue.md` §5 (rule effects, priority, the RFC 5545 subset: `COUNT` is
 * refused, `UNTIL` is a date). The rule colour on the Events grid, the effect labels, the break button and
 * the call-price caption are Decision #698. The RRULE section is the `#rrule` anchor the rule editor's
 * help links to.
 */
const setYourAvailability = helpArticle({
	slug: "set-your-availability",
	category: "getting-started",
	position: 4,
	title: "Set your availability: templates, rules, time off and call prices",
	summary:
		"Your bookable hours come from your default availability template on the calendar's Availability tab: rules add hours, replace a day's hours or block them out, time off closes whole days, and a rule can carry its own call price.",
	updatedAt: "2026-12-08",
	roles: ["freelancer", "team"],
	related: [
		"start-working-as-a-freelancer",
		"session-cancellations",
		"paying-by-card-and-currencies",
	],
	sections: [
		{
			id: "templates",
			heading: "Templates",
			body: [
				{
					type: "p",
					content: [
						"Open ",
						{ type: "link", href: "/calendar?view=availability", text: "Calendar → Availability" },
						". A template is a named set of weekly rules, such as Weekdays 9–5 or Evenings only. The one marked Default is your profile's working hours and the hours discovery calls are booked inside. A session service can use the default or a template of its own, and the list of templates shows which services and profiles use each one.",
					],
				},
				{
					type: "p",
					content:
						"Drag across empty time on the grid to add hours. A new rule opens in the editor, ready to name and adjust. Changes are kept as a draft until you choose Save. When there is nothing to save, the footer says Saved.",
				},
			],
		},
		{
			id: "working-hours-and-date-overrides",
			heading: "Working hours and date overrides",
			body: [
				{
					type: "p",
					content: "Every rule has an effect, which says what it does to the days it falls on:",
				},
				{
					type: "list",
					items: [
						{
							content: [
								{ type: "strong", text: "Available for booking" },
								" adds its hours. Two rules on the same day add up.",
							],
						},
						{
							content: [
								{ type: "strong", text: "Only these hours (replaces the day)" },
								" is a date override: on its days, only its hours count. If two of them fall on the same day, the one with the higher priority wins.",
							],
						},
						{
							content: [
								{ type: "strong", text: "Unavailable (block out hours)" },
								" takes its hours away, such as a weekly lunch. A block-out rule with no times closes the whole day.",
							],
						},
					],
				},
				{
					type: "p",
					content:
						"A rule can hold up to six time ranges, so a split day like 9:00–12:00 and 13:00–17:00 is one rule. The cup button beside a range adds a 1-hour break in the middle of it. Give a rule a name and a colour, and its hours show in that colour on your Events calendar too.",
				},
			],
		},
		{
			id: "time-off",
			heading: "Time off",
			body: [
				{
					type: "p",
					content:
						"For holidays and days away, use Book time off instead of a rule. Pick the dates and, if you like, a reason. Nobody can book you on those days, whatever your rules say. Visitors see Unavailable unless you choose to show the reason. Time off belongs to your saved schedule, so save a template first.",
				},
			],
		},
		{
			id: "call-pricing",
			heading: "Call pricing",
			body: [
				{
					type: "p",
					content: [
						"Whether you take discovery calls, and the price of a paid call, are set in ",
						{ type: "link", href: "/settings/scheduling", text: "Settings → Scheduling & calls" },
						". When you take paid calls, each rule also has a Call price. A paid call costs the price of the rule it starts in. Leave the field empty to use your default call price. The grid shows each block's price, or Free, when it fits.",
					],
				},
			],
		},
		{
			id: "rrule",
			heading: "RRULE reference",
			body: [
				{
					type: "p",
					content:
						"Under Advanced, each rule shows its RRULE. This is the standard repeat code used by calendar apps (RFC 5545). The form writes it for you. You can also paste one from another calendar and choose Apply RRULE to copy its pattern. Some examples:",
				},
				{ type: "p", content: "Every other Monday and Wednesday:" },
				{ type: "code", lang: "text", text: "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE" },
				{ type: "p", content: "The first Monday of every month:" },
				{ type: "code", lang: "text", text: "FREQ=MONTHLY;BYDAY=1MO" },
				{ type: "p", content: "The last Friday of every month:" },
				{ type: "code", lang: "text", text: "FREQ=MONTHLY;BYDAY=-1FR" },
				{ type: "p", content: "Every Tuesday until 31 March 2027:" },
				{ type: "code", lang: "text", text: "FREQ=WEEKLY;BYDAY=TU;UNTIL=20270331" },
				{
					type: "callout",
					tone: "tip",
					body: [
						{
							type: "p",
							content:
								"UNTIL takes a date (YYYYMMDD) and becomes the rule's end date. COUNT, which ends a rule after a number of repeats, is not supported. Use an end date instead. The time of day always comes from the rule's times, never from the RRULE.",
						},
					],
				},
			],
		},
	],
});

/**
 * Every delivery model side by side: the three a client starts a project with and the five a seller
 * lists. Grounded in PRODUCT_SPEC §The Three Work Flows, §Productised Services (a Pipeline is funded
 * ticket by ticket and a One-Off or Task paid at checkout — Decision #457; one price a ticket on each
 * stage — Decision #769), §Escrow Lifetimes by Project Type, §Session-Based C (each sitting its own
 * payment, a group seat one for the whole cohort — Decision #211; no attendance record, no automatic
 * release — Decision #343), §Why Sessions are Fixed (per session or per hour — Decision #642) and
 * §Post-Onboarding Immutability; finance-model.md §8 for the 14-day automatic approval (Decision #599). A
 * listing's model is fixed by `catalogue.trg_published_locks` (Decision #494). The "?" on each Delivery
 * model field links to `#starting-a-project` or `#selling-a-service` (Decision #788).
 */
const deliveryModels = helpArticle({
	slug: "delivery-models",
	category: "getting-started",
	position: 5,
	title: "Compare delivery models",
	summary:
		"A delivery model decides how work is split up and when it is paid for. Clients start a project as a Task, a One-off or a Pipeline; sellers list a service as a Pipeline, One-Off, Direct Deliverable, Session or Group Session.",
	roles: ["client", "freelancer", "team", "business"],
	related: ["choose-a-project-type", "what-is-escrow", "fees", "session-cancellations"],
	updatedAt: "2026-12-21",
	publishedOn: "2026-12-21",
	sections: [
		{
			id: "starting-a-project",
			heading: "Starting a project",
			body: [
				{
					type: "p",
					content: "When you create a project to hire someone, you choose one of three:",
				},
				{
					type: "table",
					head: ["Model", "Use it for", "How you pay"],
					rowHeaders: true,
					rows: [
						[
							"Task",
							"One finished piece of work — a logo, a bug fix, a short article.",
							"One price, held in escrow before work starts and released when you approve the work.",
						],
						[
							"One-off",
							"A fixed scope done in steps — a website in design, build and launch milestones.",
							"Milestone by milestone. Each has its own price, held before its work starts and released when you approve it.",
						],
						[
							"Pipeline",
							"Work that keeps arriving — weekly articles, maintenance, a product backlog.",
							"Ticket by ticket. Every ticket in a stage costs that stage's price, held before anyone starts the ticket and released when you approve its work there.",
						],
					],
				},
				{
					type: "p",
					content: [
						"Not sure which fits? See ",
						{
							type: "link",
							href: "/help/getting-started/choose-a-project-type",
							text: "which project type to choose",
						},
						". Live sessions aren't on this list because you book them from a seller's listing.",
					],
				},
			],
		},
		{
			id: "selling-a-service",
			heading: "Selling a service",
			body: [
				{
					type: "p",
					content: "When you list a service, you choose one of five:",
				},
				{
					type: "table",
					head: ["Model", "Use it for", "How buyers pay"],
					rowHeaders: true,
					rows: [
						[
							"Pipeline",
							"Ongoing work a client keeps adding to — content, maintenance, software development.",
							"Per ticket. You set a price for each stage. The client adds the service to their projects, then pays for tickets as they need them.",
						],
						[
							"One-Off",
							"A fixed scope you deliver in milestones — a brand identity, a small website.",
							"At checkout. The buyer pays for the first milestone, or for all of them. Each later one is paid for before its work starts.",
						],
						[
							"Direct Deliverable",
							"One finished piece of work — a logo, an edited video. The buyer gets it as a Task.",
							"The whole price, once, at checkout.",
						],
						[
							"Session",
							"Your time with one client — coaching, tutoring, advice.",
							"Per session, when they book. A booking of several sessions holds each one's money separately.",
						],
						[
							"Group Session",
							"A class or workshop for several people, over one session or more.",
							"Per seat, when they book. One payment covers every session in the group.",
						],
					],
				},
				{
					type: "p",
					content:
						"You can also price either kind of session by the hour. You set each session's length in advance, so the buyer still sees the full price before booking.",
				},
				{
					type: "p",
					content:
						"Session money doesn't wait for an approval. It's released 24 hours after the session ends, or after the last one for a group seat. If someone reports a no-show, or there is no record of who attended, it stays held until that is settled.",
				},
			],
		},
		{
			id: "what-each-side-commits-to",
			heading: "What each side commits to",
			body: [
				{
					type: "table",
					head: ["Model", "The client", "The freelancer or team"],
					rowHeaders: true,
					rows: [
						[
							"Task or Direct Deliverable",
							"Pays the one price before work starts, then reviews the work.",
							"Delivers the piece of work described, for that price.",
						],
						[
							"One-off",
							"Pays for each milestone before its work starts, then reviews it.",
							"Delivers each milestone they agreed to, at its price.",
						],
						[
							"Pipeline",
							"Adds tickets as work comes up, pays for each before it starts, then reviews it.",
							"Delivers each ticket they claim, at its stage's price.",
						],
						[
							"Session",
							"Pays when booking and turns up. If they cancel less than 24 hours before, the freelancer is still paid.",
							"Keeps the time free and runs the session. If they cancel, the client is refunded in full.",
						],
						[
							"Group Session",
							"Pays for a seat in every session. The 24-hour rule counts from the first one.",
							"Runs every session for everyone who booked. If they cancel before the first one, every seat is refunded in full.",
						],
					],
				},
				{
					type: "p",
					content:
						"Reviewing means approving the work or asking for a revision. If the client does neither within 14 days of the work being sent, it is approved automatically and the payment is released.",
				},
				{
					type: "p",
					content: [
						"The ",
						{ type: "link", href: "/help/escrow-and-payments/fees", text: "fees" },
						" are the same for every model.",
					],
				},
			],
		},
		{
			id: "when-the-choice-is-fixed",
			heading: "When the choice is fixed",
			body: [
				{
					type: "list",
					items: [
						{
							content: [
								{ type: "strong", text: "A project's model" },
								" is fixed when the first freelancer joins. If you accept someone while the project is still a draft, it's fixed when you publish.",
							],
						},
						{
							content: [
								{ type: "strong", text: "A listing's model" },
								" is fixed when you publish it, because bookings and projects depend on it. To sell the same work another way, archive the listing and create a new one.",
							],
						},
					],
				},
				{
					type: "p",
					content: [
						"A project's prices are fixed too, as people join. See ",
						{
							type: "link",
							href: "/help/projects-and-stages/what-locks-after-hiring",
							text: "what you can still change after someone is hired",
						},
						".",
					],
				},
			],
		},
	],
});

/** Every `getting-started` article. */
export const GETTING_STARTED_ARTICLES: readonly HelpCentreArticle[] = [
	whatIsProjective,
	chooseAProjectType,
	hireYourFirstFreelancer,
	startWorkingAsAFreelancer,
	setYourAvailability,
	deliveryModels,
];
