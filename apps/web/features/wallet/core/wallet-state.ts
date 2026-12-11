import { signal } from "@preact/signals";
import type {
	DepositRuleView,
	LedgerLine,
	PayoutScheduleView,
	RecurringRuleAction,
	WalletAction,
	WalletLockCode,
	WalletOverview,
	WalletSwitcher,
} from "../types/wallet-types.ts";
import type { FlowPeriod } from "./wallet-model.ts";

/*
 * Every wallet page is three hydration roots — the middle-nav lane (page links, the verification gate,
 * the rails), the hero (the carousel, the balance and the money actions) and the page body (the sheet
 * and every dialog), the one part a swap replaces (Decision #704) — and these signals are the seam
 * between them.
 *
 * Every one of them is written ONLY from client event handlers and effects, never during a render: a
 * module signal is shared by every request a server process renders, so a value written while one
 * viewer's page renders would leak into the next viewer's. Each therefore starts `null`, and a root
 * reads its own server-resolved prop until the client has said otherwise.
 */

// #region Lane ⇄ page
/**
 * The overview the page body last read, published once it has hydrated and again after every money
 * movement, so the lane's action grid and verification gate follow what the page shows rather than
 * the snapshot the lane was server-rendered with.
 */
export const walletOverviewLive = signal<WalletOverview | null>(null);

/**
 * The cash-flow window the reader picked on the pinned ruler, so the lane's page links carry it to the
 * other page that draws one; `null` until they pick.
 */
export const walletFlowLive = signal<FlowPeriod | null>(null);

/** The wallet's standing schedules: its recurring deposits and its automatic payout. */
export interface WalletSchedules {
	/** `null` where the wallet has none to read (the rollup) or the read failed. */
	rules: DepositRuleView[] | null;
	schedule: PayoutScheduleView | null;
}

/**
 * The schedules the page body last read, published once it has hydrated and again after every money
 * movement, so the lane's Scheduled rail follows a rule paused or a payout changed in a dialog.
 */
export const walletSchedulesLive = signal<WalletSchedules | null>(null);

/**
 * The wallet switcher (the carousel's accounts and their balances) the page body last read. The hero
 * sits outside the swapped body (Decision #704), so it follows this rather than its first paint's.
 */
export const walletSwitcherLive = signal<WalletSwitcher | null>(null);

/** The currency the page body draws its figures in, after the reader changes it in place. */
export const walletDisplayLive = signal<string | null>(null);
// #endregion

// #region Swap
/**
 * Whether a swap of the page body is in flight (Decision #704). The body that would host a dialog is
 * about to be replaced, so no dialog opens until the next body has arrived: a money flow never starts
 * in a body a swap is taking away.
 */
let swapping = false;

/** Called by the swap host as a swap starts (`true`) and as it settles (`false`). */
export function setWalletSwapping(on: boolean): void {
	swapping = on;
}
// #endregion

// #region Saved cards
/**
 * The payment method a card was just saved as (`finance.payment_methods.id`), published once the
 * server has recorded it — by the Add payment method dialog, or on the return from a bank's 3-D
 * Secure page — so the methods list marks it and the Recurring deposit picker opens on it.
 */
export const walletAddedCardId = signal<string | null>(null);
// #endregion

/**
 * How a dialog came to be open. `control`: a control the reader pressed, which the dialog returns
 * focus to. `link`: nothing on the page — a `?do=` link into an action, or a bank's redirect back —
 * so the dialog focuses its own title on open and, on close, the control that opens it.
 */
export type WalletDialogOrigin = "control" | "link";

/** A dialog the command centre can open. */
export type WalletDialog =
	& (
		| {
			kind: "action";
			action: WalletAction;
			stageId?: string;
			/**
			 * Said once, at the top of the dialog: why a card the bank sent back from a redirect (3-D
			 * Secure) was not saved, when the Add payment method dialog reopens for another try.
			 */
			notice?: string;
		}
		| { kind: "lock"; code: WalletLockCode }
		| { kind: "line"; line: LedgerLine }
		| { kind: "approval"; approvalId: string }
		/** A recurring deposit's row action (FBP UI3): pause, resume, change its amount or remove it. */
		| { kind: "rule"; action: RecurringRuleAction; ruleId: string }
		/**
		 * The Pots dialog (FBP UI3, Decision #337 ruling M6): the wallet's pots, where one is created,
		 * changed or archived and money is earmarked into or out of one. `start: "new"` opens on the
		 * editor for a new pot.
		 */
		| { kind: "pots"; start?: "new" }
		/**
		 * A wallet section opened large from its Expand (Decision #337, ruling E3 FA (h)): the ledger's
		 * lines on hand as a sortable table. It opens through this signal like every other wallet dialog,
		 * so it can never stack on another (§B.10.9).
		 */
		| { kind: "expand"; view: "ledger"; lines: readonly LedgerLine[] }
	)
	& { from?: WalletDialogOrigin };

/** An open dialog; `id` changes on every opening so its internal state starts fresh. */
export type OpenWalletDialog = WalletDialog & { id: number };

let opened = 0;

/**
 * The open dialog. Written only from client event handlers, never during render, so concurrent server
 * renders cannot share a value through it.
 */
export const walletDialog = signal<OpenWalletDialog | null>(null);

/** Opens a dialog — unless a swap of the page body is in flight ({@link setWalletSwapping}). */
export function openWalletDialog(dialog: WalletDialog): void {
	if (swapping) return;
	opened += 1;
	walletDialog.value = { ...dialog, id: opened };
}

/** Closes the open dialog — only if it is still the one opened as `id`, when an id is given. */
export function closeWalletDialog(id?: number): void {
	if (id !== undefined && walletDialog.value?.id !== id) return;
	walletDialog.value = null;
}

/** A fresh idempotency key for one attempt at a money movement; a retry reuses it. */
export function newAttemptKey(): string {
	const bytes = new Uint8Array(16);
	crypto.getRandomValues(bytes);
	return `mv-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}
