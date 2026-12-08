import type { JSX } from "preact";
import { Skeleton, SkeletonRegion } from "@projective/ui/feedback";
import type { UserContext } from "@projective/types/auth";
import type { SettingsSectionKey } from "@projective/types/settings";
import { sectionEntries, sectionMeta, visibleSections } from "../core/settings-registry.ts";
import { SectionHead, SettingsSurfaceContext } from "./SettingsParts.tsx";

// #region Stylesheet carrier
// Both hosts reach this module from an island graph (the console's and the modal's lazy body), so the
// placeholder rules travel with the placeholders.
import "../styles/settings-swap.css";
// #endregion

/**
 * SettingsSectionSkeleton — the Settings engine's placeholders (Decision #699), drawn in the real
 * section's own elements and classes so the swap to the answer moves nothing (#697 (E)): a text line is
 * a `1em` shimmer inside the element that carries the real line's type register, a block is the real
 * block (a group card on the page, a hairline-divided column in the modal), and a row is the real row's
 * grid with its control's slot. A section's title and lede are known before its read answers (they come
 * from the registry), so they are drawn as text, not placeholders.
 *
 * - {@link SettingsBlocksSkeleton}: the blocks alone, for a section that already drew its real head
 *   (the `?settings=` modal while its read is in flight).
 * - {@link SettingsPageSkeleton}: a whole console page — the swap's placeholder for a section.
 * - {@link SettingsHubSkeleton}: the `/settings` hub — the swap's placeholder for the root.
 *
 * Every set sits in a `SkeletonRegion` (the `aria-busy` frame); its classes live in `settings-swap.css`.
 */

// #region Parts
/** The most blocks a placeholder draws: enough to fill a screen, never a scroll of nothing. */
const MAX_BLOCKS = 4;
/** Rows per placeholder block. */
const ROWS_PER_BLOCK = 2;

/** One line of text, `1em` tall, set on the middle of the line box of the element around it. */
function Ph({ width }: { width: string }): JSX.Element {
	return <Skeleton shape="text" animation="shimmer" width={width} height="1em" class="stg-ph" />;
}

/** A line inside a flex label: its own block, so the strut keeps the real line's height. */
function PhLine({ width }: { width: string }): JSX.Element {
	return (
		<span class="stg-skel__line">
			<Ph width={width} />
		</span>
	);
}

/** One settings row: the label and its description on the start side, the control's slot on the end. */
function RowSkeleton({ index }: { index: number }): JSX.Element {
	return (
		<div class="stg-row">
			<div class="stg-row__text">
				<span class="stg-row__label">
					<PhLine width={index % 2 ? "9em" : "12em"} />
				</span>
				<span class="stg-row__desc">
					<Ph width={index % 2 ? "70%" : "85%"} />
				</span>
			</div>
			<div class="stg-row__control">
				<Skeleton
					shape="rect"
					animation="shimmer"
					height="var(--fld-h-sm)"
					class="stg-skel__control"
				/>
			</div>
		</div>
	);
}

/** One block: its caption and lede, then its rows — a group card on the page, a column in the modal. */
function BlockSkeleton({ index, card }: { index: number; card: boolean }): JSX.Element {
	return (
		<div class={`stg-block${card ? " stg-block--card" : ""}`}>
			<div class="stg-block__head">
				<div class="stg-block__title">
					<Ph width={index % 2 ? "6em" : "8em"} />
				</div>
				<p class="stg-block__lede">
					<Ph width={index % 2 ? "55%" : "68%"} />
				</p>
			</div>
			<div class="stg-block__body">
				{Array.from(
					{ length: ROWS_PER_BLOCK },
					(_, row) => <RowSkeleton key={row} index={index + row} />,
				)}
			</div>
		</div>
	);
}

/** How many blocks a section's placeholder draws: one per registry entry the context sees, capped. */
export function skeletonBlockCount(
	section: SettingsSectionKey,
	context: UserContext | null,
): number {
	return Math.min(MAX_BLOCKS, Math.max(1, sectionEntries(section, context).length));
}
// #endregion

// #region Blocks
/** Props for {@link SettingsBlocksSkeleton}. */
export interface SettingsBlocksSkeletonProps {
	section: SettingsSectionKey;
	context: UserContext | null;
	/** Whether the blocks are the page's group cards (`page`) or the modal's divided column. */
	mode: "modal" | "page";
}

/**
 * The blocks of a section still loading, for inside a `.stg-section` after its real head: the region
 * draws no box (`stg-skel--contents`), so the blocks join the section's own column and gap.
 */
export function SettingsBlocksSkeleton(props: SettingsBlocksSkeletonProps): JSX.Element {
	const count = skeletonBlockCount(props.section, props.context);
	return (
		<SkeletonRegion
			class="stg-skel stg-skel--contents"
			label={`Loading ${sectionMeta(props.section).label}`}
		>
			{Array.from(
				{ length: count },
				(_, i) => <BlockSkeleton key={i} index={i} card={props.mode === "page"} />,
			)}
		</SkeletonRegion>
	);
}
// #endregion

// #region Page
/** Props for {@link SettingsPageSkeleton}. */
export interface SettingsPageSkeletonProps {
	section: SettingsSectionKey;
	context: UserContext | null;
}

/**
 * A whole console page still loading, in `SettingsConsole`'s frame (`.stg-console` → the 820px spine →
 * the section column): the section's real title and lede, then its blocks. The region announces
 * nothing of its own — the swap host keeps a live region that was in the tree first.
 */
export function SettingsPageSkeleton(props: SettingsPageSkeletonProps): JSX.Element {
	const meta = sectionMeta(props.section);
	const count = skeletonBlockCount(props.section, props.context);
	return (
		<SkeletonRegion class="stg-console stg-skel" announce={false}>
			<SettingsSurfaceContext.Provider value={{ mode: "page" }}>
				<div class="stg-view stg-view--page" data-section={props.section}>
					<div class="stg-section">
						<SectionHead title={meta.label} description={meta.description} />
						{Array.from({ length: count }, (_, i) => <BlockSkeleton key={i} index={i} card />)}
					</div>
				</div>
			</SettingsSurfaceContext.Provider>
		</SkeletonRegion>
	);
}
// #endregion

// #region Hub
/** Props for {@link SettingsHubSkeleton}. */
export interface SettingsHubSkeletonProps {
	context: UserContext | null;
}

/**
 * The `/settings` hub still loading, in `SettingsHome`'s own frame: the head, the search field's slot,
 * and one card per section the context sees. The attention list and the profile tracker depend on the
 * read, so they are not drawn; the cards land where they always do.
 */
export function SettingsHubSkeleton(props: SettingsHubSkeletonProps): JSX.Element {
	const sections = visibleSections(props.context);
	return (
		<SkeletonRegion class="stg-home stg-skel" announce={false}>
			<div class="stg-head stg-head--page">
				<div class="stg-head__title">
					<Ph width="5em" />
				</div>
				<p class="stg-head__lede">
					<Ph width="70%" />
				</p>
			</div>
			<div class="stg-hub-search">
				<Skeleton shape="rect" animation="shimmer" height="var(--fld-h-md)" />
			</div>
			<div class="stg-hub">
				<div class="stg-block__title">
					<Ph width="7em" />
				</div>
				<ul class="stg-hub-cards">
					{sections.map((section, i) => (
						<li key={section.key} class="stg-hub-card">
							<span class="stg-hub-card__icon">
								<Skeleton shape="circle" animation="shimmer" width="100%" height="100%" />
							</span>
							<div class="stg-hub-card__body">
								<div class="stg-hub-card__title">
									<PhLine width={i % 2 ? "6em" : "8em"} />
								</div>
								<p class="stg-hub-card__desc">
									<Ph width={i % 2 ? "80%" : "90%"} />
								</p>
							</div>
						</li>
					))}
				</ul>
			</div>
		</SkeletonRegion>
	);
}
// #endregion
