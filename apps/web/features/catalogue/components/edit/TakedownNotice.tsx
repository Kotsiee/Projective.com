import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Message } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import type { ListingTakedown } from "@projective/types/ops";
import { CounterNoticeDialog } from "./CounterNoticeDialog.tsx";

/** The day a hold or a counter-notice is dated, as the console writes dates. */
function day(iso: string): string {
	return new Date(iso).toLocaleDateString("en-GB", {
		day: "numeric",
		month: "short",
		year: "numeric",
	});
}

/**
 * TakedownNotice — the top of a held listing's editor (MARKETPLACE SC8, Decision #496 (B)): it was
 * taken down after a copyright claim, the reviewer's reason in their words, and that it stays off sale
 * until a reviewer lifts the hold. While the claim is pending and unanswered, one action opens the
 * counter-notice; once one is sent, the line says when. Editing stays open: the seller may fix the
 * listing while it is held. Renders nothing for a listing with no hold.
 */
export function TakedownNotice(
	props: { slug: string; takedown: ListingTakedown | null },
): JSX.Element | null {
	const open = useSignal(false);
	const sentAt = useSignal<string | null>(null);
	const hold = props.takedown;
	if (!hold) return null;
	const answeredAt = sentAt.value ?? hold.counterNoticedAt;

	return (
		<div class="cat-takedown">
			<Message severity="warning" variant="subtle" size="sm">
				<div class="cat-takedown__body">
					<p class="cat-takedown__title">Taken down after a copyright claim</p>
					<p class="cat-takedown__text">{hold.reason}</p>
					<p class="cat-takedown__meta">
						Off sale since {day(hold.takenDownAt)} · it stays paused until a reviewer lifts the hold
						{answeredAt ? ` · counter-notice sent ${day(answeredAt)}` : ""}
					</p>
					{!answeredAt && !hold.claimDecided
						? (
							<div>
								<Button
									label="Send a counter-notice"
									severity="neutral"
									variant="outlined"
									size="sm"
									onClick={() => (open.value = true)}
								/>
							</div>
						)
						: null}
				</div>
			</Message>
			<CounterNoticeDialog
				open={open}
				slug={props.slug}
				onSent={(at) => {
					sentAt.value = at;
				}}
			/>
		</div>
	);
}
