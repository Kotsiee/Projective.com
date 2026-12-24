import type { ComponentChildren } from "preact";
import type { UserContext } from "@projective/types/auth";
import { channelLabel, workspaceHref } from "@projective/types/workspace";
import type { ReadActor } from "@server/services/read-actor.ts";
import { checkoutPhoneHeader } from "@web/features/checkout/core/checkout-phone-header.ts";
import { resolveOwnerParam } from "@web/features/checkout/core/checkout-ssr.ts";
import {
	activeConversationTabOf,
	conversationHref,
	MESSAGES_ROOT,
} from "@web/features/messaging/core/conversation-model.ts";
import { resolveConversation } from "@web/features/messaging/core/conversations-ssr.ts";
import { resolveProjectDetail } from "@web/features/projects/core/detail-ssr.ts";
import { resolveNavActivity } from "@web/features/projects/core/nav-activity-ssr.ts";
import {
	missingProjectPhoneHeader,
	projectPhoneHeader,
} from "@web/features/projects/core/project-phone-header.ts";
import { resolveSessionKind } from "@web/features/projects/core/session-model.ts";
import ProjectSwitcher from "@web/features/projects/islands/ProjectSwitcher.island.tsx";
import { channelTabOfPath } from "@web/features/workspaces/core/channel-model.ts";
import {
	activeModuleOf,
	channelSlugOfPath,
	kindFromPath,
	workspaceHandleOf,
} from "@web/features/workspaces/core/workspace-model.ts";
import { resolveWorkspaceConsole } from "@web/features/workspaces/core/workspace-ssr.ts";
import type { State } from "@web/utils/state.ts";
import { drillPhoneHeader, type PhoneHeader, topPhoneHeader } from "./phone-header.ts";

/**
 * phone-header-ssr — which phone header a dashboard page gets (DESIGN_SYSTEM.md §D.3), resolved by the
 * `(dashboard)` layout beside the lane and the bands. Each resolver claims its own addresses and answers
 * `null` elsewhere; a page none of them claims is a top-level one. Every record is read through the
 * reader its lane or band already uses, so the title cannot disagree with the page under it.
 *
 * Server-only: never imported by an island.
 */

/** A page's phone header, with the control that stands in for its title where it has one. */
export interface ResolvedPhoneHeader {
	header: PhoneHeader;
	/** The project switcher, in place of the plain title. */
	switcher?: ComponentChildren;
}

// #region Resolvers
/** `/projects/{slug}` and everything beneath it. */
async function projectHeaderOf(
	segs: string[],
	path: string,
	context: UserContext,
	actor: ReadActor,
	state: State,
): Promise<ResolvedPhoneHeader | null> {
	const [root, slug] = segs;
	if (root !== "projects" || !slug || slug === "create") return null;
	const [{ detail }, activity] = await Promise.all([
		resolveProjectDetail(slug, context, actor),
		resolveNavActivity(state, slug, actor),
	]);
	if (!detail) return { header: missingProjectPhoneHeader() };
	const sessionKind = resolveSessionKind(detail.format, null, detail.sessionKind);
	const { header, groups } = projectPhoneHeader(detail, activity, slug, path, sessionKind);
	return {
		header,
		switcher: (
			<ProjectSwitcher
				title={header.title ?? detail.title}
				project={detail.title}
				groups={groups}
			/>
		),
	};
}

/** `/messages/{conversation}` and its Files and Members tabs. */
async function conversationHeaderOf(
	segs: string[],
	url: URL,
	actor: ReadActor,
): Promise<ResolvedPhoneHeader | null> {
	const [root, id] = segs;
	if (root !== "messages" || !id) return null;
	const detail = await resolveConversation(url, id, actor);
	return {
		header: drillPhoneHeader({
			title: detail?.title ?? "Conversation",
			context: detail?.sub ?? null,
			back: { href: MESSAGES_ROOT, label: "Back to messages" },
			bottomBar: !detail || activeConversationTabOf(url.pathname, conversationHref(id)) !== "chat",
		}),
	};
}

/**
 * `/teams/{handle}` and `/businesses/{handle}`: named for the entity on every module, since the band
 * under the bar names the module, and for the room in a channel.
 */
async function workspaceHeaderOf(url: URL, actor: ReadActor): Promise<ResolvedPhoneHeader | null> {
	const kind = kindFromPath(url.pathname);
	const handle = kind ? workspaceHandleOf(url.pathname) : null;
	if (!kind || !handle) return null;

	const places = kind === "team" ? "teams" : "businesses";
	const list = { href: `/${places}`, label: `Back to ${places}` };
	const module = activeModuleOf(url.pathname) ?? "overview";
	const shown = await resolveWorkspaceConsole(kind, handle, module, actor, url);
	if (!shown) {
		return {
			header: drillPhoneHeader({ title: kind === "team" ? "Team" : "Business", back: list }),
		};
	}

	const { workspace, activeModule } = shown;
	const overview = {
		href: workspaceHref(kind, workspace.handle),
		label: `Back to ${workspace.name}`,
	};
	const slug = activeModule === "channels" ? channelSlugOfPath(url.pathname) : null;
	const channel = slug ? workspace.channels.find((c) => c.slug === slug) : undefined;
	if (channel) {
		return {
			header: drillPhoneHeader({
				title: channelLabel(channel),
				context: workspace.name,
				back: overview,
				bottomBar: channelTabOfPath(url.pathname) !== "chat",
			}),
		};
	}
	return {
		header: drillPhoneHeader({
			title: workspace.name,
			back: activeModule === "overview" ? list : overview,
		}),
	};
}
// #endregion

/** The phone header for a dashboard request. */
export async function resolvePhoneHeader(
	url: URL,
	context: UserContext,
	actor: ReadActor,
	state: State,
): Promise<ResolvedPhoneHeader> {
	const checkout = checkoutPhoneHeader(url, resolveOwnerParam(context, url));
	if (checkout) return { header: checkout };
	const segs = url.pathname.split("/").filter(Boolean);
	return await projectHeaderOf(segs, url.pathname, context, actor, state) ??
		(await conversationHeaderOf(segs, url, actor)) ??
		(await workspaceHeaderOf(url, actor)) ?? { header: topPhoneHeader(url.pathname) };
}
