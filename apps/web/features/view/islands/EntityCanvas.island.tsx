import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import {
	AudioVisualizer,
	CarouselPager,
	ProgressiveImage,
	useSnapCarousel,
	VideoPlayer,
} from "@projective/ui/display";
import "../styles/entity-view.css";
import type { EntityMedia, ProductPreview } from "@projective/types/explore";
import { MediaLightbox } from "../components/MediaLightbox.tsx";
import { type StageFit, stageFitFor } from "../core/media-fit.ts";

/**
 * EntityCanvas — the listing's media showcase (`DESIGN_SYSTEM.md` §D.8.0, Decision #673): a bounded
 * 16:10 stage with a fixed thumbnail strip beneath it, never floating over it — an overlay strip
 * covers the part of the picture a reader is trying to evaluate.
 *
 * # The stage is bounded, and it frames each picture by the picture's own shape
 *
 * The stage is at most 800 × 480 and at least 280 tall, so on a desktop it stands BESIDE the purchase
 * card above the fold rather than filling the column. Inside it every picture is measured on load
 * (`stageFitFor`): a standard landscape fills the frame edge to edge; a square mark, a portrait
 * poster, a text-heavy infographic or a very wide banner is contained inside an inset, so no edge and
 * no headline is cut off. A picture not yet measured is contained — the answer that cannot crop.
 *
 * # The box is the layout contract; the artefact is what fills it
 *
 * An image, an `AudioVisualizer`, the shared `VideoPlayer` and a code excerpt all render inside the
 * same stage, so switching a product's format causes no reflow. A video sits absolutely in the stage
 * and letterboxes (`contain`) rather than cropping what is being sold; a preview whose source is the
 * stub `#` renders its poster and no controls.
 *
 * # Unified carousel parity
 *
 * The stage runs on the design system's ONE horizontal media engine — `useSnapCarousel` and
 * `CarouselPager` from `@projective/ui/display` — the same one the `/[handle]` hero showcase
 * (`ProfileShowcase`) runs on, so a drag, a snap, an arrow key and the pager behave identically on
 * both. Every gallery item sits side by side in a native `scroll-snap` track, one snap point each. A
 * mouse drag or a touch swipe scrubs it, and a press that travelled more than 5px is a drag whose
 * click is swallowed, so letting go never opens the lightbox; a flick commits to the next item; ← / →
 * step it while focus is anywhere in the stage (a focused audio or video scrubber keeps its own
 * arrows); the pager along the stage's bottom edge (`‹ • • • ›`, the active dot a pill) jumps or
 * steps, wrapping; a thumbnail jumps. Smooth scrolling is dropped under either reduced-motion channel.
 * The shown item is read from where the track comes to rest. A click on a still opens the app's one
 * {@link MediaLightbox} at full resolution — portalled, on the overlay stack, ← / → / Esc — and
 * closing it leaves the stage on the picture the reader ended on. The pager's polite status names the
 * shown item, in place of the `n / m` count pill the stage used to carry. A code excerpt opts out of
 * the mouse drag (`data-carousel-nodrag`), so its text can be selected.
 *
 * # The thumbnails are fixed, and the strip scrolls
 *
 * 88 × 66 each (4:3), left-aligned. They used to be N equal `1fr` cells, which made a thumbnail's shape
 * a function of the column — four of them were 234 × 68 slivers on a laptop. When they outnumber the
 * width the strip scrolls, and the active one is kept in view by scrolling the STRIP alone, never the
 * page (`scrollIntoView` would scroll the window too whenever the strip sat below the fold).
 *
 * # The rails are `group`s, not `tablist`s
 *
 * A `role="tab"` carries an implicit `aria-selected="false"`, the display is no `tabpanel`, and the
 * pattern owes a roving-tabindex model. A labelled group of ordinary buttons with `aria-current`
 * owes none of that and announces honestly — the thumbnail strip and the pager alike.
 */

/** The track's id, which every pager button names in `aria-controls` (one stage per page). */
const TRACK_ID = "evp-canvas-track";

function prefersReducedMotion(): boolean {
	if (document.documentElement.dataset.motion === "reduced") return true;
	return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** The pager's dot names and status line. */
function imageLabel(index: number, count: number): string {
	return `Image ${index + 1} of ${count}`;
}

export interface EntityCanvasProps {
	gallery: EntityMedia[];
	title: string;
	/**
	 * A digital product's live preview artefact. When present it REPLACES the first gallery image in
	 * the display — a product is bought sight-unseen, so the canvas shows the thing itself rather
	 * than a photograph of it.
	 */
	preview?: ProductPreview;
}

export default function EntityCanvas(
	{ gallery, title, preview }: EntityCanvasProps,
): JSX.Element | null {
	const open = useSignal(false);
	/** The lightbox's own index; the stage follows it when the lightbox closes. */
	const lightboxActive = useSignal(0);
	/** The measured fit of each slide's picture, by slide index. Absent = not measured = `contain`. */
	const fits = useSignal<Readonly<Record<number, StageFit>>>({});
	const stageRef = useRef<HTMLDivElement>(null);
	const trackRef = useRef<HTMLDivElement>(null);
	const stripRef = useRef<HTMLDivElement>(null);

	const hasGallery = gallery.length > 0;
	const slideCount = hasGallery ? gallery.length : preview ? 1 : 0;
	const paged = slideCount > 1;
	const carousel = useSnapCarousel({ count: slideCount, track: trackRef, root: stageRef });
	const idx = carousel.index;

	// #region Fit measurement
	/*
	 * `load` does not bubble, so it is captured on the track. A picture that finished before the island
	 * hydrated (the eager first slide usually has) fires nothing, so `complete` ones are read on mount.
	 */
	useEffect(() => {
		const el = trackRef.current;
		if (!el) return;
		const measure = (img: HTMLImageElement) => {
			const slide = img.closest<HTMLElement>("[data-slide]");
			const at = Number(slide?.dataset.slide);
			if (!Number.isInteger(at) || !img.naturalWidth) return;
			const fit = stageFitFor(img.naturalWidth, img.naturalHeight);
			if (fits.peek()[at] !== fit) fits.value = { ...fits.peek(), [at]: fit };
		};
		for (const img of Array.from(el.querySelectorAll<HTMLImageElement>("img.evp-canvas__img"))) {
			if (img.complete) measure(img);
		}
		const onLoad = (e: Event) => {
			if (e.target instanceof HTMLImageElement) measure(e.target);
		};
		el.addEventListener("load", onLoad, true);
		return () => el.removeEventListener("load", onLoad, true);
	}, [gallery.length]);
	// #endregion

	// #region Strip
	/* Keep the active thumbnail in view by scrolling the strip alone — never the window. */
	useEffect(() => {
		const strip = stripRef.current;
		const thumb = strip?.children[idx] as HTMLElement | undefined;
		if (!strip || !thumb) return;
		const s = strip.getBoundingClientRect();
		const t = thumb.getBoundingClientRect();
		const delta = t.left < s.left ? t.left - s.left : t.right > s.right ? t.right - s.right : 0;
		if (delta !== 0) {
			strip.scrollBy({ left: delta, behavior: prefersReducedMotion() ? "auto" : "smooth" });
		}
	}, [idx]);
	// #endregion

	if (slideCount === 0) return null;

	const previewFirst = !!preview && preview.kind !== "image";

	function openLightbox(at: number): void {
		if (!hasGallery) return;
		lightboxActive.value = Math.min(Math.max(0, at), gallery.length - 1);
		open.value = true;
	}

	function closeLightbox(): void {
		open.value = false;
		// The reader may have paged inside the lightbox: the stage shows where they ended.
		carousel.go(lightboxActive.peek(), { instant: true });
	}

	const fitOf = (i: number): StageFit => fits.value[i] ?? "contain";

	const slides = hasGallery
		? gallery.map((media, i) =>
			i === 0 && previewFirst
				? (
					<div key="preview" class="evp-canvas__slide ui-carousel-snap__slide" data-slide={i}>
						{renderPreview(preview!, title)}
					</div>
				)
				: (
					<button
						key={media.src}
						type="button"
						class="evp-canvas__slide evp-canvas__slide--open ui-carousel-snap__slide"
						data-slide={i}
						data-fit={fitOf(i)}
						aria-label={gallery.length > 1
							? `Open image ${i + 1} of ${gallery.length} at full size`
							: `Open ${title} at full size`}
						tabIndex={i === idx ? 0 : -1}
						onClick={() => openLightbox(i)}
					>
						<ProgressiveImage
							imgClass="evp-canvas__img"
							src={media.src}
							placeholder={media.placeholder}
							alt={media.alt || title}
							fit={fitOf(i)}
							draggable={false}
							loading={i === 0 ? "eager" : "lazy"}
						/>
					</button>
				)
		)
		: [
			<div
				key="preview"
				class="evp-canvas__slide ui-carousel-snap__slide"
				data-slide={0}
				data-fit={fitOf(0)}
			>
				{renderPreview(preview!, title)}
			</div>,
		];

	return (
		<div class="evp-canvas">
			<div class="evp-canvas__stage" ref={stageRef} data-paged={paged ? "true" : undefined}>
				<div
					class="evp-canvas__track ui-carousel-snap"
					ref={trackRef}
					id={TRACK_ID}
					role="group"
					aria-roledescription={paged ? "carousel" : undefined}
					aria-label={`${title} gallery`}
				>
					{slides}
				</div>

				<CarouselPager
					count={slideCount}
					active={idx}
					onSelect={(i) => carousel.go(i)}
					onPrev={carousel.prev}
					onNext={carousel.next}
					label="Images"
					itemLabel={imageLabel}
					prevLabel="Previous image"
					nextLabel="Next image"
					controls={TRACK_ID}
				/>
			</div>

			{gallery.length > 1 && (
				<div class="evp-canvas__strip" ref={stripRef} role="group" aria-label={`${title} media`}>
					{gallery.map((media, i) => (
						<button
							type="button"
							class="evp-canvas__thumb"
							key={`${i}:${media.thumb}`}
							aria-current={idx === i ? "true" : "false"}
							aria-label={media.alt || `Show image ${i + 1} of ${gallery.length}`}
							onClick={() => carousel.go(i)}
						>
							<ProgressiveImage
								imgClass="evp-canvas__thumbimg"
								src={media.thumb}
								placeholder={media.thumbPlaceholder}
								draggable={false}
								loading="lazy"
							/>
						</button>
					))}
				</div>
			)}

			{hasGallery && (
				<MediaLightbox
					open={open}
					active={lightboxActive}
					gallery={gallery}
					title={title}
					onClose={closeLightbox}
				/>
			)}
		</div>
	);
}

/** Render the live artefact for a product preview, inside the same display box. */
function renderPreview(preview: ProductPreview, title: string): JSX.Element {
	switch (preview.kind) {
		case "audio":
			return (
				<div class="evp-canvas__player">
					<AudioVisualizer
						peaks={preview.peaks ?? []}
						durationMs={preview.durationMs ?? 0}
						durationLabel={preview.durationLabel}
						src={preview.src}
						showSpeed
						aria-label={`Preview of ${title}`}
					/>
				</div>
			);
		case "video":
			return (
				<VideoPlayer
					variant="full"
					class="evp-canvas__video"
					src={preview.src}
					poster={preview.poster}
					label={`Preview of ${title}`}
					fit="contain"
					preload="none"
				/>
			);
		case "code":
			return (
				<pre
					class="evp-canvas__code"
					aria-label={`Code excerpt from ${title}`}
					// Text to select, not a surface to drag: a mouse press here never scrubs the stage.
					data-carousel-nodrag=""
				><code>{preview.code}</code></pre>
			);
		default:
			return (
				<img
					class="evp-canvas__img"
					src={preview.poster ?? preview.src}
					alt={title}
					loading="eager"
					decoding="async"
				/>
			);
	}
}
