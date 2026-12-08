import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { InlineNotice, Popover, Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import { MoneyView } from "@projective/ui/display/money";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { BillRow, InvoicesView, StatementRow, WalletRef } from "../types/wallet-types.ts";
import type { DocumentDownload } from "../hooks/useDocumentDownload.ts";
import { DocumentNotice } from "./DocumentNotice.tsx";
import type { FeeStatementLink } from "../core/fee-statements.ts";
import { PhLine, PhMoney } from "./WalletSkeletons.tsx";

/** Props for {@link InvoicesPanel}. */
export interface InvoicesPanelProps {
	/** The vault's bills and statements, or `null` when the read failed and nothing is loaded. */
	view: InvoicesView | null;
	/** Whether this wallet is billed at all — only a business vault is. */
	billed: boolean;
	loading: boolean;
	error: string | null;
	onRetry: () => void;
	/** The page's document downloads: each issued statement's and each bill's PDF. */
	documents: DocumentDownload;
	/**
	 * The monthly platform fee statements (LEGAL LG8), newest first, for a personal or team wallet while
	 * the tax inside the platform's fees is switched on; `null` or absent hides the section.
	 */
	feeStatements?: readonly FeeStatementLink[] | null;
	/** The business vaults the viewer can open — where a wallet that is not billed sends them. */
	businesses: readonly WalletRef[];
	/** A vault's own invoices page, keeping the page's display currency. */
	hrefFor: (ref: WalletRef) => string;
}

/** Where a new business is started (ROUTING.md: `/businesses/create`). */
const CREATE_BUSINESS_HREF = "/businesses/create";

/**
 * The one step a wallet that is not billed offers (Decision #681): with one business vault, a link
 * straight to that vault's invoices; with several, a menu of them; with none, starting a business.
 */
function UnbilledAction(
	{ businesses, hrefFor }: {
		businesses: readonly WalletRef[];
		hrefFor: (ref: WalletRef) => string;
	},
): JSX.Element {
	const open = useSignal(false);
	if (businesses.length === 0) {
		return (
			<Button
				variant="outlined"
				severity="neutral"
				size="sm"
				href={CREATE_BUSINESS_HREF}
				label="Create a business"
				icon={<Icon name="arrow-right" size="xs" class="wlt-mirror" />}
				iconPos="right"
			/>
		);
	}
	if (businesses.length === 1) {
		const only = businesses[0];
		return (
			<Button
				size="sm"
				href={hrefFor(only)}
				label={`Switch to ${only.name}`}
				icon={<Icon name="switch" size="xs" />}
			/>
		);
	}
	return (
		<Popover
			open={open}
			placement="bottom"
			label="Business vaults"
			class="wlt-unbilled-pop"
			trigger={(api) => (
				<Button
					size="sm"
					triggerRef={api.ref}
					label="Switch to a business vault"
					icon={<Icon name="chevron-down" size="xs" />}
					iconPos="right"
					aria-haspopup="dialog"
					aria-expanded={api.expanded}
					aria-controls={api.panelId}
					onClick={api.toggle}
				/>
			)}
		>
			<ul class="wlt-scope-menu">
				{businesses.map((ref) => (
					<li key={ref.id}>
						<a class="ui-menu-item wlt-scope-menu__item" href={hrefFor(ref)}>
							<Icon name="building" size="sm" class="ui-menu-item__icon" />
							<span class="wlt-scope-menu__text">
								<span class="wlt-scope-menu__name">{ref.name}</span>
							</span>
						</a>
					</li>
				))}
			</ul>
		</Popover>
	);
}

/**
 * The platform's fees charged to this wallet, one statement a month, each fee with the tax inside it
 * (LEGAL LG8, Decision #649). Plain rows with their one control, the PDF.
 */
function FeeStatements(
	{ links, documents }: { links: readonly FeeStatementLink[]; documents: DocumentDownload },
): JSX.Element {
	return (
		<section class="wlt-section" aria-labelledby="wlt-fee-statements-title">
			<h2 id="wlt-fee-statements-title" class="wlt-section__title">Platform fee statements</h2>
			<ul class="wlt-statements__list">
				{links.map((link) => (
					<li key={link.month} class="wlt-statement">
						<span class="wlt-statement__text">
							<span class="wlt-statement__title">{link.label}</span>
							<span class="wlt-statement__meta">The platform's fees, with the tax inside each</span>
						</span>
						<PdfAction href={link.href} name={`the ${link.label} fee statement`} documents={documents} />
					</li>
				))}
			</ul>
		</section>
	);
}

/**
 * A row's PDF: a tier-5 text action (§B.8.1) that downloads the document the server linked, or says
 * why it could not, beneath the lists. Drawn only for a row with a document (`pdfHref`).
 */
function PdfAction(
	{ href, name, documents }: { href: string; name: string; documents: DocumentDownload },
): JSX.Element {
	const busy = documents.busy.value;
	return (
		<Button
			variant="text"
			size="sm"
			label="PDF"
			aria-label={`Download the PDF for ${name}`}
			loading={busy === href}
			disabled={busy !== null && busy !== href}
			onClick={() => void documents.run(href)}
		/>
	);
}

const STATEMENT_STATUS: Readonly<Record<StatementRow["status"], string>> = {
	draft: "Accruing",
	issued: "Issued",
	final: "Final",
};

function StatementFacts({ row }: { row: StatementRow }): JSX.Element {
	return (
		<dl class="wlt-dlg__facts">
			<div class="wlt-dlg__fact">
				<dt>Money in</dt>
				<dd>
					<MoneyView value={row.totalIn} size="body" hideOrigin />
				</dd>
			</div>
			<div class="wlt-dlg__fact">
				<dt>Money out</dt>
				<dd>
					<MoneyView value={row.totalOut} size="body" hideOrigin />
				</dd>
			</div>
			<div class="wlt-dlg__fact">
				<dt>Fees</dt>
				<dd>
					<MoneyView value={row.totalFees} size="body" hideOrigin />
				</dd>
			</div>
		</dl>
	);
}

function BillItem(
	{ bill, documents }: { bill: BillRow; documents: DocumentDownload },
): JSX.Element {
	return (
		<li class="wlt-statement" data-overdue={bill.overdue ? "true" : undefined}>
			<span class="wlt-statement__text">
				<span class="wlt-statement__title">{bill.label}</span>
				<span class="wlt-statement__meta">{bill.dueLabel}</span>
			</span>
			<MoneyView value={bill.amount} size="body" hideOrigin class="wlt-statement__amount" />
			{bill.pdfHref && <PdfAction href={bill.pdfHref} name={bill.label} documents={documents} />}
		</li>
	);
}

/**
 * A business vault's bills and monthly statements — what the vault owes, the month still accruing, and
 * what each closed month came to. Every figure is the server's; the panel only lays them out.
 */
export function InvoicesPanel(props: InvoicesPanelProps): JSX.Element {
	const v = props.view;
	const fees = props.feeStatements && props.feeStatements.length > 0
		? <FeeStatements links={props.feeStatements} documents={props.documents} />
		: null;
	if (!props.billed) {
		return (
			<div class="wlt-statements wlt-statements--page">
				<section class="wlt-section wlt-unbilled" aria-labelledby="wlt-bills-title">
					<span class="wlt-unbilled__mark" aria-hidden="true">
						<Icon name="receipt" size="sm" />
					</span>
					<h2 id="wlt-bills-title" class="wlt-section__title">Invoices & statements</h2>
					<p class="wlt-unbilled__note">
						Only a business vault is billed and receives monthly statements.
					</p>
					<UnbilledAction businesses={props.businesses} hrefFor={props.hrefFor} />
				</section>
				{fees}
				{fees && <DocumentNotice download={props.documents} />}
			</div>
		);
	}
	if (!v && props.loading && !props.error) return <InvoicesSkeleton billed />;
	return (
		<div class="wlt-statements wlt-statements--page" aria-busy={props.loading ? "true" : "false"}>
			{v && (
				<>
					<section class="wlt-section" aria-labelledby="wlt-bills-title">
						<h2 id="wlt-bills-title" class="wlt-section__title">Bills due</h2>
						{v.bills.length > 0
							? (
								<ul class="wlt-statements__list">
									{v.bills.map((bill) => (
										<BillItem key={bill.id} bill={bill} documents={props.documents} />
									))}
								</ul>
							)
							: <p class="wlt-empty">Nothing is due.</p>}
					</section>
					{v.current && (
						<section class="wlt-section" aria-labelledby="wlt-current-title">
							<h2 id="wlt-current-title" class="wlt-section__title">{v.current.periodLabel}</h2>
							<StatementFacts row={v.current} />
						</section>
					)}
					<section class="wlt-section" aria-labelledby="wlt-past-title">
						<h2 id="wlt-past-title" class="wlt-section__title">Past statements</h2>
						{v.statements.length > 0
							? (
								<ul class="wlt-statements__list">
									{v.statements.map((row) => (
										<li key={row.id} class="wlt-statement">
											<span class="wlt-statement__text">
												<span class="wlt-statement__title">{row.periodLabel}</span>
												<span class="wlt-statement__meta">
													In <MoneyView value={row.totalIn} size="micro" hideOrigin /> · Out{" "}
													<MoneyView value={row.totalOut} size="micro" hideOrigin /> · Fees{" "}
													<MoneyView value={row.totalFees} size="micro" hideOrigin />
												</span>
											</span>
											<span class="wlt-statement__status">{STATEMENT_STATUS[row.status]}</span>
											{row.pdfHref && (
												<PdfAction
													href={row.pdfHref}
													name={`the ${row.periodLabel} statement`}
													documents={props.documents}
												/>
											)}
										</li>
									))}
								</ul>
							)
							: <p class="wlt-empty">No earlier statements yet.</p>}
					</section>
					{fees}
					<DocumentNotice download={props.documents} />
				</>
			)}
			{props.error && (
				<InlineNotice
					text={props.error}
					actionLabel="Try again"
					onAction={props.onRetry}
					busy={props.loading}
					align="start"
					class="wlt-notice"
				/>
			)}
		</div>
	);
}

// #region Placeholder
/** Rows the placeholder draws for the bills due and for the past statements. */
const BILL_ROWS = 2;
const STATEMENT_ROWS = 3;

/** One statement row still on its way: the row's own grid, its title and meta lines, its trail. */
function StatementRowSkeleton(
	{ index, trail }: { index: number; trail: "amount" | "status" },
): JSX.Element {
	return (
		<li class="wlt-statement">
			<span class="wlt-statement__text">
				<span class="wlt-statement__title">
					<PhLine width={index % 2 ? "8em" : "11em"} />
				</span>
				<span class="wlt-statement__meta">
					<PhLine width={trail === "amount" ? "7em" : "16em"} />
				</span>
			</span>
			{trail === "amount"
				? <PhMoney size="body" width="4.5em" class="wlt-statement__amount" />
				: (
					<span class="wlt-statement__status">
						<PhLine width="4em" />
					</span>
				)}
		</li>
	);
}

/**
 * The invoices page while its read is in flight — a swap's placeholder (Decision #704) and the panel's
 * own first load: a billed vault's three sections under their real headings, each with its rows in
 * the real row grid and `1em` lines (#697 (E)); a wallet that is not billed reads its one sentence,
 * which needs no read, with its step's slot.
 */
export function InvoicesSkeleton({ billed }: { billed: boolean }): JSX.Element {
	if (!billed) {
		return (
			<SkeletonRegion class="wlt-statements wlt-statements--page" label="Loading invoices">
				<section class="wlt-section wlt-unbilled">
					<span class="wlt-unbilled__mark">
						<Icon name="receipt" size="sm" />
					</span>
					<h2 class="wlt-section__title">Invoices & statements</h2>
					<p class="wlt-unbilled__note">
						Only a business vault is billed and receives monthly statements.
					</p>
					<Skeleton
						shape="rect"
						animation="shimmer"
						width="10rem"
						height="var(--fld-h-sm)"
						radius="var(--radius-full)"
					/>
				</section>
			</SkeletonRegion>
		);
	}
	return (
		<SkeletonRegion class="wlt-statements wlt-statements--page" label="Loading invoices">
			<section class="wlt-section">
				<h2 class="wlt-section__title">Bills due</h2>
				<ul class="wlt-statements__list">
					{Array.from(
						{ length: BILL_ROWS },
						(_, i) => <StatementRowSkeleton key={i} index={i} trail="amount" />,
					)}
				</ul>
			</section>
			<section class="wlt-section">
				<h2 class="wlt-section__title">
					<PhLine width="7em" />
				</h2>
				<dl class="wlt-dlg__facts">
					{["Money in", "Money out", "Fees"].map((label) => (
						<div key={label} class="wlt-dlg__fact">
							<dt>{label}</dt>
							<dd>
								<PhMoney size="body" width="4.5em" />
							</dd>
						</div>
					))}
				</dl>
			</section>
			<section class="wlt-section">
				<h2 class="wlt-section__title">Past statements</h2>
				<ul class="wlt-statements__list">
					{Array.from(
						{ length: STATEMENT_ROWS },
						(_, i) => <StatementRowSkeleton key={i} index={i} trail="status" />,
					)}
				</ul>
			</section>
		</SkeletonRegion>
	);
}
// #endregion
