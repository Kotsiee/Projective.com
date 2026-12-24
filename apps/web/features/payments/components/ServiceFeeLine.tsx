import type { JSX } from "preact";
import type { MoneyView as MoneyViewData } from "@projective/types/finance";
import { MoneyView } from "@projective/ui/display/money";
import { useMaskFigures } from "@projective/ui/utils/screen-share";
import { cx } from "@ui/core/cx.ts";
import "../styles/service-fee.css";

/** Props for {@link ServiceFeeLine}. */
export interface ServiceFeeLineProps {
	/** The service fee inside the amount this line sits under; nothing renders for none. */
	fee: MoneyViewData | null | undefined;
	/** How the fee is worked out, in the server's words (`clientFeeNote`). */
	note?: string | null;
	/** `start` under left-aligned copy; `center` (the default) under a centred figure. */
	align?: "center" | "start";
}

/**
 * ServiceFeeLine — "Includes £35.00 service fee", under any amount a client is asked to pay for work
 * (Decision #764). The amount above it is the whole of what they pay, so the fee is stated beside it and
 * never added to it. Shared by the funding dialogs, the stage picker and the wallet's Fund a stage.
 */
export function ServiceFeeLine(props: ServiceFeeLineProps): JSX.Element | null {
	const { fee, note } = props;
	const mask = useMaskFigures();
	if (!fee || fee.minor <= 0) return null;
	return (
		<p class={cx("svc-fee", props.align === "start" && "svc-fee--start")}>
			Includes <MoneyView value={fee} exact size="body" /> service fee
			{note && <span class="svc-fee__rule">{mask(note)}</span>}
		</p>
	);
}
