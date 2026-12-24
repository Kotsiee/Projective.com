import type { JSX } from "preact";
import { Tooltip } from "@projective/ui/feedback";
import { Icon } from "@projective/ui/icons";
import { Avatar, displayLocale, MetaLine, Tag } from "@projective/ui/display";
import { MoneyView } from "@projective/ui/display/money";
import type { Severity } from "@projective/ui/fields";
import { kindFallbackImage } from "@web/components/UserAvatar.tsx";
import { profileHref } from "@features/projects/core/routing.ts";
import type { LedgerLine, LedgerPartyKind, LedgerSettlement } from "../types/wallet-types.ts";
import { methodName } from "../core/wallet-home.ts";
import { isElsewhere, settlementLabel } from "../core/wallet-model.ts";
import { CategoryIcon } from "./wallet-glyphs.tsx";

/** Props for {@link LedgerRow}. */
export interface LedgerRowProps {
	line: LedgerLine;
	/** Whether the island has hydrated; a local clock time is only drawn once the browser's zone is known. */
	mounted: boolean;
	onOpen: (line: LedgerLine) => void;
	/**
	 * Downloads the line's invoice PDF (`receiptHref`) as a request, so a refusal is said in words
	 * beside the list rather than opened as raw JSON (Audit R11).
	 */
	onReceipt: (href: string) => void;
	/** The invoice PDF being fetched (its `href`), or `null`. */
	receiptBusy: string | null;
}

const PARTY_NOUN: Readonly<Record<LedgerPartyKind, string>> = {
	user: "Person",
	team: "Team",
	business: "Business",
};

/**
 * A settlement state's tone as a lifecycle `Tag` (FA D12): money still clearing takes the quiet
 * secondary tone, a line a dispute froze the warning tone. `cleared` draws no tag.
 */
export const SETTLEMENT_TONE: Readonly<Record<Exclude<LedgerSettlement, "cleared">, Severity>> = {
	pending: "secondary",
	disputed: "warning",
};

let timeFormat: { locale: string; format: Intl.DateTimeFormat } | null = null;

/** The clock-time formatter in the viewer's locale (the currency store's), rebuilt only when it changes. */
function clockIn(locale: string): Intl.DateTimeFormat {
	if (timeFormat?.locale !== locale) {
		timeFormat = {
			locale,
			format: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }),
		};
	}
	return timeFormat.format;
}

/**
 * "14:32" in the viewer's locale for a line filed under Today or Yesterday (once hydrated, so the
 * browser's zone is known), else the server's date label.
 */
function whenOf(line: LedgerLine, mounted: boolean): string | null {
	const recent = line.group === "Today" || line.group === "Yesterday";
	if (!recent) return line.dateLabel;
	if (!mounted || typeof Intl === "undefined") return null;
	const at = Date.parse(line.at);
	return Number.isFinite(at) ? clockIn(displayLocale.value).format(at) : null;
}

/**
 * One ledger line, dense: the counterparty's face (or the line's category glyph when there is none),
 * the title, then — as one `MetaLine` of secondary text (§B.11) — who it was with (name, `@handle`,
 * and what kind of party), what it was about (linked when it has an address), the card that paid, and
 * when, the card and the time in `tabular-nums`. The trailing column carries the signed amount, its
 * settlement state as a lifecycle `Tag` when it is not simply cleared (§3 gate 7), and the invoice
 * PDF where one exists.
 *
 * The row opens its detail dialog through ONE button stretched across it; the links inside it sit
 * above that stretch, so nothing interactive is nested inside anything interactive.
 */
export function LedgerRow(
	{ line, mounted, onOpen, onReceipt, receiptBusy }: LedgerRowProps,
): JSX.Element {
	const credit = line.direction === "credit";
	const kind = line.counterpartyKind;
	const handle = line.counterpartyHandle;
	const party = line.counterparty
		? (
			<span class="wlt-lrow__party">
				{kind === "user" && handle
					? <a class="wlt-lrow__link" href={profileHref(handle)}>{line.counterparty}</a>
					: line.counterparty}
				{handle && <span class="wlt-lrow__handle">@{handle}</span>}
				{kind && kind !== "user" && <span class="wlt-lrow__kind">{PARTY_NOUN[kind]}</span>}
			</span>
		)
		: null;
	const subject = line.subject
		? isElsewhere(line.subject.href)
			? <a class="wlt-lrow__link" href={line.subject.href}>{line.subject.label}</a>
			: line.subject.label
		: null;
	const card = line.instrument
		? methodName({ label: null, brand: line.instrument.brand, last4: line.instrument.last4 })
		: null;
	const when = whenOf(line, mounted);

	return (
		<div class="wlt-lrow" data-direction={line.direction} data-settlement={line.settlement}>
			<span class="wlt-lrow__lead" aria-hidden="true">
				{line.counterparty
					? (
						<Avatar
							image={line.counterpartyAvatar ?? undefined}
							fallbackImage={kindFallbackImage(kind)}
							label={line.counterparty}
							shape={kind === "user" ? "circle" : "square"}
							size={40}
						/>
					)
					: (
						<span class="wlt-lrow__mark" data-category={line.category}>
							<CategoryIcon category={line.category} size="sm" />
						</span>
					)}
			</span>
			<span class="wlt-lrow__body">
				<button type="button" class="wlt-lrow__open" onClick={() => onOpen(line)}>
					<span class="wlt-lrow__title">{line.title}</span>
				</button>
				<MetaLine
					as="span"
					class="wlt-lrow__meta"
					items={[
						party && { text: line.counterparty!, node: party },
						subject && {
							text: line.subject!.label,
							node: <span class="wlt-lrow__subject">{subject}</span>,
						},
						card && { text: card, tabular: true },
						when && { text: when, tabular: true },
					]}
				/>
			</span>
			<span class="wlt-lrow__trail">
				<MoneyView
					value={line.amount}
					size="body"
					sign={credit ? "+" : "−"}
					tone={credit ? "credit" : "default"}
					hideOrigin
					class="wlt-lrow__amount"
				/>
				{(line.settlement !== "cleared" || line.receiptHref) && (
					<span class="wlt-lrow__facts">
						{line.settlement !== "cleared" && (
							<Tag
								value={settlementLabel(line.settlement)}
								severity={SETTLEMENT_TONE[line.settlement]}
								variant="subtle"
								rounded
								icon={
									<Icon name={line.settlement === "disputed" ? "warning" : "clock"} size="2xs" />
								}
							/>
						)}
						{line.receiptHref && (
							<Tooltip content="Invoice PDF">
								<button
									type="button"
									class="wlt-iconbtn wlt-lrow__receipt ui-hit"
									aria-label={`Invoice PDF for ${line.title}`}
									aria-busy={receiptBusy === line.receiptHref || undefined}
									disabled={receiptBusy !== null}
									onClick={() => onReceipt(line.receiptHref!)}
								>
									<Icon name="document" size="xs" />
								</button>
							</Tooltip>
						)}
					</span>
				)}
			</span>
		</div>
	);
}
