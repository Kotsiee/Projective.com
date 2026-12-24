import type { JSX, TargetedMouseEvent } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import "../styles/exit.css";
import { Icon, type IconName } from "@projective/ui/icons";
import { Button, Checkbox } from "@projective/ui/fields";
import { MetaLine } from "@projective/ui/display";
import type { ExitCheck } from "@projective/types/links";
import { Logo } from "@web/components/Logo.tsx";
import { type LinkSafety, linkSafety } from "../core/link-safety.ts";

/**
 * ExitInterstitial — the `/exit` page: one centred card on the bare page, under the Projective mark,
 * saying where a link leads and what the platform knows about it before the reader leaves. A safe or
 * internal link continues straight on; a link that is unchecked, could not be checked or looks
 * suspicious needs an explicit "I understand" first; a blocked link offers no way on.
 *
 * The status is meta text under the heading, never a pill (§B.11); the colour of a warning lives on
 * the glyph, and the words say it, so no state is told by colour alone. "Go back" is the calm choice
 * and takes the one fill when the link is flagged; leaving takes it otherwise (§B.8.1 tiers 3 and 4 —
 * never tier 1, which is reserved for money).
 *
 * Works without JavaScript: the consent is a GET form whose required checkbox brings the page back
 * with the Continue link. Once hydrated, Continue is disabled until the box is ticked and then
 * becomes the link in place. The page never forwards anyone by itself — every exit is the reader's
 * own click — so it cannot be used as an open redirect (Decision #128).
 */

// #region Props
export interface ExitInterstitialProps {
	/** What the server concluded, or null when the address was not a usable link. */
	check: ExitCheck | null;
	/** The reader confirmed on the no-JavaScript round trip. */
	confirmed: boolean;
	/** Where "Go back" leads when there is no history to go back through. */
	backHref: string;
}
// #endregion

// #region Copy
interface Copy {
	glyph: IconName;
	title: string;
	lede: string;
}

const CONSENT_LABEL = "I understand this link may be unsafe, and I want to open it";

const LEAVE_ANCHOR = {
	rel: "noopener noreferrer nofollow",
	referrerpolicy: "no-referrer",
} as const;

function copyFor(safety: LinkSafety): Copy {
	switch (safety.state) {
		case "safe":
			return {
				glyph: "external-link",
				title: "You're leaving Projective",
				lede: "Pages outside Projective aren't covered by its protections.",
			};
		case "suspicious":
			return {
				glyph: "warning",
				title: "This link looks suspicious",
				lede:
					"Don't sign in, pay or download anything on a page you reached this way unless you're sure who sent it.",
			};
		case "blocked":
			return {
				glyph: "warning",
				title: "This link is blocked",
				lede: "It's listed as dangerous, so Projective won't open it.",
			};
		case "unscannable":
			return {
				glyph: "external-link",
				title: "We couldn't check this link",
				lede: "Only continue if you trust the person who sent it.",
			};
		default:
			return {
				glyph: "external-link",
				title: "You're leaving Projective",
				lede:
					"This link hasn't been checked yet. Only continue if you trust the person who sent it.",
			};
	}
}
// #endregion

// #region Go back
/**
 * Leave the way the reader came: back through this tab's history; else close the tab a message link
 * opened (a one-entry tab is script-closable); else — the browser refused — the fallback page. The
 * fallback is cancelled when the page is hidden, so a tab restored from the back-forward cache does
 * not navigate on its own. Without JavaScript the anchor's own `href` is the way back.
 */
function goBack(e: TargetedMouseEvent<HTMLElement>, fallback: string): void {
	if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
	e.preventDefault();
	const timer = setTimeout(() => globalThis.location.assign(fallback), 300);
	globalThis.addEventListener("pagehide", () => clearTimeout(timer), { once: true });
	if (globalThis.history.length > 1) globalThis.history.back();
	else globalThis.close();
}

function BackButton({ href, emphasis }: { href: string; emphasis: boolean }): JSX.Element {
	const onClick = (e: TargetedMouseEvent<HTMLElement>) => goBack(e, href);
	return emphasis
		? (
			<Button
				class="exit__action"
				href={href}
				severity="primary"
				label="Go back"
				onClick={onClick}
			/>
		)
		: (
			<Button
				class="exit__action"
				href={href}
				severity="neutral"
				variant="outlined"
				label="Go back"
				onClick={onClick}
			/>
		);
}
// #endregion

// #region Continue
interface ContinueProps {
	check: ExitCheck;
	/** Flagged: the outlined danger alternative beside a filled Go back. */
	risky: boolean;
	/** Render the leaving link; otherwise the consent form's submit. */
	open: boolean;
	disabled?: boolean;
}

function ContinueButton({ check, risky, open, disabled }: ContinueProps): JSX.Element {
	const label = check.internal ? "Continue" : `Continue to ${check.host}`;
	const shared = {
		class: "exit__action",
		label,
		...(open
			? { href: check.url, ...(check.internal ? {} : LEAVE_ANCHOR) }
			: { type: "submit" as const }),
		disabled,
	};
	return risky
		? <Button {...shared} severity="danger" variant="outlined" />
		: <Button {...shared} severity="primary" />;
}
// #endregion

// #region Destination
function Destination(
	{ check, safety, hydrated }: { check: ExitCheck; safety: LinkSafety | null; hydrated: boolean },
): JSX.Element {
	const copied = useSignal(false);
	const iconFailed = useSignal(false);
	const iconRef = useRef<HTMLImageElement>(null);

	// An icon that failed before hydration attached `onError` is caught here.
	useEffect(() => {
		const img = iconRef.current;
		if (img?.complete && img.naturalWidth === 0) iconFailed.value = true;
	}, []);

	async function copy(): Promise<void> {
		const text = check.internal ? new URL(check.url, globalThis.location.href).href : check.url;
		try {
			await navigator.clipboard.writeText(text);
			copied.value = true;
			setTimeout(() => (copied.value = false), 2000);
		} catch {
			copied.value = false;
		}
	}

	const fallback: IconName = check.internal ? "link" : safety?.flagged ? "warning" : "globe";
	return (
		<div class="exit__dest">
			<span
				class="exit__favicon"
				data-tone={safety?.flagged ? safety.tone : undefined}
				aria-hidden="true"
			>
				{check.faviconUrl && !iconFailed.value
					? (
						<img
							ref={iconRef}
							class="exit__favicon-img"
							src={check.faviconUrl}
							alt=""
							referrerpolicy="no-referrer"
							onError={() => (iconFailed.value = true)}
						/>
					)
					: <Icon name={fallback} size="sm" />}
			</span>
			<span class="exit__dest-text">
				<span class="exit__host">{check.host}</span>
				<span class="exit__url" translate={false}>{check.url}</span>
			</span>
			{hydrated && (
				<Button
					class="exit__copy"
					severity="secondary"
					variant="text"
					size="sm"
					iconOnly
					aria-label={copied.value ? "URL copied" : "Copy URL"}
					icon={<Icon name={copied.value ? "check" : "copy"} />}
					onClick={copy}
				/>
			)}
			<span class="ui-visually-hidden" role="status">{copied.value ? "URL copied" : ""}</span>
		</div>
	);
}
// #endregion

// #region Card
function Glyph({ name, tone }: { name: IconName; tone: LinkSafety["tone"] }): JSX.Element {
	return (
		<span class="exit__glyph" data-tone={tone} aria-hidden="true">
			<Icon name={name} />
		</span>
	);
}

function Card(props: ExitInterstitialProps & { hydrated: boolean }): JSX.Element {
	const agreed = useSignal(props.confirmed);
	const { check, backHref, hydrated } = props;

	if (!check) {
		return (
			<section class="exit__card" aria-labelledby="exit-title">
				<Glyph name="link" tone="neutral" />
				<h1 id="exit-title" class="exit__title">This isn't a link we can open</h1>
				<p class="exit__lede">It may be cut short, or it isn't a web address.</p>
				<div class="exit__actions">
					<BackButton href={backHref} emphasis />
				</div>
			</section>
		);
	}

	if (check.internal) {
		return (
			<section class="exit__card" aria-labelledby="exit-title">
				<Glyph name="link" tone="neutral" />
				<h1 id="exit-title" class="exit__title">This link stays on Projective</h1>
				<Destination check={check} safety={null} hydrated={hydrated} />
				<div class="exit__actions">
					<BackButton href={backHref} emphasis={false} />
					<ContinueButton check={check} risky={false} open />
				</div>
			</section>
		);
	}

	const safety = linkSafety(check.verdict, check.reason);
	const copy = copyFor(safety);
	const flagged = safety.flagged;

	return (
		<section class="exit__card" aria-labelledby="exit-title" data-tone={safety.tone}>
			<Glyph name={copy.glyph} tone={flagged ? safety.tone : "neutral"} />
			<div class="exit__heading">
				<h1 id="exit-title" class="exit__title">{copy.title}</h1>
				<MetaLine class="exit__status" items={[safety.status, safety.reason]} />
			</div>
			<p class="exit__lede">{copy.lede}</p>
			<Destination check={check} safety={safety} hydrated={hydrated} />

			{!safety.canOpen && (
				<div class="exit__actions">
					<BackButton href={backHref} emphasis />
				</div>
			)}

			{safety.canOpen && !safety.needsConsent && (
				<div class="exit__actions">
					<BackButton href={backHref} emphasis={false} />
					<ContinueButton check={check} risky={false} open />
				</div>
			)}

			{safety.needsConsent && (
				<form class="exit__consent" method="get" action="/exit">
					<input type="hidden" name="url" value={check.url} />
					<Checkbox
						class="exit__check"
						name="confirm"
						required
						value={agreed}
						label={CONSENT_LABEL}
					/>
					<div class="exit__actions">
						<BackButton href={backHref} emphasis={flagged} />
						{/* Before hydration Continue stays a live submit: the required box is the gate. */}
						<ContinueButton
							check={check}
							risky={flagged}
							open={agreed.value}
							disabled={hydrated && !agreed.value}
						/>
					</div>
				</form>
			)}
		</section>
	);
}
// #endregion

export default function ExitInterstitial(props: ExitInterstitialProps): JSX.Element {
	const hydrated = useSignal(false);
	useEffect(() => void (hydrated.value = true), []);
	return (
		<main class="exit">
			<div class="exit__column">
				<a class="exit__brand ui-hit" href="/" aria-label="Projective — home">
					<Logo class="exit__mark" />
				</a>
				<Card {...props} hydrated={hydrated.value} />
			</div>
		</main>
	);
}
