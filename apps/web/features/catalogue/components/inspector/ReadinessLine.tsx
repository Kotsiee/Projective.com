import type { JSX } from "preact";
import { Icon } from "@projective/ui/icons";
import type { EditSection } from "@projective/types/catalogue";
import type { ListingDetail, PublishReadiness } from "../../types/catalogue-types.ts";
import { firstMissingSection, readinessItems } from "../../core/readiness-items.ts";

/**
 * ReadinessLine — whether the listing can be published, on one line under its live card (Decision #781).
 * With something missing it says how much and goes to the first of it; with nothing missing it says so.
 * What each missing thing is belongs to the two controls that act on it: the header's progress ring and
 * the footer's Publish both list them, so the rail does not repeat the list under the card.
 *
 * A published listing with nothing missing has nothing to say here and draws no line. The glyph differs
 * by shape as well as by the words beside it, so the state is never told by colour.
 */
export function ReadinessLine(
	props: {
		listing: Pick<ListingDetail, "kind" | "serviceType" | "status">;
		readiness: PublishReadiness;
		onJump: (section: EditSection) => void;
	},
): JSX.Element | null {
	const left = readinessItems(props.listing, props.readiness).filter((item) => !item.done).length;
	if (left === 0) {
		if (props.listing.status !== "draft") return null;
		return (
			<p class="cat-ws-ready">
				<Icon name="check" size="sm" aria-hidden />
				Ready to publish
			</p>
		);
	}
	const words = `${left} ${left === 1 ? "thing" : "things"} left to publish`;
	const section = firstMissingSection(props.readiness.missing);
	return (
		<p class="cat-ws-ready">
			<Icon name="circle" size="sm" aria-hidden />
			{section === null ? words : (
				<button
					type="button"
					class="cat-ws-ready__jump ui-hit"
					onClick={() => props.onJump(section)}
				>
					{words}
				</button>
			)}
		</p>
	);
}
