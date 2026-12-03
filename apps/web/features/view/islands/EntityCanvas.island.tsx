import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { AudioVisualizer, ProgressiveImage, VideoPlayer } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import "../styles/entity-view.css";
import type { EntityMedia, ProductPreview } from "@projective/types/explore";
import { MediaLightbox } from "../components/MediaLightbox.tsx";
import { stepIndex } from "../core/lightbox-model.ts";
import { type StageFit, stageFitFor } from "../core/media-fit.ts";
import { attachDragScroll } from "@features/marketing/core/drag-scroll.ts";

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
 * # The stage is a track, with three ways through it
 *
 * Every gallery item sits side by side, one per snap point. A mouse drag or a swipe scrubs it
 * (`attachDragScroll`: past 5px a press is a drag and the click after it is swallowed, so letting go
 * never opens the lightbox); the previous / next steps (revealed on hover and when focus is inside)
 * and ← / → step it; a thumbnail jumps to its picture. A click on a still opens the app's one
 * {@link MediaLightbox} at full resolution — portalled, on the overlay stack, ← / → / Esc. The
 * `n / m` count is always shown when there is more than one picture.
 *
 * # The thumbnails are fixed, and the strip scrolls
 *
 * 88 × 66 each (4:3), left-aligned. They used to be N equal `1fr` cells, which made a thumbnail's shape
 * a function of the column — four of them were 234 × 68 slivers on a laptop. When they outnumber the
 * width the strip scrolls, and the active one is kept in view by scrolling the STRIP alone, never the
 * page (`scrollIntoView` would scroll the window too whenever the strip sat below the fold).
 *
 * # The rail is a `group`, not a `tablist`
 *
 * A `role="tab"` carries an implicit `aria-selected="false"`, the display is no `tabpanel`, and the
 * pattern owes a roving-tabindex model. A labelled group of ordinary buttons with `aria-current`
 * owes none of that and announces honestly.
 */

/** How long the track must be still before the slide it rests on becomes the shown one (ms). */
const SCROLL_SETTLE_MS = 120;

function prefersReducedMotion(): boolean {
	if (document.documentElement.dataset.motion === "reduced") return true;
	return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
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
	const active = useSignal(0);
	const open = useSignal(false);
	/** The measured fit of each slide's picture, by slide index. Absent = not measured = `contain`. */
	const fits = useSignal<Readonly<Record<number, StageFit>>>({});
	const trackRef = useRef<HTMLDivElement>(null);
	const stripRef = useRef<HTMLDivElement>(null);
	const fromScroll = useRef(false);
	const settleTimer = useRef<number | null>(null);

	const hasGallery = gallery.length > 0;
	const slideCount = hasGallery ? gallery.length : preview ? 1 : 0;
	const draggable = slideCount > 1;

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

	// #region Track
	useEffect(() => {
		const el = trackRef.current;
		if (!el || !draggable) return;
		const detach = attachDragScroll(el);
		return () => {
			detach();
			if (settleTimer.current !== null) clearTimeout(settleTimer.current);
		};
	}, [draggable]);

	useEffect(() => {
		const el = trackRef.current;
		if (!el || slideCount < 2) return;
		if (fromScroll.current) {
			fromScroll.current = false;
			return;
		}
		const rtl = getComputedStyle(el).direction === "rtl";
		const left = (rtl ? -1 : 1) * Math.min(active.value, slideCount - 1) * el.clientWidth;
		if (Math.abs(el.scrollLeft - left) < 2) return;
		el.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
	}, [active.value, slideCount]);

	/* Keep the active thumbnail in view by scrolling the strip alone — never the window. */
	useEffect(() => {
		const strip = stripRef.current;
		const thumb = strip?.children[active.value] as HTMLElement | undefined;
		if (!strip || !thumb) return;
		const s = strip.getBoundingClientRect();
		const t = thumb.getBoundingClientRect();
		const delta = t.left < s.left ? t.left - s.left : t.right > s.right ? t.right - s.right : 0;
		if (delta !== 0) {
			strip.scrollBy({ left: delta, behavior: prefersReducedMotion() ? "auto" : "smooth" });
		}
	}, [active.value]);
	// #endregion

	if (slideCount === 0) return null;

	const previewFirst = !!preview && preview.kind !== "image";
	const idx = Math.min(active.value, slideCount - 1);

	function step(delta: number): void {
		active.value = stepIndex(active.peek(), delta, slideCount);
	}

	function openLightbox(at: number): void {
		if (!hasGallery) return;
		active.value = Math.min(Math.max(0, at), gallery.length - 1);
		open.value = true;
	}

	/** ← / → step the stage. The keys follow the reading direction, as the steps' glyphs do. */
	function onTrackKey(e: JSX.TargetedKeyboardEvent<HTMLDivElement>): void {
		if (slideCount < 2 || e.altKey || e.ctrlKey || e.metaKey) return;
		if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
		const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
		const forward = (e.key === "ArrowRight") !== rtl;
		e.preventDefault();
		step(forward ? 1 : -1);
	}

	/** Settle the shown slide from where the track came to rest, once the scroll stops. */
	function onTrackScroll(e: JSX.TargetedEvent<HTMLDivElement>): void {
		settleSoon(e.currentTarget);
	}

	function settleSoon(el: HTMLDivElement): void {
		if (settleTimer.current !== null) clearTimeout(settleTimer.current);
		settleTimer.current = setTimeout(() => {
			settleTimer.current = null;
			if (el.classList.contains("is-dragging") || el.classList.contains("is-gliding")) {
				settleSoon(el);
				return;
			}
			const at = Math.round(Math.abs(el.scrollLeft) / Math.max(1, el.clientWidth));
			const next = Math.min(Math.max(0, at), slideCount - 1);
			if (next !== active.value) {
				fromScroll.current = true;
				active.value = next;
			}
		}, SCROLL_SETTLE_MS) as unknown as number;
	}

	const fitOf = (i: number): StageFit => fits.value[i] ?? "contain";

	const slides = hasGallery
		? gallery.map((media, i) =>
			i === 0 && previewFirst
				? (
					<div
						key="preview"
						class="evp-canvas__slide"
						data-slide={i}
						onPointerDown={(e) => e.stopPropagation()}
					>
						{renderPreview(preview!, title)}
					</div>
				)
				: (
					<button
						key={media.src}
						type="button"
						class="evp-canvas__slide evp-canvas__slide--open"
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
			<div key="preview" class="evp-canvas__slide" data-slide={0} data-fit={fitOf(0)}>
				{renderPreview(preview!, title)}
			</div>,
		];

	return (
		<div class="evp-canvas">
			<div class="evp-canvas__stage">
				<div
					class="evp-canvas__track"
					ref={trackRef}
					role="group"
					aria-roledescription={draggable ? "carousel" : undefined}
					aria-label={`${title} gallery`}
					data-draggable={draggable ? "true" : undefined}
					onScroll={draggable ? onTrackScroll : undefined}
					onKeyDown={draggable ? onTrackKey : undefined}
				>
					{slides}
				</div>

				{slideCount > 1 && (
					<>
						<button
							type="button"
							class="evp-canvas__step evp-canvas__step--prev"
							aria-label="Previous image"
							onClick={() => step(-1)}
						>
							<Icon name="chevron-left" size="sm" optical="left" aria-hidden />
						</button>
						<button
							type="button"
							class="evp-canvas__step evp-canvas__step--next"
							aria-label="Next image"
							onClick={() => step(1)}
						>
							<Icon name="chevron-right" size="sm" optical="right" aria-hidden />
						</button>
						<span class="evp-canvas__count" aria-live="polite" aria-atomic="true">
							<span class="ui-visually-hidden">Image</span>
							{idx + 1}
							<span aria-hidden="true">/</span>
							<span class="ui-visually-hidden">of</span>
							{slideCount}
						</span>
					</>
				)}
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
							onClick={() => (active.value = i)}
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
					active={active}
					gallery={gallery}
					title={title}
					onClose={() => (open.value = false)}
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
