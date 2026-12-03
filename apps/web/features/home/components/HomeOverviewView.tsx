import type {
	HomeActiveProject,
	HomeAttention,
	HomeBasket,
	HomeBrief,
	HomeDraft,
	HomeProposalAllowance,
	HomeProposals,
	HomePulse,
	HomeRead,
	HomeTeams,
	HomeUpcoming,
	HomeViewModel,
} from "@projective/types/home";
import { isOwnerRole } from "@projective/types/projects";
import { MetaLine, MoneyView, StatTile, StatTileRow } from "@projective/ui/display";
import { ProgressBar } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon, type IconName } from "@projective/ui/icons";
import { ScrollRail } from "@projective/ui/layout";
import { Obscure } from "@projective/ui/utils";
import {
	ATTENTION_ACTION,
	ATTENTION_ICON,
	dayLabel,
	formatDate,
	formatTime,
	timeRemaining,
} from "../core/home-view.ts";
import { joinOffered, roomText } from "../core/home-regions.ts";
import { HomeNotice, HomeSection } from "./HomeSection.tsx";
import { HomeReadinessSlot } from "./HomeReadinessSlot.tsx";

/**
 * HomeOverviewView — `/home`'s Overview (Decisions #633, #676, #677): one centred editorial spine,
 * action first. The readiness strip (a seller's Discovery Score, a buyer's setup) is one line at the
 * top; then what needs the viewer — one queue, unread notifications included, "All caught up" only
 * when it is truly empty; then active work, the primary focus; then proposals and matched briefs,
 * drafts, the basket and the next 48 hours; and last a four-figure footer of money and teams. Every
 * section is an unboxed region that fails alone.
 *
 * The page body holds no fill: every action is a text button or link (§B.8.2), every figure a
 * `MoneyView` in the viewer's display currency, every fact MetaLine text (§B.11), and a meeting's room
 * address and a client's name are omit-tier under screen sharing (§B.14): not rendered, while Join
 * keeps working.
 */

type Overview = Extract<HomeViewModel, { tab: "overview" }>;

/** Where a seller looks for open work: Explore filtered to open project briefs. */
export const OPEN_BRIEFS_HREF = "/explore?category=projects";

// #region Needs you
function AttentionQueue(
	{ attention, now, exploreHref, postHref }: {
		attention: HomeAttention;
		now: number;
		/** Where to find open work; `null` for a viewer who does not sell. */
		exploreHref: string | null;
		/** The Create menu's Create Project; `null` where it is not offered. */
		postHref: string | null;
	},
) {
	const inbox = attention.notifications.ok ? attention.notifications.data : null;
	const unread = inbox && inbox.unread > 0 ? inbox : null;
	// One queue: the unread notifications are a row of it, so "All caught up" means truly nothing.
	const count = attention.items.length + (unread ? 1 : 0);
	return (
		<HomeSection
			id="home-attn"
			title="Needs you"
			aside={count > 0
				? <MetaLine as="span" items={[{ text: `${count} open`, tabular: true }]} />
				: null}
		>
			{count === 0
				? (
					<div class="home-calm">
						<p class="home-calm__title">
							<Icon name="check" size="sm" aria-hidden="true" />
							<span>All caught up</span>
						</p>
						<p class="home-row__note">
							Deliveries to review, approvals, invitations and claims land here the moment they need
							you.
						</p>
						{exploreHref || postHref
							? (
								<div class="home-calm__links">
									{exploreHref
										? (
											<Button
												href={exploreHref}
												variant="text"
												size="sm"
												label="Explore open projects"
												icon={<Icon name="arrow-right" />}
												iconPos="right"
											/>
										)
										: null}
									{postHref
										? (
											<Button
												href={postHref}
												variant="text"
												size="sm"
												label="Post a brief"
												icon={<Icon name="arrow-right" />}
												iconPos="right"
											/>
										)
										: null}
								</div>
							)
							: null}
					</div>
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
												<a href={unread.href}>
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
												<a href={item.href}>{item.title}</a>
											</p>
											<MetaLine
												items={[
													...item.context,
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

/** One engagement in flight: its name, where it stands, and the ways back into it. */
function HomeProjectCard({ project }: { project: HomeActiveProject }) {
	const titleId = `home-proj-${project.slug}`;
	const stages = project.stages;
	const percent = stages && stages.total > 0
		? Math.round((stages.completed / stages.total) * 100)
		: 0;
	// The other side is the client's legal name when the viewer works for them: omit-tier (§B.14).
	const clientSide = !isOwnerRole(project.role);
	return (
		<article class="home-proj" aria-labelledby={titleId}>
			<h3 id={titleId} class="home-proj__title">
				<a href={project.links.overview}>{project.title}</a>
			</h3>
			<MetaLine
				size="xs"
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
			<ul class="home-proj__links" aria-label={`Open ${project.title}`}>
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
		</article>
	);
}

/** The allowance in the account popover's words — "Proposals: 38/50 weekly · 12/12 ready". */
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
	{ read, locale, timeZone }: {
		read: HomeRead<HomeProposals>;
		locale: string;
		timeZone: string;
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
					<MetaLine
						class="home-sec__empty"
						items={["No proposal is waiting on a client. Send one from any open brief."]}
					/>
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
											<a href={p.href}>{p.projectTitle}</a>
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

/** The engagements in flight — the spine's primary focus, right under what needs the viewer. */
function ActiveWork({ work }: { work: Overview["overview"]["activeWork"] }) {
	const read = work.projects;
	return (
		<HomeSection
			id="home-work"
			title="Active work"
			link={read.ok && read.data.total > 0
				? { label: "View all projects", href: read.data.href }
				: undefined}
		>
			{!read.ok
				? <HomeNotice text={read.message} />
				: read.data.items.length === 0
				? <MetaLine class="home-sec__empty" items={["No engagement is in flight."]} />
				: (
					<ul class="home-work__grid">
						{read.data.items.map((project) => (
							<li key={project.slug}>
								<HomeProjectCard project={project} />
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

/** Unpublished briefs and listings — "Continue where you left off". Absent when there are none. */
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
			<HomeSection id="home-drafts" title="Pick up where you left off">
				<HomeNotice text={read.message} />
			</HomeSection>
		);
	}
	if (read.data.length === 0) return null;
	return (
		<HomeSection id="home-drafts" title="Pick up where you left off">
			<ol class="home-list">
				{read.data.map((draft) => (
					<li key={draft.id}>
						<div class="home-row">
							<span class="home-row__glyph" aria-hidden="true">
								<Icon name={DRAFT_ICON[draft.kind]} size="sm" />
							</span>
							<div class="home-row__text">
								<p class="home-row__title">
									<a href={draft.href}>{draft.title}</a>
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
function MatchedBriefs({ read }: { read: HomeRead<HomeBrief[]> }) {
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
					<MetaLine
						class="home-sec__empty"
						items={[
							"No open brief matches your skills yet. Add skills to your profile to see more.",
						]}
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
											<a href={brief.href}>{brief.title}</a>
										</p>
										<MetaLine items={[brief.client, brief.classification]} />
									</div>
									<div class="home-row__end home-row__figure">
										{brief.budget
											? (
												<span class="home-brief__budget">
													<span class="ui-visually-hidden">Escrow budget</span>
													<MoneyView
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
	{ proposals, briefs, allowance, locale, timeZone }: {
		proposals: HomeRead<HomeProposals> | null;
		briefs: HomeRead<HomeBrief[]> | null;
		allowance: HomeProposalAllowance | null;
		locale: string;
		timeZone: string;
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
			aside={allowance ? <MetaLine as="span" items={allowanceFacts(allowance)} /> : null}
		>
			{proposals
				? <ProposalsInFlight read={proposals} locale={locale} timeZone={timeZone} />
				: null}
			{briefs ? <MatchedBriefs read={briefs} /> : null}
		</HomeSection>
	);
}
// #endregion

// #region Basket
function BasketRail({ read }: { read: HomeRead<HomeBasket> | null }) {
	// A 13–17 account holds no basket (`null`), and an empty basket shows no rail at all.
	if (read === null) return null;
	if (!read.ok) {
		return (
			<HomeSection id="home-basket" title="In your basket">
				<HomeNotice text={read.message} />
			</HomeSection>
		);
	}
	if (read.data.items.length === 0) return null;
	return (
		<HomeSection
			id="home-basket"
			title="In your basket"
			aside={
				<Button
					href={read.data.href}
					variant="text"
					size="sm"
					label="Proceed to checkout"
					icon={<Icon name="arrow-right" />}
					iconPos="right"
				/>
			}
		>
			<ScrollRail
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
						<MoneyView minor={item.priceCents} currency={item.currency} size="body" />
					</li>
				))}
			</ScrollRail>
		</HomeSection>
	);
}
// #endregion

// #region At a glance
/** A footer figure: the amount as a `MoneyView` in the viewer's display currency, masked when sharing. */
function money(cents: number, currency: string) {
	return <MoneyView minor={cents} currency={currency} size="figure" />;
}

/**
 * The teams tile: the person's first team (owned first, then the busiest) linked to its console, and
 * how many more there are — or, with none, where one is started. A failed read gives no tile.
 */
function TeamsTile({ read }: { read: HomeRead<HomeTeams> }) {
	if (!read.ok) return null;
	const [first] = read.data.items;
	if (!first) {
		return (
			<StatTile
				label="My teams"
				value="None yet"
				caption={read.data.createHref ? "Start one from Create" : "Teams share staged work"}
			/>
		);
	}
	const more = read.data.total - 1;
	return (
		<StatTile
			label="My teams"
			value={<a class="home-glance__team" href={first.href}>{first.name}</a>}
			caption={more > 0 ? `${first.roleLabel}, and ${more} more` : first.roleLabel}
		/>
	);
}

/**
 * At a glance (Decision #677): the spine's footer, one hairline-parted row of four figures — a
 * seller's In escrow · Clearing (7 days) · Available and their teams (or, at a team's home, its
 * workload); a buyer's In escrow · Available · Awaiting approval · Engagements. Every amount is a
 * `MoneyView` in the viewer's display currency. It sits under the work, so the money is there at a
 * glance without competing with it.
 */
function AtAGlance(
	{ read, teams, walletHref }: {
		read: HomeRead<HomePulse> | null | undefined;
		teams: HomeRead<HomeTeams> | null | undefined;
		walletHref: string | null;
	},
) {
	if (!read) return null;
	return (
		<HomeSection
			id="home-pulse"
			title="At a glance"
			link={walletHref ? { label: "Wallet", href: walletHref } : undefined}
		>
			{!read.ok
				? <HomeNotice text={read.message} />
				: read.data.side === "seller"
				? (
					<StatTileRow label="Money in flight and teams" class="home-glance">
						<StatTile
							label="In escrow"
							value={money(read.data.inEscrowCents, read.data.currency)}
							caption="Held for active work"
						/>
						<StatTile
							label="Clearing (7 days)"
							value={money(read.data.clearing7dCents, read.data.currency)}
							caption="Releasing soon"
						/>
						<StatTile
							label="Available"
							value={money(read.data.availableCents, read.data.currency)}
							caption="Ready to pay out"
						/>
						{teams?.ok ? <TeamsTile read={teams} /> : read.data.workload
							? (
								<StatTile
									label="Workload"
									value={`${read.data.workload.currentWi.toFixed(1)} / ${
										read.data.workload.maxWi.toFixed(1)
									}`}
									srValue={`${read.data.workload.currentWi.toFixed(1)} of ${
										read.data.workload.maxWi.toFixed(1)
									}`}
									caption="Live capacity"
								/>
							)
							: null}
					</StatTileRow>
				)
				: (
					<StatTileRow label="Money committed and engagements" class="home-glance">
						<StatTile
							label="In escrow"
							value={money(read.data.activeEscrowCents, read.data.currency)}
							caption="Held for your projects"
						/>
						<StatTile
							label="Available"
							value={money(read.data.availablePoolCents, read.data.currency)}
							caption="Ready to fund work"
						/>
						{read.data.awaitingApprovalCents !== null
							? (
								<StatTile
									label="Awaiting approval"
									value={money(read.data.awaitingApprovalCents, read.data.currency)}
									caption="Spend requests"
								/>
							)
							: null}
						{read.data.activeEngagements !== null
							? (
								<StatTile
									label="Engagements"
									value={String(read.data.activeEngagements)}
									caption="Live now"
								/>
							)
							: null}
					</StatTileRow>
				)}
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
	// The spine stays short: an empty 48 hours says nothing, while a failed read still says so.
	if (read.ok && read.data.items.length === 0) return null;
	return (
		<HomeSection
			id="home-sched"
			title="Next 48 hours"
			link={{ label: "Open calendar", href: "/calendar" }}
		>
			{!read.ok ? <HomeNotice text={read.message} /> : (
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
											{item.href ? <a href={item.href}>{item.title}</a> : item.title}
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
 * The Overview: one centred spine (Decision #677) — the readiness strip, what needs the viewer, their
 * active work, then the pipeline of proposals and matched briefs, drafts, the basket and the next 48
 * hours where there is something to show, and the money-and-teams footer last.
 */
export function HomeOverviewView({ home }: { home: Overview }) {
	const now = Date.parse(home.generatedAt);
	const { overview, viewer, header } = home;
	const seller = home.context.persona === "freelancer" && home.context.kind !== "restricted";
	const postHref = header.createActions.find((a) => a.key === "project")?.href ?? null;
	const allowance = overview.activeWork.allowance?.ok ? overview.activeWork.allowance.data : null;
	return (
		<div class="home-overview">
			<HomeReadinessSlot overview={overview} />
			<AttentionQueue
				attention={overview.attention}
				now={now}
				exploreHref={seller ? OPEN_BRIEFS_HREF : null}
				postHref={postHref}
			/>
			<ActiveWork work={overview.activeWork} />
			<ProposalsAndBriefs
				proposals={overview.proposals ?? null}
				briefs={overview.briefs ?? null}
				allowance={allowance}
				locale={viewer.locale}
				timeZone={viewer.timeZone}
			/>
			<Drafts
				read={overview.drafts ?? null}
				locale={viewer.locale}
				timeZone={viewer.timeZone}
			/>
			<BasketRail read={overview.basket} />
			<UpcomingSchedule
				read={overview.upcoming}
				now={now}
				locale={viewer.locale}
				timeZone={viewer.timeZone}
			/>
			<AtAGlance read={overview.pulse} teams={overview.teams} walletHref={header.links.wallet} />
		</div>
	);
}
