import { z } from "zod";
import { MoneyViewSchema } from "../finance/wallet.ts";
import { StageDisplayStatus } from "../projects/stage-status.ts";
import { ProjectFormat } from "../projects/summary.ts";

/**
 * `workspace/projects` — a team's or business's Projects module, read as one projection
 * (`org.get_workspace_projects`, Decision #724): what the entity is delivering (a team: every project
 * it holds a stage seat on) or has commissioned (a business: every project billed to it, drafts only
 * for a `manage_projects` holder).
 *
 * A read projection, not a table row — no migration accompanies it. Every address is a slug (Decision
 * #88): no row id reaches the client. Every date and money figure is server-formatted, so SSR and the
 * client render one string (Decision #55). Money is answered only to a viewer who may open the
 * entity's Finance: for everyone else {@link EntityProjectsReadSchema}'s `seesMoney` is `false` and
 * every money field is `null` — the screen leaves the column out rather than showing a zero
 * (Decision #233).
 */

// #region Vocabulary
/**
 * A project's lifecycle as the module shows it — `projects.projects.status` without `archived`, which
 * the read leaves out (a shelved project is not the entity's work).
 */
export const EntityProjectStatus = z.enum(["draft", "active", "on_hold", "completed", "cancelled"]);
export type EntityProjectStatus = z.infer<typeof EntityProjectStatus>;

/** Who a counterparty is: a client business, a provider team, or a person on either side. */
export const EntityProjectPartyKind = z.enum(["business", "team", "person"]);
export type EntityProjectPartyKind = z.infer<typeof EntityProjectPartyKind>;
// #endregion

// #region Rows
/** The other side of a project: a team's client, or one of a business's providers. */
export const EntityProjectPartySchema = z.object({
	kind: EntityProjectPartyKind,
	name: z.string().min(1).max(120),
	/** Avatar URL, or `""` for the initials fallback. */
	avatar: z.string().max(400),
});
export type EntityProjectParty = z.infer<typeof EntityProjectPartySchema>;

/**
 * A person holding live tickets on the project, with their W_i there (Workload Intensity units, as
 * `projects.check_ticket_capacity` sums them). A team's assignees also carry their GLOBAL load and cap —
 * the members' own figures on the console — so the peek can say how loaded they are overall; a
 * business's providers are outside it, so both are `null`.
 */
export const EntityProjectPersonSchema = z.object({
	handle: z.string().min(1).max(40),
	name: z.string().min(1).max(120),
	/** Avatar URL, or `""` for the initials fallback. */
	avatar: z.string().max(400),
	wi: z.number().min(0),
	globalWi: z.number().min(0).nullable(),
	wiCap: z.number().positive().nullable(),
});
export type EntityProjectPerson = z.infer<typeof EntityProjectPersonSchema>;

/**
 * One stage of the project, in board order. `ours` marks the team's own seats (every stage is a
 * business's); the workload and money of a stage that is not `ours` are `null` — the team neither
 * staffs nor is paid for it.
 */
export const EntityProjectStageSchema = z.object({
	slug: z.string().regex(/^stg-[a-z0-9]+$/).max(64),
	name: z.string().min(1).max(160),
	/** The display status the board and the feed show (`projects.fn_stage_display_status`). */
	status: StageDisplayStatus,
	/** Suspended work, or a refused hold, on a stage still unsettled. */
	blocked: z.boolean(),
	ours: z.boolean(),
	/** Pre-formatted due date ("18 Dec"), or `null` when the stage has none. */
	dueLabel: z.string().max(40).nullable(),
	/** Live W_i on the stage — the team's own members on a team's stage; `null` off the team's seats. */
	wi: z.number().min(0).nullable(),
	/** The stage's per-person hard cap (`max_concurrent_intensity`); `null` when unset. */
	cap: z.number().positive().nullable(),
	/** Escrow held for the stage — `null` unless the viewer may see money and the stage is `ours`. */
	held: MoneyViewSchema.nullable(),
});
export type EntityProjectStage = z.infer<typeof EntityProjectStageSchema>;

/** One project the entity delivers or has commissioned. */
export const EntityProjectSchema = z.object({
	slug: z.string().regex(/^prj-[a-z0-9]+$/).max(64),
	title: z.string().min(1).max(160),
	status: EntityProjectStatus,
	format: ProjectFormat,
	/** A personal project (Decision #208): its standing draft reads "Personal". */
	personal: z.boolean(),
	/** Last activity, ISO — the default sort key. */
	lastActivityAt: z.string().max(40),
	/** Pre-formatted relative last activity ("2 days ago"). */
	lastActivityLabel: z.string().max(40),
	/** The next open due date among the stages in scope, ISO, or `null`. The Due date sort key. */
	dueAt: z.string().max(40).nullable(),
	/** {@link dueAt}, pre-formatted ("18 Dec"). */
	dueLabel: z.string().max(40).nullable(),
	/** Stages delivered (display status `completed`) of all the project's stages. */
	stagesDone: z.number().int().min(0),
	stagesTotal: z.number().int().min(0),
	/** Σ W_i in flight on the stages in scope. */
	wi: z.number().min(0),
	/** Escrow held (`held` + `reserved`) on the stages in scope, or `null` (money withheld). */
	held: MoneyViewSchema.nullable(),
	/** Contract value — Σ stage prices in scope — or `null` (money withheld). The Value sort key. */
	value: MoneyViewSchema.nullable(),
	stages: z.array(EntityProjectStageSchema),
	/** Heaviest first. */
	assignees: z.array(EntityProjectPersonSchema),
	/** A team's client; a business's providers, teams first. Empty while nobody is seated. */
	counterparties: z.array(EntityProjectPartySchema),
});
export type EntityProject = z.infer<typeof EntityProjectSchema>;

/** The module's read. */
export const EntityProjectsReadSchema = z.object({
	/** Whether the viewer may see money (the entity's Finance access). */
	seesMoney: z.boolean(),
	/** Whether the read includes the business's drafts (`manage_projects`). Always `false` for a team. */
	seesDrafts: z.boolean(),
	/** Live work first, then by last activity. */
	projects: z.array(EntityProjectSchema),
});
export type EntityProjectsRead = z.infer<typeof EntityProjectsReadSchema>;
// #endregion
