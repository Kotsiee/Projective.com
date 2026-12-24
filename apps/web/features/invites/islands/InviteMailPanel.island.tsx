import type { JSX } from "preact";
import "../styles/invite-mail.css";
import { Button } from "@projective/ui/fields";
import { Logo } from "@web/components/Logo.tsx";
import { type InviteMailPageData, inviteMailPageView } from "../core/invite-mail-page.ts";

/**
 * InviteMailPanel — the page behind an invitation email's stop or wrong-recipient link (PJ-17,
 * Decision #753), with no shell.
 *
 * An island only so that its sheet and the Button's reach a page that mounts nothing else. Nothing here
 * runs on the client: the press is a plain form posting back to this URL, so it works with JavaScript
 * off, and it holds no state of its own. Whoever opens it may never have heard of Projective, so it
 * says one thing and sells nothing.
 */
export default function InviteMailPanel(props: InviteMailPageData): JSX.Element {
	const view = inviteMailPageView(props.action, props.state);
	const settled = props.state !== "ready";

	return (
		<main class="invite-mail">
			<Logo class="invite-mail__logo" alt="Projective" />
			<div class="invite-mail__body">
				<h1 class="invite-mail__title">{view.heading}</h1>
				{view.body ? <p class="invite-mail__text">{view.body}</p> : null}
				{props.notice
					? <p class="invite-mail__said" role={settled ? "status" : undefined}>{props.notice}</p>
					: null}
				{props.refusal ? <p class="invite-mail__refusal" role="alert">{props.refusal}</p> : null}
				{view.button
					? (
						<form method="post" class="invite-mail__press">
							<Button type="submit">{view.button}</Button>
							{view.other && props.otherHref
								? <a class="invite-mail__other ui-hit-line" href={props.otherHref}>{view.other}</a>
								: null}
						</form>
					)
					: null}
			</div>
		</main>
	);
}
