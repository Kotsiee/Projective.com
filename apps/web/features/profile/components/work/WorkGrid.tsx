import type { ComponentChildren, JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useRef } from "preact/hooks";
import { MetaLine } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import { ButtonContentTransition } from "@projective/ui/fields";
import type { WorkPiece } from "@projective/types/profile";
import { tileLabel, type WorkAuthor, type WorkGridMode } from "../../core/work-grid.ts";
import { useStillMedia } from "../../hooks/useStillMedia.ts";
import { WorkInspector } from "./WorkInspector.tsx";
import { WorkTileMedia } from "./WorkTileMedia.tsx";

/**
 * WorkGrid — Selected work as a live grid (Decision #688): every tile is its piece's cover or first
 * item, MOVING — a video plays muted and looped, a 3D model turns — while it is on screen.
 *
 * **Focus.** Hovering (or focusing) one tile brings it forward: the others soften and dim, and their
 * videos and turntables pause, so one piece plays at a time under the reader's attention. Leaving the
 * grid releases it. **Rest.** Under either reduced-motion channel, or on a low-spec device
 * (`useStillMedia`), nothing moves on its own: a video rests on its poster with a Play control, and a
 * model holds its opening view and turns under a mouse drag.
 *
 * A tile is a link to the piece at full size (the no-script destination) that opens the
 * {@link WorkInspector} instead. The owner's controls are drawn by the owner's island through
 * `ownerChrome`, beside the link rather than inside it — a control nested in a link is two
 * interactive elements in one.
 */
export interface WorkGridProps {
	pieces: readonly WorkPiece[];
	author: WorkAuthor;
	authed: boolean;
	mode: WorkGridMode;
	/** The owner's per-tile controls (Edit mode only). */
	ownerChrome?: (piece: WorkPiece) => ComponentChildren;
	/** The inspector's Edit piece (Edit mode only). */
	onEdit?: (piece: WorkPiece) => void;
}

export function WorkGrid(props: WorkGridProps): JSX.Element | null {
	const { pieces, mode } = props;
	const still = useStillMedia();
	const focus = useSignal<string | null>(null);
	const played = useSignal<ReadonlySet<string>>(new Set());
	const inspectOpen = useSignal(false);
	const inspected = useSignal<WorkPiece | null>(null);
	const inspectSeq = useSignal(0);
	const dragged = useRef(false);
	if (!pieces.length) return null;

	const open = (piece: WorkPiece) => {
		inspected.value = piece;
		inspectSeq.value += 1;
		inspectOpen.value = true;
		focus.value = null;
	};
	const togglePlay = (id: string) => {
		const next = new Set(played.peek());
		if (next.has(id)) next.delete(id);
		else next.add(id);
		played.value = next;
	};
	const focused = focus.value;

	return (
		<>
			<ul
				class="pf-wgrid"
				role="list"
				aria-label="Selected work"
				data-focus={focused ? "true" : undefined}
				onPointerLeave={() => (focus.value = null)}
			>
				{pieces.map((piece) => {
					const dimmed = focused !== null && focused !== piece.id;
					const video = piece.media.kind === "video";
					const playing = played.value.has(piece.id);
					return (
						<li
							key={piece.id}
							class="pf-wgrid__item"
							data-dimmed={dimmed || undefined}
							data-private={piece.isPublic === false || undefined}
							onPointerEnter={(e) => {
								if (e.pointerType === "mouse") focus.value = piece.id;
							}}
							onFocusIn={() => (focus.value = piece.id)}
							onFocusOut={(e) => {
								const next = e.relatedTarget as Node | null;
								if (!next || !e.currentTarget.contains(next)) focus.value = null;
							}}
						>
							<a
								class="pf-wtile"
								href={piece.href}
								draggable={false}
								aria-label={tileLabel(piece)}
								aria-haspopup="dialog"
								onClick={(e) => {
									if (e.ctrlKey || e.metaKey || e.shiftKey || e.button === 1) return;
									e.preventDefault();
									if (dragged.current) {
										dragged.current = false;
										return;
									}
									open(piece);
								}}
							>
								<span class="pf-wtile__frame">
									<WorkTileMedia
										media={piece.media}
										paused={dimmed}
										still={still}
										playing={playing}
										onDragged={() => (dragged.current = true)}
									/>
									{piece.items.length > 1 && (
										<span class="pf-wtile__count" aria-hidden="true">
											<Icon name="page-thumbnails" size="xs" />
											<span class="pf-wtile__countnum">{piece.items.length}</span>
										</span>
									)}
								</span>
								<span class="pf-wtile__text">
									<span class="pf-wtile__title">{piece.title}</span>
									<MetaLine
										as="span"
										size="xs"
										class="pf-wtile__meta"
										items={[piece.client ?? null, piece.category]}
									/>
								</span>
							</a>
							{video && still && (
								<button
									type="button"
									class="pf-wtile__play"
									aria-label={`${playing ? "Pause" : "Play"} ${piece.title}`}
									aria-pressed={playing}
									onClick={() => togglePlay(piece.id)}
								>
									<ButtonContentTransition glyph>
										<Icon name={playing ? "pause" : "play"} size="sm" />
									</ButtonContentTransition>
								</button>
							)}
							{props.ownerChrome?.(piece)}
						</li>
					);
				})}
			</ul>
			{inspected.value && (
				<WorkInspector
					key={inspectSeq.value}
					open={inspectOpen}
					piece={inspected.value}
					author={props.author}
					authed={props.authed}
					mode={mode}
					still={still}
					onEdit={props.onEdit}
				/>
			)}
		</>
	);
}
