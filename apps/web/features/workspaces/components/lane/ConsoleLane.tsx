import type { ComponentChildren, JSX } from "preact";
import { type Signal, useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import {
	LaneBackLink,
	LaneRow,
	LaneSection,
	LaneSections,
	MiddleLane,
} from "@projective/ui/navigation";
import { MetaLine, Tag, VerificationStampBadge } from "@projective/ui/display";
import { Tooltip } from "@projective/ui/feedback";
import { LaneSearchField } from "@features/shortcuts/components/LaneSearchField.tsx";
import { onCreated } from "@web/features/shell/core/create-bridge.ts";
import { publishCreateDefaults } from "@web/features/shell/core/create-defaults.ts";
import { laneCollapse } from "@web/features/shell/core/lane-collapse.tsx";
import {
	type WorkspaceDetail,
	workspaceHref,
	type WorkspaceKind,
} from "@projective/types/workspace";
import { stampForVerifiedOwner } from "@projective/types/org";
import { mayViewModule, type ModuleKey } from "../../core/module-registry.tsx";
import {
	type ConsoleHeaderZone,
	consoleSearch,
	type ConsoleViewsZone,
	hubSignal,
	type LaneHubRow,
	type LaneListingsRead,
	laneSignals,
	laneZones,
	type ModuleSignals,
	SEARCH_DEBOUNCE_MS,
	signalLabel,
	verificationWords,
} from "../../core/lane-model.ts";
import { mayCreateProject } from "../../core/entity-projects-model.ts";
import { entityMenuPlan } from "../../core/header-model.ts";
import { screenHostsInvite } from "../../core/rig-model.ts";
import { archiveRefusal, openInvite, publishDetail } from "../../core/workspace-state.ts";
import {
	CatalogueGlyph,
	ChannelGlyph,
	cloneGlyph,
	ExitGlyph,
	InviteGlyph,
	OperationsGlyph,
	SearchGlyph,
	SettingsGlyph,
	SwitchGlyph,
} from "../../core/workspace-glyphs.tsx";
import { useActingSwitch } from "../../hooks/useActingSwitch.ts";
import { type LaneListingsHandle, useLaneListings } from "../../hooks/useLaneListings.ts";
import InviteModal from "../../islands/InviteModal.island.tsx";
import { EntityMark } from "../EntityMark.tsx";
import { EntityMenu } from "../EntityMenu.tsx";
import { PublishWorkspaceButton } from "../PublishWorkspaceButton.tsx";
import { CatalogueAddButton, CatalogueList } from "./CatalogueList.tsx";
import { ChannelCreateDialog } from "./ChannelCreateDialog.tsx";
import { ChannelAddButton, ChannelList } from "./ChannelList.tsx";
import { HubList } from "./HubList.tsx";
import { LaneSearchResults } from "./LaneSearchResults.tsx";

/** The body's sections; a reader may fold one away, or open a folded one, for this visit. */
type SectionId = "operations" | "catalogue" | "channels";

/** The section header glyphs. */
const SECTION_GLYPH = {
	operations: OperationsGlyph,
	catalogue: CatalogueGlyph,
	channels: ChannelGlyph,
} as const;

/** Props for {@link ConsoleLane}. */
export interface ConsoleLaneProps {
	kind: WorkspaceKind;
	detail: WorkspaceDetail;
	activeModule: ModuleKey | null;
	/** The channel being rendered (its name) on a `channels` route. */
	channel: string | null;
	/** The listing being rendered (its slug) on a team `catalogue` route. */
	listing: string | null;
	/** The Catalogue section's listings, read server-side on a team `catalogue` route only. */
	listings: LaneListingsRead | null;
}

/**
 * ConsoleLane — the lane inside one team or business, on the shared `MiddleLane`: whose console it is,
 * a search over it, its views, and Invite member · the acting switch · its Settings. What it holds is
 * `laneZones`; while the search holds a query, its grouped hits replace the sections.
 *
 * The invite modal is mounted here wherever the module's own screen does not mount one, so Invite opens
 * in place on every console page (Decision #318); its writes reach the other roots through the
 * live-detail relay.
 */
export function ConsoleLane(props: ConsoleLaneProps): JSX.Element {
	const { kind, detail } = props;
	const { header, views, footer } = laneZones({
		view: "console",
		kind,
		name: detail.name,
		handle: detail.handle,
		status: detail.status,
		acting: detail.isActing,
		capabilities: detail.viewerCapabilities,
		module: props.activeModule,
		channel: props.channel,
		listing: props.listing,
	});
	usePageCreateDefaults(kind, detail, views);
	const signals = laneSignals(detail);
	const search = useConsoleSearch();
	const sections = useConsoleSections(views, props.listings);
	const acting = useActingSwitch({
		kind,
		id: detail.id,
		name: detail.name,
		handle: detail.handle,
		acting: detail.isActing,
		destination: workspaceHref(kind, detail.handle, props.activeModule ?? "overview"),
	});

	const hits = consoleSearch(search.term, {
		rows: [
			...views.sections.flatMap((s) => s.rows),
			...(views.catalogue ? [views.catalogue.row] : []),
			...(footer.settings ? [footer.settings] : []),
		],
		channels: detail.channels,
		channelBase: views.channels?.base ?? null,
		projects: detail.projects,
		people: detail.members.filter((m) => m.state === "active"),
		membersHref: mayViewModule("members", kind, detail.viewerCapabilities)
			? workspaceHref(kind, detail.handle, "members")
			: null,
	});
	const settingsWants = signals.settings?.dot === true;

	return (
		<div class="wsp-lane" data-kind={kind}>
			<MiddleLane
				label={detail.name}
				context={<ConsoleIdentity {...props} header={header} />}
				search={
					<LaneSearchField
						value={search.value}
						placeholder={header.search.placeholder}
						label={header.search.label}
						icon={cloneGlyph(SearchGlyph)}
						onInput={search.onInput}
					/>
				}
				rail={<ConsoleRail name={detail.name} views={views} signals={signals} />}
				footnote={(acting.busy || acting.error) && (
					<p class="wsp-lane__footnote" data-tone={acting.error ? "error" : undefined}>
						{acting.error ?? acting.copy.busyLabel}
					</p>
				)}
				primary={footer.invite
					? { ...footer.invite, icon: cloneGlyph(InviteGlyph), onClick: () => openInvite() }
					: undefined}
				secondary={{
					label: acting.name,
					icon: cloneGlyph(acting.copy.action === "exit" ? ExitGlyph : SwitchGlyph),
					disabled: acting.busy,
					onClick: acting.press,
				}}
				settings={footer.settings
					? {
						label: settingsWants
							? `${footer.settings.label}, needs attention`
							: footer.settings.label,
						icon: (
							<span class="wsp-lane__gear">
								{cloneGlyph(SettingsGlyph)}
								{settingsWants && <span class="wsp-pulse" />}
							</span>
						),
						href: footer.settings.href,
						current: footer.settings.active,
					}
					: undefined}
				collapse={laneCollapse()}
			>
				<nav class="wsp-lane__nav" aria-label={`${detail.name} views`}>
					{hits ? <LaneSearchResults groups={hits} query={search.term} /> : (
						<ConsoleSections
							kind={kind}
							detail={detail}
							views={views}
							signals={signals}
							state={sections}
						/>
					)}
				</nav>
			</MiddleLane>
			<p class="ui-visually-hidden" role="alert">{acting.error}</p>
			{views.channels && (
				<ChannelCreateDialog
					workspace={detail}
					visible={sections.creating}
					base={views.channels.base}
				/>
			)}
			{footer.invite && !screenHostsInvite(kind, props.activeModule) && (
				<InviteModal workspace={detail} onUpdated={publishDetail} />
			)}
		</div>
	);
}

// #region Create defaults
/** What a create modal opened anywhere in this console starts from: its team, or its business. */
function usePageCreateDefaults(
	kind: WorkspaceKind,
	detail: WorkspaceDetail,
	views: ConsoleViewsZone,
): void {
	const { id, handle, name, viewerCapabilities, status } = detail;
	const { currency } = detail.finance.available;
	const lists = views.catalogue?.canCreate === true;
	const commissions = mayCreateProject(kind, viewerCapabilities, status);
	useEffect(() =>
		publishCreateDefaults({
			team: lists ? { handle, name } : undefined,
			billedTo: commissions ? { id, name, currency } : undefined,
		}), [id, handle, name, currency, lists, commissions]);
}
// #endregion

// #region Search
/** The typeahead: the field shows every keystroke, the hits follow once typing pauses. */
function useConsoleSearch(): { value: string; term: string; onInput: (value: string) => void } {
	const query = useSignal("");
	const term = useSignal("");
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const stop = () => {
		if (timer.current !== null) clearTimeout(timer.current);
	};
	useEffect(() => stop, []);
	return {
		value: query.value,
		term: term.value,
		onInput: (value) => {
			query.value = value;
			stop();
			if (!value.trim()) {
				term.value = "";
				return;
			}
			timer.current = setTimeout(() => {
				term.value = value;
			}, SEARCH_DEBOUNCE_MS);
		},
	};
}
// #endregion

// #region Identity
/**
 * Whose console this is: Back and the entity's kebab, then its mark, name, verification crest,
 * `@handle` and lifecycle `Tag`, and under them what a team or business still has to do. Closed, the
 * lane keeps Back and the mark, whose ring is the verification state and whose tooltip says it.
 *
 * The mark is the identity's one link in the tab order: it leads where `consoleIdentityLink` says, else
 * to the Overview. The name repeats it for the pointer.
 */
function ConsoleIdentity(
	{ kind, detail, activeModule, header }: ConsoleLaneProps & { header: ConsoleHeaderZone },
): JSX.Element {
	const identRef = useRef<HTMLDivElement>(null);
	const { identity } = header;
	const verify = verificationWords(kind, detail.verification);
	const self = detail.members.find((m) => m.id === detail.viewerMemberId);
	const menu = entityMenuPlan({
		kind,
		module: activeModule ?? "overview",
		name: detail.name,
		handle: detail.handle,
		status: detail.status,
		owner: self?.rolePreset === "owner",
		capabilities: detail.viewerCapabilities,
		viewerCanArchive: detail.viewerCan?.archive ?? null,
		archiveBlocked: detail.archiveBlockers.length > 0 || archiveRefusal.value?.id === detail.id,
	});

	return (
		<div class="wsp-lane__identblock" ref={identRef}>
			<div class="wsp-lane__toprow">
				<LaneBackLink href={header.back.href} label={header.back.label} />
				<span class="wsp-lane__menu">
					<EntityMenu
						workspace={detail}
						plan={menu}
						label={header.menuLabel}
						surface={identRef}
						class="ui-hit"
					/>
				</span>
			</div>
			<div class="wsp-lane__ident" data-acting={detail.isActing ? "true" : undefined}>
				<Tooltip content={`${detail.name} · ${verify}`} placement="right" describes={false}>
					<a
						class="wsp-lane__mark"
						href={identity?.href ?? workspaceHref(kind, detail.handle)}
						data-verify={detail.verification}
						aria-current={identity?.current ? "page" : undefined}
						aria-label={`${detail.name}, ${verify}. ${identity?.hint ?? "Open its overview"}`}
					>
						<EntityMark
							name={detail.name}
							handle={detail.handle}
							kind={kind}
							image={detail.avatar}
							size="md"
						/>
					</a>
				</Tooltip>
				<div class="wsp-lane__identbody">
					<p class="wsp-lane__name">
						{identity
							? (
								<a
									class="wsp-lane__name-text wsp-lane__name-link"
									href={identity.href}
									tabIndex={-1}
								>
									{detail.name}
								</a>
							)
							: <span class="wsp-lane__name-text">{detail.name}</span>}
						<VerificationStampBadge
							stamp={stampForVerifiedOwner(detail.verification === "verified", kind)}
							size="sm"
							placement="bottom"
						/>
					</p>
					<div class="wsp-lane__identmeta">
						<MetaLine as="span" size="xs" class="wsp-trunc" items={[`@${detail.handle}`]} />
						<Tag
							value={header.status.label}
							severity={header.status.severity}
							variant="subtle"
							rounded
						/>
					</div>
				</div>
			</div>
			{detail.verification !== "verified" && (
				<p class="wsp-lane__verification">
					<span class="wsp-statedot" data-verify={detail.verification} aria-hidden="true" />
					<span class="wsp-lane__verification-text">{verify}</span>
				</p>
			)}
			{header.publish && (
				<PublishWorkspaceButton
					kind={kind}
					id={detail.id}
					label={header.publish.label}
					fluid
					class="wsp-lane__publish"
				/>
			)}
		</div>
	);
}
// #endregion

// #region Body
/** The sections' state, held above them so a search that replaces them does not fold or re-read any. */
interface ConsoleSectionsState {
	open: Signal<Record<SectionId, boolean>>;
	toggle: (id: SectionId) => void;
	listings: LaneListingsHandle;
	/** Whether the New channel dialog is open. */
	creating: Signal<boolean>;
}

function useConsoleSections(
	{ catalogue }: ConsoleViewsZone,
	seed: LaneListingsRead | null,
): ConsoleSectionsState {
	const listings = useLaneListings(catalogue?.team ?? null, seed);
	const team = catalogue?.team ?? null;
	useEffect(() =>
		onCreated((record) => {
			if (record.entity !== "listing" || team === null || record.team?.handle !== team) return;
			if (listings.state.peek().phase !== "idle") listings.reload();
		}), [team]);
	const creating = useSignal(false);
	const open = useSignal<Record<SectionId, boolean>>({
		operations: true,
		catalogue: catalogue?.row.active ?? false,
		channels: true,
	});
	return {
		open,
		listings,
		creating,
		toggle: (id) => {
			const next = !open.value[id];
			open.value = { ...open.value, [id]: next };
			if (id === "catalogue" && next) listings.ensure();
		},
	};
}

/** Core operations, a team's Catalogue (its title the console's link), then Channels. */
function ConsoleSections(
	{ kind, detail, views, signals, state }: {
		kind: WorkspaceKind;
		detail: WorkspaceDetail;
		views: ConsoleViewsZone;
		signals: ModuleSignals;
		state: ConsoleSectionsState;
	},
): JSX.Element {
	const { catalogue, channels } = views;
	const { open, toggle, listings, creating } = state;
	const section = (
		id: SectionId,
		label: string,
		body: ComponentChildren,
		action?: JSX.Element,
		link?: { href: string; current: boolean; toggleLabel: string },
	) => (
		<LaneSection
			key={id}
			id={`wsp-${id}-${kind}`}
			icon={cloneGlyph(SECTION_GLYPH[id])}
			label={label}
			open={open.value[id]}
			onToggle={() => toggle(id)}
			action={action}
			href={link?.href}
			current={link?.current}
			toggleLabel={link?.toggleLabel}
		>
			{body}
		</LaneSection>
	);

	return (
		<LaneSections>
			{views.sections.map((s) =>
				section(s.id, s.label, <HubList rows={s.rows} signals={signals} />)
			)}
			{catalogue && section(
				"catalogue",
				catalogue.row.label,
				<CatalogueList
					state={listings.state.value}
					zone={catalogue}
					onRetry={listings.reload}
				/>,
				catalogue.canCreate ? <CatalogueAddButton zone={catalogue} /> : undefined,
				{
					href: catalogue.row.href,
					current: catalogue.current,
					toggleLabel: `${catalogue.row.label} listings`,
				},
			)}
			{channels && section(
				"channels",
				channels.label,
				<ChannelList channels={detail.channels} zone={channels} />,
				channels.canCreate
					? (
						<ChannelAddButton
							label={channels.createLabel}
							onClick={() => (creating.value = true)}
						/>
					)
					: undefined,
			)}
		</LaneSections>
	);
}

/** The closed lane's views: a hub, the Catalogue and Channels each as one icon, named by a tooltip. */
function ConsoleRail(
	{ name, views, signals }: { name: string; views: ConsoleViewsZone; signals: ModuleSignals },
): JSX.Element {
	const { catalogue, channels } = views;
	const hub = (row: LaneHubRow) => {
		const signal = hubSignal(row.modules, signals);
		return (
			<LaneRow
				key={row.key}
				label={row.label}
				subtitle={row.blurb}
				leading={cloneGlyph(row.glyph)}
				count={signal?.count}
				dot={signal?.dot}
				hint={signalLabel(signal) ?? undefined}
				href={row.href}
				current={row.active}
			/>
		);
	};
	return (
		<nav class="wsp-lane__railnav" aria-label={`${name} views`}>
			{views.sections.flatMap((s) => s.rows).map(hub)}
			{(catalogue || channels) && <span class="wsp-lane__railsep" role="separator" />}
			{catalogue && hub(catalogue.row)}
			{channels && (
				<LaneRow
					label={channels.label}
					subtitle="Chat for everyone here"
					leading={cloneGlyph(ChannelGlyph)}
					href={channels.base}
					current={channels.active !== null}
				/>
			)}
		</nav>
	);
}
// #endregion
