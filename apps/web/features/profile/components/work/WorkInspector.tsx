import type { JSX, TargetedKeyboardEvent } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Avatar, MetaLine } from "@projective/ui/display";
import { Dialog, Tooltip } from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { WorkPiece, WorkPieceMedia } from "@projective/types/profile";
import { hireMenuOpen } from "../../core/profile-state.ts";
import { openMessage, PREVIEW_NOTE } from "../../core/rig-actions.ts";
import {
	itemsLine,
	publishedLabel,
	stepIndex,
	type WorkAuthor,
	type WorkGridMode,
} from "../../core/work-grid.ts";
import { mountOrbitStage, type OrbitHandle, webglAvailable } from "../../core/work-three.ts";

/**
 * WorkInspector — one portfolio piece, opened from Selected work in a widescreen modal (Decision
 * #688). The STAGE (about two thirds) shows one item at a time — a picture that zooms, a video with
 * its sound and play controls, a 3D model the reader orbits and zooms — with arrows, a thumbnail strip
 * and the ← → keys stepping through the piece. The RAIL (the rest) says whose it is, what it is, who
 * it was for, when it was published and what it holds, and carries the next step: Hire or Message for
 * a visitor, Edit piece for the owner in Edit mode.
 *
 * The modal is the shared `Dialog` (portalled to the body, stacked by `useOverlayStack`, focus
 * trapped, Escape closes). Below `--bp-md` the rail stacks under the stage.
 */
export interface WorkInspectorProps {
	open: Signal<boolean>;
	piece: WorkPiece;
	/** The item the inspector opens on. */
	start?: number;
	author: WorkAuthor;
	authed: boolean;
	mode: WorkGridMode;
	/** Nothing moves on its own (reduced motion or a low-spec device). */
	still: boolean;
	/** The owner's Edit piece (Edit mode only). */
	onEdit?: (piece: WorkPiece) => void;
}

export function WorkInspector(props: WorkInspectorProps): JSX.Element {
	const { open, piece, author, mode, still } = props;
	const items = piece.items.length ? piece.items : [piece.media];
	const index = useSignal(Math.min(Math.max(0, props.start ?? 0), items.length - 1));
	const note = useSignal("");
	const scope = useRef<HTMLDivElement>(null);
	const titleId = `pf-insp-${piece.id}`;
	const current = items[index.value] ?? items[0];
	const many = items.length > 1;
	const close = () => (open.value = false);
	const go = (dir: 1 | -1) => (index.value = stepIndex(index.peek(), items.length, dir));

	const onKeyDown = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
		if (!many || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
		const field = (e.target as HTMLElement).closest("input, textarea, [contenteditable]");
		if (field) return;
		if (e.key === "ArrowRight") {
			e.preventDefault();
			go(1);
		} else if (e.key === "ArrowLeft") {
			e.preventDefault();
			go(-1);
		}
	};

	const viewer = {
		authed: props.authed,
		name: author.name,
		handle: author.handle,
		preview: mode === "preview",
	};
	const hire = () => {
		if (mode === "preview") return void (note.value = PREVIEW_NOTE);
		close();
		setTimeout(() => (hireMenuOpen.value = true), 0);
	};
	const message = () => {
		if (mode === "preview") return void (note.value = PREVIEW_NOTE);
		close();
		setTimeout(() => openMessage(viewer), 0);
	};

	const date = publishedLabel(piece.publishedAt);

	return (
		<Dialog
			visible={open}
			closable={false}
			labelledBy={titleId}
			width="min(80rem, calc(100vw - var(--space-7)))"
			height="min(55rem, calc(100dvb - var(--space-7)))"
			class="pf-insp"
			initialFocusRef={scope}
		>
			<div ref={scope} tabIndex={-1} class="pf-insp__layout" onKeyDown={onKeyDown}>
				<div class="pf-insp__stage">
					<figure class="pf-insp__figure">
						<div class="pf-insp__view" key={`${index.value}:${current.src}`}>
							<StageItem media={current} still={still} />
						</div>
						{many && (
							<>
								<button
									type="button"
									class="pf-insp__arrow pf-insp__arrow--prev"
									aria-label="Previous item"
									onClick={() => go(-1)}
								>
									<Icon name="chevron-left" />
								</button>
								<button
									type="button"
									class="pf-insp__arrow pf-insp__arrow--next"
									aria-label="Next item"
									onClick={() => go(1)}
								>
									<Icon name="chevron-right" />
								</button>
							</>
						)}
						{(many || current.caption) && (
							<figcaption class="pf-insp__caption">
								<MetaLine
									size="xs"
									items={[
										many ? { text: `${index.value + 1} / ${items.length}`, tabular: true } : null,
										current.caption ?? null,
									]}
								/>
							</figcaption>
						)}
					</figure>
					{many && (
						<ol class="pf-insp__thumbs" aria-label="Items in this piece">
							{items.map((item, i) => (
								<li key={`${i}:${item.src}`}>
									<button
										type="button"
										class="pf-insp__thumb"
										aria-label={`Item ${i + 1} of ${items.length}: ${kindName(item)}${
											item.caption ? ` — ${item.caption}` : ""
										}`}
										aria-current={i === index.value ? "true" : undefined}
										onClick={() => (index.value = i)}
									>
										<Thumb media={item} />
									</button>
								</li>
							))}
						</ol>
					)}
				</div>

				<aside class="pf-insp__rail" aria-labelledby={titleId}>
					<div class="pf-insp__railhead">
						<div class="pf-insp__author">
							<Avatar image={author.avatar} alt="" label={author.name} size="sm" />
							<span class="pf-insp__who">
								<span class="pf-insp__name">{author.name}</span>
								<span class="pf-insp__handle">{author.handle}</span>
							</span>
						</div>
						<Tooltip content="Close" density="compact">
							<Button
								size="sm"
								variant="text"
								severity="secondary"
								iconOnly
								aria-label="Close"
								icon={<Icon name="close" />}
								onClick={close}
							/>
						</Tooltip>
					</div>
					<h2 class="pf-insp__title" id={titleId}>{piece.title}</h2>
					<MetaLine
						items={[
							piece.category,
							piece.client ? `For ${piece.client}` : null,
							date ? { text: date, tabular: true } : null,
						]}
					/>
					{piece.description && <p class="pf-insp__desc">{piece.description}</p>}
					<MetaLine size="xs" class="pf-insp__count" items={itemsLine(items)} />
					<div class="pf-insp__actions">
						{mode === "editing"
							? (
								<Button
									icon={<Icon name="edit" size="sm" />}
									onClick={() => {
										close();
										props.onEdit?.(piece);
									}}
								>
									Edit piece
								</Button>
							)
							: (
								<>
									<Button onClick={hire}>Hire {author.name.split(" ")[0]}</Button>
									<Button
										variant="outlined"
										severity="neutral"
										icon={<Icon name="message" size="sm" />}
										onClick={message}
									>
										Message
									</Button>
								</>
							)}
					</div>
					<p class="pf-inline__status" role="status" aria-live="polite">{note.value}</p>
				</aside>
			</div>
		</Dialog>
	);
}

function kindName(media: WorkPieceMedia): string {
	return media.kind === "model" ? "3D model" : media.kind === "video" ? "video" : "picture";
}

function Thumb({ media }: { media: WorkPieceMedia }): JSX.Element {
	if (media.kind === "model") {
		return (
			<span class="pf-insp__thumbglyph" aria-hidden="true">
				<Icon name="cube-3d" size="sm" />
			</span>
		);
	}
	const still = media.kind === "video" ? media.poster : media.src;
	return (
		<>
			{still
				? <img class="pf-insp__thumbimg" src={still} alt="" loading="lazy" draggable={false} />
				: <span class="pf-insp__thumbglyph" aria-hidden="true" />}
			{media.kind === "video" && (
				<span class="pf-insp__thumbkind" aria-hidden="true">
					<Icon name="play" size="xs" />
				</span>
			)}
		</>
	);
}

// #region Stage items

function StageItem({ media, still }: { media: WorkPieceMedia; still: boolean }): JSX.Element {
	if (media.kind === "video") return <StageVideo media={media} still={still} />;
	if (media.kind === "model") return <StageModel media={media} still={still} />;
	return <StageImage media={media} />;
}

/** A picture, fitted; pressed (or the zoom control), it opens at full size to pan around. */
function StageImage({ media }: { media: WorkPieceMedia }): JSX.Element {
	const zoomed = useSignal(false);
	const box = useRef<HTMLDivElement>(null);
	const toggle = (point?: { x: number; y: number }) => {
		const next = !zoomed.peek();
		zoomed.value = next;
		if (!next || !point) return;
		requestAnimationFrame(() => {
			const el = box.current;
			if (!el) return;
			el.scrollLeft = point.x * el.scrollWidth - el.clientWidth / 2;
			el.scrollTop = point.y * el.scrollHeight - el.clientHeight / 2;
		});
	};
	return (
		<>
			<div ref={box} class="pf-insp__scroller" data-zoomed={zoomed.value || undefined}>
				<img
					class="pf-insp__img"
					src={media.src}
					srcset={media.srcset}
					sizes={zoomed.value ? "200vw" : "70vw"}
					alt={media.alt}
					draggable={false}
					onClick={(e) => {
						const r = e.currentTarget.getBoundingClientRect();
						toggle({ x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
					}}
				/>
			</div>
			<div class="pf-insp__tools">
				<Tooltip content={zoomed.value ? "Fit to stage" : "Zoom in"} density="compact">
					<Button
						size="sm"
						variant="outlined"
						severity="neutral"
						iconOnly
						class="pf-insp__tool"
						aria-label={zoomed.value ? "Fit to stage" : "Zoom in"}
						aria-pressed={zoomed.value}
						icon={<Icon name={zoomed.value ? "zoom-out" : "zoom-in"} size="sm" />}
						onClick={() => toggle({ x: 0.5, y: 0.5 })}
					/>
				</Tooltip>
			</div>
		</>
	);
}

/** A video, playing muted on a loop unless nothing may move; Play and Sound are the reader's. */
function StageVideo({ media, still }: { media: WorkPieceMedia; still: boolean }): JSX.Element {
	const ref = useRef<HTMLVideoElement>(null);
	const playing = useSignal(false);
	const muted = useSignal(true);
	useEffect(() => {
		const video = ref.current;
		if (!video || still) return;
		video.play().catch(() => undefined);
	}, []);
	const toggle = () => {
		const video = ref.current;
		if (!video) return;
		if (video.paused) video.play().catch(() => undefined);
		else video.pause();
	};
	return (
		<>
			<video
				ref={ref}
				class="pf-insp__video"
				src={media.src}
				poster={media.poster}
				muted={muted.value}
				loop
				playsInline
				preload="auto"
				aria-label={media.alt}
				onPlay={() => (playing.value = true)}
				onPause={() => (playing.value = false)}
				onClick={toggle}
			/>
			<div class="pf-insp__tools">
				<Tooltip content={playing.value ? "Pause" : "Play"} density="compact">
					<Button
						size="sm"
						variant="outlined"
						severity="neutral"
						iconOnly
						class="pf-insp__tool"
						aria-label={playing.value ? "Pause" : "Play"}
						icon={<Icon name={playing.value ? "pause" : "play"} size="sm" />}
						onClick={toggle}
					/>
				</Tooltip>
				<Tooltip content={muted.value ? "Sound on" : "Sound off"} density="compact">
					<Button
						size="sm"
						variant="outlined"
						severity="neutral"
						iconOnly
						class="pf-insp__tool"
						aria-label={muted.value ? "Turn sound on" : "Turn sound off"}
						aria-pressed={!muted.value}
						icon={<Icon name={muted.value ? "volume-off" : "volume"} size="sm" />}
						onClick={() => (muted.value = !muted.peek())}
					/>
				</Tooltip>
			</div>
		</>
	);
}

/** A 3D model to orbit (drag) and zoom (wheel, pinch or the controls); it turns until taken hold of. */
function StageModel({ media, still }: { media: WorkPieceMedia; still: boolean }): JSX.Element {
	const canvas = useRef<HTMLCanvasElement>(null);
	const handle = useRef<OrbitHandle | null>(null);
	const state = useSignal<"loading" | "ready" | "failed">("loading");
	useEffect(() => {
		const el = canvas.current;
		if (!el || !webglAvailable()) {
			state.value = "failed";
			return;
		}
		let cancelled = false;
		mountOrbitStage(el, media.src, { autoRotate: !still }).then((h) => {
			if (cancelled) return h.dispose();
			handle.current = h;
			state.value = "ready";
		}).catch(() => {
			if (!cancelled) state.value = "failed";
		});
		return () => {
			cancelled = true;
			handle.current?.dispose();
			handle.current = null;
		};
	}, [media.src]);
	useEffect(() => handle.current?.setAutoRotate(!still), [still]);
	return (
		<>
			<canvas
				ref={canvas}
				class="pf-insp__canvas"
				aria-label={`${media.alt} — 3D model`}
				role="img"
			/>
			{state.value !== "ready" && (
				<p class="pf-insp__modelnote" role="status">
					<Icon name="cube-3d" size="lg" />
					<span>
						{state.value === "failed" ? "This 3D model can't be shown here." : "Loading the model…"}
					</span>
				</p>
			)}
			{state.value === "ready" && (
				<div class="pf-insp__tools">
					<span class="pf-insp__hint">Drag to orbit · scroll to zoom</span>
					<Tooltip content="Zoom in" density="compact">
						<Button
							size="sm"
							variant="outlined"
							severity="neutral"
							iconOnly
							class="pf-insp__tool"
							aria-label="Zoom in"
							icon={<Icon name="zoom-in" size="sm" />}
							onClick={() => handle.current?.zoom(0.8)}
						/>
					</Tooltip>
					<Tooltip content="Zoom out" density="compact">
						<Button
							size="sm"
							variant="outlined"
							severity="neutral"
							iconOnly
							class="pf-insp__tool"
							aria-label="Zoom out"
							icon={<Icon name="zoom-out" size="sm" />}
							onClick={() => handle.current?.zoom(1.25)}
						/>
					</Tooltip>
					<Tooltip content="Reset view" density="compact">
						<Button
							size="sm"
							variant="outlined"
							severity="neutral"
							iconOnly
							class="pf-insp__tool"
							aria-label="Reset view"
							icon={<Icon name="orbit-rotate" size="sm" />}
							onClick={() => handle.current?.reset()}
						/>
					</Tooltip>
				</div>
			)}
		</>
	);
}

// #endregion
