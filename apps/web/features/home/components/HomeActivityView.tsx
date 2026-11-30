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
import { HomeNotice, HomeSection } from "./HomeSection.tsx";

/**
 * HomeActivityView — `/home/activity` (Decision #633): the acting principal's stream, newest first,
 * under the filter strip (All · Escrow & payouts · Stages & submissions · Team & membership, the last
 * on a team's or business's home only), grouped by day, one hairline between events, a signed
 * `MoneyView` where money moved, and "Older activity" — a tier-4 link to the next page by its cursor.
 * Each filter is an address the server reads (`?category=`), never a hide over a page read whole.
 */

type Activity = Extract<HomeViewModel, { tab: "activity" }>;

const FILTER_ICON = {
	all: "list",
	money: "wallet",
	work: "submission",
	team: "members",
} as const;

const EMPTY: Readonly<Record<string, string>> = {
	all: "Nothing has happened here yet.",
	money: "No money has moved yet.",
	work: "No submission has been sent yet.",
	team: "No one has joined yet.",
};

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
	const read = home.activity;
	const now = Date.parse(home.generatedAt);
	const { locale, timeZone } = home.viewer;
	return (
		<HomeSection id="home-activity" title="Activity" class="home-feed">
			{read.ok
				? (
					<HomeTabStrip
						class="home-feed__filters"
						label="Activity filters"
						tone="lane"
						activeKey={read.data.category}
						items={read.data.categories.map((category) => ({
							key: category,
							label: ACTIVITY_CATEGORY_LABEL[category],
							href: activityCategoryHref(category),
							icon: FILTER_ICON[category],
						}))}
					/>
				)
				: null}
			{!read.ok
				? <HomeNotice text={read.message} />
				: read.data.events.length === 0
				? <MetaLine class="home-sec__empty" items={[EMPTY[read.data.category] ?? EMPTY.all]} />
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
														{event.href ? <a href={event.href}>{event.title}</a> : event.title}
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
										href={activityNextHref(read.data.category, read.data.nextCursor)}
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
	);
}
