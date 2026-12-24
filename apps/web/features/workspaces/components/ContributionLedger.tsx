import type { JSX } from "preact";
import { MetaLine } from "@projective/ui/display";
import type { PoolEntry } from "@projective/types/workspace";
import { PolicyAmount } from "./PolicyAmount.tsx";
import { cloneGlyph, SpendGlyph, WalletGlyph } from "../core/workspace-glyphs.tsx";
import { UserAvatar } from "@web/components/UserAvatar.tsx";

/**
 * ContributionLedger — every movement into and out of the pooled wallet, attributed to a person.
 *
 * **Attribution is the whole feature.** A shared company wallet that shows only a balance is a dispute
 * waiting to happen: when four people fund it and six spend from it, "where did the money go" has to
 * be answerable without anyone's memory. So each line names who, how much, what for, when, and — when
 * an approval was needed — who granted it.
 *
 * Direction is carried by a GLYPH and the sign, not by colour alone: a red/green ledger is unreadable
 * to a large minority of people and says nothing at all in print. The glyph is named by its own label;
 * who approved a spend is visible meta under its reason. Neither hides behind a hover tooltip, which a
 * keyboard or touch reader could never open on a non-focusable element (BUSINESSES_AUDIT BD7).
 *
 * A spend the money path recorded no actor for is attributed to the business itself rather than to a
 * guessed person — an honest "the business paid" beats a confident wrong name.
 */

export interface ContributionLedgerProps {
	entries: readonly PoolEntry[];
	/** Who an unattributed movement is shown as — the business's own name. */
	owner: string;
	/** Cap the list — the policy page shows a recent window and links onward for the rest. */
	limit?: number;
}

/** The attributable pooled-wallet ledger. */
export function ContributionLedger(props: ContributionLedgerProps): JSX.Element {
	const entries = props.limit ? props.entries.slice(0, props.limit) : props.entries;

	if (entries.length === 0) {
		return (
			<p class="wsp-pagehead__meta">
				Nothing has moved through the pooled wallet yet. Contributions and purchases will appear
				here, each against the person who made them.
			</p>
		);
	}

	return (
		<ul class="wsp-pool" aria-label="Contributions and spending">
			{entries.map((entry) => {
				const inbound = entry.kind === "contribution";
				const who = entry.name ?? props.owner;
				return (
					<li class="wsp-pool__item" key={entry.id} data-kind={entry.kind}>
						<span
							class="wsp-pool__glyph"
							role="img"
							aria-label={inbound ? "Contribution into the pool" : "Spent from the pool"}
						>
							{cloneGlyph(inbound ? WalletGlyph : SpendGlyph)}
						</span>

						<UserAvatar
							class="wsp-pool__avatar"
							image={entry.avatar ?? undefined}
							alt=""
							label={who}
							shape="circle"
							size="sm"
						/>

						<span class="wsp-pool__body">
							<span class="wsp-pool__who">
								{entry.handle ? <a class="ui-hit-line" href={`/@${entry.handle}`}>{who}</a> : who}
							</span>
							<span class="wsp-pool__reason">{entry.reason}</span>
							{entry.approvedBy && (
								<MetaLine
									as="span"
									size="xs"
									class="wsp-pool__approved"
									items={[`Approved by ${entry.approvedBy}`]}
								/>
							)}
						</span>

						<span class="wsp-pool__amount" data-direction={inbound ? "in" : "out"}>
							<PolicyAmount
								value={entry.amount}
								size="key"
								srLabel={`${inbound ? "Contributed" : "Spent"} by ${who}`}
							/>
						</span>

						<span class="wsp-pool__at">{entry.at}</span>
					</li>
				);
			})}
		</ul>
	);
}
