import { Fragment, type JSX } from "preact";
import type { HomeViewModel } from "@projective/types/home";
import { type WorkspaceDetail, workspaceHref } from "@projective/types/workspace";
import {
	Avatar,
	MetaLine,
	type MetaLineEntry,
	MoneyView,
	VerificationStampBadge,
} from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { HomeOverviewView } from "@features/home/components/HomeOverviewView.tsx";
import { HomeEmpty, HomeSection } from "@features/home/components/HomeSection.tsx";
import { STAMP_OF } from "@features/home/components/HomeBand.tsx";
import { formatDate } from "@features/home/core/home-view.ts";
import DiscoveryScoreStrip from "@features/discovery/islands/DiscoveryScoreStrip.island.tsx";
import {
	consoleReadiness,
	heroFacts,
	heroMenuRows,
	type RosterPanel,
	rosterPanel,
	type SpendPanel,
	spendPanel,
	type WalletPanel,
	walletPanel,
} from "../../core/console-overview-model.ts";
import { EntityMark } from "../EntityMark.tsx";
import { mayViewModule } from "../../core/module-registry.tsx";
import { consoleIdentityLink } from "../../core/lane-model.ts";
import ConsoleHeroActions from "../../islands/ConsoleHeroActions.island.tsx";
import ReadinessScoreStrip from "../../islands/ReadinessScoreStrip.island.tsx";
import PublishWorkspace from "../../islands/PublishWorkspace.island.tsx";
import { publishAction } from "../../core/publish-model.ts";

/**
 * ConsoleOverview — a team's or business's Overview, drawn on `/home`'s command center (Decision #713):
 * the same page a member sees at `/home` while acting as it, whatever they act as now.
 *
 * Top to bottom: the hero (a full-width top bar — Act as true-centred, the `···` kebab at the inline
 * end — then the centred mark, the name and its verification stamp, and one MetaLine of facts); the readiness strip (a live
 * team's Discovery Score, else the setup checklist, which a member may hide on this device); then
 * `/home`'s two-column bento — Needs you, Active work and the pipeline in the main column, the next 48
 * hours and drafts in the aside — with the entity's own panels after them: a team's Roster & split; a
 * business's Recent escrow & spend and its Wallet.
 *
 * The view model is `loadEntityHomeData`'s, read as the entity; the panels read the console's own
 * detail. A panel the viewer was answered no money for is absent, never zero.
 */

type Overview = Extract<HomeViewModel, { tab: "overview" }>;

/** Any of the console's command-center tabs (the hero reads only the header every tab carries). */
type AnyTab = HomeViewModel;

export interface ConsoleOverviewProps {
	workspace: WorkspaceDetail;
	home: Overview;
}

// #region Hero
/**
 * The hero over every command-center tab (Decisions #715, #718) — `/home`'s band, as the entity: the
 * full-width `1fr auto 1fr` top bar (its first cell empty, since an entity has no status of its own;
 * Act as true-centred; the kebab flush to the end), then the centred mark, the name and its stamp, and
 * one MetaLine of facts. Settings is not here: it sits on the tab row's inline end. A draft's Publish
 * sits under the facts as the hero's one primary action, for a `manage_settings` holder (Decision #719).
 */
export function ConsoleHero({ ws, home }: { ws: WorkspaceDetail; home: AnyTab }): JSX.Element {
	const identity = home.header.identity;
	const facts = heroFacts(ws, identity.standingRung?.label ?? null);
	const wallet = home.header.wallet?.ok ? home.header.wallet.data : null;
	const items: MetaLineEntry[] = [facts.handle];
	if (facts.lifecycle) items.push(facts.lifecycle);
	if (facts.standing) items.push(facts.standing);
	if (wallet) {
		items.push({
			text: `${wallet.availableDisplay} available`,
			tabular: true,
			node: (
				<>
					<MoneyView minor={wallet.availableCents} currency={wallet.currency} /> available
				</>
			),
		});
	}
	if (facts.acting) items.push("You are acting as it");
	const publish = publishAction({
		kind: ws.kind,
		status: ws.status,
		capabilities: ws.viewerCapabilities,
	});
	// The mark and the name open the entity's profile, as `/home`'s open the viewer's (`HomeBand`).
	const link = consoleIdentityLink({
		kind: ws.kind,
		handle: ws.handle,
		status: ws.status,
		capabilities: ws.viewerCapabilities,
		module: home.tab,
	});
	const mark = (
		<EntityMark kind={ws.kind} name={ws.name} handle={ws.handle} image={ws.avatar} size="lg" />
	);
	return (
		<header class="home-band wsp-home__hero">
			<div class="home-acts">
				<div class="home-acts__start" />
				<ConsoleHeroActions
					kind={ws.kind}
					id={ws.id}
					name={ws.name}
					handle={ws.handle}
					acting={ws.isActing}
					menu={heroMenuRows({
						kind: ws.kind,
						handle: ws.handle,
						publicPage: ws.status === "active",
						profileHref: mayViewModule("profile", ws.kind, ws.viewerCapabilities)
							? workspaceHref(ws.kind, ws.handle, "profile")
							: null,
						settingsHref: mayViewModule("settings", ws.kind, ws.viewerCapabilities)
							? workspaceHref(ws.kind, ws.handle, "settings")
							: null,
					})}
				/>
			</div>
			<div class="home-band__identity">
				{/* The mark repeats the heading's link for the pointer; the keyboard reaches it once. */}
				{link
					? (
						<a class="home-band__avatar" href={link.href} tabIndex={-1} aria-hidden="true">
							{mark}
						</a>
					)
					: <span class="home-band__avatar" aria-hidden="true">{mark}</span>}
				<h1 class="home-band__name">
					{link
						? (
							<a class="home-band__name-link ui-hit-line" href={link.href}>
								{ws.name}
								<span class="ui-visually-hidden">. {link.hint}</span>
							</a>
						)
						: ws.name}
					<VerificationStampBadge stamp={STAMP_OF[identity.verificationBadge]} size="sm" />
				</h1>
				<div class="home-band__facts">
					<MetaLine class="home-band__meta" items={items} />
				</div>
				{publish
					? (
						<PublishWorkspace
							kind={ws.kind}
							id={ws.id}
							label={publish.label}
							class="wsp-home__publish"
						/>
					)
					: null}
			</div>
		</header>
	);
}
// #endregion

// #region Readiness
function Readiness({ ws, home }: { ws: WorkspaceDetail; home: Overview }): JSX.Element | null {
	const { overview } = home;
	const readiness = consoleReadiness({ detail: ws, discovery: overview.discovery ?? null });
	switch (readiness.kind) {
		case "discovery":
			return (
				<div class="home-readiness">
					<DiscoveryScoreStrip
						score={readiness.discovery.score}
						note={readiness.discovery.note}
						subjectType={readiness.discovery.subjectType}
						handle={readiness.discovery.handle}
						teamId={readiness.discovery.subjectType === "team" ? ws.id : undefined}
					/>
				</div>
			);
		case "readiness":
			return (
				<div class="home-readiness">
					<ReadinessScoreStrip model={readiness.model} />
				</div>
			);
		default:
			return null;
	}
}
// #endregion

// #region Panels
function RosterSplit({ panel }: { panel: RosterPanel }): JSX.Element {
	return (
		<HomeSection
			id="wsp-home-roster"
			title={panel.splitHref ? "Roster & split" : "Roster"}
			tile
			hint={panel.splitHref
				? "The active members and each one's share of the team's payouts. Members appear here once they accept their invitation."
				: "The active members and their roles. Members appear here once they accept their invitation."}
			link={{
				label: panel.splitHref ? "Payout split" : "Members",
				href: panel.splitHref ?? panel.href,
			}}
		>
			{panel.rows.length === 0
				? (
					<HomeEmpty
						icon="members"
						title="Nobody active yet"
						action={{ label: "Members", href: panel.href }}
					/>
				)
				: (
					<ol class="home-list">
						{panel.rows.map((row) => (
							<li key={row.key}>
								<div class="home-row">
									<span class="home-row__mark" aria-hidden="true">
										<Avatar label={row.name} image={row.avatar || undefined} size="sm" />
									</span>
									<div class="home-row__text">
										<p class="home-row__title">
											<a class="ui-hit-line" href={`/@${row.handle}`}>{row.name}</a>
										</p>
										<MetaLine
											items={[
												row.role,
												row.share ? { text: `${row.share} of payouts`, tabular: true } : null,
											]}
										/>
									</div>
								</div>
							</li>
						))}
					</ol>
				)}
			{panel.more > 0
				? <MetaLine items={[{ text: `and ${panel.more} more`, tabular: true }]} />
				: null}
		</HomeSection>
	);
}

function Wallet({ panel }: { panel: WalletPanel }): JSX.Element {
	return (
		<HomeSection
			id="wsp-home-wallet"
			title="Wallet"
			tile
			hint="The pooled wallet: money added here funds the projects the business commissions, held in escrow stage by stage."
			link={{ label: "Open the wallet", href: panel.href }}
		>
			{panel.figures.length === 0
				? (
					<HomeEmpty
						icon="wallet"
						title="Nothing in the wallet yet"
						action={{ label: "Open the wallet", href: panel.href }}
					/>
				)
				: (
					<dl class="wsp-home__figures">
						{panel.figures.map((f) => (
							<Fragment key={f.key}>
								<dt class="wsp-home__figure-label">{f.label}</dt>
								<dd class="wsp-home__figure-value">
									<MoneyView value={f.money} />
								</dd>
							</Fragment>
						))}
					</dl>
				)}
			{panel.otherCurrencies.length > 0
				? (
					<MetaLine
						class="wsp-home__panel-note"
						items={[`Also held in ${panel.otherCurrencies.join(", ")}`]}
					/>
				)
				: null}
		</HomeSection>
	);
}

function RecentSpend(
	{ panel, locale, timeZone }: { panel: SpendPanel; locale: string; timeZone: string },
): JSX.Element {
	// A spend row is a sentence with its amount in it ("Priya Raman added US$60,000.00"): masked while
	// screen sharing (Decision #297).
	const mask = useMaskFigures();
	return (
		<HomeSection
			id="wsp-home-spend"
			title="Recent escrow & spend"
			tile
			hint="Escrow funded for a stage, released on approval, and approved spend, newest first."
			aside={panel.pending > 0
				? (
					<MetaLine
						items={[{
							text: panel.pending === 1 ? "1 request waiting" : `${panel.pending} requests waiting`,
							tabular: true,
						}]}
					/>
				)
				: null}
			link={{ label: "Spend", href: panel.href }}
		>
			{panel.rows.length === 0
				? <HomeEmpty icon="wallet" title="No money has moved yet" />
				: (
					<ol class="home-list">
						{panel.rows.map((row) => (
							<li key={row.key}>
								<div class="home-row">
									<span class="home-row__mark" aria-hidden="true">
										<Icon name="wallet" size="sm" />
									</span>
									<div class="home-row__text">
										<p class="home-row__title">
											{row.href
												? <a class="ui-hit-line" href={row.href}>{mask(row.text)}</a>
												: mask(row.text)}
										</p>
										<MetaLine items={[row.actor, formatDate(row.at, locale, timeZone)]} />
									</div>
								</div>
							</li>
						))}
					</ol>
				)}
		</HomeSection>
	);
}
// #endregion

/** The console's Overview. */
export function ConsoleOverview({ workspace: ws, home }: ConsoleOverviewProps): JSX.Element {
	const roster = rosterPanel(ws);
	const wallet = walletPanel(ws);
	const spend = spendPanel(ws);
	const { locale, timeZone } = home.viewer;
	return (
		<>
			<HomeOverviewView
				home={home}
				slots={{
					readiness: <Readiness ws={ws} home={home} />,
					main: spend ? <RecentSpend panel={spend} locale={locale} timeZone={timeZone} /> : null,
					aside: (
						<>
							{roster ? <RosterSplit panel={roster} /> : null}
							{wallet ? <Wallet panel={wallet} /> : null}
						</>
					),
				}}
			/>
		</>
	);
}
