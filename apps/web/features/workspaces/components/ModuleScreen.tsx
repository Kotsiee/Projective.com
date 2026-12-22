import type { JSX } from "preact";
import { Partial } from "@projective/render/runtime";
import {
	type BusinessBench,
	kindCopy,
	walletHrefFor,
	type WorkspaceDetail,
	workspaceHref,
} from "@projective/types/workspace";
import { mayViewModule, moduleFor, type ModuleKey } from "../core/module-registry.tsx";
import { ModulePlaceholder } from "./ModulePlaceholder.tsx";
import TalentScreen from "../islands/TalentScreen.island.tsx";
import EntityProjectsScreen from "../islands/EntityProjectsScreen.island.tsx";
import MembersScreen from "../islands/MembersScreen.island.tsx";
import WorkspaceRolesMasterDetail from "../islands/WorkspaceRoles.island.tsx";
import PayoutPolicyScreen from "../islands/PayoutPolicyScreen.island.tsx";
import SpendPolicyScreen from "../islands/SpendPolicyScreen.island.tsx";
import BillingScreen from "../islands/BillingScreen.island.tsx";
import FinanceScreen from "../islands/FinanceScreen.island.tsx";
import EntityFilesScreen, { type EntityDriveBoot } from "../islands/EntityFilesScreen.island.tsx";
import EntityCalendarScreen from "../islands/EntityCalendarScreen.island.tsx";
import type { BusinessBillingView } from "@projective/types/finance";
import type { WalletHomeData, WalletRead } from "@features/wallet/core/wallet-ssr.ts";
import type { EntityCalendarRead, EntityProjectsServerRead } from "../core/workspace-ssr.ts";
import { entityCalendarScope } from "../core/calendar-module-model.ts";
import type { HomeViewModel } from "@projective/types/home";
import { ConsoleHomeTab } from "./overview/ConsoleHomeTab.tsx";
import type { ConsoleProfileRead } from "../core/workspace-route.tsx";
import {
	CONSOLE_HOME_PARTIAL,
	CONSOLE_PROJECTS_PARTIAL,
} from "@web/features/shell/core/created-partials.ts";
import { ConsoleProfileHost } from "@features/profile/components/ConsoleProfileHost.tsx";
import DiscoveryScoreStrip from "@features/discovery/islands/DiscoveryScoreStrip.island.tsx";
import ReadinessScoreStrip from "../islands/ReadinessScoreStrip.island.tsx";
import { readinessStrip } from "../core/readiness-model.ts";
import { ConsoleSettings } from "./ConsoleSettings.tsx";
import { resolveSettingsSection } from "../core/console-settings.ts";

/**
 * ModuleScreen — the single dispatcher from a module key to its body.
 *
 * Every `/teams/[id]/[module]` and `/businesses/[id]/[module]` route funnels through here, so the two
 * kinds share one body table rather than two parallel switch statements that drift. A module with a
 * real screen gets it — Calendar embeds the calendar engine over the entity's own read (Decision
 * #308); a team's Catalogue never reaches here, its static `/teams/[teamHandle]/catalogue` routes
 * being the catalogue console itself (Decision #312); Projects is one screen over the entity's own
 * read for both kinds (Decision #724); Finance draws the entity's wallet through the wallet's own reads, components and
 * dialogs (Decision #722), never a second wallet. Every module has a body — the switch is
 * exhaustive, so none can ship as a "next" panel (PRD-A3) — and a read that failed says so.
 *
 * The dispatcher is deliberately dumb about permissions: `resolveWorkspaceConsole` has already
 * corrected the module key to one the viewer may open, so by the time we are here the question is
 * settled. Re-checking would either be redundant or, worse, disagree.
 */

export interface ModuleScreenProps {
	workspace: WorkspaceDetail;
	module: ModuleKey;
	/** The resolved `?view=` sub-view, when the module has tabs. */
	view?: string | null;
	/** The Billing module's projection, read server-side for a business's `billing` module. */
	billing?: BusinessBillingView | null;
	/** The Talent module's bench, read server-side for a business's `talent` module. */
	bench?: BusinessBench | null;
	/** Why the bench could not be read, when it could not. */
	benchError?: string | null;
	/** The Calendar module's union of the entity's projects' calendars, read server-side (Decision #308). */
	calendar?: EntityCalendarRead | null;
	/** The Files module's first drive location, read server-side (Decision #315). */
	drive?: EntityDriveBoot | null;
	/**
	 * The Projects module's read (Decision #724), with the request's query string — the toolbar's and
	 * the peek's first state. Absent or `null` off the Projects module.
	 */
	projects?: (EntityProjectsServerRead & { search?: string }) | null;
	/**
	 * The entity's command-center view model, read for the Overview, Analytics and Activity tabs —
	 * `/home`'s own views over the entity (`consoleHome`, Decision #713).
	 */
	home?: HomeViewModel | null;
	/**
	 * The Profile's read (Decision #715) — `/@handle`'s owner page over this entity, for a viewer who may
	 * edit it. Absent or `null`, the module hands off to the public page.
	 */
	profile?: ConsoleProfileRead | null;
	/**
	 * The Finance module's read (Decision #722): the entity's wallet as `/wallet?w=<kind>:<id>` reads it.
	 * Absent or `null` off the Finance module.
	 */
	finance?: WalletRead<WalletHomeData> | null;
}

/**
 * The console Profile: `/@handle`'s owner page with the score's split pill in its owner bar — a team's
 * canonical Discovery Score, a business's Readiness Score — from the same server data the Overview
 * reads (Decision #715).
 */
function ConsoleProfile(
	{ ws, read }: { ws: WorkspaceDetail; read: ConsoleProfileRead },
): JSX.Element {
	const score = read.page.score;
	const pill = ws.kind === "team"
		? score && (score.score || score.note)
			? (
				<DiscoveryScoreStrip
					score={score.score}
					note={score.note}
					subjectType="team"
					handle={ws.handle}
					teamId={ws.id}
					compact
					context="profile"
				/>
			)
			: null
		: ws.readiness
		? <ReadinessScoreStrip model={readinessStrip(ws.readiness, ws)} compact />
		: null;
	return (
		<ConsoleProfileHost
			data={read.data}
			page={read.page}
			pill={pill}
			backHref={workspaceHref(ws.kind, ws.handle)}
			settingsHref={mayViewModule("settings", ws.kind, ws.viewerCapabilities)
				? workspaceHref(ws.kind, ws.handle, "settings")
				: null}
			publicHref={`/@${ws.handle}`}
			hostPath={workspaceHref(ws.kind, ws.handle, "profile")}
		/>
	);
}

/** Render the body for one module. */
export function ModuleScreen(props: ModuleScreenProps): JSX.Element {
	const { workspace: ws, module } = props;
	const copy = kindCopy(ws.kind);
	const mod = moduleFor(module);
	/** The entity's public profile — name, story, logo and showcase are edited there, in place (Decision #439). */
	const editHref = `/@${ws.handle}`;

	switch (module) {
		case "overview":
		case "analytics":
		case "activity":
			// `/home`'s command center over the entity (Decision #713): one implementation, two hosts.
			return props.home
				? (
					<Partial name={CONSOLE_HOME_PARTIAL}>
						<ConsoleHomeTab workspace={ws} home={props.home} />
					</Partial>
				)
				: (
					<ModulePlaceholder
						kind={ws.kind}
						module={mod!}
						note={`${ws.name}'s ${
							mod?.label.toLowerCase() ?? "overview"
						} couldn't be read just now. Try again in a moment.`}
					/>
				);

		case "members":
		case "invitations":
			return <MembersScreen workspace={ws} view={props.view ?? null} module={module} />;

		case "roles":
			return <WorkspaceRolesMasterDetail workspace={ws} />;

		case "payouts":
			return ws.payout
				? <PayoutPolicyScreen workspace={ws} policy={ws.payout} />
				: (
					<ModulePlaceholder
						kind={ws.kind}
						module={mod!}
						note="This entity has no payout policy."
					/>
				);

		case "spend":
			return ws.spend ? <SpendPolicyScreen workspace={ws} policy={ws.spend} /> : (
				<ModulePlaceholder
					kind={ws.kind}
					module={mod!}
					note="This entity has no spend policy."
				/>
			);

		case "billing":
			return props.billing
				? <BillingScreen workspace={ws} billing={props.billing} />
				: (
					<ModulePlaceholder
						kind={ws.kind}
						module={mod!}
						note={`Billing for ${ws.name} couldn't be read just now. Try again in a moment.`}
					/>
				);

		case "talent":
			// The bench (Decision #230 (i)) is a business's; a team never reaches this module.
			return ws.kind === "business"
				? (
					<TalentScreen
						businessName={ws.name}
						businessHandle={ws.handle}
						canHire={ws.viewerCan?.hire ?? false}
						viewerHandle={ws.members.find((m) => m.isSelf)?.handle ?? null}
						initial={props.bench ?? null}
						initialError={props.bench
							? null
							: (props.benchError ?? "The bench couldn't be read just now. Try again in a moment.")}
					/>
				)
				: (
					<ModulePlaceholder
						kind={ws.kind}
						module={mod!}
						note="The bench is a business's: a team keeps no Talent list."
					/>
				);

		case "files":
			// The entity's shared drive (Decisions #306, #315): the `/files` hub, owned by this entity.
			return (
				<EntityFilesScreen
					kind={ws.kind}
					entityId={ws.id}
					handle={ws.handle}
					name={ws.name}
					status={ws.status}
					drive={props.drive ?? {
						page: null,
						error: `${ws.name}'s files couldn't be loaded just now.`,
						path: [],
						tree: [],
					}}
				/>
			);

		case "finance":
			// The entity's wallet on the console canvas, at `/wallet` parity and without its hero (Decision
			// #722). Only an unreadable route read hands off to the wallet itself.
			if (props.finance) {
				return (
					<FinanceScreen
						kind={ws.kind}
						id={ws.id}
						handle={ws.handle}
						name={ws.name}
						finance={props.finance}
					/>
				);
			}
			return (
				<ModulePlaceholder
					kind={ws.kind}
					module={mod!}
					href={walletHrefFor(ws.kind, ws.id)}
					linkLabel={`Open the ${copy.moneyNoun}`}
					note={`Balances, movements and statements for ${ws.name} live in the wallet, scoped to this ${copy.noun}.`}
				/>
			);

		case "projects":
			// What a team delivers and a business has commissioned, on one screen (Decision #724): the
			// portfolio table ⇄ cards, a team's proposals, the peek in the middle-nav panel.
			return (
				<Partial name={CONSOLE_PROJECTS_PARTIAL}>
					<EntityProjectsScreen
						workspace={ws}
						view={props.view ?? null}
						projects={props.projects ?? {
							read: null,
							error: `${ws.name}'s projects couldn't be read just now. Try again in a moment.`,
						}}
						search={props.projects?.search ?? ""}
					/>
				</Partial>
			);
		case "calendar":
			// The union of the entity's projects' calendars, read as the viewer (Decision #308).
			return (
				<EntityCalendarScreen
					kind={ws.kind}
					name={ws.name}
					initial={props.calendar?.page ?? null}
					initialError={props.calendar?.error ?? null}
					projectCount={props.calendar?.projectCount ?? 0}
					scope={entityCalendarScope(ws, `${copy.base}/${ws.handle}/calendar`)}
				/>
			);
		case "profile":
			// `/@handle`'s owner page, hosted under its own lane row (Decision #715).
			if (props.profile) return <ConsoleProfile ws={ws} read={props.profile} />;
			return (
				<ModulePlaceholder
					kind={ws.kind}
					module={mod!}
					href={editHref}
					linkLabel="Open the public profile"
					note={`${ws.name}'s profile couldn't be opened for editing here just now. It can still be edited on the public page.`}
				/>
			);
		case "settings":
			// One Settings for both kinds, sectioned like `/settings` (Decision #713; closes #244 (d)).
			return (
				<ConsoleSettings
					workspace={ws}
					section={resolveSettingsSection(ws.kind, ws.viewerCapabilities, props.view ?? null)}
				/>
			);
		// --- Modules with routes of their own -------------------------------------------------------
		case "catalogue":
		case "channels":
			// Their static routes win over `[module]` (a team's catalogue console, Decision #312; the
			// channel routes, Decision #308), so this segment never draws them. Reached anyway, it hands
			// off to the module's own address rather than drawing a second, empty one.
			return (
				<ModulePlaceholder
					kind={ws.kind}
					module={mod!}
					href={workspaceHref(ws.kind, ws.handle, module)}
					linkLabel={`Open ${mod?.label.toLowerCase() ?? module}`}
					note={`${mod?.label ?? "This module"} lives at its own address.`}
				/>
			);

		default: {
			// Every module has a body (PRD-A3): a key added to the registry without one fails to compile
			// here, so no module can ship as an empty "next" panel again.
			const unhandled: never = module;
			throw new Error(`ModuleScreen: no body for module "${String(unhandled)}"`);
		}
	}
}
