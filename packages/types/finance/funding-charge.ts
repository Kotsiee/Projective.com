import { z } from "zod";
import { currency, uuid } from "./common.ts";
import { BuyerChargeSchema, CheckoutPayInSchema } from "./checkout.ts";
import { MoneyViewSchema } from "./wallet.ts";

/**
 * finance funding-charge — what funding a stage or a paid revision round charges the payer, in their
 * own currency when it differs from the project's (Decision #436, extending #435's checkout to the
 * board's Fund stage and the review's Buy a revision).
 */

// #region Charge
/**
 * The charge a funding dialog states before the payer confirms. `charge` is the exact figure: the
 * escrow's own amount (`listed`), or with a quote its price in the payer's billing currency; `payIn`
 * says which and why, exactly as the checkout's does. The quote on `charge` is a read's preview,
 * `indicative` and backed by no row (Decision #730): the commit locks it at the figure the payer
 * confirmed, the wallet route's `funding` quote (executed by `finance.fund_with_conversion`) or the
 * card route's `escrow_lock` quote (executed when `finance.settle_card_payment` settles it), which
 * price identically.
 */
export const FundingChargeSchema = z.object({
	charge: BuyerChargeSchema,
	/** The stage's or round's own amount, in the project's currency: what the escrow holds. */
	listed: MoneyViewSchema,
	payIn: CheckoutPayInSchema,
	/** The paying wallet's Available in the charge's currency. */
	walletAvailableMinor: z.number().int(),
	/**
	 * Whether that Available covers `charge` (O·WP6, audit L-20): the server's answer, compared in the
	 * charge's own currency, so a balance in another currency never reads as covering it. The dialog
	 * offers the wallet route only on it; the funding door asks the wallet again at commit.
	 */
	walletCovers: z.boolean(),
});
export type FundingCharge = z.infer<typeof FundingChargeSchema>;

/** `GET …/paid-revision/quote`: the round to price, and the currency its payer chose to pay in. */
export const PaidRevisionQuoteQuerySchema = z.object({
	projectId: z.string().min(1).max(120),
	stageId: z.string().min(1).max(120),
	submissionId: uuid,
	revisionId: uuid,
	payIn: currency.optional(),
});
export type PaidRevisionQuoteQuery = z.infer<typeof PaidRevisionQuoteQuerySchema>;
// #endregion
