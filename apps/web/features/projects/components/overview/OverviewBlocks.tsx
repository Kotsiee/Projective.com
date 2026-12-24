import type { JSX } from "preact";
import { Icon, type IconName } from "@projective/ui/icons";
import { MoneyView } from "@projective/ui/display/money";
import {
	type NextAction,
	type NextActionKind,
	type ProjectParty,
	type ProjectStatus,
	type ReadyStep,
	WORKSPACE_PERSON_ROLE_LABEL,
	WORKSPACE_STAGE_STATE_LABEL,
	type WorkspacePeople,
	type WorkspacePerson,
	type WorkspaceStage,
	type WorkspaceViewer,
} from "@projective/types/projects";
import { UserAvatar } from "@web/components/UserAvatar.tsx";
import { Block, Empty, MetaFacts } from "../dashboard/DashboardBlocks.tsx";
import { projectDetailsHref, projectHref } from "../../core/project-access.ts";
import { profileHref } from "../../core/routing.ts";

/**
 * The blocks only the Overview draws (Decision #144) — beside the dashboard's existing Recent updates,
 * Messages, Your work and Your earnings, which it reuses unchanged.
 *
 * The same rules as every `pjd-*` block: a section-register heading over its content, spacing as the
 * boundary, one hairline between rows and none around a block (DESIGN_SYSTEM §B.4, §B.9). Every row is
 * an `<a>` to the place the work is done, so the surface needs no buttons of its own — its two
 * commands live in the footer band.
 */

// #region Needs you
const ACTION_ICON: Record<NextActionKind, IconName> = {
	review_submissions: "submission",
	decide_applications: "user-plus",
	set_pricing: "wallet",
	revise_work: "refresh",
	deliver_work: "ticket",
};

/**
 * "Needs you" — what the viewer could do next, most pressing first.
 *
 * An empty list is a fact worth stating ("nothing needs you"), not a blank: on an engagement that is
 * running smoothly it is the most useful thing the page can say.
 */
export function NextActionsBlock(
	{ actions, closed }: { actions: readonly NextAction[]; closed: boolean },
): JSX.Element {
	return (
		<Block title="Needs you">
			{actions.length === 0
				? (
					<Empty>
						{closed
							? "Nothing is waiting on you. This project has closed."
							: "Nothing needs you right now."}
					</Empty>
				)
				: (
					<ul class="pjd-list pjd-next">
						{actions.map((action) => (
							<li key={action.kind}>
								<a class="pjd-row pjd-next__row" href={action.href}>
									<span class="pjd-row__icon" aria-hidden="true">
										<Icon name={ACTION_ICON[action.kind]} size="sm" />
									</span>
									<span class="pjd-row__body">
										<span class="pjd-row__title">{action.label}</span>
										{action.context && <span class="pjd-row__sub">{action.context}</span>}
									</span>
									<span class="pjd-row__end pjd-next__go" aria-hidden="true">
										<Icon name="chevron-right" size="sm" />
									</span>
								</a>
							</li>
						))}
					</ul>
				)}
		</Block>
	);
}
// #endregion

// #region Ready to start
/**
 * "Ready to start?" — the owner's four steps from a brief to work under way, each a row that goes
 * where the step is done. Its state is in words beside each step as well as in the glyph, so it reads
 * the same without colour or a screen. The block leaves once work has started (`readiness` is null).
 */
export function ReadyBlock({ steps }: { steps: readonly ReadyStep[] }): JSX.Element {
	return (
		<Block title="Ready to start?">
			<ol class="pjd-list pjd-ready">
				{steps.map((step) => {
					const body = (
						<>
							<span class="pjd-row__icon pjd-ready__mark" data-done={step.done} aria-hidden="true">
								<Icon name={step.done ? "check" : "clock"} size="sm" />
							</span>
							<span class="pjd-row__body">
								<span class="pjd-row__title">{step.label}</span>
								<span class="pjd-row__sub">{step.done ? "Done" : "Not yet"}</span>
							</span>
						</>
					);
					return (
						<li key={step.key}>
							{!step.done && step.href
								? <a class="pjd-row" href={step.href}>{body}</a>
								: <div class="pjd-row">{body}</div>}
						</li>
					);
				})}
			</ol>
		</Block>
	);
}
// #endregion

// #region Stage run
/** The facts beneath a stage's name, in reading order. */
function stageFacts(stage: WorkspaceStage, showState: boolean): string[] {
	const out: string[] = [];
	if (showState) out.push(WORKSPACE_STAGE_STATE_LABEL[stage.state]);
	if (stage.tickets && stage.tickets.total > 0) {
		out.push(`${stage.tickets.done} of ${stage.tickets.total} tickets delivered`);
	} else if (stage.tickets) {
		out.push("No tickets yet");
	}
	if (stage.mine) out.push("Your stage");
	return out;
}

/**
 * The run: one hairline track with each stage's ordinal on it, the stage's name over its facts, and —
 * for the owner — its price at the row's end.
 *
 * The state reads as words only when the run holds more than one state: a column of identical labels
 * distinguishes nothing, so on a run where every stage is "In progress" the word is left out and the
 * ring's colour alone carries it. A participant may open only the rooms of the stages they are seated
 * on; any other stage is named, not linked, because its room would refuse them.
 */
export function StageRunBlock(
	{ stages, viewer }: { stages: readonly WorkspaceStage[]; viewer: WorkspaceViewer },
): JSX.Element {
	const delivered = stages.filter((s) => s.state === "delivered").length;
	const showState = new Set(stages.map((s) => s.state)).size > 1;
	return (
		<Block title="Stages" region="stages">
			<p class="pjd-run__summary">
				{delivered} of {stages.length} {stages.length === 1 ? "stage" : "stages"} delivered
				{stages.some((s) => s.price) && " · Prices include our service fee"}
			</p>
			<ol class="pjd-track">
				{stages.map((stage) => {
					const linked = viewer === "owner" || stage.mine;
					const facts = stageFacts(stage, showState);
					return (
						<li
							key={stage.id}
							class="pjd-track__stage"
							data-state={stage.state}
							data-mine={stage.mine ? "true" : undefined}
						>
							<span class="pjd-track__ring" aria-hidden="true">{stage.ordinal}</span>
							<span class="pjd-track__body">
								{linked
									? <a class="pjd-track__name ui-hit-line" href={stage.href}>{stage.name}</a>
									: <span class="pjd-track__name">{stage.name}</span>}
								{(facts.length > 0 || stage.needsPrice) && (
									<span class="pjd-track__facts">
										{facts.map((fact, i) => (
											<span class="pjd-meta__item" key={`${i}:${fact}`}>
												{i > 0 && <span class="pjd-meta__sep" aria-hidden="true">·</span>}
												<span>{fact}</span>
											</span>
										))}
										{stage.needsPrice && (
											<span class="pjd-meta__item">
												{facts.length > 0 && (
													<span class="pjd-meta__sep" aria-hidden="true">·</span>
												)}
												<span class="pjd-track__flag">Needs a price</span>
											</span>
										)}
									</span>
								)}
								{stage.deliverables.length > 0 && (
									<span class="pjd-track__facts" aria-label={`${stage.name} delivers`}>
										{stage.deliverables.map((item, i) => (
											<span class="pjd-meta__item" key={`${i}:${item}`}>
												{i > 0 && <span class="pjd-meta__sep" aria-hidden="true">·</span>}
												<span>{item}</span>
											</span>
										))}
									</span>
								)}
							</span>
							{stage.price && (
								<span class="pjd-track__price">
									<MoneyView value={stage.price} size="body" />
									{stage.perTicket && <span class="pjd-track__unit">/ ticket</span>}
								</span>
							)}
						</li>
					);
				})}
			</ol>
		</Block>
	);
}
// #endregion

// #region People
/** The person's lines beneath their name: role, then stages, team and business as middot facts. */
function personFacts(person: WorkspacePerson): string[] {
	const facts: string[] = [WORKSPACE_PERSON_ROLE_LABEL[person.role]];
	if (person.stages) facts.push(person.stages);
	if (person.team) facts.push(`Team ${person.team}`);
	if (person.business) facts.push(`${person.business.role} at ${person.business.name}`);
	return facts;
}

/**
 * Who is on the engagement: each person with their role, the stages they deliver on (never on a Task,
 * whose one stage IS the work), the hired team they are seated through and their standing in the
 * paying business. A person with a public handle links to their profile (Decision #3); one without
 * renders as text rather than as a link that would 404 (§3 gate 11).
 *
 * The count beneath is the whole team — the roster's own unfiltered total — so it is truthful even
 * where this viewer's role lists fewer rows. The owner also sees invitations still waiting for an
 * answer; applications are already in Needs you, and are not repeated here.
 */
export function PeopleBlock(
	{ people, roster, slug, staffs }: {
		people: WorkspacePeople;
		roster: readonly WorkspacePerson[];
		slug: string;
		/** Whether the viewer staffs the engagement — only they see invitations awaiting a reply. */
		staffs: boolean;
	},
): JSX.Element {
	const members = projectHref(slug, "members");
	return (
		<Block title="People" moreHref={members} moreLabel="Members">
			{roster.length > 0 && (
				<ul class="pjd-list pjd-people">
					{roster.map((person) => {
						const body = (
							<>
								<UserAvatar image={person.avatar ?? undefined} label={person.name} size="sm" />
								<span class="pjd-row__body">
									<span class="pjd-row__title">
										{person.name}
										{person.handle && (
											<span class="pjd-people__handle">@{person.handle.replace(/^@/, "")}</span>
										)}
										{person.isViewer && <span class="pjd-people__you">You</span>}
									</span>
									<MetaFacts items={personFacts(person)} />
								</span>
							</>
						);
						return (
							<li key={person.id}>
								{person.handle
									? <a class="pjd-row" href={profileHref(person.handle)}>{body}</a>
									: <div class="pjd-row">{body}</div>}
							</li>
						);
					})}
				</ul>
			)}
			<ul class="pjd-list">
				<li>
					<a class="pjd-row" href={members}>
						<span class="pjd-row__icon" aria-hidden="true">
							<Icon name="members" size="sm" />
						</span>
						<span class="pjd-row__body">
							<span class="pjd-row__title">
								{people.count} {people.count === 1 ? "person" : "people"} on this project
							</span>
						</span>
					</a>
				</li>
				{staffs && people.pendingInvitations > 0 && (
					<li>
						<a class="pjd-row" href={`${members}?view=invitations`}>
							<span class="pjd-row__icon" aria-hidden="true">
								<Icon name="mail" size="sm" />
							</span>
							<span class="pjd-row__body">
								<span class="pjd-row__title">
									{people.pendingInvitations === 1
										? "1 invitation awaiting a reply"
										: `${people.pendingInvitations} invitations awaiting a reply`}
								</span>
							</span>
						</a>
					</li>
				)}
			</ul>
		</Block>
	);
}
// #endregion

// #region Provider
/**
 * Who provides the service, for its client (Decision #427): the seller who owns the engagement,
 * with their profile one press away. Drawn in the People block's row so the two read as one family;
 * the row is text, not a link, when the seller has no public handle (§3 gate 11).
 */
export function ProviderBlock(
	{ provider, handle }: { provider: ProjectParty; handle: string | null },
): JSX.Element {
	const body = (
		<>
			<UserAvatar image={provider.avatar ?? undefined} label={provider.name} size="sm" />
			<span class="pjd-row__body">
				<span class="pjd-row__title">
					{provider.name}
					{handle && <span class="pjd-people__handle">@{handle.replace(/^@/, "")}</span>}
				</span>
				<MetaFacts items={["Provides this service", "Owns its details"]} />
			</span>
		</>
	);
	return (
		<Block title="Provided by" region="provider">
			<ul class="pjd-list pjd-people">
				<li>
					{handle
						? <a class="pjd-row" href={profileHref(handle)}>{body}</a>
						: <div class="pjd-row">{body}</div>}
				</li>
			</ul>
		</Block>
	);
}
// #endregion

// #region Lifecycle notice
/**
 * One line saying what the engagement's lifecycle means for the page, or nothing while it is simply
 * running. Body register, unboxed — a fact about the page, not a card on it.
 */
export function OverviewNotice(
	{ status, viewer, slug, service, configures }: {
		status: ProjectStatus;
		viewer: WorkspaceViewer;
		slug: string;
		/** Whether it runs on a freelancer's service, whose client works it from the Board. */
		service: boolean;
		/** Whether the viewer configures it — only they are pointed at Details. */
		configures: boolean;
	},
): JSX.Element | null {
	const text = noticeText(status, viewer, service, configures);
	if (!text) return null;
	const link = status !== "draft"
		? null
		: configures
		? { href: projectDetailsHref(slug), label: "Open Details" }
		: service && viewer === "owner"
		? { href: projectHref(slug, "board"), label: "Open Board" }
		: null;
	return (
		<p class="pjd-notice" data-status={status}>
			<span class="pjd-notice__icon" aria-hidden="true">
				<Icon name={status === "on_hold" ? "pause" : "info"} size="sm" />
			</span>
			<span>
				{text}
				{link && (
					<>
						{" "}
						<a class="pjd-notice__link" href={link.href}>{link.label}</a>
					</>
				)}
			</span>
		</p>
	);
}

function noticeText(
	status: ProjectStatus,
	viewer: WorkspaceViewer,
	service: boolean,
	configures: boolean,
): string | null {
	switch (status) {
		case "draft":
			if (service) {
				return configures
					? "This service hasn’t started yet. Work begins when its client funds a ticket."
					: viewer === "owner"
					? "Nothing has started yet. Add a ticket on the Board and fund it to start the work."
					: "This service hasn’t started yet. Work begins when the client funds a ticket.";
			}
			return viewer === "owner" && configures
				? "This project is a draft. Finish setting it up and publish it from Details."
				: "This project isn’t published yet. Your seat is staged and takes effect when the client publishes it.";
		case "on_hold":
			return "This project is on hold.";
		case "completed":
			return "This project is completed. Its rooms, files and history stay here.";
		case "cancelled":
			return "This project was cancelled. Its rooms, files and history stay here.";
		case "archived":
			return "This project is archived. Its rooms, files and history stay here.";
		case "active":
			return null;
	}
}
// #endregion
