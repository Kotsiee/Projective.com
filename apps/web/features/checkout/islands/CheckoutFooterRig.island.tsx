import type { JSX, VNode } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/checkout.css";
import { Tooltip } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { IconName } from "@projective/ui/icons";
import { Amount } from "../components/Amount.tsx";
import { type CheckoutStep, checkoutStepHref, itemKindLabel } from "../core/basket-model.ts";
import { BasketService } from "../core/BasketService.ts";
import {
	activeLines,
	applyBasket,
	applyResponse,
	basket,
	beginLineWrite,
	currentCheckoutContext,
	endLineWrite,
	isSelected,
	notifyBasketChanged,
	session,
	summaryOnScreen,
} from "../core/basket-state.ts";
import { useCheckoutContextPassive } from "../core/checkout-context.ts";
import type { BasketItem, MoneyView } from "../types/checkout-types.ts";

/**
 * CheckoutFooterRig — the middle-nav FOOTER band on the checkout's two NON-committing steps: *every
 * action, and nothing else*.
 *
 * **It does not render on `/checkout/details` or `/checkout/payment`.** Those two run in focus chrome
 * (§D.6) and own their actions inside the content layout and the summary rail, so the band would be a
 * third place to press a button the buyer is already looking at. `basketFooterFor` withholds it there
 * — never constructs it — which is why {@link CheckoutFooterRigProps.step} is narrowed to the two
 * steps that remain rather than typed over the whole `CheckoutStep` union: a step this band cannot
 * serve should be a type error, not a footer that silently renders the wrong actions.
 *
 * The action SET changes per step; the layout never does. On the **basket** step the design reads as
 * two facts at opposite ends of the band — the running **Total** at the inline start, the **Checkout**
 * pill at the inline end. The Total yields to the body's summary card wherever that card is a sticky
 * column (the band's container ≥ 58rem, the same box `.bsk` measures). Below that width the card
 * falls beneath the lines, and the band's Total and Checkout each yield while the card's own copy is
 * wholly on screen (the body's scroll probe, `summaryOnScreen`; Decision #747), so one figure and one
 * route are on screen at every width and every scroll position. On the confirmation step the band is
 * that step's action set, right-aligned.
 *
 * Four rules are load-bearing here, and each one is a defect this codebase has already shipped once:
 *
 * 1. **The rig adapts by WIDTH, not by page identity.** `container-type: inline-size` on the root plus
 *    `@container` tiers in `basket-bands.css`; below the narrow tier every label collapses to its
 *    glyph, each keeping its accessible name and its portal `Tooltip` (§B.6). The one exception is the
 *    step's commitment, whose words never collapse — a control that commits a buyer must keep saying
 *    what it commits them to.
 * 2. **Every action is drawn INLINE, at every width.** There is no overflow menu: the kebab and the
 *    density slider were removed on the owner's direction, so a control hidden by a tier would have no
 *    second home and would simply cease to exist — the exact `/wallet` defect
 *    (`nth-child(n + 3) { display: none }` on four pages that had no menu, silently deleting three
 *    money actions). The four selection operations that used to be menu-held are therefore ordinary
 *    rig controls now, and the tiers collapse a LABEL rather than a capability. The one control the
 *    band ever withdraws is the basket's ghost Checkout, and only while its twin, the summary card's
 *    Proceed to Checkout, is on screen: the capability never leaves the screen, it is drawn once.
 * 3. **One filled commitment per decision region (§B.8.2).** The **amber** commitment on the basket
 *    step belongs to the body's summary card ("Proceed to Checkout"). The band's own Checkout is
 *    therefore a neutral ghost pill (§B.8.1 tier 5) — a second route to the same step, not a second
 *    shout. A rig commitment with no twin in the body is the tier-1 `accent` pill.
 * 4. **The rig owns the ACTIONS; the body owns the facts.** The one fact the band does print, the
 *    basket Total, is the server's own `MoneyView` rendered through {@link Amount}; nothing here sums,
 *    formats or converts.
 */

// #region Props
/** Props for {@link CheckoutFooterRig}. */
export interface CheckoutFooterRigProps {
	/**
	 * Which step the URL addresses — decides the action SET, never the layout.
	 *
	 * Narrowed to the two steps this band serves. The focus steps withhold it entirely (see the
	 * component note), so accepting them here would type a state that cannot occur.
	 */
	step: Extract<CheckoutStep, "basket" | "confirmation">;
	/** The basket the actions target. */
	basketId: string | null;
	/** The acting owner scope, echoed into every link. */
	owner: string;
	/** The display currency, so a link keeps the reader's currency. */
	display: string;
	/**
	 * The step's headline figure, server-computed. Rendered through {@link Amount} so it re-projects
	 * with the currency selector in the band above rather than freezing at the first byte.
	 */
	total: MoneyView | null;
	/** The completed order, on the confirmation step. */
	orderId?: string | null;
	/**
	 * Where the confirmation step's invoice PDF is served from. **Absent means absent**: with no
	 * document to serve, the action is not rendered at all rather than rendered and refused — a
	 * download that answers 404 teaches a buyer their receipt was lost.
	 */
	invoiceHref?: string | null;
}

/**
 * The commitment's Button Interaction Matrix tier (§B.8.1).
 *
 * `accent` is the tier-1 amber commit; `ghost` the tier-5 neutral pill used where the amber already
 * belongs to another control in the same decision region (§B.8.2).
 */
type CtaTier = "accent" | "ghost";

/** One action the rig offers, in both its label and its glyph-only presentation. */
interface RigAction {
	key: string;
	label: string;
	icon: IconName;
	/** A navigation action renders as an anchor; everything else is a button. */
	href?: string;
	/** The step's single commitment: rendered last, and never collapsed to a glyph. */
	cta?: boolean;
	/** The commitment's tier; defaults to the amber `accent`. Ignored on a non-CTA action. */
	ctaTier?: CtaTier;
	/**
	 * Render the commitment as a label alone, with no leading glyph.
	 *
	 * A glyph earns its place beside a figure — it is what stops "£1,366.15" reading as a bare number.
	 * Beside a plain verb on a pill it is decoration, and the design draws the basket's Checkout as
	 * words.
	 */
	plain?: boolean;
	danger?: boolean;
	disabled?: boolean;
	/**
	 * A server-computed figure rendered inside the label. When present the control takes its accessible
	 * name from its own contents rather than an `aria-label`, so a currency switch moves the spoken
	 * amount as well as the printed one.
	 */
	amount?: MoneyView | null;
	onSelect?: () => void;
}
// #endregion

export default function CheckoutFooterRig(props: CheckoutFooterRigProps): JSX.Element {
	const busy = useSignal(false);

	useCheckoutContextPassive({
		basketId: props.basketId,
		owner: props.owner,
		display: props.display,
	});

	// #region Write handlers
	/**
	 * Apply a patch to every currently-selected line.
	 *
	 * There is no bulk endpoint, so this is N sequential writes — each answering with the whole basket,
	 * which is why they cannot be parallelised without the last response winning arbitrarily. **Flagged**
	 * for the live path: `finance.basket_items` wants a single multi-row mutation.
	 */
	const forSelected = async (run: (lineId: string) => Promise<boolean>) => {
		const targets = activeLines.value.filter(isSelected).map((line) => line.id);
		if (targets.length === 0) return;
		busy.value = true;
		for (const id of targets) {
			beginLineWrite(id);
			await run(id);
			endLineWrite(id);
		}
		busy.value = false;
		notifyBasketChanged();
	};

	const setSelection = async (selected: boolean) => {
		const targets = activeLines.value.map((line) => line.id);
		busy.value = true;
		const ctx = currentCheckoutContext();
		for (const id of targets) {
			beginLineWrite(id, selected);
			const res = await BasketService.updateItem(
				{ basketItemId: id, isSelectedForCheckout: selected },
				ctx,
			);
			applyResponse(res, applyBasket);
			endLineWrite(id);
		}
		busy.value = false;
		notifyBasketChanged();
	};

	const saveSelected = () =>
		forSelected(async (id) => {
			const res = await BasketService.moveItem(
				{ basketItemId: id, toBasketId: props.basketId, savedForLater: true },
				currentCheckoutContext(),
			);
			return applyResponse(res, applyBasket);
		});

	const removeSelected = () =>
		forSelected(async (id) => {
			const res = await BasketService.removeItem(
				{ basketItemId: id },
				currentCheckoutContext(),
			);
			return applyResponse(res, applyBasket);
		});
	// #endregion

	const selectedCount = activeLines.value.filter(isSelected).length;
	const hasLines = activeLines.value.length > 0;
	const allSelected = hasLines && selectedCount === activeLines.value.length;

	/*
	 * The LIVE figure, falling back to the SSR prop only until the first client read lands.
	 *
	 * `props.total` is a snapshot of the first byte, and this band PRINTS AN AMOUNT: the moment a line
	 * is deselected or a promo lands, the server's figure moves and the prop does not. A band that
	 * names a figure must name the current one.
	 */
	const live = props.step === "basket"
		? basket.value?.total ?? null
		: session.value?.totals.total ?? null;
	const total = live ?? props.total;

	const actions = actionsFor(props, {
		total,
		selectedCount,
		hasLines,
		allSelected,
		busy: busy.value,
		onSelectAll: () => void setSelection(!allSelected),
		onSaveSelected: () => void saveSelected(),
		onRemoveSelected: () => void removeSelected(),
		onExport: () => exportBasketCsv(activeLines.value, props.basketId),
	});

	/** Every non-committing action, drawn inline — there is no menu to hold anything back. */
	const inline = actions.filter((action) => !action.cta);
	/*
	 * The commitment renders LAST, so it is flush to the band's inline end on every step and in both
	 * writing directions — the one position a buyer never has to look for it in.
	 */
	const commitment = actions.find((action) => action.cta) ?? null;
	/** The basket step is the one whose body has a summary card for the band to yield to. */
	const onBasket = props.step === "basket";

	return (
		<div
			class="cko-rig"
			data-step={props.step}
			data-busy={busy.value ? "true" : undefined}
			data-summary-total={onBasket && summaryOnScreen.value.total ? "on-screen" : undefined}
			data-summary-commit={onBasket && summaryOnScreen.value.commit ? "on-screen" : undefined}
		>
			<div class="cko-rig__row">
				{
					/*
					 * The running total, at the inline start — the band's only FACT, and the reason the
					 * basket's Checkout pill carries no figure of its own. One figure, in one place, from
					 * one server projection.
					 */
				}
				{props.step === "basket" && total && (
					<div class="cko-rig__total">
						<span class="cko-rig__total-label">Total</span>
						<Amount value={total} size="hero" />
					</div>
				)}

				<div class="cko-rig__actions">
					{inline.map((action) => <RigControl key={action.key} action={action} />)}

					{commitment ? <RigCta action={commitment} /> : null}
				</div>
			</div>
		</div>
	);
}

// #region Action sets
/** The live state an action set is derived from, so {@link actionsFor} stays a pure function. */
interface RigContext {
	total: MoneyView | null;
	selectedCount: number;
	hasLines: boolean;
	allSelected: boolean;
	busy: boolean;
	onSelectAll: () => void;
	onSaveSelected: () => void;
	onRemoveSelected: () => void;
	onExport: () => void;
}

/**
 * The step's action set.
 *
 * Pure, and deliberately exhaustive over the two steps the band serves rather than defaulted: a step
 * added to the flow without an action set should be a type error, not a footer that silently renders
 * nothing.
 */
function actionsFor(props: CheckoutFooterRigProps, ctx: RigContext): RigAction[] {
	switch (props.step) {
		case "basket":
			return [
				/*
				 * TWO band-level operations, and deliberately only two.
				 *
				 * Save for later and Remove used to live here as bulk actions over the selection. They were
				 * removed because every line, every shelf card and every engagement now carries its own
				 * Remove and Save-for-later next to the thing it acts on — which is where a reader looks for
				 * them, and which says WHAT is being removed without them having to remember what is ticked.
				 * A band-level "Remove" over an invisible selection is the one control on this surface that
				 * could destroy something the reader was not looking at.
				 *
				 * What survives is what has no per-line equivalent: a selection toggle over the whole
				 * basket, and an export of it.
				 */
				{
					key: "select_all",
					label: ctx.allSelected ? "Clear selection" : "Select all",
					icon: "check",
					disabled: !ctx.hasLines || ctx.busy,
					onSelect: ctx.onSelectAll,
				},
				{
					key: "export",
					label: "Export",
					icon: "download",
					disabled: !ctx.hasLines,
					onSelect: ctx.onExport,
				},
				{
					/*
					 * The band's route forward, at every width.
					 *
					 * A neutral ghost rather than amber: the body's summary card already carries the step's
					 * filled amber commitment, and §B.8.2 caps one per decision region. It also carries no figure —
					 * the Total at the other end of the band is that figure, and printing it twice in one
					 * strip invites a reader to check whether the two agree.
					 *
					 * It points at Details, the flow's next step, not at Payment: the Details route decides
					 * for itself whether the buyer's saved record lets it be skipped, and a link that jumped
					 * the form would be a second, weaker copy of that decision.
					 */
					key: "checkout",
					label: "Checkout",
					icon: "wallet",
					href: checkoutStepHref("details", props.basketId, props.owner),
					cta: true,
					ctaTier: "ghost",
					plain: true,
					disabled: ctx.selectedCount === 0,
				},
			];
		case "confirmation":
			return [
				{
					key: "view_order",
					label: "View order",
					icon: "document",
					// The order's permalink. On a confirmation reached without `?order=` this pins the page
					// to this order, which is also the link a buyer can keep.
					href: checkoutStepHref(
						"confirmation",
						props.basketId,
						props.owner,
						undefined,
						props.orderId ?? null,
					),
				},
				...(props.invoiceHref
					? [{
						key: "download_invoice",
						label: "Download invoice",
						icon: "download" as IconName,
						href: props.invoiceHref,
					}]
					: []),
				{
					key: "continue_shopping",
					label: "Continue shopping",
					icon: "explore",
					href: "/explore",
				},
			];
	}
}
// #endregion

// #region Controls
/**
 * One non-committing rig control.
 *
 * The label is always in the accessible name — either as an `aria-label` or, when the control carries
 * a live figure, as its own contents — so the glyph-only tier still satisfies "label in name"
 * (WCAG 2.5.3), and the Tooltip carries the words a sighted reader loses.
 */
function RigControl({ action }: { action: RigAction }): VNode {
	const glyph = <Icon name={action.icon} />;
	/*
	 * A control that prints an amount takes its name from its contents. An `aria-label` would freeze the
	 * spoken figure at the string the server sent, so a buyer using a screen reader would hear the old
	 * currency after switching — on the number they are about to pay.
	 */
	const named = action.amount ? undefined : action.label;
	const body = (
		<>
			<span class="cko-rig__label">{action.label}</span>
			{action.amount ? <Amount value={action.amount} size="body" hideOrigin /> : null}
		</>
	);

	const inner = action.href
		? (
			<a
				class="cko-rig__btn"
				href={action.disabled ? undefined : action.href}
				aria-label={named}
				aria-disabled={action.disabled ? "true" : undefined}
			>
				{glyph}
				{body}
			</a>
		)
		: (
			<Button
				severity={action.danger ? "danger" : "primary"}
				variant="text"
				size="sm"
				icon={glyph}
				disabled={action.disabled}
				aria-label={named}
				class="cko-rig__btn"
				onClick={action.onSelect}
			>
				{body}
			</Button>
		);

	return <Tooltip content={action.label} placement="top">{inner}</Tooltip>;
}

/**
 * The step's commitment: a pill flush to the band's inline end, whose words never collapse — the
 * tier-1 accent fill, or the tier-5 neutral ghost where the body already owns the amber.
 *
 * The anchor form wears `@projective/ui`'s own button classes by hand rather than forking a second
 * button family — the same move the body's summary CTA makes. It has to be an anchor: advancing the
 * flow is a navigation and must work with no JavaScript at all, and a `Button` with an `onClick`
 * router would take that away.
 */
function RigCta({ action }: { action: RigAction }): VNode {
	const tier: CtaTier = action.ctaTier ?? "accent";
	const glyph = action.plain ? null : <Icon name={action.icon} />;
	const tierClass = tier === "ghost" ? "cko-rig__cta cko-rig__cta--ghost" : "cko-rig__cta";
	const label = (
		<>
			<span class="ui-button__label">{action.label}</span>
			{action.amount ? <Amount value={action.amount} size="body" hideOrigin /> : null}
		</>
	);

	/*
	 * No `Tooltip` and no `aria-label` on this control, unlike the quiet actions above it.
	 *
	 * The commitment always renders its own words, and when it carries an amount that amount is part
	 * of its accessible name — so a currency switch moves the spoken figure with the visible one. A
	 * tooltip repeating a label the reader can already see is noise for a pointer user and a second
	 * announcement for a screen-reader one; §B.6 asks for one on icon-ONLY controls, which this is
	 * not.
	 */
	if (action.href) {
		const ramp = tier === "ghost"
			? "ui-button--primary ui-button--text"
			: "ui-button--accent ui-button--filled";
		return (
			<a
				class={`${tierClass} ui-button ${ramp} ui-button--size-sm ui-button--rounded`}
				href={action.disabled ? undefined : action.href}
				aria-disabled={action.disabled ? "true" : undefined}
			>
				{glyph ? <span class="ui-button__icon">{glyph}</span> : null}
				{label}
			</a>
		);
	}

	return tier === "ghost"
		? (
			<Button
				variant="text"
				size="sm"
				rounded
				icon={glyph ?? undefined}
				disabled={action.disabled}
				class={tierClass}
				onClick={action.onSelect}
			>
				{label}
			</Button>
		)
		: (
			<Button
				severity="accent"
				variant="filled"
				size="sm"
				rounded
				icon={glyph ?? undefined}
				disabled={action.disabled}
				class={tierClass}
				onClick={action.onSelect}
			>
				{label}
			</Button>
		);
}
// #endregion

// #region Export
/**
 * Download the open basket as a CSV of what the SERVER already computed.
 *
 * Every money column is a server-formatted `display` string copied verbatim — there is no sum, no
 * conversion and no re-formatting here, because a spreadsheet that disagreed with the basket it was
 * exported from would be worse than no export at all.
 *
 * It runs entirely in the browser rather than through an endpoint: the rows are already in the client's
 * hands, so a round trip could only re-answer a question that has already been answered.
 */
function exportBasketCsv(lines: readonly BasketItem[], basketId: string | null): void {
	if (typeof document === "undefined" || lines.length === 0) return;

	const rows: string[][] = [
		["Item", "Type", "Seller", "Quantity", "Unit price", "Service fee", "Line total"],
		...lines.map((line) => [
			line.title,
			itemKindLabel(line),
			line.sellerName ?? "",
			String(line.quantity),
			line.unitPrice.display,
			line.clientFee.display,
			line.buyerTotal.display,
		]),
	];

	// A BOM, so a spreadsheet opens the currency symbols as UTF-8 rather than as mojibake.
	const csv = `﻿${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
	const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = `basket-${basketId ?? "default"}.csv`;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	URL.revokeObjectURL(url);
}

/**
 * Quote one CSV cell.
 *
 * The leading apostrophe on a cell that opens with a formula character is not decoration: a
 * spreadsheet treats `=`, `+`, `-` and `@` as the start of a formula, so an item title beginning with
 * one would be EXECUTED on open. A basket export is attacker-influenced text — the title came from a
 * seller's listing.
 */
function csvCell(value: string): string {
	const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
	return `"${safe.replaceAll('"', '""')}"`;
}
// #endregion
