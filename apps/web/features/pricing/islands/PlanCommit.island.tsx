import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { Button } from "@projective/ui/fields";
import type { PlanCheckoutSubject, PricingCycle } from "@projective/types/finance";
import { COMMIT_COPY } from "../core/pricing-commit.ts";

/**
 * PlanCommit — a plan's one live commit on `/pricing` (SBP S4; Decision #618): **Choose …** opens Stripe
 * Billing Checkout for the plan on its cycle, **Change plan** and **Manage plan** open Stripe's customer
 * portal. A dumb island: it POSTs the plan and the subject the server resolved to the thin route
 * (`/api/finance/subscriptions/checkout` · `…/portal`) and sends the browser to the Stripe-hosted page the
 * route answers. It never decides who may buy: the server rendered it only for someone the doors let
 * through, and the doors refuse anything else — that refusal's sentence shows beneath the button.
 *
 * The emphasised plan's **Choose** is the page's one fill: tier 1, the accent pill (it starts a money
 * flow, DESIGN_SYSTEM §B.8.1; owner ruling, Decision #619 (a)). Every other commit is tier 4, neutral
 * outlined. While the request runs the button shows its loading state (`aria-busy`), and stays so while
 * the browser leaves.
 */
export interface PlanCommitProps {
	/** `checkout` opens Checkout for `planCode` on `cycle`; `portal` opens the customer portal. */
	action: "checkout" | "portal";
	label: string;
	subject: PlanCheckoutSubject;
	planCode?: string;
	cycle?: PricingCycle;
	/** The emphasised plan's Choose is the tier-1 accent pill; the others are tier-4 outlined. */
	emphasised?: boolean;
}

/** The route each action posts to. */
const ROUTE: Readonly<Record<PlanCommitProps["action"], string>> = {
	checkout: "/api/finance/subscriptions/checkout",
	portal: "/api/finance/subscriptions/portal",
};

export default function PlanCommit(props: PlanCommitProps): JSX.Element {
	const busy = useSignal(false);
	const error = useSignal<string | null>(null);

	const go = async () => {
		if (busy.value) return;
		busy.value = true;
		error.value = null;
		const body = props.action === "checkout"
			? { planCode: props.planCode, cycle: props.cycle, subject: props.subject }
			: { subject: props.subject };
		try {
			const res = await fetch(ROUTE[props.action], {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			const answer = await res.json().catch(() => null) as
				| { ok?: boolean; url?: string; message?: string }
				| null;
			if (res.ok && typeof answer?.url === "string") {
				globalThis.location.assign(answer.url);
				return;
			}
			error.value = answer?.message ?? COMMIT_COPY.failed;
		} catch {
			error.value = COMMIT_COPY.failed;
		}
		busy.value = false;
	};

	return (
		<div class="pricing-commit">
			{props.action === "checkout" && props.emphasised
				? (
					<Button type="button" severity="accent" rounded loading={busy.value} onClick={go}>
						{props.label}
					</Button>
				)
				: (
					<Button
						type="button"
						severity="neutral"
						variant="outlined"
						loading={busy.value}
						onClick={go}
					>
						{props.label}
					</Button>
				)}
			{error.value ? <p class="pricing-commit__error" role="alert">{error.value}</p> : null}
		</div>
	);
}
