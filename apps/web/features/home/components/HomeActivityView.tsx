import { useContext } from "preact/hooks";
import type { HomeActivityEvent, HomeViewModel } from "@projective/types/home";
import { MetaLine, MoneyView } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import HomeTabStrip from "../islands/HomeTabStrip.island.tsx";
import {
	ACTIVITY_CATEGORY_LABEL,
	ACTIVITY_ICON,
	activityCategoryHref,
	activityNextHref,
	dayLabel,
	formatTime,
} from "../core/home-view.ts";
import { homeIslandKey, HomeStampContext, HomeTabPathContext } from "../core/home-nav.ts";
import { HomeEmpty, HomeNotice, HomeSection } from "./HomeSection.tsx";

/**
 * HomeActivityView — `/home/activity` (Decision #633; the bento, Decision #680): the acting
 * principal's stream in the main column's tile, newest first, under the filter strip (All · Escrow &
 * payouts · Stages & submissions · Team & membership, the last on a team's or business's home only),
 * grouped by day, one hairline between events, a signed `MoneyView` where money moved, and "Older
 * activity" — a tier-4 link to the next page by its cursor. Each filter is an address the server
 * reads (`?category=`), never a hide over a page read whole. The aside names where each kind of
 * event is kept in full: the wallet's ledger, the notification inbox, the projects.
 */

type Activity = Extract<HomeViewModel, { tab: "activity" }>;

const FILTER_ICON = {
	all: "list",
	money: "wallet",
	work: "submission",
	team: "members",
} as const;

/**
 * What each filter's empty stream says (Decision #676): what WILL appear here, and that it appears
 * by itself, so an empty page reads as "not yet" rather than "broken".
 */
const EMPTY: Readonly<Record<string, { title: string; body: string }>> = {
	all: {
		title: "Nothing has happened here yet",
		body:
			"Every escrow hold and release, payout, sale and submission is recorded here by itself, newest first.",
	},
	money: {
		title: "No money has moved yet",
		body:
			"Escrow held for a stage, its release on approval, payouts, top-ups, sales and refunds appear here as they happen.",
	},
	work: {
		title: "No stage work yet",
		body:
			"Each submission on your projects, and each review of it, appears here once a stage is under way.",
	},
	team: {
		title: "No membership changes yet",
		body: "People joining, leaving or changing role in this workspace appear here.",
	},
};

/** One place where a kind of event is kept in full — a row of the aside. */
interface RecordLink {
	key: string;
	icon: "wallet" | "bell" | "projects";
	label: string;
	note: string;
	href: string;
}

/** Where the full record of each kind of event is kept — the aside's links. */
function recordsOf(walletHref: string | null): RecordLink[] {
	const wallet: RecordLink[] = walletHref
		? [{
			key: "wallet",
			icon: "wallet",
			label: "Wallet ledger",
			note: "Every movement, exportable",
			href: walletHref,
		}]
		: [];
	return [
		...wallet,
		{
			key: "notifications",
			icon: "bell",
			label: "Notifications",
			note: "Everything sent to you",
			href: "/notifications",
		},
		{
			key: "projects",
			icon: "projects",
			label: "Projects",
			note: "Stages, tickets and submissions",
			href: "/projects",
		},
	];
}

/** The events of one page, grouped under the day they happened on, in the viewer's zone. */
function byDay(
	events: readonly HomeActivityEvent[],
	now: number,
	locale: string,
	timeZone: string,
): { day: string; events: HomeActivityEvent[] }[] {
	const groups: { day: string; events: HomeActivityEvent[] }[] = [];
	for (const event of events) {
		const day = dayLabel(event.occurredAt, now, locale, timeZone);
		const last = groups[groups.length - 1];
		if (last && last.day === day) last.events.push(event);
		else groups.push({ day, events: [event] });
	}
	return groups;
}

export function HomeActivityView({ home }: { home: Activity }) {
	const stamp = useContext(HomeStampContext);
	const paths = useContext(HomeTabPathContext);
	const read = home.activity;
	const now = Date.parse(home.generatedAt);
	const { locale, timeZone } = home.viewer;
	const walletHref = home.header.links.wallet;
	const onward = (category: string) =>
		category === "money" && walletHref
			? { label: "Open wallet", href: walletHref }
			: category === "team"
			? null
			: { label: "Your projects", href: "/projects" };
	return (
		<div class="home-activity">
			<HomeSection id="home-activity" title="Activity" tile class="home-feed home-activity__main">
				{read.ok
					? (
						<HomeTabStrip
							key={homeIslandKey(stamp, "filters")}
							class="home-feed__filters"
							label="Activity filters"
							tone="lane"
							activeKey={read.data.category}
							items={read.data.categories.map((category) => ({
								key: category,
								label: ACTIVITY_CATEGORY_LABEL[category],
								href: activityCategoryHref(category, paths.activity),
								icon: FILTER_ICON[category],
							}))}
						/>
					)
					: null}
				{!read.ok ? <HomeNotice text={read.message} /> : read.data.events.length === 0
					? (
						<HomeEmpty
							icon={FILTER_ICON[read.data.category]}
							title={(EMPTY[read.data.category] ?? EMPTY.all).title}
							text={(EMPTY[read.data.category] ?? EMPTY.all).body}
							action={onward(read.data.category)}
						/>
					)
					: (
						<>
							{byDay(read.data.events, now, locale, timeZone).map((group) => (
								<div key={group.day} class="home-feed__group">
									<h3 class="home-feed__day">{group.day}</h3>
									<ol class="home-list">
										{group.events.map((event) => (
											<li key={event.id}>
												<div class="home-row">
													<span class="home-row__glyph" aria-hidden="true">
														<Icon name={ACTIVITY_ICON[event.kind]} size="sm" />
													</span>
													<div class="home-row__text">
														<p class="home-row__title">
															{event.href
																? <a class="ui-hit-line" href={event.href}>{event.title}</a>
																: event.title}
														</p>
														<MetaLine
															items={[
																...event.details,
																{
																	text: formatTime(event.occurredAt, locale, timeZone),
																	tabular: true,
																},
															]}
														/>
													</div>
													<div class="home-row__end home-row__figure">
														{event.amount
															? (
																<MoneyView
																	key={homeIslandKey(stamp, `event:${event.id}`)}
																	minor={event.amount.cents}
																	currency={event.amount.currency}
																	displayCurrency={event.amount.currency}
																	size="body"
																	tone={event.amount.direction === "in" ? "credit" : "debit"}
																	sign={event.amount.direction === "in" ? "+" : "−"}
																/>
															)
															: null}
													</div>
												</div>
											</li>
										))}
									</ol>
								</div>
							))}
							{read.data.nextCursor
								? (
									<div class="home-feed__more">
										<Button
											href={activityNextHref(
												read.data.category,
												read.data.nextCursor,
												paths.activity,
											)}
											severity="neutral"
											variant="outlined"
											size="sm"
											label="Older activity"
											icon={<Icon name="chevron-down" />}
											iconPos="right"
										/>
									</div>
								)
								: null}
						</>
					)}
			</HomeSection>
			<HomeSection id="home-records" title="Full records" tile class="home-activity__aside">
				<ol class="home-list">
					{recordsOf(walletHref).map((record) => (
						<li key={record.key}>
							<div class="home-row">
								<span class="home-row__glyph" aria-hidden="true">
									<Icon name={record.icon} size="sm" />
								</span>
								<div class="home-row__text">
									<p class="home-row__title">
										<a class="ui-hit-line" href={record.href}>{record.label}</a>
									</p>
									<MetaLine items={[record.note]} />
								</div>
							</div>
						</li>
					))}
				</ol>
			</HomeSection>
		</div>
	);
}
