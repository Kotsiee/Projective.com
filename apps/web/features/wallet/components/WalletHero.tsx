import type { JSX, RefObject } from "preact";
import { useRef } from "preact/hooks";
import { Tooltip } from "@projective/ui/feedback";
import { ActionMenu, type MenuItem } from "@projective/ui/navigation";
import { Icon } from "@projective/ui/icons";
import { MetaLine } from "@projective/ui/display";
import { estimateNoteItems, MoneyView, useMoneyEstimate } from "@projective/ui/display/money";
import { useScreenShareActive } from "@projective/ui/utils/screen-share";
import type {
	AllocationState,
	MoneyView as Money,
	WalletOverview,
	WalletSwitcher,
} from "../types/wallet-types.ts";
import {
	actionName,
	ALLOCATION_ORDER,
	fundStateHint,
	type HeroActions,
	type ResolvedAction,
} from "../core/wallet-home.ts";
import { WALLET_ACTION_ATTR, WALLET_MORE_ATTR } from "../core/wallet-intent.ts";
import {
	type FlowPeriod,
	fundStateLabel,
	viewLabel,
	walletPageHref,
	walletParam,
	type WalletView,
} from "../core/wallet-model.ts";
import { deckParam, deckPosition, neighbourOf, scopeDeck, scopeHref } from "../core/scope-deck.ts";
import { useScopeSwipe } from "../hooks/useScopeSwipe.ts";
import { ActionIcon, FundStateIcon } from "./wallet-glyphs.tsx";
import { HeroTools } from "./WalletTools.tsx";
import { HeroAurora } from "./HeroAurora.tsx";
import { ScopeSwitcher } from "./ScopeSwitcher.tsx";
import { KhatamField } from "@features/explore/components/KhatamField.tsx";

/** Props for {@link WalletHero}. */
export interface WalletHeroProps {
	/**
	 * The page the hero heads. The overview carries the balance and the actions; every other page a
	 * compact hero naming the page, so the chrome stays one surface as the reader moves between them.
	 */
	view: WalletView;
	overview: WalletOverview;
	switcher: WalletSwitcher;
	actions: HeroActions;
	/** The currency the page is drawn in (`?display=`), carried into account links. */
	display: string;
	/** The page's window (`?flow=`), carried when the reader moves to another wallet. */
	flow: FlowPeriod | null;
	onAction: (action: ResolvedAction) => void;
	heroRef?: RefObject<HTMLElement | null>;
}

interface Metric {
	state: AllocationState;
	value: Money;
	hint: string;
}

/**
 * The hero's fund-state figures, in the allocation meter's order so the two read the same way; Earmarked
 * appears only while a pot holds something, Reserved only while something is reserved.
 */
function metricsOf(o: WalletOverview): Metric[] {
	const values: Record<AllocationState, Money> = {
		available: o.available,
		earmarked: o.earmarked,
		pending: o.pending,
		locked: o.locked,
		on_hold: o.onHold,
	};
	return ALLOCATION_ORDER
		.filter((state) => state !== "on_hold" || o.onHold.minor > 0)
		.filter((state) => state !== "earmarked" || o.earmarked.minor > 0)
		.map((state) => ({ state, value: values[state], hint: fundStateHint(state, o) }));
}

function Conversion({ overview }: { overview: WalletOverview }): JSX.Element | null {
	const sharing = useScreenShareActive();
	const origin = overview.available.origin;
	const shown = overview.capital.currency.toUpperCase();
	const held = origin?.currency.toUpperCase();
	if (!origin || !held || held === shown) return null;
	const rate = origin.fxRate.toLocaleString("en-GB", { maximumFractionDigits: 4 });
	// While screen sharing the rate goes too: beside a masked balance it says nothing, and it is a figure.
	const detail = sharing
		? `Held in ${held}, shown in ${shown}.`
		: `Held in ${held}, shown in ${shown} at 1 ${held} = ${rate} ${shown}.`;
	return (
		<p class="wlt-hero__fx">
			<Tooltip content={detail}>
				<span class="wlt-hero__fx-term">Converted from {held}</span>
			</Tooltip>
			<span class="ui-visually-hidden">. {detail}</span>
		</p>
	);
}

function CurrencyTabs(
	{ overview, switcher, view }: {
		overview: WalletOverview;
		switcher: WalletSwitcher;
		view: WalletView;
	},
): JSX.Element | null {
	const rows = overview.currencies;
	const narrowed = rows.some((row) => row.selected);
	if (rows.length < 2 && !narrowed) return null;
	const param = walletParam(switcher.active.scope, switcher.active.id);
	return (
		<nav class="wlt-currencies" aria-label="Currency wallets">
			<a
				class="wlt-currencies__item"
				href={walletPageHref(view, param)}
				aria-current={narrowed ? undefined : "page"}
			>
				All currencies
			</a>
			{rows.map((row) => (
				<a
					key={row.currency}
					class="wlt-currencies__item"
					href={walletPageHref(view, param, null, null, row.currency)}
					aria-current={row.selected ? "page" : undefined}
				>
					<span class="wlt-currencies__code">{row.currency}</span>
					<MoneyView value={row.available} size="micro" exact class="wlt-currencies__amount" />
				</a>
			))}
		</nav>
	);
}

function MetricMark({ state }: { state: AllocationState }): JSX.Element {
	return state === "available"
		? <span class="wlt-metric__dot" aria-hidden="true" />
		: <FundStateIcon state={state} size="2xs" class="wlt-metric__glyph" />;
}

/**
 * The compact banner's one line under the page's name: the balance, where the money is held when the
 * page is drawn in another currency, and, when the balance is an estimate, the date of its rates (stale
 * when it is) and the currencies left out of it (Decision #337, ruling M5 (f)). The figure is a
 * `MoneyView` node, so Screen Sharing hides it; the note carries no figure.
 */
function CompactMeta(
	{ overview, label }: { overview: WalletOverview; label: string },
): JSX.Element | null {
	const shown = overview.capital.currency.toUpperCase();
	const held = overview.available.origin?.currency.toUpperCase();
	const { estimate, locale } = useMoneyEstimate([overview.capital]);
	const note = estimateNoteItems(estimate, locale, "line").map((text) => ({ text, tabular: true }));
	return (
		<MetaLine
			class="wlt-hero__meta"
			items={[
				{
					text: `${label} ${overview.capital.display}`,
					node: (
						<>
							{label} <MoneyView value={overview.capital} size="body" hideOrigin hideNote />
						</>
					),
				},
				held && held !== shown && `Held in ${held}`,
				...note,
			]}
		/>
	);
}

function ActionPill(
	{ item, slim, onAction }: {
		item: ResolvedAction;
		slim: boolean;
		onAction: (a: ResolvedAction) => void;
	},
): JSX.Element {
	const button = (
		<button
			type="button"
			class={slim ? "wlt-pill wlt-pill--slim" : "wlt-pill"}
			data-locked={item.locked ? "true" : undefined}
			{...{ [WALLET_ACTION_ATTR]: item.action }}
			aria-label={actionName(item) ?? undefined}
			onClick={() => onAction(item)}
		>
			<span class="wlt-pill__icon" aria-hidden="true">
				<ActionIcon action={item.action} size="sm" />
				{item.locked && <Icon name="lock" class="wlt-pill__lock" />}
			</span>
			<span class="wlt-pill__label">{item.label}</span>
		</button>
	);
	return item.locked && item.reason ? <Tooltip content={item.reason}>{button}</Tooltip> : button;
}

function MorePill(
	{ items, slim, onAction }: {
		items: ResolvedAction[];
		slim: boolean;
		onAction: (a: ResolvedAction) => void;
	},
): JSX.Element {
	// A locked row stays live: its command opens the dialog that explains the lock and links the fix,
	// while the row itself reads "…, unavailable" with the reason as its Tooltip and description.
	const model: MenuItem[] = items.map((item) => ({
		key: item.action,
		label: item.label,
		glyph: <ActionIcon action={item.action} size="sm" />,
		locked: item.locked,
		disabledReason: item.locked ? item.reason ?? undefined : undefined,
		ariaLabel: item.locked ? `${item.label}, unavailable` : undefined,
		command: () => onAction(item),
	}));
	return (
		<ActionMenu
			model={model}
			aria-label="More actions"
			placement="bottom"
			trigger={(api) => (
				<button
					type="button"
					ref={api.ref as RefObject<HTMLButtonElement | null>}
					class={slim ? "wlt-pill wlt-pill--slim" : "wlt-pill"}
					{...{ [WALLET_MORE_ATTR]: "" }}
					aria-haspopup="menu"
					aria-expanded={api.expanded}
					aria-controls={api.panelId}
					onClick={api.toggle}
				>
					<span class="wlt-pill__icon" aria-hidden="true">
						<Icon name="kebab-horizontal" size="sm" />
					</span>
					<span class="wlt-pill__label">More</span>
				</button>
			)}
		/>
	);
}

/**
 * The luminous hero on every wallet page: the scope carousel over the balance it names, the
 * fund-state figures, and the capability-gated action pills — the one home of every money action
 * (the lane carries none). Off the overview the hero is the compact banner (Decision #681): the same
 * selector, then one line holding the page's name, the balance as a meta line and the same actions as
 * slim pills.
 *
 * The carousel and the balance are one deck: dragging it sideways moves the balance with the pointer
 * and, past the commit point, navigates to the neighbouring wallet's address for the same page; the
 * chevrons, the arrow keys and the dropdown go to the same addresses. The hero starts below the top
 * bar and clips its own ground, it stays pinned while the dashboard sheet slides over it, and its top
 * inline-end corner holds the Settings button alone.
 */
export function WalletHero(props: WalletHeroProps): JSX.Element {
	const { overview, switcher, actions, view } = props;
	const aggregate = overview.ref.scope === "aggregate";
	const accountCount = switcher.accounts.length;
	const compact = view !== "overview";
	const balanceLabel = aggregate
		? `Available across ${accountCount} ${accountCount === 1 ? "account" : "accounts"}`
		: "Total balance";
	const ownRef = useRef<HTMLElement>(null);
	const heroRef = props.heroRef ?? ownRef;
	const at = deckPosition(scopeDeck(switcher), deckParam(switcher.active));
	const swipe = useScopeSwipe({
		enabled: at.count > 1,
		onCommit: (step) => {
			const target = neighbourOf(at, step);
			if (target) location.assign(scopeHref(target, view, props.display, props.flow));
		},
	});
	const hasActions = actions.pills.length + actions.more.length > 0;
	// In the compact banner the pills sit inside the swipe deck, so a press that starts on one never
	// starts a wallet swipe.
	const actionsOrNote = hasActions
		? (
			<div
				class="wlt-actions"
				role="group"
				aria-label="Wallet actions"
				onPointerDown={compact ? (e) => e.stopPropagation() : undefined}
			>
				{actions.pills.map((item) => (
					<ActionPill key={item.action} item={item} slim={compact} onAction={props.onAction} />
				))}
				{actions.more.length > 0 && (
					<MorePill items={actions.more} slim={compact} onAction={props.onAction} />
				)}
			</div>
		)
		: (
			<p class="wlt-hero__note">
				{aggregate
					? "A read-only total. Choose an account to move money."
					: "You can view this vault. Money actions belong to its owners and admins."}
			</p>
		);
	return (
		<section
			class={compact ? "wlt-hero wlt-hero--compact" : "wlt-hero"}
			ref={heroRef}
			aria-labelledby="wlt-title"
		>
			<HeroAurora host={heroRef} />
			{/* The khatam weave over the lit corner, masked into the charcoal (Decision #680). */}
			<KhatamField id="wlt-hero-weave" class="wlt-hero__weave" scale={1.25} />
			<HeroTools />
			<div class="wlt-hero__inner">
				<div
					ref={swipe.deckRef}
					class="wlt-hero__deck"
					data-phase={swipe.phase.value}
					data-swipe={at.count > 1 ? "true" : undefined}
					{...swipe.handlers}
				>
					<ScopeSwitcher
						switcher={switcher}
						view={view}
						display={props.display}
						flow={props.flow}
						onStep={swipe.leave}
					/>

					{compact && (
						<div class="wlt-hero__bar">
							<div ref={swipe.slideRef} class="wlt-hero__slide">
								<h1 id="wlt-title" class="wlt-hero__title">{viewLabel(view)}</h1>
								<CompactMeta overview={overview} label={balanceLabel} />
							</div>
							{actionsOrNote}
						</div>
					)}
					{compact && !aggregate && (
						<CurrencyTabs overview={overview} switcher={switcher} view={view} />
					)}

					{!compact && (
						<div ref={swipe.slideRef} class="wlt-hero__slide">
							<div class="wlt-hero__balance">
								<h1 id="wlt-title" class="ui-visually-hidden">Wallet</h1>
								<p class="wlt-hero__label">{balanceLabel}</p>
								<p class="wlt-hero__figure">
									<MoneyView value={overview.capital} size="hero" />
								</p>
								{!aggregate && <Conversion overview={overview} />}
							</div>

							{!aggregate && <CurrencyTabs overview={overview} switcher={switcher} view={view} />}

							{!aggregate && (
								<dl class="wlt-metrics">
									{metricsOf(overview).map((m) => (
										<div class="wlt-metric" key={m.state}>
											<dt class="wlt-metric__label">
												<Tooltip content={m.hint}>
													<span class="wlt-metric__term">
														<MetricMark state={m.state} />
														{fundStateLabel(m.state)}
													</span>
												</Tooltip>
												<span class="ui-visually-hidden">: {m.hint}</span>
											</dt>
											<dd class="wlt-metric__value">
												<MoneyView value={m.value} size="body" hideOrigin hideNote />
											</dd>
										</div>
									))}
								</dl>
							)}
						</div>
					)}
				</div>

				{!compact && actionsOrNote}
			</div>
		</section>
	);
}
