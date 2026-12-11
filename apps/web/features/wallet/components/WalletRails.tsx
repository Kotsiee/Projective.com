import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Icon } from "@projective/ui/icons";
import { MetaLine } from "@projective/ui/display";
import { MoneyNote, MoneyView } from "@projective/ui/display/money";
import { LaneIconButton, LaneSection } from "@projective/ui/navigation";
import type { WalletOverview, WalletPotView } from "../types/wallet-types.ts";
import { scheduleRows } from "../core/wallet-home.ts";
import { openWalletDialog, type WalletSchedules } from "../core/wallet-state.ts";
import { WalletGlyph } from "./wallet-glyphs.tsx";

/** Props for {@link WalletRails}. */
export interface WalletRailsProps {
	overview: WalletOverview;
	/** The wallet's recurring deposits and automatic payout; `null` where they could not be read. */
	schedules: WalletSchedules | null;
	/** Keeps the sections' ids unique where the lane and the phone sheet both hold a copy. */
	idPrefix: string;
}

function potMeta(pot: WalletPotView): string | null {
	const share = pot.autoAllocateBp / 100;
	return share > 0 ? `Sets aside ${share.toLocaleString("en-GB")}% of income` : null;
}

/**
 * The wallet's pots (Decision #337, ruling M6; FBP UI3): each pot's name opens the Pots dialog, where
 * it is edited and money is set aside or released, and the + opens it on a new pot. Beneath them, the
 * wallet's Available and Earmarked as one meta line — what can be spent and what the pots hold.
 */
function Pots(
	{ overview, idPrefix }: { overview: WalletOverview; idPrefix: string },
): JSX.Element | null {
	const open = useSignal(true);
	const pots = overview.personal?.pots ?? [];
	const canSave = overview.potActions.includes("save_pot");
	if (!overview.personal || (pots.length === 0 && !canSave)) return null;
	const trigger = canSave
		? (
			<LaneIconButton
				icon={<Icon name="plus" size="sm" />}
				label="New pot"
				onClick={() => openWalletDialog({ kind: "pots", start: "new" })}
			/>
		)
		: undefined;
	const split = pots.length > 0 && (
		<MetaLine
			size="xs"
			class="wlt-glance__split"
			items={[
				{
					text: `Available ${overview.available.display}`,
					tabular: true,
					node: (
						<>
							Available <MoneyView value={overview.available} size="micro" hideOrigin hideNote />
						</>
					),
				},
				{
					text: `Earmarked ${overview.earmarked.display}`,
					tabular: true,
					node: (
						<>
							Earmarked <MoneyView value={overview.earmarked} size="micro" hideOrigin hideNote />
						</>
					),
				},
			]}
		/>
	);
	return (
		<LaneSection
			id={`${idPrefix}-pots`}
			icon={<WalletGlyph name="pot" size="sm" />}
			label="Pots & reserves"
			open={open.value}
			onToggle={() => (open.value = !open.value)}
			action={trigger}
		>
			{pots.length > 0
				? (
					<>
						<ul class="wlt-glance">
							{pots.map((pot) => {
								const meta = potMeta(pot);
								return (
									<li key={pot.id} class="wlt-glance__row">
										<button
											type="button"
											class="wlt-glance__name wlt-glance__link"
											aria-haspopup="dialog"
											onClick={() => openWalletDialog({ kind: "pots" })}
										>
											{pot.name}
										</button>
										<MoneyView
											value={pot.balance}
											size="micro"
											hideOrigin
											hideNote
											class="wlt-glance__amount"
										/>
										{meta && <span class="wlt-glance__meta">{meta}</span>}
									</li>
								);
							})}
						</ul>
						{split}
						<MoneyNote
							values={[...pots.map((pot) => pot.balance), overview.available, overview.earmarked]}
							size="xs"
							class="wlt-glance__note"
						/>
					</>
				)
				: <p class="wlt-glance__empty">Set money aside for tax or a goal.</p>}
		</LaneSection>
	);
}

function Scheduled(
	{ schedules, idPrefix }: { schedules: WalletSchedules | null; idPrefix: string },
): JSX.Element {
	const open = useSignal(true);
	const rows = scheduleRows(schedules?.rules ?? null, schedules?.schedule ?? null);
	return (
		<LaneSection
			id={`${idPrefix}-schedules`}
			icon={<Icon name="calendar" size="sm" />}
			label="Scheduled"
			open={open.value}
			onToggle={() => (open.value = !open.value)}
		>
			{rows.length > 0
				? (
					<>
						<ul class="wlt-glance">
							{rows.map((row) => (
								<li
									key={row.id}
									class="wlt-glance__row"
									data-paused={row.paused ? "true" : undefined}
								>
									<span class="wlt-glance__name">{row.title}</span>
									{row.amount && (
										<MoneyView
											value={row.amount}
											size="micro"
											hideOrigin
											hideNote
											class="wlt-glance__amount"
										/>
									)}
									{row.when && <span class="wlt-glance__meta">{row.when}</span>}
								</li>
							))}
						</ul>
						<MoneyNote values={rows.map((row) => row.amount)} size="xs" class="wlt-glance__note" />
					</>
				)
				: (
					<p class="wlt-glance__empty">
						{schedules ? "No active schedules" : "Schedules couldn’t be read just now."}
					</p>
				)}
		</LaneSection>
	);
}

/**
 * The wallet at a glance, beneath the page links: the money set aside in pots (a personal wallet's,
 * the only ones the overview projects), then the standing schedules — recurring deposits and the
 * automatic payout, each with its next run. A converted figure keeps its `≈`; each list states its rates'
 * date once beneath it. Rows of facts in the meta register, never boxed; the controls are the pots'
 * names and the + beside them, each opening the Pots dialog. Nothing for the read-only rollup, which
 * holds no pots or schedules.
 */
export function WalletRails(props: WalletRailsProps): JSX.Element | null {
	if (props.overview.ref.scope === "aggregate") return null;
	return (
		<div class="wlt-rails">
			<Pots overview={props.overview} idPrefix={props.idPrefix} />
			<Scheduled schedules={props.schedules} idPrefix={props.idPrefix} />
		</div>
	);
}
