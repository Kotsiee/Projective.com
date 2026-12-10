import type { JSX } from "preact";
import {
	type BusinessBench,
	kindCopy,
	walletHrefFor,
	type WorkspaceDetail,
	workspaceHref,
} from "@projective/types/workspace";
import { mayViewModule, moduleFor, type ModuleKey } from "../core/module-registry.tsx";
import { ModulePlaceholder } from "./ModulePlaceholder.tsx";
import { BusinessFinanceHead } from "./BusinessFinanceHead.tsx";
import TalentScreen from "../islands/TalentScreen.island.tsx";
import TeamProjectsScreen from "../islands/TeamProjectsScreen.island.tsx";
import MembersScreen from "../islands/MembersScreen.island.tsx";
import WorkspaceRolesMasterDetail from "../islands/WorkspaceRoles.island.tsx";
import PayoutPolicyScreen from "../islands/PayoutPolicyScreen.island.tsx";
import SpendPolicyScreen from "../islands/SpendPolicyScreen.island.tsx";
import BillingScreen from "../islands/BillingScreen.island.tsx";
import EntityFilesScreen, { type EntityDriveBoot } from "../islands/EntityFilesScreen.island.tsx";
import EntityCalendarScreen from "../islands/EntityCalendarScreen.island.tsx";
import type { BusinessBillingView } from "@projective/types/finance";
import type { EntityCalendarRead } from "../core/workspace-ssr.ts";
import type { HomeViewModel } from "@projective/types/home";
import { ConsoleHomeTab } from "./overview/ConsoleHomeTab.tsx";
import type { ConsoleProfileRead } from "../core/workspace-route.tsx";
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
 * being the catalogue console itself (Decision #312); a module that DELEGATES to an existing surface
 * (a business's `/projects`, `/wallet`) gets a placeholder that hands off rather than a second
 * implementation of that surface; a module that is genuinely next says so plainly.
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
	 * The entity's command-center view model, read for the Overview, Analytics and Activity tabs —
	 * `/home`'s own views over the entity (`consoleHome`, Decision #713).
	 */
	home?: HomeViewModel | null;
	/**
	 * The Profile's read (Decision #715) — `/@handle`'s owner page over this entity, for a viewer who may
	 * edit it. Absent or `null`, the module hands off to the public page.
	 */
	profile?: ConsoleProfileRead | null;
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
			return props.home ? <ConsoleHomeTab workspace={ws} home={props.home} /> : (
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
				: <ModulePlaceholder kind={ws.kind} module={mod!} />;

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

		// --- Modules that DELEGATE to a surface that already exists -----------------------------------
		case "finance":
			// A business's Finance is a real head on its pooled wallet (BU6); a team's still hands off.
			if (ws.kind === "business") return <BusinessFinanceHead workspace={ws} module={mod!} />;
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
			// A team's engagements, Wᵢ and proposal allowance are its own screen (Teams C5); a business's
			// commissions still live in the projects surface.
			if (ws.kind === "team") {
				return <TeamProjectsScreen workspace={ws} view={props.view ?? null} />;
			}
			return (
				<ModulePlaceholder
					kind={ws.kind}
					module={mod!}
					href="/projects"
					linkLabel="Open projects"
					note={`Engagements ${ws.name} has commissioned, in the projects surface.`}
				/>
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
		// --- Modules that are next -------------------------------------------------------------------
		default:
			return (
				<ModulePlaceholder
					kind={ws.kind}
					module={mod ?? {
						key: module,
						label: "Section",
						group: "Admin",
						glyph: <span />,
						kinds: ["team", "business"],
						permission: () => null,
						blurb: "",
					}}
				/>
			);
	}
}
