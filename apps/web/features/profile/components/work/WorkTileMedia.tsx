import type { JSX, TargetedPointerEvent } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { ProgressiveImage } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import type { WorkPieceMedia } from "@projective/types/profile";
import { DRAG_RAD_PER_PX } from "../../core/work-motion.ts";
import { mountTurntable, type TurntableHandle, webglAvailable } from "../../core/work-three.ts";

/**
 * WorkTileMedia — what one Selected-work tile shows (Decision #688), framed by the tile.
 *
 * - **A picture** is a lazy still.
 * - **A video** plays muted, looped and inline while it is on screen and moving media is allowed;
 *   otherwise it rests on its poster, and a Play control beside it (drawn by the grid) plays it.
 * - **A 3D model** turns on a turntable drawn through the page's one shared WebGL renderer
 *   (`work-three.ts`). Resting, it holds its opening view and turns only when dragged with a mouse
 *   or pen; a touch never takes hold of it, so the page still scrolls under a thumb.
 *
 * `paused` is the grid's word: another tile holds the reader's focus. `still` is the viewer's or
 * the device's: nothing moves on its own. `playing` is the reader's own Play, honoured even when
 * `still`, because they asked for it.
 */
export interface WorkTileMediaProps {
	media: WorkPieceMedia;
	paused: boolean;
	still: boolean;
	/** The reader pressed Play on a resting video. */
	playing?: boolean;
	/** A resting model was turned by a drag: the click that ends it must not open the inspector. */
	onDragged?: () => void;
}

/** Whether an element is on screen, or close enough to start loading. */
function useOnScreen(ref: { current: Element | null }): boolean {
	const seen = useSignal(false);
	useEffect(() => {
		const el = ref.current;
		if (!el || typeof IntersectionObserver === "undefined") {
			seen.value = true;
			return;
		}
		const observer = new IntersectionObserver(([entry]) => {
			seen.value = entry?.isIntersecting ?? false;
		}, { rootMargin: "120px 0px" });
		observer.observe(el);
		return () => observer.disconnect();
	}, []);
	return seen.value;
}

export function WorkTileMedia(props: WorkTileMediaProps): JSX.Element {
	const { media } = props;
	if (media.kind === "video") return <TileVideo {...props} />;
	if (media.kind === "model") return <TileModel {...props} />;
	return (
		<ProgressiveImage
			imgClass="pf-wtile__media"
			src={media.src}
			srcset={media.srcset}
			sizes="(max-width: 767px) 100vw, 33vw"
			placeholder={media.placeholder}
			alt=""
			fit="cover"
			loading="lazy"
			draggable={false}
		/>
	);
}

function TileVideo({ media, paused, still, playing = false }: WorkTileMediaProps): JSX.Element {
	const ref = useRef<HTMLVideoElement>(null);
	const onScreen = useOnScreen(ref);
	const run = onScreen && !paused && (playing || !still);
	useEffect(() => {
		const video = ref.current;
		if (!video) return;
		if (run) {
			if (video.preload !== "auto") video.preload = "auto";
			video.play().catch(() => undefined);
		} else {
			video.pause();
		}
	}, [run]);
	return (
		<video
			ref={ref}
			class="pf-wtile__media"
			src={media.src}
			poster={media.poster}
			muted
			loop
			playsInline
			preload="none"
			disablePictureInPicture
			aria-hidden="true"
			tabIndex={-1}
		/>
	);
}

function TileModel({ media, paused, still, onDragged }: WorkTileMediaProps): JSX.Element {
	const canvas = useRef<HTMLCanvasElement>(null);
	const handle = useRef<TurntableHandle | null>(null);
	const ready = useSignal(false);
	const failed = useSignal(false);
	const onScreen = useOnScreen(canvas);
	const drag = useRef<{ x: number; moved: number; id: number } | null>(null);

	useEffect(() => {
		if (!onScreen || handle.current || failed.peek()) return;
		const el = canvas.current;
		if (!el || !webglAvailable()) {
			failed.value = true;
			return;
		}
		let cancelled = false;
		mountTurntable(el, media.src).then((h) => {
			if (cancelled) return h.dispose();
			handle.current = h;
			ready.value = true;
			h.setVisible(true);
			h.setSpinning(!paused && !still);
		}).catch(() => {
			if (!cancelled) failed.value = true;
		});
		return () => {
			cancelled = true;
		};
	}, [onScreen]);

	useEffect(() => () => handle.current?.dispose(), []);

	useEffect(() => {
		handle.current?.setVisible(onScreen);
	}, [onScreen]);

	useEffect(() => {
		handle.current?.setSpinning(!paused && !still);
	}, [paused, still, ready.value]);

	// A resting model turns under a mouse or pen drag. A touch is never captured: the page scrolls.
	const onPointerDown = (e: TargetedPointerEvent<HTMLCanvasElement>) => {
		if (!still || e.pointerType === "touch" || !handle.current) return;
		drag.current = { x: e.clientX, moved: 0, id: e.pointerId };
		e.currentTarget.setPointerCapture(e.pointerId);
	};
	const onPointerMove = (e: TargetedPointerEvent<HTMLCanvasElement>) => {
		const d = drag.current;
		if (!d || d.id !== e.pointerId) return;
		const dx = e.clientX - d.x;
		d.x = e.clientX;
		d.moved += Math.abs(dx);
		handle.current?.turn(dx * DRAG_RAD_PER_PX);
	};
	const onPointerUp = (e: TargetedPointerEvent<HTMLCanvasElement>) => {
		const d = drag.current;
		drag.current = null;
		if (d && d.id === e.pointerId && d.moved > 4) onDragged?.();
	};

	return (
		<span
			class="pf-wtile__model"
			data-ready={ready.value || undefined}
			data-still={still || undefined}
		>
			<canvas
				ref={canvas}
				class="pf-wtile__canvas"
				aria-hidden="true"
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={() => (drag.current = null)}
			/>
			{!ready.value && (
				<span class="pf-wtile__glyph" aria-hidden="true">
					<Icon name="cube-3d" size="lg" />
				</span>
			)}
		</span>
	);
}
