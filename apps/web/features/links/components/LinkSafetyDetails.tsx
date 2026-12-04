import type { JSX } from "preact";
import "../styles/links.css";
import { Icon } from "@projective/ui/icons";
import type { MessageLinkInfo } from "../core/link-actions.ts";
import { connectionOf } from "../core/link-safety.ts";

/**
 * LinkSafetyDetails — what the platform knows about one message link, shown in place inside the
 * message menu (Safety details) so the reader can judge it without leaving the chat: where it leads,
 * the check's verdict and why, how a click opens it, and whether the connection is encrypted. It reads
 * the same verdict the link's card shows (`link-safety.ts`), and follows it live while a check is
 * still in flight.
 *
 * Static facts, so nothing here is boxed: a status line whose glyph carries the tone, then label ·
 * value rows in the meta register (§B.11).
 */
export function LinkSafetyDetails({ link }: { link: MessageLinkInfo }): JSX.Element {
	const safety = link.safety;
	return (
		<div class="link-safety">
			<p class="link-safety__dest">
				<span class="link-safety__host">{link.host}</span>
				<span class="link-safety__url" translate={false}>{link.url}</span>
			</p>
			<p class="link-safety__status" data-tone={safety.tone}>
				<span class="link-safety__glyph" aria-hidden="true">
					<Icon name={safety.icon} />
				</span>
				<span>{safety.status}</span>
			</p>
			{safety.reason && <p class="link-safety__reason">{safety.reason}</p>}
			<dl class="link-safety__facts">
				<div class="link-safety__fact">
					<dt>Opens</dt>
					<dd>{safety.opens}</dd>
				</div>
				{link.external && (
					<div class="link-safety__fact">
						<dt>Connection</dt>
						<dd>{connectionOf(link.url)}</dd>
					</div>
				)}
			</dl>
		</div>
	);
}
