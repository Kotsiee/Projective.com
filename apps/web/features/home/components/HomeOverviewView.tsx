import type {
	HomeActiveProject,
	HomeAttention,
	HomeBasket,
	HomeChecklist,
	HomeProposalAllowance,
	HomeRead,
	HomeUpcoming,
	HomeViewModel,
} from "@projective/types/home";
import { isOwnerRole } from "@projective/types/projects";
import { MetaLine, MoneyView } from "@projective/ui/display";
import { ProgressBar } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { ScrollRail } from "@projective/ui/layout";
import { Obscure } from "@projective/ui/utils";
import {
	ATTENTION_ACTION,
	ATTENTION_ICON,
	checklistIcon,
	dayLabel,
	formatTime,
	timeRemaining,
} from "../core/home-view.ts";
import { joinOffered, roomText, setupCtaTone } from "../core/home-regions.ts";
import { HomeNotice, HomeSection } from "./HomeSection.tsx";

/**
 * HomeOverviewView — `/home`'s Overview (Decision #633): the setup checklist, what needs the viewer,
 * active work, the next 48 hours and the basket, each an unboxed region that fails alone.
 *
 * The page body is one decision region with one fill: the checklist's next step (`setupCtaTone` —
 * tier 1 only where it starts a money flow). Every row action is a text button (§B.8.2), every figure
 * a `MoneyView`, every fact MetaLine text (§B.11), and a meeting's room address and a client's name
 * are omit-tier under screen sharing (§B.14): not rendered, while Join keeps working.
 */

type Overview = Extract<HomeViewModel, { tab: "overview" }>;

// #region Setup checklist
function SetupChecklist({ read }: { read: HomeRead<HomeChecklist> }) {
	if (!read.ok) {
		return (
			<HomeSection id="home-setup" title="Get set up">
				<HomeNotice text={read.message} />
			</HomeSection>
		);
	}
	const list = read.data;
	if (list.totalCount === 0 || list.completedCount === list.totalCount) return null;
	const cta = list.primaryCta;
	const percent = Math.round((list.completedCount / list.totalCount) * 100);
	return (
		<HomeSection id="home-setup" title="Get set up" class="home-setup">
			<div class="home-setup__progress">
				<MetaLine
					items={[{ text: `${list.completedCount} of ${list.totalCount} complete`, tabular: true }]}
				/>
				<ProgressBar
					value={percent}
					aria-label={`${list.completedCount} of ${list.totalCount} setup steps complete`}
				/>
			</div>
			<ol class="home-list">
				{list.steps.map((step) => {
					const primary = !step.done && cta?.key === step.key;
					const linked = !step.done && step.actionable && !primary;
					return (
						<li key={step.key} class="home-setup__step" data-done={String(step.done)}>
							<div class="home-row">
								<span class="home-row__glyph" aria-hidden="true">
									<Icon name={step.done ? "check" : checklistIcon(step.key)} size="sm" />
								</span>
								<div class="home-row__text">
									<p class="home-row__title">
										{linked ? <a href={step.href}>{step.label}</a> : step.label}
										{step.done ? <span class="ui-visually-hidden">(done)</span> : null}
									</p>
									{!step.done && step.note ? <p class="home-row__note">{step.note}</p> : null}
								</div>
								<div class="home-row__end">
									{primary && cta
										? <Button href={cta.href} size="sm" label={cta.label} {...setupCtaTone(cta)} />
										: linked
										? (
											<Icon
												name="chevron-right"
												size="xs"
												class="home-setup__chevron"
												aria-hidden="true"
											/>
										)
										: null}
								</div>
							</div>
						</li>
					);
				})}
			</ol>
		</HomeSection>
	);
}
// #endregion

// #region Needs attention
function AttentionQueue({ attention, now }: { attention: HomeAttention; now: number }) {
	const inbox = attention.notifications.ok ? attention.notifications.data : null;
	const count = attention.items.length;
	return (
		<HomeSection
			id="home-attn"
			title="Needs you"
			aside={count > 0
				? <MetaLine as="span" items={[{ text: `${count} open`, tabular: true }]} />
				: null}
		>
			{inbox && inbox.unread > 0
				? (
					<a class="home-inbox" href={inbox.href}>
						<Icon name="bell" size="sm" aria-hidden="true" />
						<span class="home-inbox__text">
							{inbox.unread === 1
								? "1 unread notification"
								: `${inbox.unread} unread notifications`}
						</span>
						<Icon name="chevron-right" size="xs" aria-hidden="true" />
					</a>
				)
				: null}
			{count === 0
				? <MetaLine class="home-sec__empty" items={["Nothing needs you right now."]} />
				: (
					<ol class="home-list">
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
																	displayCurrency={item.amount.currency}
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

function ActiveWork({ work }: { work: Overview["overview"]["activeWork"] }) {
	const read = work.projects;
	const allowance = work.allowance?.ok ? work.allowance.data : null;
	return (
		<HomeSection
			id="home-work"
			title="Active work"
			aside={allowance ? <MetaLine as="span" items={allowanceFacts(allowance)} /> : null}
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
			link={{ label: "Open calendar", href: "/calendar" }}
		>
			{!read.ok
				? <HomeNotice text={read.message} />
				: read.data.items.length === 0
				? <MetaLine class="home-sec__empty" items={["Nothing is booked in the next 48 hours."]} />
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
						<MoneyView
							minor={item.priceCents}
							currency={item.currency}
							displayCurrency={item.currency}
							size="body"
						/>
					</li>
				))}
			</ScrollRail>
		</HomeSection>
	);
}
// #endregion

/** The Overview's sections, in reading order. */
export function HomeOverviewView({ home }: { home: Overview }) {
	const now = Date.parse(home.generatedAt);
	const { overview, viewer } = home;
	return (
		<div class="home-overview">
			<SetupChecklist read={overview.checklist} />
			<AttentionQueue attention={overview.attention} now={now} />
			<ActiveWork work={overview.activeWork} />
			<UpcomingSchedule
				read={overview.upcoming}
				now={now}
				locale={viewer.locale}
				timeZone={viewer.timeZone}
			/>
			<BasketRail read={overview.basket} />
		</div>
	);
}
