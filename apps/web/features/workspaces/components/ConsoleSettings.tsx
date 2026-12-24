import type { JSX } from "preact";
import { type WorkspaceDetail, workspaceHref } from "@projective/types/workspace";
import { MetaLine } from "@projective/ui/display";
import { Icon } from "@projective/ui/icons";
import HomeHint from "@features/home/islands/HomeHint.island.tsx";
import {
	type ConsoleSettingsSection,
	SETTINGS_HUB,
	settingsAttention,
	type SettingsAttentionItem,
	settingsSectionHref,
	settingsSectionsFor,
} from "../core/console-settings.ts";
import { MEMBERS_QUEUE, MEMBERS_REQUESTS } from "../core/sub-views.ts";
import { hubOf } from "../core/module-registry.tsx";
import ConsoleSettingsNav from "../islands/ConsoleSettingsNav.island.tsx";
import ConsoleCommit from "../islands/ConsoleCommit.island.tsx";
import TeamSettingsScreen from "../islands/TeamSettingsScreen.island.tsx";
import BusinessVerificationScreen from "../islands/BusinessVerificationScreen.island.tsx";

/**
 * ConsoleSettings — a team's or business's Settings (Decision #713, reworked by #715), built like
 * `/settings`: an in-canvas rail (`LaneSearch` over a `TreeNav` of the sections, sticky, `15rem`)
 * beside one section at a time, under the page's own head — its title and the module's commit
 * (Publish, while the entity is a draft), since Settings has no header band (#715). The bare address
 * opens the first section the viewer may open, with Needs your attention above it only while something
 * does; there is no hub of section cards. Each `?view=` is a section: General & identity and Lifecycle
 * (the settings island's own fields and writes, both kinds), Members & access (a hairline list of where
 * each of those is managed), Verification & payouts (a business's KYB screen; a team's owner check),
 * and Billing & plan. What a section controls is its heading's `?` hint, not a paragraph. Below
 * `--bp-md` the rail stacks above the section.
 *
 * The commit is the settings island's on every section, so it is mounted with no fields where a
 * section draws none of its own.
 */

export interface ConsoleSettingsProps {
	workspace: WorkspaceDetail;
	/** The resolved section; `null` is the hub. */
	section: ConsoleSettingsSection | null;
}

const TONE_ICON = { danger: "error", warning: "warning", info: "info" } as const;

/** A row in a list of where things are managed. */
interface ManageLink {
	key: string;
	icon: Parameters<typeof Icon>[0]["name"];
	label: string;
	description: string;
	href: string;
}

// #region Parts
function Attention({ items }: { items: readonly SettingsAttentionItem[] }): JSX.Element {
	return (
		<section class="stg-attention" aria-labelledby="wsp-settings-attention">
			<h2 id="wsp-settings-attention" class="wsp-settings__heading">Needs your attention</h2>
			<ul class="stg-attention__list">
				{items.map((item) => (
					<li key={item.key} class="stg-attention__item" data-tone={item.tone}>
						<span class="stg-attention__mark" aria-hidden="true">
							<Icon name={TONE_ICON[item.tone]} size="sm" />
						</span>
						<div class="stg-attention__text">
							<span class="stg-attention__title">{item.title}</span>
							<span class="stg-attention__detail">{item.detail}</span>
						</div>
						<a class="stg-attention__action ui-hit-line" href={item.href}>
							{item.action}
							<span class="ui-visually-hidden">: {item.title}</span>
						</a>
					</li>
				))}
			</ul>
		</section>
	);
}

/** Where each part of a section is managed: hairline rows, never cards (Decision #715). */
function ManageList(
	{ label, links }: { label: string; links: readonly ManageLink[] },
): JSX.Element {
	return (
		<ul class="wsp-settings__links" aria-label={label}>
			{links.map((link) => (
				<li key={link.key} class="wsp-settings__link">
					<span class="wsp-settings__link-icon" aria-hidden="true">
						<Icon name={link.icon} size="sm" />
					</span>
					<div class="wsp-settings__link-text">
						<a class="wsp-settings__link-title" href={link.href}>{link.label}</a>
						<span class="wsp-settings__link-desc">{link.description}</span>
					</div>
					<Icon name="chevron-right" size="sm" aria-hidden="true" />
				</li>
			))}
		</ul>
	);
}

/**
 * A section's heading, with what it controls as its `?` hint (Decision #715). The same words stay in
 * the DOM as the heading's description, since the portalled panel is unmounted while closed.
 */
function LeafHead({ id, title, lead }: { id: string; title: string; lead: string }): JSX.Element {
	return (
		<header class="wsp-settings__leafhead">
			<h2 class="wsp-settings__heading" aria-describedby={`${id}-hint`}>{title}</h2>
			<HomeHint label={`About ${title}`} text={lead} />
			<span id={`${id}-hint`} class="ui-visually-hidden">{lead}</span>
		</header>
	);
}
// #endregion

// #region Sections
/** Members & access: where each part of who-can-do-what is managed (owner ruling R3). */
function Access({ ws }: { ws: WorkspaceDetail }): JSX.Element {
	const caps = ws.viewerCapabilities;
	const members = workspaceHref(ws.kind, ws.handle, "members");
	const links: ManageLink[] = [
		{
			key: "roles",
			icon: "members",
			label: "Roles",
			description: "What each role may do, and who holds it.",
			href: workspaceHref(ws.kind, ws.handle, "roles"),
		},
	];
	if (caps.includes("invite_members")) {
		links.push(
			{
				key: "invitations",
				icon: "link",
				label: "Invitations and the invitation link",
				description: "Invitations out, and the link anyone can ask to join with.",
				href: `${members}?view=${MEMBERS_QUEUE}`,
			},
			{
				key: "requests",
				icon: "inbox",
				label: "Requests to join",
				description: ws.joinRequests.length === 1
					? "1 request waiting for an answer."
					: `${ws.joinRequests.length} requests waiting for an answer.`,
				href: `${members}?view=${MEMBERS_REQUESTS}`,
			},
		);
	}
	return (
		<div class="wsp-settings__leaf">
			<LeafHead
				id="wsp-settings-access"
				title="Members & access"
				lead="Who belongs, and what each of them may do, is managed where the people are: roles, invitations and requests to join."
			/>
			<ManageList label="Where members and access are managed" links={links} />
		</div>
	);
}

function Verification({ ws }: { ws: WorkspaceDetail }): JSX.Element {
	if (ws.kind === "business") {
		return (
			<div class="wsp-settings__leaf">
				<LeafHead
					id="wsp-settings-verification"
					title="Verification & payouts"
					lead="Verifying the business unlocks its pooled wallet, invoicing and withdrawals."
				/>
				<BusinessVerificationScreen
					businessId={ws.id}
					name={ws.name}
					kyb={ws.kyb ?? {
						status: ws.verification,
						verifiedAt: null,
						connectOnboardingUrl: null,
						requirementsDue: [],
						processorConnected: false,
					}}
					canStart={ws.viewerCan?.startKyb === true}
				/>
			</div>
		);
	}
	// A team's payouts wait on its owner's own identity check (Decision #196): theirs to finish.
	const owner = ws.members.find((m) => m.isSelf)?.rolePreset === "owner";
	const done = ws.verification === "verified";
	return (
		<div class="wsp-settings__leaf">
			<LeafHead
				id="wsp-settings-verification"
				title="Verification & payouts"
				lead="A team withdraws what it earns once its owner's identity is checked."
			/>
			<MetaLine
				class="wsp-settings__lead"
				items={[
					done
						? "The owner is verified"
						: ws.verification === "pending"
						? "The owner's check is in review"
						: "The owner's check isn't finished",
					ws.verificationPrompt,
				]}
			/>
			{!done && owner
				? (
					<p class="wsp-settings__lead">
						<a class="ui-hit-line" href="/settings/verification">Finish your identity check</a>
					</p>
				)
				: null}
			{ws.payout
				? (
					<p class="wsp-settings__lead">
						<a class="ui-hit-line" href={workspaceHref("team", ws.handle, "payouts")}>
							The payout split
						</a>
					</p>
				)
				: null}
		</div>
	);
}

function Billing({ ws }: { ws: WorkspaceDetail }): JSX.Element {
	if (ws.kind === "business") {
		return (
			<div class="wsp-settings__leaf">
				<LeafHead
					id="wsp-settings-billing"
					title="Billing & plan"
					lead="The plan, its invoices and the card it is paid with."
				/>
				<p class="wsp-settings__lead">
					<a class="ui-hit-line" href={workspaceHref("business", ws.handle, "billing")}>
						Open billing
					</a>
				</p>
			</div>
		);
	}
	const seats = ws.seats;
	const owner = ws.members.find((m) => m.isSelf)?.rolePreset === "owner";
	return (
		<div class="wsp-settings__leaf">
			<LeafHead
				id="wsp-settings-billing"
				title="Billing & plan"
				lead="A team's seats come with its owner's plan: active members and open invitations hold one."
			/>
			<MetaLine
				class="wsp-settings__lead"
				items={[
					seats
						? {
							text: seats.limit === null
								? `${seats.used} seats in use, no limit`
								: `${seats.used} of ${seats.limit} seats in use`,
							tabular: true,
						}
						: "Seats couldn't be read just now",
				]}
			/>
			{owner
				? (
					<p class="wsp-settings__lead">
						<a class="ui-hit-line" href="/settings/billing#plan">Your plan</a>
					</p>
				)
				: null}
		</div>
	);
}
// #endregion

/** A team's or business's Settings: its head, the rail and one section. */
export function ConsoleSettings({ workspace: ws, section }: ConsoleSettingsProps): JSX.Element {
	const sections = settingsSectionsFor(ws.kind, ws.viewerCapabilities);
	// The bare address opens the first section the viewer may open: there is no hub of cards (#715).
	const active = section && section !== SETTINGS_HUB ? section : sections[0]?.key ?? SETTINGS_HUB;
	const attention = section === null ? settingsAttention(ws) : [];
	const rows = sections.map((s) => ({
		key: s.key,
		label: s.label,
		description: s.description,
		// The first section's address is the bare one: one section, one URL.
		href: settingsSectionHref(ws.kind, ws.handle, s.key === sections[0]?.key ? null : s.key),
	}));
	const title = hubOf("settings")?.label(ws.kind) ?? "Settings";
	return (
		<div class="wsp" data-kind={ws.kind}>
			<header class="wsp-settings__pagehead">
				<h1 class="wsp-settings__pagetitle">{title}</h1>
				<div class="wsp-settings__commit">
					<ConsoleCommit />
				</div>
			</header>
			<div class="wsp-settings">
				<div class="wsp-settings__rail">
					<ConsoleSettingsNav rows={rows} active={active} />
				</div>
				<div class="wsp-settings__main">
					{attention.length > 0 ? <Attention items={attention} /> : null}
					{active === "general" || active === "lifecycle"
						? <TeamSettingsScreen workspace={ws} section={active} />
						: (
							<>
								{/* The page head's Publish is the settings island's on every section. */}
								<TeamSettingsScreen workspace={ws} section={null} />
								{active === "access"
									? <Access ws={ws} />
									: active === "verification"
									? <Verification ws={ws} />
									: active === "billing"
									? <Billing ws={ws} />
									: null}
							</>
						)}
				</div>
			</div>
		</div>
	);
}
