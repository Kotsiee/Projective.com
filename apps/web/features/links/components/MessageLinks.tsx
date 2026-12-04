import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/links.css";
import { Icon, type IconName } from "@projective/ui/icons";
import { MetaLine, type MetaLineEntry } from "@projective/ui/display";
import {
	classifyLink,
	extractLinks,
	type LinkPreview,
	type LinkTarget,
	segmentLinks,
} from "@projective/types/links";
import {
	adoptPageHost,
	linkPreviews,
	pageHosts,
	requestLinkPreviews,
} from "../core/link-previews.ts";
import {
	destinationFor,
	internalPath,
	type LinkSafetyTone,
	safetyOf,
} from "../core/link-safety.ts";
import { fileCardMeta } from "../core/file-link-card.ts";
import { FileLinkCard } from "./FileLinkCard.tsx";

/**
 * MessageLinks — how a message body's links render. {@link MessageText} turns written links into
 * anchors: an internal one goes to its path on this origin, an external one goes straight out only
 * when its scan came back safe and through the `/exit` interstitial otherwise (including before the
 * verdict arrives). {@link MessageLinkPreviews} adds one fixed-shape card per link beneath the text — a
 * mini card for a profile, project or listing, the page's title and re-hosted icon for a safe site,
 * the host, Google's re-hosted icon and why for one that could not be checked, the host and the reason
 * behind a warning glyph for a flagged one — and every state of a card has the same two lines, so a
 * preview arriving never moves the feed.
 *
 * The card is an inset `--surface-1` control with its own `--on-surface` ink, so it reads the same on
 * the teal own bubble and the neutral incoming one. A flagged link is told by its words ("Suspicious
 * link · why") and its warning glyph, never by a pill or a wavy underline (§B.11, Decision #682).
 *
 * Every anchor and card carries `data-message-link` — the URL as written — so the message menu can
 * offer link actions when a right-click lands on one.
 */

const EXTERNAL_ANCHOR = {
	target: "_blank",
	rel: "noopener noreferrer nofollow ugc",
	referrerpolicy: "no-referrer",
} as const;

/** A message body with its written links as anchors. */
export function MessageText({ text }: { text: string }): JSX.Element {
	const hosts = pageHosts.value;
	const previews = linkPreviews.value;
	return (
		<>
			{segmentLinks(text).map((segment, i) => {
				if (segment.kind === "text") return segment.text;
				const to = destinationFor(classifyLink(segment.href, hosts), previews[segment.href]);
				return (
					<a
						key={i}
						class="msg-link"
						href={to.href}
						data-message-link={segment.href}
						{...(to.external ? EXTERNAL_ANCHOR : {})}
					>
						{segment.text}
					</a>
				);
			})}
		</>
	);
}

// #region Card face
type CardState = "loading" | "ready" | "flagged" | "plain";

interface CardFace {
	lead: JSX.Element;
	title: string;
	meta: ReadonlyArray<MetaLineEntry | null | undefined | false>;
	state: CardState;
	/** The safety reading's tone; `warning` and `danger` tint the lead. */
	tone?: LinkSafetyTone;
}

/**
 * The 32px lead's picture — a re-hosted favicon, a cover or an avatar — falling back to `glyph` when
 * there is none or it fails to load (offline, blocked, gone).
 */
function LeadPicture(
	{ src, glyph, fit, round }: {
		src: string | null;
		glyph: IconName;
		fit: "icon" | "cover";
		round?: boolean;
	},
): JSX.Element {
	const failed = useSignal(false);
	if (!src || failed.value) return <Icon name={glyph} />;
	return (
		<img
			class="msg-linkcard__img"
			data-fit={fit}
			data-round={round ? "true" : undefined}
			src={src}
			alt=""
			loading="lazy"
			decoding="async"
			referrerpolicy="no-referrer"
			onError={() => (failed.value = true)}
		/>
	);
}

function middot(parts: (string | null | undefined)[]): string[] {
	return parts.filter((p): p is string => !!p);
}

/** A profile's rating as one meta fact: the registry star, the score, and the review count. */
function ratingEntry(rating: string, reviews: number | null): MetaLineEntry {
	const text = `${rating}${reviews ? ` (${reviews})` : ""}`;
	return {
		text,
		node: (
			<>
				<Icon name="star" filled />
				{` ${text}`}
			</>
		),
	};
}

function faceOf(target: LinkTarget, preview: LinkPreview | null | undefined): CardFace {
	const external = target.kind === "external";
	const where = external ? target.host : internalPath(target.url);
	const safety = safetyOf(target, preview);
	if (preview === undefined) {
		return {
			lead: <Icon name={external ? "globe" : "link"} />,
			title: where,
			meta: [external ? safety.status : "Loading preview…"],
			state: "loading",
		};
	}
	if (preview === null) {
		return {
			lead: <Icon name={external ? "globe" : "link"} />,
			title: where,
			meta: [external ? "Not checked — opens through a safety page" : "Preview unavailable"],
			state: "plain",
		};
	}
	switch (preview.kind) {
		case "profile":
			return {
				lead: <LeadPicture src={preview.avatar} glyph="user" fit="cover" round />,
				title: preview.name,
				meta: [
					`@${preview.handle}`,
					preview.rating ? ratingEntry(preview.rating, preview.reviewCount) : null,
					preview.standing ? `Standing · ${preview.standing.label}` : null,
				],
				state: "ready",
			};
		case "project":
			return {
				lead: <Icon name="folder" />,
				title: preview.title,
				meta: middot([preview.category, preview.activeStage, preview.escrow]),
				state: "ready",
			};
		case "listing":
			return {
				lead: <LeadPicture src={preview.cover} glyph="link" fit="cover" />,
				title: preview.title,
				meta: middot([preview.deliverable, preview.price]),
				state: "ready",
			};
		case "file":
			return {
				lead: <LeadPicture src={preview.thumbnail} glyph="link" fit="cover" />,
				title: preview.name,
				meta: middot([preview.typeLabel, preview.sizeLabel]),
				state: "ready",
			};
		case "external": {
			if (safety.flagged) {
				return {
					lead: <Icon name="warning" />,
					title: preview.host,
					meta: [safety.status, safety.reason],
					state: "flagged",
					tone: safety.tone,
				};
			}
			if (safety.state === "safe") {
				return {
					lead: <LeadPicture src={preview.faviconUrl} glyph="globe" fit="icon" />,
					title: preview.title || preview.host,
					meta: middot([preview.title ? preview.host : null, preview.description]),
					state: "ready",
				};
			}
			// Unverified: Google's re-hosted copy of the site's icon when the scanner got one (#682 (a)).
			return {
				lead: <LeadPicture src={preview.faviconUrl} glyph="globe" fit="icon" />,
				title: preview.host,
				meta: [safety.reason ?? "Not checked — opens through a safety page"],
				state: "plain",
			};
		}
	}
}
// #endregion

function LinkPreviewCard(
	{ target, preview }: { target: LinkTarget; preview: LinkPreview | null | undefined },
): JSX.Element {
	if (preview?.kind === "file") {
		return (
			<FileLinkCard
				href={preview.href}
				name={preview.name}
				file={{ ext: preview.ext, kind: preview.fileKind }}
				meta={fileCardMeta({
					ext: preview.ext,
					typeLabel: preview.typeLabel,
					sizeLabel: preview.sizeLabel,
				})}
				thumbnail={preview.thumbnail}
				messageLink={target.url}
			/>
		);
	}
	const to = destinationFor(target, preview);
	const face = faceOf(target, preview);
	return (
		<a
			class="msg-linkcard"
			data-kind={preview?.kind ?? target.kind}
			data-state={face.state}
			data-tone={face.tone}
			data-message-link={target.url}
			href={to.href}
			{...(to.external ? EXTERNAL_ANCHOR : {})}
		>
			<span class="msg-linkcard__lead" aria-hidden="true">{face.lead}</span>
			<span class="msg-linkcard__text">
				<span class="msg-linkcard__title">{face.title}</span>
				<MetaLine class="msg-linkcard__meta" as="span" size="xs" items={face.meta} />
			</span>
			<span class="msg-linkcard__go" data-dir={to.external ? "out" : "in"} aria-hidden="true">
				<Icon name={to.external ? "arrow-up-right" : "chevron-right"} />
			</span>
		</a>
	);
}

/** One preview card per link in the body (three at most), beneath the text. */
export function MessageLinkPreviews({ text }: { text: string }): JSX.Element | null {
	const hosts = pageHosts.value;
	const targets = extractLinks(text)
		.map((url) => classifyLink(url, hosts))
		.filter((t) => t.kind !== "internal");
	const urls = targets.map((t) => t.url).join("\n");

	useEffect(() => {
		adoptPageHost();
		if (urls) requestLinkPreviews(urls.split("\n"));
	}, [urls]);

	if (targets.length === 0) return null;
	return (
		<div class="msg-links">
			{targets.map((t) => (
				<LinkPreviewCard key={t.url} target={t} preview={linkPreviews.value[t.url]} />
			))}
		</div>
	);
}
