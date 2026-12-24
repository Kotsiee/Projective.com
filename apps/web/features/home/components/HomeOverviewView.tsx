import type { ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import type {
	HomeActiveProject,
	HomeAttention,
	HomeBasket,
	HomeBrief,
	HomeDraft,
	HomeProposalAllowance,
	HomeProposals,
	HomeRead,
	HomeTeams,
	HomeUpcoming,
	HomeViewModel,
} from "@projective/types/home";
import { isOwnerRole } from "@projective/types/projects";
import { DEFAULT_TEAM_AVATAR_URL } from "@projective/types/user";
import { Avatar, MetaLine, MoneyView } from "@projective/ui/display";
import { ProgressBar } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon, type IconName } from "@projective/ui/icons";
import { ScrollRail } from "@projective/ui/layout";
import { Obscure } from "@projective/ui/utils";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { setupStepHref } from "@features/shell/core/account-setup.ts";
import {
	ATTENTION_ACTION,
	ATTENTION_ICON,
	dayLabel,
	formatDate,
	formatTime,
	OPEN_BRIEFS_HREF,
	timeRemaining,
} from "../core/home-view.ts";
import { joinOffered, roomText } from "../core/home-regions.ts";
import { HomeEmpty, HomeNotice, HomeSection } from "./HomeSection.tsx";
import { HomeReadinessSlot } from "./HomeReadinessSlot.tsx";
import { homeIslandKey, HomeStampContext } from "../core/home-nav.ts";

/**
 * HomeOverviewView — `/home`'s Overview (Decision #680, refining #633, #676 and #677): the asymmetric
 * two-column bento Home and the Wallet share, 1160px, `1.65fr / 1fr`. The readiness strip (a seller's
 * Discovery Score on its 0–100 scale, a buyer's setup) spans both columns as one slim line. The main
 * column is the work: what needs the viewer (one queue, unread notifications included), their active
 * work — the primary focus — and the pipeline of proposals and matched briefs. The aside is what is
 * coming and what is half-done: the next 48 hours, drafts, the basket and the person's teams. The money
 * is not repeated here: the balance is in the band's switcher, the rest on Analytics.
 *
 * Every region is a bento tile — one solid `--surface-1` step, no border; Active work's projects are
 * hairline rows inside its tile, never cards (Decision #715). An empty region is an icon-led
 * `HomeEmpty` — a title and one way onward, the explanation in the section's `?` hint; a failed read
 * says so in its own place, and the rest renders.
 *
 * Every action is a text button or link (§B.8.2), every figure a `MoneyView` in the viewer's display
 * currency, every fact MetaLine text (§B.11), and a meeting's room address and a client's name are
 * omit-tier under screen sharing (§B.14): not rendered, while Join keeps working.
 */

type Overview = Extract<HomeViewModel, { tab: "overview" }>;

/** A region's one way onward, or none. */
type Onward = { label: string; href: string } | null;

// #region Needs you
function AttentionQueue(
	{ attention, now, onward }: {
		attention: HomeAttention;
		now: number;
		/** Where to go when nothing needs the viewer: open work for a seller, a brief for a buyer. */
		onward: Onward;
	},
) {
	const stamp = useContext(HomeStampContext);
	// A queue item's title and context can name an amount ("…request for US$16,000.00"): masked while
	// screen sharing; the structured `amount` beside them is a MoneyView.
	const mask = useMaskFigures();
	const inbox = attention.notifications.ok ? attention.notifications.data : null;
	const unread = inbox && inbox.unread > 0 ? inbox : null;
	// One queue: the unread notifications are a row of it, so "All caught up" means truly nothing.
	const count = attention.items.length + (unread ? 1 : 0);
	return (
		<HomeSection
			id="home-attn"
			title="Needs you"
			tile
			hint="One queue, most urgent first: deliveries to review, approvals, invitations, claims and unread notifications land here the moment they need you, and leave once handled."
			aside={count > 0
				? <MetaLine as="span" items={[{ text: `${count} open`, tabular: true }]} />
				: null}
		>
			{count === 0
				? (
					<HomeEmpty icon="check" title="All caught up" action={onward} />
				)
				: (
					<ol class="home-list">
						{unread
							? (
								<li key="inbox">
									<div class="home-row">
										<span class="home-row__glyph" aria-hidden="true">
											<Icon name="bell" size="sm" />
										</span>
										<div class="home-row__text">
											<p class="home-row__title">
												<a class="ui-hit-line" href={unread.href}>
													{unread.unread === 1
														? "1 unread notification"
														: `${unread.unread} unread notifications`}
												</a>
											</p>
										</div>
										<div class="home-row__end">
											<Button href={unread.href} variant="text" size="sm" label="Open" />
										</div>
									</div>
								</li>
							)
							: null}
						{attention.items.map((item) => {
							const due = timeRemaining(item.dueAt, now);
							return (
								<li key={item.id}>
									<div class="home-row" data-urgency={item.urgency}>
										<span class="home-row__glyph" aria-hidden="true">
											<Icon name={ATTENTION_ICON[item.kind]} size="sm" />
										</span>
										<div class="home-row__text">
											<p class="home-row__title">
												<a class="ui-hit-line" href={item.href}>{mask(item.title)}</a>
											</p>
											<MetaLine
												items={[
													...item.context.map(mask),
													due
														? {
															text: due,
															tabular: true,
															node: (
																<span class="home-attn__due" data-urgency={item.urgency}>
																	{due}
																</span>
															),
														}
														: null,
													item.amount
														? {
															text: "Amount",
															node: (
																<MoneyView
																	key={homeIslandKey(stamp, `attn:${item.id}`)}
																	minor={item.amount.cents}
																	currency={item.amount.currency}
																	size="body"
																/>
															),
														}
														: null,
												]}
											/>
										</div>
										<div class="home-row__end">
											<Button
												href={item.href}
												variant="text"
												size="sm"
												label={ATTENTION_ACTION[item.kind]}
											/>
										</div>
									</div>
								</li>
							);
						})}
					</ol>
				)}
			{attention.unavailable.length > 0
				? (
					<MetaLine
						items={[
							`Some of what needs you could not be read just now: ${
								attention.unavailable.join(", ")
							}.`,
						]}
					/>
				)
				: null}
		</HomeSection>
	);
}
// #endregion

// #region Active work
const ROLE_LABEL: Readonly<Record<HomeActiveProject["role"], string>> = {
	owner: "Owner",
	admin: "Admin",
	client: "Client",
	freelancer: "Freelancer",
	member: "Member",
};

/**
 * One engagement in flight, as a hairline row of the Active work tile (Decision #715): its name, its
 * facts, where its stages stand, and the three ways back into it. A row, never a card — the tile is the
 * one container.
 */
function HomeProjectRow({ project }: { project: HomeActiveProject }) {
	const stages = project.stages;
	const percent = stages && stages.total > 0
		? Math.round((stages.completed / stages.total) * 100)
		: 0;
	// The other side is the client's legal name when the viewer works for them: omit-tier (§B.14).
	const clientSide = !isOwnerRole(project.role);
	return (
		<div class="home-row home-proj">
			<span class="home-row__glyph" aria-hidden="true">
				<Icon name="projects" size="sm" />
			</span>
			<div class="home-row__text">
				<p class="home-row__title">
					<a class="ui-hit-line" href={project.links.overview}>{project.title}</a>
				</p>
				<MetaLine
					items={[
						ROLE_LABEL[project.role],
						project.scopeLabel,
						project.counterparty
							? clientSide
								? { text: "Client", node: <Obscure tier="omit">{project.counterparty}</Obscure> }
								: project.counterparty
							: null,
					]}
				/>
				{stages && stages.total > 0
					? (
						<div class="home-proj__stage">
							<MetaLine
								items={[
									...(stages.current
										? [stages.current.title, stages.current.label]
										: stages.completed >= stages.total
										? ["Every stage done"]
										: []),
									{ text: `${stages.completed} of ${stages.total} stages`, tabular: true },
								]}
							/>
							<ProgressBar
								value={percent}
								aria-label={`${stages.completed} of ${stages.total} stages complete`}
							/>
						</div>
					)
					: null}
			</div>
			<ul class="home-row__end home-proj__links" aria-label={`Open ${project.title}`}>
				<li>
					<Button href={project.links.board} variant="text" size="sm" label="Board" />
				</li>
				<li>
					<Button href={project.links.timeline} variant="text" size="sm" label="Timeline" />
				</li>
				<li>
					<Button href={project.links.discussion} variant="text" size="sm" label="Discussion" />
				</li>
			</ul>
		</div>
	);
}

/** The allowance in the account popover's words — "Proposals: 11/15 weekly · 2/2 ready". */
function allowanceFacts(allowance: HomeProposalAllowance) {
	return [
		{
			text: `Proposals: ${allowance.weeklyRemaining}/${allowance.weeklyCap} weekly`,
			tabular: true,
		},
		{ text: `${allowance.readyTokens}/${allowance.readyCap} ready`, tabular: true },
	];
}

/** The proposals awaiting a client's answer: the first half of "Proposals and matched briefs". */
function ProposalsInFlight(
	{ read, locale, timeZone, onward }: {
		read: HomeRead<HomeProposals>;
		locale: string;
		timeZone: string;
		/** Where to find a brief, when no matched-briefs list follows to offer one. */
		onward: Onward;
	},
) {
	if (!read.ok) return <HomeNotice text={read.message} />;
	const { pending, items } = read.data;
	return (
		<div class="home-props" aria-labelledby="home-props-title">
			<h3 id="home-props-title" class="home-sub">
				<span>In flight</span>
				<MetaLine as="span" items={[{ text: `${pending} awaiting a reply`, tabular: true }]} />
			</h3>
			{items.length === 0
				? (
					<HomeEmpty icon="send" title="No proposal awaiting a reply" action={onward} />
				)
				: (
					<ol class="home-list">
						{items.map((p) => (
							<li key={p.id}>
								<div class="home-row">
									<span class="home-row__glyph" aria-hidden="true">
										<Icon name="send" size="sm" />
									</span>
									<div class="home-row__text">
										<p class="home-row__title">
											<a class="ui-hit-line" href={p.href}>{p.projectTitle}</a>
										</p>
										<MetaLine
											items={[
												p.detail,
												p.teamName ? `For ${p.teamName}` : null,
												{ text: `Sent ${formatDate(p.sentAt, locale, timeZone)}`, tabular: true },
											]}
										/>
									</div>
									<div class="home-row__end">
										<Button href={p.href} variant="text" size="sm" label="Open brief" />
									</div>
								</div>
							</li>
						))}
					</ol>
				)}
		</div>
	);
}

/**
 * The engagements in flight — the main column's primary focus, right under what needs the viewer. A
 * tile like its neighbours (Decision #715), its projects hairline rows inside it, never cards.
 */
function ActiveWork(
	{ work, seller, onward }: {
		work: Overview["overview"]["activeWork"];
		seller: boolean;
		onward: Onward;
	},
) {
	const read = work.projects;
	return (
		<HomeSection
			id="home-work"
			title="Active work"
			tile
			hint={seller
				? "The engagements you deliver on. Win a brief and its stages, tickets and escrow open here."
				: "The engagements you commission. Each one's stages, tickets and escrow are tracked here."}
			link={read.ok && read.data.total > 0
				? { label: "View all projects", href: read.data.href }
				: undefined}
		>
			{!read.ok ? <HomeNotice text={read.message} /> : read.data.items.length === 0
				? (
					<HomeEmpty icon="projects" title="No engagement in flight" action={onward} />
				)
				: (
					<ul class="home-list">
						{read.data.items.map((project) => (
							<li key={project.slug}>
								<HomeProjectRow project={project} />
							</li>
						))}
					</ul>
				)}
		</HomeSection>
	);
}
// #endregion

// #region Drafts and matched briefs
const DRAFT_LABEL: Readonly<Record<HomeDraft["kind"], string>> = {
	project: "Project brief",
	service: "Service",
	product: "Product",
};

const DRAFT_ICON: Readonly<Record<HomeDraft["kind"], IconName>> = {
	project: "projects",
	service: "service",
	product: "box",
};

/** Unpublished briefs and listings — "Pick up where you left off". Absent when there are none. */
function Drafts(
	{ read, locale, timeZone }: {
		read: HomeRead<HomeDraft[]> | null;
		locale: string;
		timeZone: string;
	},
) {
	if (!read) return null;
	if (!read.ok) {
		return (
			<HomeSection id="home-drafts" title="Pick up where you left off" tile>
				<HomeNotice text={read.message} />
			</HomeSection>
		);
	}
	if (read.data.length === 0) return null;
	return (
		<HomeSection id="home-drafts" title="Pick up where you left off" tile>
			<ol class="home-list">
				{read.data.map((draft) => (
					<li key={draft.id}>
						<div class="home-row">
							<span class="home-row__glyph" aria-hidden="true">
								<Icon name={DRAFT_ICON[draft.kind]} size="sm" />
							</span>
							<div class="home-row__text">
								<p class="home-row__title">
									<a class="ui-hit-line" href={draft.href}>{draft.title}</a>
								</p>
								<MetaLine
									items={[
										DRAFT_LABEL[draft.kind],
										{
											text: `Edited ${formatDate(draft.updatedAt, locale, timeZone)}`,
											tabular: true,
										},
									]}
								/>
							</div>
							<div class="home-row__end">
								<Button href={draft.href} variant="text" size="sm" label="Continue" />
							</div>
						</div>
					</li>
				))}
			</ol>
		</HomeSection>
	);
}

/**
 * Open briefs matching a seller's skills, each with its escrow budget converted to the viewer's
 * display currency — offered while the seller has fewer than two live engagements, so Home always has
 * a next move. The second half of "Proposals and matched briefs".
 */
function MatchedBriefs(
	{ read, skillsHref }: { read: HomeRead<HomeBrief[]>; skillsHref: string | null },
) {
	const stamp = useContext(HomeStampContext);
	return (
		<div class="home-props" aria-labelledby="home-briefs-title">
			<h3 id="home-briefs-title" class="home-sub">
				<span>Matched open briefs</span>
				<Button
					href={OPEN_BRIEFS_HREF}
					variant="text"
					size="sm"
					label="Explore open projects"
					icon={<Icon name="arrow-right" />}
					iconPos="right"
				/>
			</h3>
			{!read.ok ? <HomeNotice text={read.message} /> : read.data.length === 0
				? (
					<HomeEmpty
						icon="search"
						title="No open brief matches yet"
						action={skillsHref ? { label: "Add skills", href: skillsHref } : null}
					/>
				)
				: (
					<ol class="home-list">
						{read.data.map((brief) => (
							<li key={brief.id}>
								<div class="home-row">
									<span class="home-row__glyph" aria-hidden="true">
										<Icon name="projects" size="sm" />
									</span>
									<div class="home-row__text">
										<p class="home-row__title">
											<a class="ui-hit-line" href={brief.href}>{brief.title}</a>
										</p>
										<MetaLine items={[brief.client, brief.classification]} />
									</div>
									<div class="home-row__end home-row__figure">
										{brief.budget
											? (
												<span class="home-brief__budget">
													<span class="ui-visually-hidden">Escrow budget</span>
													<MoneyView
														key={homeIslandKey(stamp, `brief:${brief.id}`)}
														minor={brief.budget.cents}
														currency={brief.budget.currency}
														size="body"
													/>
												</span>
											)
											: null}
									</div>
								</div>
							</li>
						))}
					</ol>
				)}
		</div>
	);
}

/**
 * Proposals and matched briefs (Decision #677): a seller's pipeline under their active work — the
 * proposals awaiting an answer, with the allowance that sends them, then the open briefs that match.
 * Absent for a buyer, and for a seller with neither part.
 */
function ProposalsAndBriefs(
	{ proposals, briefs, allowance, locale, timeZone, skillsHref }: {
		proposals: HomeRead<HomeProposals> | null;
		briefs: HomeRead<HomeBrief[]> | null;
		allowance: HomeProposalAllowance | null;
		locale: string;
		timeZone: string;
		skillsHref: string | null;
	},
) {
	if (!proposals && !briefs) return null;
	const title = proposals && briefs
		? "Proposals and matched briefs"
		: proposals
		? "Proposals"
		: "Matched open briefs";
	return (
		<HomeSection
			id="home-pipeline"
			title={title}
			tile
			hint="Proposals you have sent that await the client's answer, and open briefs that fit the skills your profile names: the more skills it names, the more briefs match. Each proposal spends one from your weekly allowance."
			aside={allowance ? <MetaLine as="span" items={allowanceFacts(allowance)} /> : null}
		>
			{proposals
				? (
					<ProposalsInFlight
						read={proposals}
						locale={locale}
						timeZone={timeZone}
						onward={briefs ? null : { label: "Explore open projects", href: OPEN_BRIEFS_HREF }}
					/>
				)
				: null}
			{briefs ? <MatchedBriefs read={briefs} skillsHref={skillsHref} /> : null}
		</HomeSection>
	);
}
// #endregion

// #region Basket
function BasketRail({ read }: { read: HomeRead<HomeBasket> | null }) {
	const stamp = useContext(HomeStampContext);
	// A 13–17 account holds no basket (`null`), and an empty basket shows no rail at all.
	if (read === null) return null;
	if (!read.ok) {
		return (
			<HomeSection id="home-basket" title="In your basket" tile>
				<HomeNotice text={read.message} />
			</HomeSection>
		);
	}
	if (read.data.items.length === 0) return null;
	return (
		<HomeSection
			id="home-basket"
			title="In your basket"
			tile
			link={{ label: "Checkout", href: read.data.href }}
		>
			<ScrollRail
				key={homeIslandKey(stamp, "basket")}
				label="Basket items"
				backLabel="Earlier items"
				forwardLabel="More items"
				class="home-basket__rail"
			>
				{read.data.items.map((item) => (
					<li key={item.id} class="home-basket__item">
						{item.thumbnailUrl
							? (
								<img
									class="home-basket__thumb"
									src={item.thumbnailUrl}
									alt=""
									loading="lazy"
									decoding="async"
								/>
							)
							: (
								<span class="home-basket__thumb home-basket__fallback" aria-hidden="true">
									<Icon name="basket" size="md" />
								</span>
							)}
						<p class="home-basket__title">
							{item.href ? <a href={item.href}>{item.title}</a> : item.title}
						</p>
						<MoneyView
							key={homeIslandKey(stamp, `basket:${item.id}`)}
							minor={item.priceCents}
							currency={item.currency}
							size="body"
						/>
					</li>
				))}
			</ScrollRail>
		</HomeSection>
	);
}
// #endregion

// #region Teams
/**
 * The person's teams (a personal seller home): the first few, each its mark, name and where it stands,
 * linked to its console — or, with none, where one is started. A failed read says so in its place.
 */
function TeamsPanel({ read }: { read: HomeRead<HomeTeams> }) {
	const more = read.ok ? read.data.total - read.data.items.length : 0;
	return (
		<HomeSection
			id="home-teams"
			title="Your teams"
			tile
			hint="A team takes on staged work together, under one Standing and one wallet."
			link={read.ok && read.data.total > 0
				? { label: "All teams", href: read.data.href }
				: undefined}
		>
			{!read.ok ? <HomeNotice text={read.message} /> : read.data.items.length === 0
				? (
					<HomeEmpty
						icon="members"
						title="No team yet"
						action={read.data.createHref
							? { label: "Start a team", href: read.data.createHref }
							: null}
					/>
				)
				: (
					<ol class="home-list">
						{read.data.items.map((team) => (
							<li key={team.id}>
								<div class="home-row">
									<span class="home-row__mark" aria-hidden="true">
										<Avatar
											label={team.name}
											image={team.avatarUrl ?? undefined}
											fallbackImage={DEFAULT_TEAM_AVATAR_URL}
											icon={<Icon name="members" />}
											shape="square"
											size="sm"
										/>
									</span>
									<div class="home-row__text">
										<p class="home-row__title">
											<a class="ui-hit-line" href={team.href}>{team.name}</a>
										</p>
										<MetaLine
											items={[
												team.roleLabel,
												{
													text: team.memberCount === 1 ? "1 member" : `${team.memberCount} members`,
													tabular: true,
												},
												team.draft ? "Draft" : {
													text: team.activeProjects === 1
														? "1 active project"
														: `${team.activeProjects} active projects`,
													tabular: true,
												},
											]}
										/>
									</div>
								</div>
							</li>
						))}
					</ol>
				)}
			{more > 0 ? <MetaLine items={[{ text: `and ${more} more`, tabular: true }]} /> : null}
		</HomeSection>
	);
}
// #endregion

// #region Upcoming
const SITTING_LABEL: Readonly<Record<HomeUpcoming["items"][number]["kind"], string>> = {
	session: "1-on-1 session",
	group_session: "Group session",
	discovery_call: "Discovery call",
};

function UpcomingSchedule(
	{ read, now, locale, timeZone }: {
		read: HomeRead<HomeUpcoming>;
		now: number;
		locale: string;
		timeZone: string;
	},
) {
	return (
		<HomeSection
			id="home-sched"
			title="Next 48 hours"
			tile
			hint="Sessions and calls in the next two days, each with its join link."
			link={{ label: "Calendar", href: "/calendar" }}
		>
			{!read.ok ? <HomeNotice text={read.message} /> : read.data.items.length === 0
				? (
					<HomeEmpty icon="calendar" title="Nothing booked" />
				)
				: (
					<ol class="home-list">
						{read.data.items.map((item) => {
							const room = roomText(item);
							return (
								<li key={item.id}>
									<div class="home-row">
										<time class="home-sched__time" dateTime={item.startsAt}>
											{formatTime(item.startsAt, locale, timeZone)}
										</time>
										<div class="home-row__text">
											<p class="home-row__title">
												{item.href ? <a class="ui-hit-line" href={item.href}>{item.title}</a> : item.title}
											</p>
											<MetaLine
												items={[
													dayLabel(item.startsAt, now, locale, timeZone),
													SITTING_LABEL[item.kind],
													{
														text: `Until ${formatTime(item.endsAt, locale, timeZone)}`,
														tabular: true,
													},
													room
														? {
															text: "Room",
															node: <Obscure tier="omit" class="home-sched__room">{room}</Obscure>,
														}
														: null,
												]}
											/>
										</div>
										<div class="home-row__end">
											{joinOffered(item) && item.joinUrl
												? (
													<Button
														href={item.joinUrl}
														variant="text"
														size="sm"
														icon={<Icon name="video" />}
														label="Join"
													/>
												)
												: (
													<MetaLine
														as="span"
														size="xs"
														items={[{
															text: `Join opens ${formatTime(item.joinOpensAt, locale, timeZone)}`,
															tabular: true,
														}]}
													/>
												)}
										</div>
									</div>
								</li>
							);
						})}
					</ol>
				)}
		</HomeSection>
	);
}
// #endregion

/**
 * What a host adds to the bento (Decision #713): the team and business console draws the same grid with
 * its own readiness strip in place of Home's, and its entity's panels after the shared ones.
 */
export interface HomeOverviewSlots {
	/** Replaces the readiness strip; `null` draws none. */
	readiness?: ComponentChildren;
	/** After the main column's regions. */
	main?: ComponentChildren;
	/** After the aside's regions. */
	aside?: ComponentChildren;
}

/**
 * The Overview bento (Decision #680): the readiness strip across both columns; the main column's
 * queue, active work and pipeline; the aside's next 48 hours, drafts, basket and teams.
 */
export function HomeOverviewView(
	{ home, slots }: { home: Overview; slots?: HomeOverviewSlots },
) {
	const now = Date.parse(home.generatedAt);
	const { overview, viewer, header } = home;
	const seller = home.context.persona === "freelancer" && home.context.kind !== "restricted";
	const postHref = header.createActions.find((a) => a.key === "project")?.href ?? null;
	const allowance = overview.activeWork.allowance?.ok ? overview.activeWork.allowance.data : null;
	const onward: Onward = seller
		? { label: "Explore open projects", href: OPEN_BRIEFS_HREF }
		: postHref
		? { label: "Post a brief", href: postHref }
		: null;
	const skillsHref = home.context.kind === "personal" && header.identity.handle
		? setupStepHref("skills", header.identity.handle)
		: null;
	return (
		<div class="home-overview">
			{slots ? slots.readiness ?? null : <HomeReadinessSlot overview={overview} />}
			<div class="home-overview__main">
				<AttentionQueue attention={overview.attention} now={now} onward={onward} />
				<ActiveWork work={overview.activeWork} seller={seller} onward={onward} />
				<ProposalsAndBriefs
					proposals={overview.proposals ?? null}
					briefs={overview.briefs ?? null}
					allowance={allowance}
					locale={viewer.locale}
					timeZone={viewer.timeZone}
					skillsHref={skillsHref}
				/>
				{slots?.main ?? null}
			</div>
			<div class="home-overview__aside">
				<UpcomingSchedule
					read={overview.upcoming}
					now={now}
					locale={viewer.locale}
					timeZone={viewer.timeZone}
				/>
				<Drafts read={overview.drafts ?? null} locale={viewer.locale} timeZone={viewer.timeZone} />
				<BasketRail read={overview.basket} />
				{overview.teams ? <TeamsPanel read={overview.teams} /> : null}
				{slots?.aside ?? null}
			</div>
		</div>
	);
}
