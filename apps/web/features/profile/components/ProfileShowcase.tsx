import type { JSX, TargetedFocusEvent } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { CarouselPager, useSnapCarousel } from "@projective/ui/display";
import { ProgressiveImage } from "@projective/ui/display/image";
import { VideoPlayer } from "@projective/ui/display/video";
import { MediaLightbox } from "@features/view/components/MediaLightbox.tsx";
import { advancePlan, showcaseGallery, slidesOf } from "../core/showcase-model.ts";
import type {
	ProfileShowcase as ProfileShowcaseSet,
	ProfileShowcaseItem,
} from "../types/profile-types.ts";

/**
 * ProfileShowcase — the hero's media carousel: the primary still, then up to four slides of stills
 * or full-length videos, on one raised 16:10 frame with the shared pagination rail along its bottom
 * edge (`‹` · dots that swell into a pill for the active slide · `›`).
 *
 * # Unified carousel parity
 *
 * The carousel is the design system's ONE horizontal media engine — `useSnapCarousel` and
 * `CarouselPager` from `@projective/ui/display` — and the `/view` listing stage (`EntityCanvas`) runs
 * on the same one, so a drag, a snap, an arrow key and the pager behave identically on both. The
 * track is a native `scroll-snap` container, one snap point per slide: a mouse drag or a touch swipe
 * scrubs it, and a press that travelled more than 5px is a drag whose click is swallowed, so letting
 * go never opens the lightbox or toggles a video; a flick commits to the next slide; ← / → step it
 * while focus is anywhere inside (a focused scrubber or volume slider keeps its own arrows); a dot
 * jumps, a chevron steps, both wrapping. Smooth scrolling is dropped under either reduced-motion
 * channel. The active index is read from where the track comes to REST, and everything below is
 * layered on it.
 *
 * # Playback
 *
 * The carousel advances on its own. A still dwells and moves on; a video PLAYS THROUGH — the
 * advance timer is not armed while it plays — then holds its last frame for the same dwell, so a
 * viewer can press Replay before it moves on. The rule itself is `advancePlan` in
 * `showcase-model.ts`, so the four cases are pinned by test rather than by watching a timer. Three
 * things hold it: the viewer's pointer over the frame or focus inside it (a slide being read is not
 * taken away — the WCAG 2.2.2 pause, reached by hovering or by tabbing to the rail), the track moving
 * under a finger or still settling (a timer never fights a swipe), and either reduced-motion channel,
 * under which nothing moves on its own — the video slide then shows its transport instead of
 * starting itself. Only the ACTIVE video ever plays; leaving a video slide pauses, rewinds AND
 * re-mutes it, so returning starts it fresh and silent — a viewer who unmuted one slide has not asked
 * the next lap of the carousel to play sound at them. The rail's polite status names a slide the
 * viewer moved to, and stays silent for the carousel's own advances.
 *
 * A video slide is the shared `@projective/ui` {@link VideoPlayer} in its `full` variant: the
 * transport bar (play ⁄ pause · mute + an expanding volume slider · the clock · a seekable scrubber ·
 * a speed cycle) revealed on hover, on focus, or by a tap, and standing while the video is not
 * playing. The carousel still OWNS playback — it plays, pauses and rewinds the element through the
 * player's `videoRef` — and the player's controls mirror the element, so a pause pressed on the bar
 * holds the slide exactly as the pointer resting on it does (a paused video is `await-video` to
 * `advancePlan`, and nothing arms). The bar sits above the pagination rail, which keeps its place.
 *
 * # Navigation
 *
 * The rail is a labelled `group` of buttons with `aria-current` on the active dot — not a `tablist`:
 * the slides are no `tabpanel`s, and a roving-focus rail whose arrows move focus without selecting is
 * a second keyboard model beside the carousel's own ← / →. Inactive slides are `inert` (and hidden
 * from assistive technology) so their controls cannot be reached off-screen; a key step that starts
 * inside a slide moves focus on to the new one, so it is never stranded on a slide that just went
 * inert. A still opens the shared lightbox at full resolution.
 */
export interface ProfileShowcaseProps {
	showcase: ProfileShowcaseSet;
	/** The entity's name — the accessible name of the region. */
	name: string;
	/** Whether the viewer asked for no motion (either channel). Nothing auto-plays or auto-advances. */
	reduced: boolean;
}

/** The track's id, which every pager button names in `aria-controls` (one hero per page). */
const TRACK_ID = "pf-showcase-track";

export function ProfileShowcase({ showcase, name, reduced }: ProfileShowcaseProps): JSX.Element {
	const slides = slidesOf(showcase);
	const count = slides.length;
	const hovering = useSignal(false);
	const focusWithin = useSignal(false);
	const videoEnded = useSignal(false);
	/** Whether the last move was the viewer's (announced) rather than the carousel's own (silent). */
	const announce = useSignal(false);
	const root = useRef<HTMLDivElement>(null);
	const track = useRef<HTMLDivElement>(null);
	const videos = useRef<(HTMLVideoElement | null)[]>([]);
	const lastActive = useRef(0);
	/** Set around the auto-advance's own step, so the change it causes is not announced. */
	const advancing = useRef(false);
	/**
	 * Slides whose video has FAILED. The element is server-rendered with its source, so an
	 * undecodable or unreachable clip raises `error` at hydration — while slide one is active — and
	 * never again; arriving on such a slide later must treat it as finished at once, or the carousel
	 * would await a video that can never end.
	 */
	const failed = useRef(new Set<number>());
	const lightboxOpen = useSignal(false);
	const lightboxActive = useSignal(0);

	const carousel = useSnapCarousel({
		count,
		track,
		root,
		onChange: (next) => {
			videoEnded.value = failed.current.has(next);
			announce.value = !advancing.current;
		},
	});
	const index = carousel.index;
	const slide = slides[index];
	const paused = hovering.value || focusWithin.value || lightboxOpen.value ||
		carousel.moving.value;

	function openLightbox(at: number): void {
		lightboxActive.value = at;
		lightboxOpen.value = true;
	}

	// #region Video lifecycle — only the active video plays, and it starts fresh and silent each time
	useEffect(() => {
		const changed = lastActive.current !== index;
		lastActive.current = index;
		videos.current.forEach((video, i) => {
			if (!video) return;
			if (i !== index) {
				video.pause();
				if (video.currentTime !== 0) video.currentTime = 0;
				if (!video.muted) video.muted = true;
				return;
			}
			if (reduced) {
				video.pause();
				return;
			}
			if (changed || video.paused) {
				if (changed) video.currentTime = 0;
				video.play().catch(() => {
					// Autoplay refused (an unmuted policy, a background tab): the Play control takes over.
				});
			}
		});
	}, [index, reduced]);
	// #endregion

	// #region Auto-advance — layered on the engine's active index
	useEffect(() => {
		const plan = advancePlan({
			slide,
			count,
			paused,
			reduced,
			videoEnded: videoEnded.value,
		});
		if (plan.kind !== "dwell") return;
		const timer = setTimeout(() => {
			advancing.current = true;
			try {
				carousel.next();
			} finally {
				advancing.current = false;
			}
		}, plan.ms);
		return () => clearTimeout(timer);
	}, [index, paused, reduced, videoEnded.value, count]);
	// #endregion

	function onFocusIn(): void {
		focusWithin.value = true;
	}

	function onFocusOut(e: TargetedFocusEvent<HTMLDivElement>): void {
		const next = e.relatedTarget as Node | null;
		if (next && e.currentTarget.contains(next)) return;
		focusWithin.value = false;
	}

	return (
		<div
			ref={root}
			class="pf-showcase"
			role="region"
			aria-roledescription="carousel"
			aria-label={`${name} — showcase`}
			data-count={count}
			onPointerEnter={(e) => {
				if (e.pointerType === "mouse") hovering.value = true;
			}}
			onPointerLeave={(e) => {
				if (e.pointerType === "mouse") hovering.value = false;
			}}
			onFocusIn={onFocusIn}
			onFocusOut={onFocusOut}
		>
			<div ref={track} id={TRACK_ID} class="pf-showcase__track ui-carousel-snap">
				{slides.map((item, i) => (
					<Slide
						key={`${i}:${item.src}`}
						item={item}
						index={i}
						count={count}
						active={i === index}
						name={name}
						onOpen={() => openLightbox(i)}
						videoRef={(el) => {
							videos.current[i] = el;
						}}
						onPlay={() => {
							// A replay from the bar restarts a finished video; the hold is over.
							if (i === index) videoEnded.value = false;
						}}
						onEnded={() => {
							if (i === index) videoEnded.value = true;
						}}
						onError={() => {
							// A video whose media never arrives must not hold the carousel hostage: it is
							// treated as finished, so the slide dwells on its poster and moves on — now, if
							// it is the active slide, and whenever the carousel next arrives on it if not.
							failed.current.add(i);
							if (i === index) videoEnded.value = true;
						}}
					/>
				))}
			</div>

			<CarouselPager
				count={count}
				active={index}
				onSelect={(i) => carousel.go(i)}
				onPrev={carousel.prev}
				onNext={carousel.next}
				controls={TRACK_ID}
				live={announce.value}
			/>

			<MediaLightbox
				open={lightboxOpen}
				active={lightboxActive}
				gallery={showcaseGallery(slides)}
				title={`${name} — showcase`}
				onClose={() => (lightboxOpen.value = false)}
			/>
		</div>
	);
}

// #region Slide
interface SlideProps {
	item: ProfileShowcaseItem;
	index: number;
	count: number;
	active: boolean;
	/** The entity's name, the fallback accessible name of the open control. */
	name: string;
	/** Open the lightbox on this slide; only a still offers it. */
	onOpen: () => void;
	videoRef: (el: HTMLVideoElement | null) => void;
	onPlay: () => void;
	onEnded: () => void;
	onError: () => void;
}

function Slide(props: SlideProps): JSX.Element {
	const { item, index, count, active, videoRef } = props;
	return (
		<div
			class="pf-showcase__slide ui-carousel-snap__slide"
			role="group"
			aria-roledescription="slide"
			aria-label={`${index + 1} of ${count}`}
			aria-hidden={active ? undefined : "true"}
			inert={active ? undefined : true}
			data-kind={item.kind}
		>
			{item.kind === "video"
				? (
					<VideoPlayer
						variant="full"
						class="pf-showcase__media pf-showcase__player"
						src={item.src}
						poster={item.poster}
						label={item.alt}
						muted
						preload="metadata"
						videoRef={videoRef}
						onPlay={props.onPlay}
						onEnded={props.onEnded}
						onError={props.onError}
					/>
				)
				: (
					<button
						type="button"
						class="pf-showcase__open"
						aria-label={`Open ${item.alt || props.name} full screen`}
						onClick={props.onOpen}
					>
						<ProgressiveImage
							class="pf-showcase__media"
							src={item.src}
							srcset={item.srcset}
							// The showcase column: about half the page on a desktop, the full width on a phone.
							sizes="(min-width: 64rem) 55vw, 100vw"
							alt=""
							placeholder={item.placeholder}
							loading={index === 0 ? "eager" : "lazy"}
							decoding="async"
							draggable={false}
						/>
					</button>
				)}
		</div>
	);
}
// #endregion
