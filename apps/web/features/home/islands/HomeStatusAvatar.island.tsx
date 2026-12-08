import type { JSX } from "preact";
import { useSignalEffect } from "@preact/signals";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import { seedPresence } from "@web/features/shell/core/presence-state.ts";
import { type HomeStatusSource, liveHomeStatus } from "../core/home-status.ts";
import "../styles/home.css";

/** Props for {@link HomeStatusAvatar}. */
export interface HomeStatusAvatarProps {
	/** The profile the avatar opens (the heading's link, repeated for the pointer). */
	href: string;
	label: string;
	image?: string;
	/** The setup score the ring draws; `null` draws no ring. */
	percent: number | null;
	source: HomeStatusSource;
}

/**
 * HomeStatusAvatar — the `/home` band's avatar inside its setup ring, its pip the person's status now
 * (Decision #701). An island only so the pip redraws the moment the status is changed on the page, in
 * the band's control or the header's account menu. The avatar repeats the heading's link for the
 * pointer; the keyboard reaches that link once, at the heading, so this one is hidden from it.
 */
export default function HomeStatusAvatar(props: HomeStatusAvatarProps): JSX.Element {
	useSignalEffect(() => {
		seedPresence(props.source.presence);
	});
	const reading = liveHomeStatus(props.source, Date.now());
	return (
		<a class="home-band__avatar" href={props.href} tabIndex={-1} aria-hidden="true">
			<ProfileProgressAvatar
				label={props.label}
				image={props.image}
				size="md"
				percent={props.percent}
				presence={reading?.tone ?? null}
			/>
		</a>
	);
}
