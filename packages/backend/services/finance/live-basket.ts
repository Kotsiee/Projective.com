import type { SupabaseClient } from "supabaseClient";
import type {
	AddBasketItem,
	AppliedPromo,
	Basket,
	BasketGroup,
	BasketItem,
	BasketListEntry,
	BasketLists,
	BasketOwnerKind,
	BasketOwnerSummary,
	BasketSummary,
	MoveBasketItem,
	PurchasableItemGroup,
	PurchasableItemKind,
	RemoveBasketItem,
	UpdateBasketItem,
} from "@projective/types/finance";
import {
	applyDiscounts,
	basketClientFee,
	basketSubtotal,
	basketTotal,
	fundingStageOf,
	isCheckoutEligible,
	itemKindMeta,
	listedStagesOf,
	scheduledSittingStarts,
	type SittingSchedule,
	STAGE_SELECTION_REFUSAL,
} from "@projective/types/finance";
import { deadlineBonusMinor, stageCostCents, TicketIntensity } from "@projective/types/projects";
import {
	BlueprintStageSchema,
	type ExploreItem,
	parseSessionPlan,
	parseStoredList,
} from "@projective/types/explore";
import { sittingMinutes, sittingPricesMinor } from "@projective/types/catalogue";
import { getUserClient } from "../../core/supabase.ts";
import {
	type BlueprintRow,
	type Catalog,
	loadCatalog,
	type ProductRow,
} from "../explore/live-catalog.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { type MoneyProjector, moneyProjector } from "./commerce-money.ts";
import { listOwners, type ResolvedOwner, resolveOwner } from "./commerce-owner.ts";
import { heldPrice, type LinePrice, priceRefusal, productPrice } from "./line-price.ts";
import { paysFor, type RevisionFact, revisionPurchase } from "./revision-purchase.ts";
import { fetchPartyRows } from "../profile/party-cards.ts";
import type { BasketQuery } from "./basket-query.ts";

/**
 * live-basket — the `/basket` read projection and every basket write, over `finance.baskets` and
 * `finance.basket_items`, read and written as the signed-in caller.
 *
 * ## What is stored, and what is only ever derived
 *
 * A basket line stores WHAT was added (`item_type`, `item_id`, the stage, the booked instant, the
 * seats) plus a display snapshot (`title`, `unit_price_minor`, `currency`). The snapshot is written
 * when the line is added, and it is **not trusted afterwards**: the buyer's own RLS lets them rewrite
 * every price column on their line, so a figure read back from the row is a figure the buyer chose.
 * Every read therefore re-prices each line from the listing it points at — the catalogue for a
 * service or product, the stage or the project for project work — through the same rules the card
 * that added it was priced by. The snapshot is shown only for a line that can no longer be priced,
 * and such a line is never payable.
 *
 * ## Identifiers
 *
 * `item_id` is the purchasable's uuid; every surface speaks its public address — the discovery slug
 * (`svc-…`, `prd-…`) or the project slug (`prj-…`). This module is where the two meet: a write
 * accepts either and stores the uuid, a read answers with the slug. A stage is likewise answered as
 * its `stg-…` slug, the address its channel route resolves (Decision #93).
 *
 * ## Money
 *
 * One {@link MoneyProjector} per read: every line converts at the same table, and every total is the
 * SSOT's arithmetic over those converted minors (`basketSubtotal`, `applyDiscounts`,
 * `basketClientFee`, `basketTotal`, `isCheckoutEligible`). Nothing here re-implements a subtotal or a
 * discount. The client's service fee is worked out where a line is priced, hold by hold (`line-price.ts`),
 * and every price a buyer is shown has it inside (Decision #764; DMCC Act 2024 s.230).
 *
 * ## Nothing is hard-deleted
 *
 * A removed line is stamped `removed_at`; a purchased one `purchased_at` (by checkout, through a
 * definer — the column refuses a client write). Reads exclude both.
 */

// #region Constants
/** The id a buyer's default basket answers to before it exists as a row. The first write creates it. */
export const DEFAULT_BASKET_ID = "default";

/**
 * The id of the parked shelf — a VIEW over every `saved_for_later` line across the account's baskets,
 * not a row, which is why it has a reserved word rather than an id a buyer could delete.
 */
export const SAVED_LIST_ID = "saved";

/** How many named baskets one owner may keep. Bounded by the SSOT's `BasketLists.lists` cap. */
const MAX_BASKETS = 39;

const BASKET_COLS = "id, owner_type, owner_id, name, is_default, promo_code, created_at, updated_at";
const LINE_COLS =
	"id, basket_id, item_type, item_id, stage_id, ticket_id, revision_id, title, subtitle, unit_price_minor, " +
	"original_price_minor, currency, quantity, discount_code, discount_amount_minor, " +
	"is_selected_for_checkout, saved_for_later, position, scheduled_at, timezone, seats, " +
	"destination_email, metadata, created_at, updated_at";
const PROJECT_COLS =
	"id, slug, title, status, currency, budget_amount_cents, owner_user_id, owner_team_id, client_user_id, " +
	"client_business_id, owner_enterprise_id, source_blueprint_id, format, structure_variation, " +
	"allow_deadline_bonuses";
const TICKET_COLS =
	"id, slug, project_id, title, text_description, payment_status, current_stage_id, " +
	"current_assignee_id, required_stages, due_date";
const REVISION_COLS = "id, status, price_cents, project_stage_id";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Honour the SSOT's truncation contract on free-text snapshots. */
function clip(value: string, max: number): string {
	return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}
// #endregion

// #region Rows
interface BasketRow {
	id: string;
	owner_type: string;
	owner_id: string;
	name: string;
	is_default: boolean;
	promo_code: string | null;
	created_at: string;
	updated_at: string;
}

interface LineRow {
	id: string;
	basket_id: string;
	item_type: PurchasableItemKind;
	item_id: string;
	stage_id: string | null;
	ticket_id: string | null;
	revision_id: string | null;
	title: string;
	subtitle: string | null;
	unit_price_minor: number | string;
	original_price_minor: number | string | null;
	currency: string;
	quantity: number;
	discount_code: string | null;
	discount_amount_minor: number | string;
	is_selected_for_checkout: boolean;
	saved_for_later: boolean;
	position: number;
	scheduled_at: string | null;
	timezone: string | null;
	seats: number | null;
	destination_email: string | null;
	metadata: Record<string, unknown> | null;
	created_at: string;
	updated_at: string;
}

interface ProjectFact {
	id: string;
	slug: string;
	title: string;
	status: string;
	currency: string;
	budget_amount_cents: number | string | null;
	owner_user_id: string;
	owner_team_id: string | null;
	/** The buyer of a seller-owned service (Decision #427), who funds it; null elsewhere. */
	client_user_id: string | null;
	client_business_id: string | null;
	owner_enterprise_id: string | null;
	source_blueprint_id: string | null;
	format: string;
	structure_variation: string;
	/** The deadline bonus terms (FBP DB13): a dated ticket's hold carries its bonus. */
	allow_deadline_bonuses?: boolean | null;
}

/** A board ticket a line buys (Decision #166). */
export interface TicketFact {
	id: string;
	slug: string;
	project_id: string;
	title: string;
	text_description: string;
	payment_status: string;
	current_stage_id: string | null;
	current_assignee_id: string | null;
	/** `projects.tickets.required_stages` — where a New ticket is funded (Decision #428). */
	required_stages?: unknown;
	/** `projects.tickets.due_date`: with no stage date, what a deadline bonus is judged against. */
	due_date?: string | null;
}

interface StageFact {
	id: string;
	slug: string;
	projectId: string;
	name: string;
	/** 1-based position within its project, by `sort_order`. */
	position: number;
	status: string;
	unitPriceCents: number | null;
	/** The seller's tier terms (Decision #417), which price a ticket's intensity there. */
	intensityLocked?: boolean;
	lowPriceCents?: number | null;
	highPriceCents?: number | null;
}
// #endregion

// #region Purchasables
type Family = "product" | "service" | "project" | "call";

/** Which family of purchasable each kind buys. */
const FAMILY: Record<PurchasableItemKind, Family> = {
	digital_product: "product",
	project_ticket: "project",
	one_off_project: "project",
	one_off_task: "project",
	service_ticket: "service",
	one_off_service: "service",
	single_service_task: "service",
	service_session: "service",
	set_session: "service",
	course_group_session: "service",
	paid_revision: "project",
	// A paid consultation's line names the host's schedule, not a listing: it is priced and judged by
	// `scheduling.get_paid_call_quote` ({@link readCallQuotes}), as `finance.place_wallet_order` charges it.
	discovery_call: "call",
};

/**
 * The delivery model each service kind buys. A kind that does not match its listing's model is not a
 * purchase the seller offers — a session price is not the price of a one-off engagement.
 */
const SERVICE_MODEL: Partial<Record<PurchasableItemKind, BlueprintRow["delivery_model"]>> = {
	service_ticket: "pipeline",
	one_off_service: "one_off",
	single_service_task: "direct_deliverable",
	service_session: "session",
	set_session: "session",
	course_group_session: "group_session",
};

/** A resolved purchasable: the listing or project a line points at. */
interface Purchasable {
	family: Family;
	uuid: string;
	/** The public address — a discovery slug, or a project slug. */
	slug: string;
	type: "products" | "services" | "projects";
	title: string;
	thumbnail: string | null;
	sellerHandle: string | null;
	sellerName: string | null;
	href: string | null;
	/** `null` while it can be bought; otherwise the buyer-facing reason it cannot. */
	closed: string | null;
	product?: ProductRow;
	blueprint?: BlueprintRow;
	project?: ProjectFact;
}

/** uuid → slug indexes over one loaded catalogue, built once per catalogue object. */
interface CatalogIndex {
	productById: Map<string, string>;
	blueprintById: Map<string, string>;
	projectById: Map<string, string>;
}

const INDEXES = new WeakMap<Catalog, CatalogIndex>();

function indexOf(catalog: Catalog): CatalogIndex {
	const cached = INDEXES.get(catalog);
	if (cached) return cached;
	const index: CatalogIndex = {
		productById: new Map([...catalog.productBySlug].map(([slug, row]) => [row.id, slug])),
		blueprintById: new Map([...catalog.blueprintBySlug].map(([slug, row]) => [row.id, slug])),
		projectById: new Map([...catalog.projectBySlug].map(([slug, entry]) => [entry.row.id, slug])),
	};
	INDEXES.set(catalog, index);
	return index;
}

/** The `@`-less handle of a discovery owner. */
function handleOf(item: ExploreItem): string | null {
	const handle = item.owner.handle.replace(/^@/, "");
	return handle ? clip(handle, 40) : null;
}

/** A discovery item's public cover (listing showcase slot 1), or `null` when it has none. */
function coverOf(item: ExploreItem): string | null {
	return "media" in item && typeof item.media === "string" && item.media ? item.media : null;
}

/** The cover of the service a project was instantiated from, when that listing is public. */
function sourceServiceCover(catalog: Catalog | null, blueprintId: string | null): string | null {
	if (!catalog || !blueprintId) return null;
	const slug = indexOf(catalog).blueprintById.get(blueprintId);
	const item = slug ? catalog.byId.get(slug) : undefined;
	return item ? coverOf(item) : null;
}

/** A listing (service or product) from the public catalogue, by uuid. */
function listingPurchasable(
	catalog: Catalog,
	family: "product" | "service",
	uuid: string,
): Purchasable | null {
	const index = indexOf(catalog);
	const slug = family === "product"
		? index.productById.get(uuid)
		: index.blueprintById.get(uuid);
	if (!slug) return null;
	const item = catalog.byId.get(slug);
	if (!item) return null;
	return {
		family,
		uuid,
		slug,
		type: family === "product" ? "products" : "services",
		title: item.title,
		thumbnail: coverOf(item),
		sellerHandle: handleOf(item),
		sellerName: clip(item.owner.name, 120),
		href: `/view/${slug}`,
		closed: null,
		product: family === "product" ? catalog.productBySlug.get(slug) : undefined,
		blueprint: family === "service" ? catalog.blueprintBySlug.get(slug) : undefined,
	};
}

/** Whether a project is funded from this owner's money. */
function projectBelongsTo(project: ProjectFact, owner: ResolvedOwner): boolean {
	switch (owner.ownerType) {
		case "team":
			// A seller-owned service is filed under the team that DELIVERS it; its buyer funds it.
			return project.owner_team_id === owner.ownerId && !project.client_user_id;
		case "business":
			return project.client_business_id === owner.ownerId;
		case "enterprise":
			return project.owner_enterprise_id === owner.ownerId;
		default:
			// A seller-owned service is its buyer's to fund (Decision #427), whoever delivers it.
			if (project.client_user_id) {
				return project.client_user_id === owner.ownerId && !project.client_business_id &&
					!project.owner_enterprise_id;
			}
			// A personal project is one no workspace owns: the three workspace columns are exclusive, and
			// a project filed under one of them is that workspace's to fund.
			return project.owner_user_id === owner.ownerId && !project.owner_team_id &&
				!project.client_business_id && !project.owner_enterprise_id;
	}
}

const CLOSED_PROJECT = new Set(["completed", "cancelled", "archived"]);
const CLOSED_STAGE = new Set(["approved", "paid", "cancelled"]);

function projectPurchasable(
	project: ProjectFact,
	owner: ResolvedOwner,
	catalog: Catalog | null,
): Purchasable {
	const closed = CLOSED_PROJECT.has(project.status)
		? "This project is closed."
		: projectBelongsTo(project, owner)
		? null
		: "This project belongs to another account.";
	return {
		family: "project",
		uuid: project.id,
		slug: project.slug,
		type: "projects",
		title: project.title,
		// A client project has no artwork; a service-backed one wears its source listing's cover.
		thumbnail: sourceServiceCover(catalog, project.source_blueprint_id),
		// A project line funds the buyer's OWN project; there is no seller to credit on the line.
		sellerHandle: null,
		sellerName: null,
		href: `/projects/${project.slug}`,
		closed,
		project,
	};
}
// #endregion

// #region Session
/** Everything one request's reads and writes share. */
interface Session {
	db: SupabaseClient;
	actor: ReadActor & { accessToken: string };
	owner: ResolvedOwner;
	money: MoneyProjector;
	catalog: Catalog | null;
}

/**
 * Open a session: the owner, the money projector for its display currency, and the catalogue.
 *
 * `null` for a caller who cannot be identified — see {@link resolveOwner}. The catalogue load is
 * allowed to fail: a line then reads as "we couldn't check this listing", which is the safe direction
 * (not payable) rather than a whole basket that refuses to render.
 */
async function openSession(query: BasketQuery, actor: ReadActor): Promise<Session | null> {
	if (!canReadLive(actor)) return null;
	const owner = await resolveOwner(query, actor);
	if (!owner) return null;
	const [money, catalog] = await Promise.all([
		moneyProjector(owner.display, query.locale),
		loadCatalog().catch(() => null),
	]);
	return {
		db: getUserClient(actor.accessToken),
		actor,
		owner,
		money,
		catalog,
	};
}

/** The owner filter every basket read applies — a personal basket may carry either personal type. */
function ownedBaskets(session: Session) {
	const q = session.db.schema("finance").from("baskets").select(BASKET_COLS);
	return session.owner.isEntity
		? q.eq("owner_type", session.owner.ownerType).eq("owner_id", session.owner.ownerId)
		: q.in("owner_type", ["user", "freelancer"]).eq("owner_id", session.owner.ownerId);
}

async function readBaskets(session: Session): Promise<BasketRow[]> {
	const { data, error } = await ownedBaskets(session)
		.order("is_default", { ascending: false })
		.order("created_at", { ascending: true });
	if (error) throw new Error(`finance.baskets read failed: ${error.message}`);
	return (data ?? []) as unknown as BasketRow[];
}

async function readLines(session: Session, basketIds: readonly string[]): Promise<LineRow[]> {
	if (basketIds.length === 0) return [];
	const { data, error } = await session.db.schema("finance").from("basket_items")
		.select(LINE_COLS)
		.in("basket_id", [...basketIds])
		.is("removed_at", null)
		.is("purchased_at", null)
		.order("position", { ascending: true })
		.order("created_at", { ascending: true });
	if (error) throw new Error(`finance.basket_items read failed: ${error.message}`);
	return (data ?? []) as unknown as LineRow[];
}

async function readProjects(
	session: Session,
	column: "id" | "slug",
	values: readonly string[],
): Promise<ProjectFact[]> {
	if (values.length === 0) return [];
	const { data, error } = await session.db.schema("projects").from("projects")
		.select(PROJECT_COLS)
		.in(column, [...values]);
	if (error) throw new Error(`projects.projects read failed: ${error.message}`);
	return (data ?? []) as unknown as ProjectFact[];
}

/**
 * Stages by id or by slug, each with its 1-based position in its project.
 *
 * The position needs every sibling, so this reads the named stages, then every stage of their
 * projects — two reads regardless of how many stages a basket names.
 */
async function readStages(
	session: Session,
	column: "id" | "slug",
	values: readonly string[],
): Promise<StageFact[]> {
	if (values.length === 0) return [];
	const stages = session.db.schema("projects").from("project_stages");
	const { data, error } = await stages
		.select("id, slug, project_id, name, sort_order, status, unit_price_cents, intensity_locked, low_price_cents, high_price_cents")
		.in(column, [...values]);
	if (error) throw new Error(`projects.project_stages read failed: ${error.message}`);
	const rows = (data ?? []) as {
		id: string;
		slug: string;
		project_id: string;
		name: string;
		sort_order: number;
		status: string;
		unit_price_cents: number | string | null;
		intensity_locked: boolean | null;
		low_price_cents: number | string | null;
		high_price_cents: number | string | null;
	}[];
	if (rows.length === 0) return [];

	const projectIds = [...new Set(rows.map((row) => row.project_id))];
	const siblings = await session.db.schema("projects").from("project_stages")
		.select("id, project_id, sort_order")
		.in("project_id", projectIds);
	if (siblings.error) {
		throw new Error(`projects.project_stages read failed: ${siblings.error.message}`);
	}
	const order = new Map<string, number>();
	const byProject = new Map<string, { id: string; sort_order: number }[]>();
	for (const s of (siblings.data ?? []) as { id: string; project_id: string; sort_order: number }[]) {
		const list = byProject.get(s.project_id) ?? [];
		list.push(s);
		byProject.set(s.project_id, list);
	}
	for (const list of byProject.values()) {
		list.sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));
		list.forEach((s, i) => order.set(s.id, i + 1));
	}

	return rows.map((row) => ({
		id: row.id,
		slug: row.slug,
		projectId: row.project_id,
		name: row.name,
		position: order.get(row.id) ?? 1,
		status: row.status,
		unitPriceCents: row.unit_price_cents === null ? null : Number(row.unit_price_cents),
		intensityLocked: row.intensity_locked === true,
		lowPriceCents: row.low_price_cents === null ? null : Number(row.low_price_cents),
		highPriceCents: row.high_price_cents === null ? null : Number(row.high_price_cents),
	}));
}
// #endregion

// #region Pricing
/**
 * The price of ONE unit of a line, from the listing as it stands now.
 *
 * The same rules the discovery card and the view page price by (`explore/pricing.ts`): a Pipeline
 * ticket at the Standard ticket rate, a session at the per-session rate (per hour, each sitting at its
 * own length, SC10), a group seat at the per-seat rate, everything else at its fixed engagement price. The session kinds scale by what the unit IS:
 * a set-session package is `session_count` sittings, and a group-session line is ONE booking of
 * `seats` seats — `seats` is a priced quantity in its own right and is not folded into `quantity`
 * (the column says so), so it scales the unit rather than the line. A One-Off or a Task is what
 * checkout holds for it ({@link scopedPriceCents}), read from the line's own scope.
 *
 * `null` when the thing cannot be priced today — the line is then shown, never charged.
 */
function unitPriceOf(
	kind: PurchasableItemKind,
	p: Purchasable,
	stage: StageFact | null,
	seats: number | null,
	meta: unknown = null,
): LinePrice | null {
	if (p.family === "product") {
		return p.product ? productPrice(p.product.price_cents, p.product.currency) : null;
	}
	if (p.family === "project") {
		const project = p.project;
		if (!project) return null;
		if (kind === "project_ticket") {
			return stage?.unitPriceCents != null
				? heldPrice([stage.unitPriceCents], project.currency)
				: null;
		}
		return project.budget_amount_cents != null
			? heldPrice([Number(project.budget_amount_cents)], project.currency)
			: null;
	}
	const b = p.blueprint;
	if (!b) return null;
	const session = b.session_price_cents ?? b.price_cents;
	// Per hour (SC10), each sitting is priced at its own length, as place_wallet_order prices it; a
	// per-hour listing with no length has nothing to price by.
	const perHour = b.pricing_unit === "per_hour";
	const sittings = (count: number) =>
		sittingPricesMinor(
			session,
			perHour ? "per_hour" : "per_session",
			b.session_minutes ?? 60,
			parseSessionPlan(b.session_plan),
			count,
		);
	if (perHour && b.session_minutes == null && kind !== "service_ticket") return null;
	switch (kind) {
		case "service_ticket":
			return heldPrice([b.ticket_price_cents ?? b.price_cents], b.currency);
		// Each sitting holds its own escrow, so a block's fee is capped sitting by sitting.
		case "service_session":
			return heldPrice(sittings(1), b.currency);
		case "set_session":
			return heldPrice(sittings(Math.max(1, b.session_count ?? 1)), b.currency);
		case "course_group_session": {
			const seat = perHour
				? sittings(Math.max(1, b.session_count ?? 1)).reduce((sum, minor) => sum + minor, 0)
				: session;
			return heldPrice([seat * Math.max(1, seats ?? 1)], b.currency);
		}
		case "one_off_service":
		case "single_service_task": {
			const prices = scopedHoldPrices(b, wholeProjectOf(meta));
			const minor = scopedPriceCents(b, wholeProjectOf(meta), deadlineBonusOf(meta));
			return prices === null || minor === null
				? null
				: heldPrice(prices, b.currency, minor - prices.reduce((sum, price) => sum + price, 0));
		}
		default:
			return heldPrice([b.price_cents], b.currency);
	}
}

/**
 * Whether a One-Off or Task line carries the deadline bonus its buyer added (`ScopedLineMeta`,
 * Decision #468 (B), FBP DB13b): only beside a target date, as `place_wallet_order` reads it.
 */
function deadlineBonusOf(meta: unknown): boolean {
	if (typeof meta !== "object" || meta === null) return false;
	const m = meta as { deadlineBonus?: unknown; targetDate?: unknown };
	return m.deadlineBonus === true && typeof m.targetDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(m.targetDate);
}

/** Whether a One-Off line's scope prepays every milestone (`ScopedLineMeta.fundingScope`). */
function wholeProjectOf(meta: unknown): boolean {
	return typeof meta === "object" && meta !== null &&
		(meta as { fundingScope?: unknown }).fundingScope === "whole_project";
}

/**
 * The milestones a One-Off or a Task line funds, each at its own `priceCents` and held in its own escrow:
 * milestone 1, or every milestone under the whole-project prepay. A One-Off milestone sells locked at its
 * stated price, the figure the configure dialog totals, with no ticket-rate fallback; a Direct Deliverable
 * (a Task) is the listing's price. `null` when any charged milestone is unpriced or free: the provider
 * confirms the price before anyone pays.
 */
export function scopedHoldPrices(
	b: Pick<BlueprintRow, "delivery_model" | "price_cents" | "stage_template">,
	whole: boolean,
): number[] | null {
	if (b.delivery_model === "direct_deliverable") return b.price_cents > 0 ? [b.price_cents] : null;
	if (b.delivery_model !== "one_off") return null;
	const stages = parseStoredList(BlueprintStageSchema, b.stage_template);
	const charged = whole ? stages : stages.slice(0, 1);
	const prices = charged.map((stage) => stage.priceCents ?? 0);
	return prices.length > 0 && prices.every((price) => price > 0) ? prices : null;
}

/**
 * The price of a One-Off or a Task line without the service fee (Decision #457), the twin of
 * `marketplace.fn_scoped_service_price`: the sum of {@link scopedHoldPrices}. With `bonus` (the buyer
 * added a deadline bonus, FBP DB13b) each charged milestone adds its own floored bonus, the twin of
 * `marketplace.fn_scoped_service_bonus`.
 */
export function scopedPriceCents(
	b: Pick<BlueprintRow, "delivery_model" | "price_cents" | "stage_template">,
	whole: boolean,
	bonus = false,
): number | null {
	const prices = scopedHoldPrices(b, whole);
	return prices === null
		? null
		: prices.reduce((sum, price) => sum + price + (bonus ? deadlineBonusMinor(price) : 0), 0);
}

/** The purchasable kind a ticket of this project is bought as (Decision #166). */
export function ticketKindOf(project: Pick<ProjectFact, "format" | "structure_variation">): PurchasableItemKind {
	if (project.format !== "one_off") return "project_ticket";
	return project.structure_variation === "single_task" ? "one_off_task" : "one_off_project";
}

/** The stage terms a ticket line is priced and judged by. */
export type TicketStageFact = Pick<
	StageFact,
	"id" | "status" | "unitPriceCents" | "intensityLocked" | "lowPriceCents" | "highPriceCents"
>;

/**
 * What one stage of a ticket already has in escrow, as the basket reads it (Decision #430): a held base
 * escrow (on the stage it is at) and the later stages prepaid (`reserved`).
 */
export interface TicketEscrowFacts {
	held: boolean;
	reservedStageIds: ReadonlySet<string>;
}

const NO_ESCROWS: TicketEscrowFacts = { held: false, reservedStageIds: new Set() };

/** Why one stage of a ticket cannot be bought now — `projects.fn_ticket_stage_fundable`'s codes. */
export type TicketStageRefusal = "not_listed" | "passed" | "stage_finished" | "prepaid" | "held" | "unpriced";

/** The sentence a basket line says for each {@link TicketStageRefusal}. */
const STAGE_REFUSAL_SENTENCE: Readonly<Record<TicketStageRefusal, string>> = {
	not_listed: "This ticket no longer runs through this stage — remove it from your basket.",
	passed: "This ticket has moved past this stage — remove it from your basket.",
	stage_finished: "That stage has finished.",
	prepaid: "This stage is already paid for — remove it from your basket.",
	held: "This ticket is already paid for.",
	unpriced: "This ticket isn't priced yet.",
};

/** The ticket's own intensity for one stage — its `required_stages` element, Standard when unset. */
function stageIntensityOf(raw: unknown, stageId: string): TicketIntensity {
	if (!Array.isArray(raw)) return "standard";
	for (const entry of raw) {
		if (!entry || typeof entry !== "object") continue;
		const e = entry as Record<string, unknown>;
		if (e.stage_id !== stageId) continue;
		const parsed = TicketIntensity.safeParse(e.intensity);
		return parsed.success ? parsed.data : "standard";
	}
	return "standard";
}

/** The stage ids a ticket lists, in its own order (ties by list position). */
function orderedStageIds(raw: unknown): string[] {
	return listedStagesOf(raw)
		.map((s, i) => ({ s, i }))
		.sort((a, b) => a.s.order - b.s.order || a.i - b.i)
		.map(({ s }) => s.stageId);
}

/**
 * What one ticket costs in one stage — `projects.fn_ticket_stage_price` (Decision #414) via
 * {@link stageCostCents}: the stage's own price at the ticket's intensity there. A ticket carries no
 * price of its own (Decision #598).
 */
export function ticketStagePriceCents(
	ticket: Pick<TicketFact, "required_stages">,
	stage: TicketStageFact,
): number | null {
	return stageCostCents(stage.unitPriceCents, stageIntensityOf(ticket.required_stages, stage.id), {
		intensityLocked: stage.intensityLocked === true,
		lowPriceCents: stage.lowPriceCents ?? null,
		highPriceCents: stage.highPriceCents ?? null,
	});
}

/**
 * The deadline bonus a ticket's hold in one stage carries beside `priceMinor` — the twin of
 * `projects.fn_ticket_stage_bonus` (FBP DB13): {@link deadlineBonusMinor} of the price when the project
 * has the bonus terms and the stage has a due date (its own `required_stages[].due_at`, else the
 * ticket's `due_date`), else 0. `place_wallet_order` checks a ticket line's units against price +
 * bonus, so the basket must send the same figure.
 */
export function ticketStageBonusCents(
	ticket: Pick<TicketFact, "required_stages" | "due_date">,
	stageId: string,
	project: Pick<ProjectFact, "allow_deadline_bonuses">,
	priceMinor: number | null,
): number {
	if (project.allow_deadline_bonuses !== true || priceMinor === null || priceMinor <= 0) return 0;
	const stageDue = Array.isArray(ticket.required_stages)
		? (ticket.required_stages as unknown[]).some((e) =>
			!!e && typeof e === "object" && (e as Record<string, unknown>).stage_id === stageId &&
			typeof (e as Record<string, unknown>).due_at === "string" &&
			((e as Record<string, unknown>).due_at as string) !== ""
		)
		: false;
	return stageDue || !!ticket.due_date ? deadlineBonusMinor(priceMinor) : 0;
}

/**
 * Whether one stage of a ticket can be bought now, else why not — `projects.fn_ticket_stage_fundable`
 * (Decision #430), so a line says before Pay what the database would refuse at it. The stage it is
 * funded in is held; a later one it lists is prepaid. `null` while it can be bought.
 */
export function ticketStageRefusal(
	ticket: Pick<TicketFact, "current_stage_id" | "required_stages" | "payment_status">,
	stage: TicketStageFact,
	escrows: TicketEscrowFacts = NO_ESCROWS,
): TicketStageRefusal | null {
	const funding = ticketFundingStageId(ticket);
	if (stage.id !== funding) {
		const listed = orderedStageIds(ticket.required_stages);
		const at = listed.indexOf(stage.id);
		if (at < 0) return "not_listed";
		const fundingAt = funding ? listed.indexOf(funding) : -1;
		if (fundingAt >= 0 && at < fundingAt) return "passed";
	}
	if (CLOSED_STAGE.has(stage.status)) return "stage_finished";
	if (escrows.reservedStageIds.has(stage.id)) return "prepaid";
	if (stage.id === funding && (!["unpaid", "needs_funding"].includes(ticket.payment_status) || escrows.held)) {
		return "held";
	}
	const price = ticketStagePriceCents(ticket, stage);
	return price === null || price <= 0 ? "unpriced" : null;
}

/**
 * Whether ONE stage of ONE board ticket can be bought by this owner now, and what its escrow would hold
 * — the gates `projects.fund_ticket` applies at payment (Decisions #166, #430). The price is the
 * ticket's in that stage by its intensity ({@link ticketStagePriceCents}): exactly that one hold, never
 * the stage's sum. `stage` is the line's stage: the one the ticket is funded in, or a later one it lists,
 * prepaid. Nobody need hold the ticket yet: it is bought prepaid and the claim names the payee (Decision
 * #197). `closed` is `null` while it can be bought.
 */
export function ticketPurchase(
	ticket: TicketFact,
	stage: TicketStageFact | null,
	project: Pick<ProjectFact, "client_business_id" | "owner_user_id" | "currency" | "allow_deadline_bonuses">,
	owner: Pick<ResolvedOwner, "ownerType" | "ownerId" | "isEntity">,
	escrows: TicketEscrowFacts = NO_ESCROWS,
): { price: LinePrice | null; closed: string | null } {
	// A ticket off any stage has no price: only a stage prices a hold (Decision #598).
	const base = stage ? ticketStagePriceCents(ticket, stage) : null;
	// As the database holds it: the price, its deadline bonus (FBP DB13) and the service fee on the price.
	const price = base !== null && base > 0 && stage
		? heldPrice([base], project.currency, ticketStageBonusCents(ticket, stage.id, project, base))
		: null;
	const refusal = stage ? ticketStageRefusal(ticket, stage, escrows) : null;
	const closed = !paysFor(project, owner)
		? "Pay for this ticket from the account that owns its project."
		: !ticket.text_description.trim()
		? "Add a description to this ticket before it can be bought."
		: !ticketFundingStageId(ticket) || !stage
		? "Add a stage to this ticket before it can be bought."
		: refusal
		? STAGE_REFUSAL_SENTENCE[refusal]
		: null;
	return { price, closed };
}

/** The stage a ticket line is funded in — `projects.fn_ticket_funding_stage` (Decision #428). */
export function ticketFundingStageId(
	ticket: Pick<TicketFact, "current_stage_id" | "required_stages">,
): string | null {
	return fundingStageOf(ticket.current_stage_id, listedStagesOf(ticket.required_stages));
}

/** Each ticket's held base escrow and prepaid stages, read as the caller through `View escrows`. */
async function readTicketEscrows(
	session: Session,
	ticketIds: readonly string[],
): Promise<Map<string, TicketEscrowFacts>> {
	const out = new Map<string, TicketEscrowFacts>();
	if (ticketIds.length === 0) return out;
	const { data, error } = await session.db.schema("finance").from("escrows")
		.select("ticket_id, project_stage_id, status, revision_id")
		.in("ticket_id", [...new Set(ticketIds)])
		.in("status", ["held", "reserved"]);
	if (error) throw new Error(`finance.escrows read failed: ${error.message}`);
	const rows = (data ?? []) as {
		ticket_id: string;
		project_stage_id: string;
		status: string;
		revision_id: string | null;
	}[];
	for (const row of rows) {
		if (row.revision_id) continue;
		const facts = out.get(row.ticket_id) ?? { held: false, reservedStageIds: new Set<string>() };
		const reserved = new Set(facts.reservedStageIds);
		if (row.status === "reserved") reserved.add(row.project_stage_id);
		out.set(row.ticket_id, { held: facts.held || row.status === "held", reservedStageIds: reserved });
	}
	return out;
}
// #endregion

// #region Resolution
/** Everything one line's projection needs, resolved once. */
interface LineFacts {
	purchasable: Purchasable | null;
	stage: StageFact | null;
	/** The owning project's slug for a service ticket's stage (its board). */
	boardProjectSlug: string | null;
	/** Why the line cannot be bought today; `null` while it can. */
	closed: string | null;
	/**
	 * The one ticket a ticket line buys, its price now (Decision #166) and the name of whoever holds it
	 * (`null` for a team seat or an unreadable profile); `null` for any other line.
	 */
	ticket?: { fact: TicketFact; price: LinePrice | null; payeeName: string | null } | null;
	/** A paid revision line's price now (Decision #167); `null` for any other line. */
	revision?: { price: LinePrice | null } | null;
	/** A quote offer line's price, the offer's own (Decision #458; CK7); `null` for any other line. */
	offer?: { price: LinePrice | null } | null;
	/** A paid consultation's price at its slot and its length (SCH-WP6); `null` for any other line. */
	call?: { price: LinePrice | null; minutes: number | null } | null;
}

/** `scheduling.get_paid_call_quote` as a paid call's basket line reads it. */
interface CallQuote {
	offered: boolean;
	payable: boolean;
	fee_amount_minor: number | string | null;
	fee_currency: string | null;
	duration_minutes: number | null;
}

/**
 * Each paid consultation line's quote at its own slot (`scheduling.get_paid_call_quote`): whether the
 * host can take it now, its price there and its length — the figures `finance.place_wallet_order`
 * checks the buyer's against. `null` for a schedule the caller may not read. One read per line: a
 * basket holds a handful.
 */
async function readCallQuotes(
	session: Session,
	lines: readonly Pick<LineRow, "id" | "item_id" | "scheduled_at">[],
): Promise<Map<string, CallQuote | null>> {
	const quotes = new Map<string, CallQuote | null>();
	await Promise.all(lines.map(async (line) => {
		const { data, error } = await session.db.schema("scheduling").rpc("get_paid_call_quote", {
			p_schedule: line.item_id,
			p_starts_at: line.scheduled_at,
		});
		if (error) throw new Error(`scheduling.get_paid_call_quote failed: ${error.message}`);
		quotes.set(line.id, (data as CallQuote | null) ?? null);
	}));
	return quotes;
}

/** Why a paid consultation cannot be bought now, or `null` while it can. */
function callClosed(quote: CallQuote | null): string | null {
	if (!quote || !quote.offered) return "This provider no longer offers paid consultations.";
	if (!quote.payable) return "This provider can't take paid consultations right now.";
	return null;
}

/** The price a quote names, or `null` when it names none. */
function callPrice(quote: CallQuote | null): LinePrice | null {
	const minor = quote?.fee_amount_minor == null ? null : Number(quote.fee_amount_minor);
	return minor !== null && minor > 0 && quote?.fee_currency
		? heldPrice([minor], quote.fee_currency.toUpperCase())
		: null;
}

/**
 * A paid consultation as a line shows it: no listing, so its face is the host's own, from what the
 * booking service wrote on the line (`hostName`, `hostHandle`) — display only, never money.
 */
function callPurchasable(
	line: Pick<LineRow, "item_id" | "title" | "metadata">,
	closed: string | null,
): Purchasable {
	const meta = line.metadata ?? {};
	const handle = typeof meta.hostHandle === "string" ? meta.hostHandle.replace(/^@+/, "") : null;
	const name = typeof meta.hostName === "string" ? meta.hostName : handle ? `@${handle}` : null;
	return {
		family: "call",
		uuid: line.item_id,
		slug: line.item_id,
		type: "services",
		title: clip(line.title || "Paid consultation", 200),
		thumbnail: null,
		sellerHandle: handle ? clip(handle, 60) : null,
		sellerName: name ? clip(name, 120) : null,
		href: handle ? clip(`/@${encodeURIComponent(handle)}`, 200) : null,
		closed,
	};
}

/**
 * A quote offer as the basket line that buys it reads it, with its request's state (Decision #458).
 * RLS lets the offer's two parties read both rows; anyone else reads nothing, so the line closes.
 */
export interface QuoteOfferFact {
	id: string;
	status: string;
	priceCents: number;
	currency: string;
	expiresAt: string;
	supersededBy: string | null;
	requestStatus: string | null;
	requesterId: string | null;
	blueprintId: string | null;
}

/** The offer id a basket line carries (`metadata.quoteOfferId`), or `null` for any other line. */
export function quoteOfferIdOf(meta: unknown): string | null {
	if (typeof meta !== "object" || meta === null) return null;
	const id = (meta as { quoteOfferId?: unknown }).quoteOfferId;
	return typeof id === "string" && id !== "" ? id : null;
}

/** Offers by id, each with its request's state, read as the caller. */
async function readQuoteOffers(
	session: Session,
	ids: readonly string[],
): Promise<Map<string, QuoteOfferFact>> {
	const out = new Map<string, QuoteOfferFact>();
	const wanted = [...new Set(ids)].filter((id) => /^[0-9a-f-]{36}$/i.test(id));
	if (wanted.length === 0) return out;
	const offers = await session.db.schema("marketplace").from("quote_offers")
		.select("id, quote_request_id, status, price_cents, currency, expires_at, superseded_by")
		.in("id", wanted);
	if (offers.error) {
		throw new Error(`marketplace.quote_offers read failed: ${offers.error.message}`);
	}
	const rows = (offers.data ?? []) as {
		id: string;
		quote_request_id: string;
		status: string;
		price_cents: number | string;
		currency: string;
		expires_at: string;
		superseded_by: string | null;
	}[];
	if (rows.length === 0) return out;
	const requests = await session.db.schema("marketplace").from("quote_requests")
		.select("id, status, requester_user_id, blueprint_id")
		.in("id", [...new Set(rows.map((r) => r.quote_request_id))]);
	if (requests.error) {
		throw new Error(`marketplace.quote_requests read failed: ${requests.error.message}`);
	}
	const byId = new Map(
		((requests.data ?? []) as {
			id: string;
			status: string;
			requester_user_id: string;
			blueprint_id: string;
		}[]).map((r) => [r.id, r]),
	);
	for (const row of rows) {
		const request = byId.get(row.quote_request_id);
		out.set(row.id, {
			id: row.id,
			status: row.status,
			priceCents: Number(row.price_cents),
			currency: row.currency.toUpperCase(),
			expiresAt: row.expires_at,
			supersededBy: row.superseded_by,
			requestStatus: request?.status ?? null,
			requesterId: request?.requester_user_id ?? null,
			blueprintId: request?.blueprint_id ?? null,
		});
	}
	return out;
}

/** What a buyer reads on a quote offer line that checkout would refuse. */
export const QUOTE_LINE_CLOSED = {
	gone: "This offer is no longer available — remove it from your basket.",
	personal: "Buy this offer from your personal account.",
	expired: "This offer has expired — withdraw the request and ask the seller for a new quote.",
} as const;

/**
 * The price and availability of a basket line that buys a quote offer, the twin of
 * `finance.place_wallet_order`'s offer branch (CK7): the offer's own price, in its currency, while the
 * offer is the buyer's own, accepted, not superseded and for this listing, and not past its expiry —
 * the seller's expiry bounds payment as well as acceptance (owner ruling A). Pure.
 */
export function quoteOfferPurchase(
	offer: QuoteOfferFact | null,
	line: { item_type: PurchasableItemKind; item_id: string; metadata?: unknown },
	owner: Pick<ResolvedOwner, "ownerType" | "ownerId">,
	now: number = Date.now(),
): { price: LinePrice | null; closed: string | null } {
	if (owner.ownerType !== "user" && owner.ownerType !== "freelancer") {
		return { price: null, closed: QUOTE_LINE_CLOSED.personal };
	}
	if (
		!offer || line.item_type !== "one_off_service" || offer.status !== "accepted" ||
		offer.requestStatus !== "accepted" || offer.supersededBy !== null ||
		offer.requesterId !== owner.ownerId || offer.blueprintId !== line.item_id
	) {
		return { price: null, closed: QUOTE_LINE_CLOSED.gone };
	}
	// A deadline bonus the buyer added on accepting (Decisions #468 (B), #582 (a) ruled A): the offer's
	// one milestone holds its floored bonus beside the price, as place_wallet_order charges it.
	const bonus = typeof line.metadata === "object" && line.metadata !== null &&
			(line.metadata as { deadlineBonus?: unknown }).deadlineBonus === true
		? deadlineBonusMinor(offer.priceCents)
		: 0;
	const price = heldPrice([offer.priceCents], offer.currency, bonus);
	if (Date.parse(offer.expiresAt) <= now) return { price, closed: QUOTE_LINE_CLOSED.expired };
	return { price, closed: null };
}

/** Paid revision rounds by id. RLS lets the project's reviewers read them. */
async function readRevisions(session: Session, ids: readonly string[]): Promise<RevisionFact[]> {
	if (ids.length === 0) return [];
	const { data, error } = await session.db.schema("projects").from("stage_revision_requests")
		.select(REVISION_COLS)
		.in("id", [...ids]);
	if (error) throw new Error(`projects.stage_revision_requests read failed: ${error.message}`);
	return (data ?? []) as unknown as RevisionFact[];
}

/** Tickets by id or slug. */
async function readTickets(
	session: Session,
	column: "id" | "slug",
	values: readonly string[],
): Promise<TicketFact[]> {
	if (values.length === 0) return [];
	const { data, error } = await session.db.schema("projects").from("tickets")
		.select(TICKET_COLS)
		.in(column, [...values]);
	if (error) throw new Error(`projects.tickets read failed: ${error.message}`);
	return (data ?? []) as unknown as TicketFact[];
}

/** The resolution maps for a set of lines. */
interface Resolved {
	facts: Map<string, LineFacts>;
	/** Parent (engagement) id → the face a group or derived list shows. */
	parents: Map<string, Parent>;
}

/** An engagement a group of lines rolls up to. */
interface Parent {
	id: string;
	title: string;
	sellerName: string | null;
	href: string | null;
	thumbnail: string | null;
	type: Purchasable["type"];
}

/** Resolve every line's purchasable, stage and availability in a handful of set reads. */
async function resolveLines(session: Session, lines: readonly LineRow[]): Promise<Resolved> {
	const { catalog, owner } = session;
	const projectIds = new Set<string>();
	const stageIds = new Set<string>();
	for (const line of lines) {
		if (FAMILY[line.item_type] === "project") projectIds.add(line.item_id);
		if (line.stage_id) stageIds.add(line.stage_id);
	}

	const revisions = await readRevisions(
		session,
		lines.flatMap((line) => (line.revision_id ? [line.revision_id] : [])),
	);
	const revisionById = new Map(revisions.map((r) => [r.id, r]));

	const tickets = await readTickets(
		session,
		"id",
		lines.flatMap((line) => (line.ticket_id ? [line.ticket_id] : [])),
	);
	const ticketById = new Map(tickets.map((t) => [t.id, t]));
	const escrowsByTicket = await readTicketEscrows(session, tickets.map((t) => t.id));
	const callQuotes = await readCallQuotes(
		session,
		lines.filter((line) => FAMILY[line.item_type] === "call"),
	);
	const offerById = await readQuoteOffers(
		session,
		lines.flatMap((line) => {
			const id = quoteOfferIdOf(line.metadata);
			return id ? [id] : [];
		}),
	);
	// A ticket line staged before stages were bought one by one names none: it buys the funding stage.
	const lineStageId = (line: LineRow): string | null => {
		if (line.stage_id || !line.ticket_id) return line.stage_id;
		const fact = ticketById.get(line.ticket_id);
		return fact ? ticketFundingStageId(fact) : null;
	};
	for (const line of lines) {
		const id = lineStageId(line);
		if (id) stageIds.add(id);
	}

	const stages = await readStages(session, "id", [...stageIds]);
	const stageById = new Map(stages.map((s) => [s.id, s]));
	// A service ticket's stage lives on the buyer's own project — read it too, for its board slug.
	for (const stage of stages) projectIds.add(stage.projectId);
	const projects = await readProjects(session, "id", [...projectIds]);
	const projectById = new Map(projects.map((p) => [p.id, p]));
	// Who a ticket line funds, for the drawer's "Funds {freelancer} to start {ticket}". A failed read
	// degrades to no name, never to a wrong one.
	const payees = await fetchPartyRows(session.db, tickets.map((t) => t.current_assignee_id));
	const payeeOf = (id: string | null): string | null => {
		const row = id ? payees?.get(id) : undefined;
		if (!row) return null;
		const full = [row.first_name, row.last_name].map((p) => p?.trim() ?? "").filter(Boolean)
			.join(" ");
		return clip(full || row.username?.trim() || "", 120) || null;
	};

	const facts = new Map<string, LineFacts>();
	const parents = new Map<string, Parent>();

	for (const line of lines) {
		const family = FAMILY[line.item_type];
		let purchasable: Purchasable | null = null;
		const callQuote = family === "call" ? callQuotes.get(line.id) ?? null : null;
		if (family === "call") {
			purchasable = callPurchasable(line, callClosed(callQuote));
		} else if (family === "project") {
			// A paid revision line names its round, not a project; the project is its stage's.
			const project = projectById.get(
				line.revision_id ? stageById.get(line.stage_id ?? "")?.projectId ?? "" : line.item_id,
			);
			purchasable = project ? projectPurchasable(project, owner, catalog) : null;
		} else if (catalog) {
			purchasable = listingPurchasable(catalog, family, line.item_id);
		}

		const stageId = lineStageId(line);
		const stage = stageId ? stageById.get(stageId) ?? null : null;
		const stageProject = stage ? projectById.get(stage.projectId) ?? null : null;

		// A quote offer may answer any listing its seller sells and is bought as a One-Off all the same
		// (Decision #458 (a)), so its line is judged by the offer, never by the listing's model.
		const offerId = quoteOfferIdOf(line.metadata);
		const offer = offerId ? quoteOfferPurchase(offerById.get(offerId) ?? null, line, owner) : null;

		let closed: string | null = null;
		if (!purchasable) {
			closed = family !== "project" && !catalog
				? "We couldn't check this listing right now."
				: family === "project"
				? "That project is no longer available to you."
				: "This listing is no longer available.";
		} else if (purchasable.closed) {
			closed = purchasable.closed;
		} else if (offer) {
			closed = offer.closed;
		} else if (
			family === "service" && purchasable.blueprint &&
			SERVICE_MODEL[line.item_type] !== purchasable.blueprint.delivery_model
		) {
			closed = "This listing is no longer sold this way.";
		}

		if (!closed && itemKindMeta(line.item_type).needsStage && line.stage_id) {
			if (!stage) closed = "That stage no longer exists.";
			else if (CLOSED_STAGE.has(stage.status)) closed = "That stage has finished.";
		}
		if (!closed && line.scheduled_at && Date.parse(line.scheduled_at) <= Date.now()) {
			closed = "That time has passed — pick a new one.";
		}

		let ticket: LineFacts["ticket"] = null;
		if (line.ticket_id) {
			const fact = ticketById.get(line.ticket_id);
			const project = purchasable?.project;
			if (!fact || !project || fact.project_id !== project.id) {
				closed ??= "That ticket no longer exists.";
			} else {
				const bought = ticketPurchase(fact, stage, project, owner, escrowsByTicket.get(fact.id));
				closed ??= bought.closed;
				ticket = { fact, price: bought.price, payeeName: payeeOf(fact.current_assignee_id) };
			}
		}

		let revision: LineFacts["revision"] = null;
		if (line.revision_id) {
			const fact = revisionById.get(line.revision_id);
			const project = purchasable?.project;
			if (!fact || !project || fact.project_stage_id !== line.stage_id) {
				closed ??= "That revision no longer exists.";
			} else {
				const bought = revisionPurchase(fact, project, owner);
				closed ??= bought.closed;
				revision = { price: bought.price };
			}
		}

		facts.set(line.id, {
			purchasable,
			stage,
			boardProjectSlug: line.item_type === "service_ticket" ? stageProject?.slug ?? null : null,
			closed,
			ticket,
			revision,
			offer: offer ? { price: offer.price } : null,
			call: family === "call"
				? { price: callPrice(callQuote), minutes: callQuote?.duration_minutes ?? null }
				: null,
		});

		if (purchasable && !parents.has(purchasable.slug)) {
			parents.set(purchasable.slug, {
				id: purchasable.slug,
				title: purchasable.title,
				sellerName: purchasable.sellerName,
				href: purchasable.href,
				thumbnail: purchasable.thumbnail,
				type: purchasable.type,
			});
		}
	}
	return { facts, parents };
}
// #endregion

// #region Projection
/** `Tue 12 Aug · 14:00–15:00` in the slot's own zone; the start alone when no length is stated. */
function slotLabel(iso: string, timezone: string | null, minutes: number | null): string {
	const ms = Date.parse(iso);
	const zone = timezone || "UTC";
	const safe = (fn: () => string): string => {
		try {
			return fn();
		} catch {
			return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
		}
	};
	const day = safe(() =>
		new Intl.DateTimeFormat("en-GB", {
			weekday: "short",
			day: "numeric",
			month: "short",
			timeZone: zone,
		}).format(new Date(ms))
	);
	const at = (t: number) =>
		safe(() =>
			new Intl.DateTimeFormat("en-GB", {
				hour: "2-digit",
				minute: "2-digit",
				hour12: false,
				timeZone: zone,
			}).format(new Date(t))
		);
	const range = minutes && minutes > 0 ? `${at(ms)}–${at(ms + minutes * 60_000)}` : at(ms);
	return clip(`${day} · ${range}`, 80);
}

/**
 * A set-session block line's sittings (Decision #453): the block's size from its listing, and the
 * times the buyer chose — the line's own `scheduled_at`, then `metadata.laterStarts` — each labelled in
 * the line's zone. `null` for anything that is not a block of two or more.
 */
function sittingsOf(
	line: Pick<LineRow, "item_type" | "scheduled_at" | "timezone" | "metadata">,
	total: number | null,
	minutes: number | null,
	plan: unknown,
): SittingSchedule | null {
	if (line.item_type !== "set_session" || !total || total < 2 || !line.scheduled_at) return null;
	const first = new Date(line.scheduled_at).toISOString();
	const starts = scheduledSittingStarts(first, line.metadata?.laterStarts, Math.min(total, 52));
	if (starts.length === 0) return null;
	return {
		total: Math.min(total, 52),
		scheduled: starts.map((at, i) => ({
			at,
			label: slotLabel(
				at,
				line.timezone,
				minutes === null ? null : sittingMinutes(parseSessionPlan(plan), i, minutes),
			),
		})),
	};
}

/** `Stage 2 · Concept routes`. */
function stageLabelOf(stage: StageFact): string {
	return clip(`Stage ${stage.position} · ${stage.name}`, 120);
}

/** The engagement keys a basket line is narrowed and grouped on. */
export interface EngagementKeys {
	projectId?: string;
	serviceId?: string;
}

/**
 * A line's engagement keys, from what it buys and never from stored metadata: a project's slug as
 * `projectId`; a service's or a product's slug as `serviceId`, the token Buy Now narrows on
 * (`?service_id=svc-…` / `prd-…`). A paid revision is bought on its own from the review, so its round
 * id is its `serviceId`, while it still groups under its project.
 */
export function engagementKeysOf(
	purchasable: { family: Family; slug: string } | null | undefined,
	revisionId: string | null,
): EngagementKeys {
	const keys: EngagementKeys = {};
	if (purchasable?.family === "project") keys.projectId = purchasable.slug;
	else if (purchasable) keys.serviceId = purchasable.slug;
	if (revisionId) keys.serviceId = revisionId;
	return keys;
}

/** Project one stored line into the SSOT's {@link BasketItem}, in the session's display currency. */
function toItem(line: LineRow, facts: LineFacts, money: MoneyProjector): BasketItem {
	const { purchasable: p, stage } = facts;
	const meta = itemKindMeta(line.item_type);

	// The price comes from the listing as it stands now; the row's own figure only stands in for a
	// listing that can no longer be priced, and such a line is never payable.
	// A ticket line is priced from its ticket (its own price, else its stage's) — never the project's.
	// A quote offer line is priced from its offer — never its listing's milestones (CK7).
	const current = line.revision_id
		? facts.revision?.price ?? null
		: line.ticket_id
		? facts.ticket?.price ?? null
		: facts.offer
		? facts.offer.price
		: facts.call
		? facts.call.price
		: p
		? unitPriceOf(line.item_type, p, stage, line.seats, line.metadata)
		: null;
	let closed = facts.closed ?? (current ? priceRefusal(current) : "This isn't priced yet.");
	const unitSource: LinePrice = current ??
		productPrice(Number(line.unit_price_minor) || 0, line.currency);
	if (!closed && !money.canConvert(unitSource.currency)) {
		closed = `We can't show this price in ${money.display} right now.`;
	}
	const unit = money.price(unitSource.minor, unitSource.currency);

	const storedDiscount = Number(line.discount_amount_minor) || 0;
	const discountMinor = storedDiscount > 0 && money.canConvert(line.currency)
		? Math.min(money.convertMinor(storedDiscount, line.currency), unit.minor * line.quantity)
		: 0;
	// Already converted and clamped to the line, so it is a DERIVED figure in the display currency.
	const discount = money.derived(discountMinor);
	/*
	 * A converted line keeps its origin (N10): the line's own total in the currency it is listed in, so
	 * the figure is marked `≈` and says what it was priced at. Disclosure only: the line's figure stays
	 * the converted unit times the quantity, less the discount, exactly as before. A discount stored in
	 * another currency cannot be stated in the listing's, so that line states no origin.
	 */
	const discountInSource = storedDiscount > 0 ? line.currency === unitSource.currency : true;
	const sourceTotal = unitSource.minor * line.quantity;
	const sourceNet = Math.max(0, sourceTotal - Math.min(storedDiscount, sourceTotal));
	const lineOrigin = unit.origin && discountInSource
		? money.price(sourceNet, unitSource.currency).origin
		: null;
	const lineTotal = {
		...money.derived(unit.minor * line.quantity - discount.minor),
		origin: lineOrigin,
	};
	// The service fee is worked out in the listing's own currency, where its cap is stated, then converted.
	const sourceFee = unitSource.clientFeeMinor * line.quantity;
	const clientFee = money.price(sourceFee, unitSource.currency);
	const original = line.original_price_minor !== null && money.canConvert(line.currency)
		? money.price(Number(line.original_price_minor), line.currency)
		: null;

	const stageLabel = stage ? stageLabelOf(stage) : null;
	const listingMinutes = facts.call?.minutes ?? p?.blueprint?.session_minutes ?? null;
	// The first sitting's own length (SC10), which is what `scheduled_at` books.
	const sessionMinutes = listingMinutes === null
		? null
		: sittingMinutes(parseSessionPlan(p?.blueprint?.session_plan), 0, listingMinutes);
	const metadata: Record<string, unknown> = {
		...(line.metadata ?? {}),
		sourceType: p?.type ?? "unknown",
	};
	// The engagement keys are DERIVED here and win over anything stored: they are what the checkout
	// narrows and groups on, and a stored value is one the buyer could have written.
	delete metadata.projectId;
	delete metadata.serviceId;
	delete metadata.boardProjectId;
	delete metadata.payeeName;
	if (facts.ticket?.payeeName) metadata.payeeName = facts.ticket.payeeName;
	Object.assign(metadata, engagementKeysOf(p, line.revision_id));
	if (facts.boardProjectSlug) metadata.boardProjectId = facts.boardProjectSlug;
	if (line.item_type === "set_session" && p?.blueprint) {
		metadata.sessions = Math.max(1, p.blueprint.session_count ?? 1);
	}

	return {
		id: line.id,
		basketId: line.basket_id,
		itemType: line.item_type,
		itemId: line.revision_id ?? p?.slug ?? line.item_id,
		stageId: stage?.slug ?? line.stage_id,
		ticketId: facts.ticket?.fact.slug ?? line.ticket_id,
		revisionId: line.revision_id,
		title: clip(
			facts.ticket?.fact.title ?? (line.revision_id ? null : p?.title) ?? line.title ??
				"Unavailable item",
			200,
		) || "Unavailable item",
		subtitle: line.subtitle ? clip(line.subtitle, 200) : (stageLabel ?? meta.label),
		unitPrice: unit,
		quantity: line.quantity,
		discountCode: line.discount_code ? clip(line.discount_code, 40) : null,
		discountAmount: discount,
		lineTotal,
		clientFee,
		buyerTotal: {
			...money.derived(lineTotal.minor + clientFee.minor),
			origin: lineOrigin ? money.price(sourceNet + sourceFee, unitSource.currency).origin : null,
		},
		isSelectedForCheckout: line.is_selected_for_checkout,
		savedForLater: line.saved_for_later,
		destinationEmail: line.destination_email,
		metadata,
		createdAt: new Date(line.created_at).toISOString(),
		updatedAt: new Date(line.updated_at).toISOString(),
		thumbnail: p?.thumbnail ?? null,
		sellerHandle: p?.sellerHandle ?? null,
		sellerName: p?.sellerName ?? null,
		href: p?.href ?? null,
		originalPrice: original,
		licence: p?.product ? clip(p.product.licence, 80) : null,
		format: p?.product ? clip(p.product.format, 80) : null,
		scheduledAt: line.scheduled_at ? new Date(line.scheduled_at).toISOString() : null,
		scheduledLabel: line.scheduled_at
			? slotLabel(line.scheduled_at, line.timezone, sessionMinutes)
			: null,
		timezone: line.timezone,
		sittings: sittingsOf(
			line,
			p?.blueprint?.session_count ?? null,
			listingMinutes,
			p?.blueprint?.session_plan,
		),
		stageLabel,
		seats: line.seats,
		available: closed === null,
		unavailableReason: closed ? clip(closed, 200) : null,
	};
}

/** The plural noun a group's caption counts in. */
function groupNoun(group: PurchasableItemGroup, count: number): string {
	const one = group === "product" ? "download" : group === "session" ? "booking" : "line";
	return `${count} ${one}${count === 1 ? "" : "s"}`;
}

/** Which engagement a line groups under, and which narrowing param addresses it. */
function engagementOf(item: BasketItem): { id: string; param: "project_id" | "service_id" } {
	const projectId = typeof item.metadata.projectId === "string" ? item.metadata.projectId : null;
	if (projectId) return { id: projectId, param: "project_id" };
	const serviceId = typeof item.metadata.serviceId === "string" ? item.metadata.serviceId : null;
	return serviceId
		? { id: serviceId, param: "service_id" }
		: { id: item.itemId, param: "service_id" };
}

/**
 * Categorise a basket's lines. A group is an INDEX over `items` (ids, never nested rows), and its
 * subtotal is the SSOT's {@link basketTotal} — what the buyer pays for its lines, service fee included.
 */
function buildGroups(
	items: readonly BasketItem[],
	parents: ReadonlyMap<string, Parent>,
	money: MoneyProjector,
): BasketGroup[] {
	const order: string[] = [];
	const buckets = new Map<string, BasketItem[]>();
	for (const item of items) {
		if (item.savedForLater) continue;
		const meta = itemKindMeta(item.itemType);
		const key = meta.group === "product" ? "product" : `${meta.group}:${engagementOf(item).id}`;
		if (!buckets.has(key)) {
			buckets.set(key, []);
			order.push(key);
		}
		buckets.get(key)!.push(item);
	}

	return order.slice(0, 40).map((key) => {
		const rows = buckets.get(key)!;
		const group = itemKindMeta(rows[0].itemType).group;
		const parentId = key === "product" ? null : key.slice(key.indexOf(":") + 1);
		const parent = parentId ? parents.get(parentId) : undefined;
		const label = key === "product" ? "Digital downloads" : (parent?.title ?? rows[0].title);
		const seller = parent?.sellerName ?? rows[0].sellerName;
		return {
			id: `bg-${key.replace(/[^a-z0-9]+/gi, "-")}`.slice(0, 120),
			group,
			label: clip(label, 120),
			caption: clip(
				seller ? `${groupNoun(group, rows.length)} · ${seller}` : groupNoun(group, rows.length),
				160,
			),
			itemIds: rows.map((r) => r.id),
			itemCount: rows.length,
			selectedCount: rows.filter((r) => r.isSelectedForCheckout).length,
			subtotal: money.derived(basketTotal(rows)),
			href: parent?.href ?? null,
		};
	});
}

/** Project a basket row (or the virtual default) into the SSOT's {@link Basket}. */
function toBasket(
	row: BasketRow | null,
	items: readonly BasketItem[],
	parents: ReadonlyMap<string, Parent>,
	session: Session,
): Basket {
	const { owner, money } = session;
	const discounts = applyDiscounts(items, 0);
	const active = items.filter((i) => !i.savedForLater);
	const now = new Date().toISOString();
	return {
		id: row?.id ?? DEFAULT_BASKET_ID,
		ownerType: owner.ownerType,
		ownerId: owner.ownerId,
		name: clip(row?.name ?? "Main Basket", 120),
		isDefault: row?.is_default ?? true,
		currency: money.display,
		items: [...items],
		groups: buildGroups(items, parents, money),
		subtotal: money.derived(basketSubtotal(items)),
		creatorDiscounts: money.derived(discounts.creatorDiscountMinor),
		net: money.derived(discounts.netMinor),
		clientFee: money.derived(basketClientFee(items)),
		total: money.derived(basketTotal(items)),
		itemCount: active.length,
		selectedCount: items.filter(isCheckoutEligible).length,
		savedForLaterCount: items.filter((i) => i.savedForLater).length,
		unavailableCount: active.filter((i) => !i.available).length,
		createdAt: row ? new Date(row.created_at).toISOString() : now,
		updatedAt: row ? new Date(row.updated_at).toISOString() : now,
	};
}
// #endregion

// #region The whole-account read
/** One owner's baskets, every live line projected, and the facts behind them. */
export interface AccountBaskets {
	owner: ResolvedOwner;
	money: MoneyProjector;
	rows: BasketRow[];
	/** Projected lines by basket id. */
	itemsByBasket: Map<string, BasketItem[]>;
	parents: Map<string, Parent>;
}

/**
 * Read every basket the owner keeps and project every live line in them — one pass that the basket,
 * the lane's lists and the derived views all read, so no two of them can disagree about a line.
 *
 * The display currency falls back to the lines' own currency when the requested one cannot be reached
 * from all of them (an FX table that failed to load), rather than totalling mixed currencies.
 */
async function readAccount(session: Session): Promise<AccountBaskets> {
	const rows = await readBaskets(session);
	const lines = await readLines(session, rows.map((r) => r.id));

	const currencies = new Set(lines.map((l) => l.currency.toUpperCase()));
	if (
		lines.length > 0 && [...currencies].some((c) => !session.money.canConvert(c)) &&
		currencies.size === 1
	) {
		const only = [...currencies][0];
		session.money = await moneyProjector(only, session.money.locale);
		session.owner = { ...session.owner, display: session.money.display };
	}

	const { facts, parents } = await resolveLines(session, lines);
	const itemsByBasket = new Map<string, BasketItem[]>();
	for (const row of rows) itemsByBasket.set(row.id, []);
	for (const line of lines) {
		const f = facts.get(line.id);
		if (!f) continue;
		itemsByBasket.get(line.basket_id)?.push(toItem(line, f, session.money));
	}
	return {
		owner: session.owner,
		money: session.money,
		rows,
		itemsByBasket,
		parents,
	};
}

/** The basket a query targets: the named one when it belongs to the owner, else the default. */
function targetRow(rows: readonly BasketRow[], basketId: string | null | undefined): BasketRow | null {
	if (basketId) {
		const found = rows.find((r) => r.id === basketId);
		if (found) return found;
	}
	return rows.find((r) => r.is_default) ?? rows[0] ?? null;
}

/** Whether an id addresses a SERVER-DERIVED list rather than a stored basket. */
export function isDerivedListId(id: string | null | undefined): boolean {
	return typeof id === "string" && (id.startsWith("ticket:") || id.startsWith("session:"));
}

/** Every line across the account, projected. */
function everyItem(account: AccountBaskets): BasketItem[] {
	return account.rows.flatMap((row) => account.itemsByBasket.get(row.id) ?? []);
}

/**
 * A derived list AS a basket: every line for one engagement, across every basket and shelf. A VIEW —
 * it spans all baskets, includes parked lines (surfaced unparked, because a view has no shelf of its
 * own to file them under), and is never checkout-eligible as a basket.
 */
function derivedBasketOf(account: AccountBaskets, listId: string, session: Session): Basket {
	const kind = listId.slice(0, listId.indexOf(":"));
	const parentId = listId.slice(listId.indexOf(":") + 1);
	const items = everyItem(account)
		.filter((item) => {
			const meta = itemKindMeta(item.itemType);
			const belongs = kind === "ticket" ? meta.needsStage : meta.needsSchedule;
			return belongs && engagementOf(item).id === parentId;
		})
		.map((item) => (item.savedForLater ? { ...item, savedForLater: false } : item));
	const parent = account.parents.get(parentId);
	const basket = toBasket(null, items, account.parents, session);
	return {
		...basket,
		id: listId,
		name: clip(parent?.title ?? items[0]?.title ?? "Everything for this engagement", 120),
		isDefault: false,
		savedForLaterCount: 0,
		itemCount: items.length,
	};
}

/** The resolved basket for a read: a stored one, the virtual default, or a derived view. */
function basketOf(account: AccountBaskets, basketId: string | null | undefined, session: Session): Basket {
	if (isDerivedListId(basketId)) return derivedBasketOf(account, basketId as string, session);
	const row = targetRow(account.rows, basketId);
	return toBasket(row, row ? account.itemsByBasket.get(row.id) ?? [] : [], account.parents, session);
}

/** Every basket the owner keeps, the default pinned first. */
function summariesOf(account: AccountBaskets): BasketSummary[] {
	const { owner, money } = account;
	if (account.rows.length === 0) {
		return [{
			id: DEFAULT_BASKET_ID,
			name: "Main Basket",
			isDefault: true,
			ownerType: owner.ownerType,
			ownerId: owner.ownerId,
			itemCount: 0,
			subtotal: money.derived(0),
			updatedAt: new Date().toISOString(),
		}];
	}
	return account.rows.map((row) => {
		const items = account.itemsByBasket.get(row.id) ?? [];
		return {
			id: row.id,
			name: clip(row.name, 120),
			isDefault: row.is_default,
			ownerType: owner.ownerType,
			ownerId: owner.ownerId,
			itemCount: items.filter((i) => !i.savedForLater).length,
			subtotal: money.derived(basketTotal(items)),
			updatedAt: new Date(row.updated_at).toISOString(),
		};
	}).sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}
// #endregion

// #region Promo
/** The database's answer for one code (`finance.resolve_promo_code`). */
interface PromoJson {
	found: boolean;
	code: string;
	label?: string;
	kind?: "percent" | "flat";
	value_bp?: number | null;
	value_minor?: number | string | null;
	currency?: string | null;
	/** Whether the code's seller funds it (Decision #485); a platform code's is the platform's. */
	seller_funded?: boolean;
	/** The named products the code discounts: a seller's code only that seller's. */
	covers?: string[] | null;
	valid: boolean;
	reason: string | null;
}

/** Why a promo code never applies beside an escrow line — the promo's refusal and Pay's blocker alike. */
export const PROMO_NOT_APPLICABLE =
	"Promo codes don't apply to project tickets, revisions, seats or sessions — remove the code to pay for them.";

/**
 * Whether a line is escrow rather than a sale: a board ticket (Decision #166), a paid revision round
 * (#167), a cohort seat (#171), a 1-1 session or block (#211), a One-Off or Task (#457) or a paid
 * consultation (SCH-WP6) — the kinds `finance.place_wallet_order` holds as escrow instead of crediting
 * a seller.
 */
function isEscrowLine(item: BasketItem): boolean {
	return !!item.ticketId || item.itemType === "paid_revision" ||
		item.itemType === "course_group_session" || item.itemType === "service_session" ||
		item.itemType === "set_session" || item.itemType === "one_off_service" ||
		item.itemType === "single_service_task" || item.itemType === "discovery_call";
}

/**
 * The first line being paid for that no promo code can discount, or `null`. An escrow line is the
 * provider's whole price, so a saving on it is one nobody funds: `finance.place_wallet_order` refuses a
 * code beside one, and PRODUCT_SPEC says a ticket line is never discounted. The one rule behind both the
 * promo's refusal ({@link resolvePromo}) and Pay's `promo_not_applicable` blocker, so a code is refused
 * before any card is charged rather than after (audits/finance.md CO8).
 */
export function promoExcludedLine(items: readonly BasketItem[]): BasketItem | null {
	return items.find((item) => isCheckoutEligible(item) && isEscrowLine(item)) ?? null;
}

/**
 * Resolve what a code is worth against a set of lines, in the display currency.
 *
 * The database says which of the basket's products the code discounts (`covers`): a seller's code only
 * that seller's (Decision #485), a platform code all of them. The code is valued on those lines alone,
 * exactly as `finance.place_wallet_order` shares it at commit, so the saving shown is the one charged.
 *
 * The raw saving is computed here; the CLAMP is the SSOT's — {@link applyDiscounts} caps a promo at
 * what is left after creator discounts, so a code worth more than the basket reduces it to zero rather
 * than minting a credit. The returned figure is the clamped one: the buyer is shown the saving they
 * actually get. Beside an escrow line ({@link promoExcludedLine}) no code applies, whatever it is worth,
 * so it is refused before it is looked up.
 */
async function resolvePromo(
	session: Session,
	code: string | null,
	items: readonly BasketItem[],
): Promise<ResolvedPromo | null> {
	if (!code || !code.trim()) return null;
	if (promoExcludedLine(items)) {
		const typed = clip(code.trim().toUpperCase(), 40);
		return {
			code: typed,
			label: typed,
			valid: false,
			amount: session.money.derived(0),
			message: PROMO_NOT_APPLICABLE,
		};
	}
	// The account the basket pays from, so a code it has already used up is refused here as checkout
	// refuses it (`promo_already_used`, FBP DB19). The door takes and answers product ids, while a
	// line names its product by its `prd-…` slug (Decision #88), so each is translated both ways.
	const productIds = new Map<string, string>();
	for (const item of items) {
		if (!isCheckoutEligible(item) || item.itemType !== "digital_product") continue;
		const id = productIdOf(session.catalog, item.itemId);
		if (id) productIds.set(item.id, id);
	}
	const { data, error } = await session.db.schema("finance").rpc("resolve_promo_code", {
		p_code: code,
		p_owner_type: session.owner.ownerType,
		p_owner_id: session.owner.ownerId,
		p_product_ids: [...new Set(productIds.values())],
	});
	if (error) throw new Error(`finance.resolve_promo_code failed: ${error.message}`);
	const promo = data as PromoJson | null;
	const money = session.money;
	const refused = (label: string, message: string): AppliedPromo => ({
		code: clip((promo?.code ?? code).trim().toUpperCase(), 40),
		label: clip(label, 120),
		valid: false,
		amount: money.derived(0),
		message: clip(message, 200),
	});
	if (!promo || !promo.found) return refused("Unrecognised code", "We don't recognise that code.");
	if (!promo.valid) {
		return refused(promo.label ?? promo.code, promo.reason ?? "This code can't be used.");
	}

	const covers = new Set(promo.covers ?? []);
	const covered = items.filter((item) =>
		item.itemType === "digital_product" && covers.has(productIds.get(item.id) ?? "")
	);
	const base = applyDiscounts(covered, 0).netMinor;
	let raw = 0;
	if (promo.kind === "percent") {
		raw = Math.round((base * (promo.value_bp ?? 0)) / 10_000);
	} else if (promo.kind === "flat" && promo.currency) {
		// A flat saving is money in ONE currency, and checkout settles each line in the currency its
		// listing is priced in — so the code applies only where every line is priced in its currency.
		// Converting it onto a line priced in another would quote a saving the charge never honours.
		const flatCurrency = promo.currency.toUpperCase();
		const foreign = items.find((item) =>
			isCheckoutEligible(item) &&
			(item.unitPrice.origin?.currency ?? item.unitPrice.currency).toUpperCase() !== flatCurrency
		);
		if (foreign || !money.canConvert(promo.currency)) {
			return refused(
				promo.label ?? promo.code,
				`This code only applies to items priced in ${flatCurrency}.`,
			);
		}
		raw = money.convertMinor(Number(promo.value_minor) || 0, promo.currency);
	}
	const clamped = applyDiscounts(covered, raw).promoDiscountMinor;
	return {
		covers: covered.map((item) => item.id),
		code: clip(promo.code, 40),
		label: clip(promo.label ?? promo.code, 120),
		valid: true,
		amount: money.derived(clamped),
		message: clamped < raw
			? promo.seller_funded
				? "This code is worth more than the seller's items — it's been capped at their total."
				: "This code is worth more than your basket — it's been capped at the basket total."
			: null,
	};
}

/**
 * The product id a digital line's `itemId` names: its `prd-…` slug read through the catalogue, or an
 * id kept as it is (an unavailable product's line carries its raw id); `null` when neither resolves.
 */
export function productIdOf(
	catalog: Pick<Catalog, "productBySlug"> | null,
	itemId: string,
): string | null {
	if (UUID_RE.test(itemId)) return itemId;
	return catalog?.productBySlug.get(itemId)?.id ?? null;
}

/**
 * A resolved code with the basket lines it covers (`covers`, valid codes only): what checkout tax
 * shares the saving over, as `finance.place_wallet_order` does (Decision #490).
 */
export type ResolvedPromo = AppliedPromo & { covers?: readonly string[] };

/** The promo saving attached to a basket, in minor units — `0` when none applies or it is refused. */
export function promoMinorFor(promo: AppliedPromo | null): number {
	return promo?.valid ? promo.amount.minor : 0;
}
// #endregion

// #region Lists
/** `4 tickets` / `1 booking`. */
function countNoun(count: number, one: string): string {
	return `${count} ${one}${count === 1 ? "" : "s"}`;
}

/** A `/checkout*` destination carrying the scope a list is read under. */
function listHref(path: string, owner: ResolvedOwner, params: Record<string, string | null>): string {
	const qs = new URLSearchParams();
	if (owner.key !== "personal") qs.set("owner", owner.key);
	for (const [key, value] of Object.entries(params)) if (value) qs.set(key, value);
	const q = qs.toString();
	return clip(q ? `${path}?${q}` : path, 200);
}

/** The engagement-derived entries for one kind of line. */
function derivedLists(
	items: readonly BasketItem[],
	account: AccountBaskets,
	kind: "ticket" | "session",
): BasketListEntry[] {
	const order: string[] = [];
	const buckets = new Map<string, BasketItem[]>();
	for (const item of items) {
		if (item.savedForLater) continue;
		const meta = itemKindMeta(item.itemType);
		if (!(kind === "ticket" ? meta.needsStage : meta.needsSchedule)) continue;
		const engagement = engagementOf(item);
		if (!buckets.has(engagement.id)) {
			buckets.set(engagement.id, []);
			order.push(engagement.id);
		}
		buckets.get(engagement.id)!.push(item);
	}
	return order.slice(0, 40).map((parentId) => {
		const rows = buckets.get(parentId)!;
		const parent = account.parents.get(parentId);
		const seller = parent?.sellerName ?? rows[0].sellerName;
		const noun = countNoun(rows.length, kind === "ticket" ? "ticket" : "booking");
		const id = `${kind}:${parentId}`;
		return {
			id: clip(id, 120),
			kind,
			label: clip(parent?.title ?? rows[0].title, 120),
			caption: clip(seller ? `${noun} · ${seller}` : noun, 160),
			itemCount: rows.length,
			subtotal: account.money.derived(basketTotal(rows)),
			href: listHref("/checkout", account.owner, { basket: id }),
			isDefault: false,
			checkoutable: true,
			thumbnail: parent?.thumbnail ?? null,
		};
	});
}

/** Where the lane footer's CTA goes for the active list — the next step, carrying the narrowing. */
function checkoutHrefFor(
	account: AccountBaskets,
	basketId: string,
	active: BasketListEntry | undefined,
): string {
	if (!active || active.kind === "basket" || active.kind === "saved") {
		return listHref("/checkout/details", account.owner, { basket: basketId });
	}
	const parentId = active.id.slice(active.id.indexOf(":") + 1);
	const param = account.parents.get(parentId)?.type === "projects" ? "project_id" : "service_id";
	return listHref("/checkout/details", account.owner, { basket: basketId, [param]: parentId });
}

/** The basket lane's whole navigation model, in ONE pass over one read. */
function buildLists(account: AccountBaskets, basket: Basket, activeId: string | null): BasketLists {
	const { money, owner } = account;
	const lists: BasketListEntry[] = summariesOf(account).map((summary) => ({
		id: summary.id,
		kind: "basket" as const,
		label: summary.name,
		caption: clip(countNoun(summary.itemCount, "item"), 160),
		itemCount: summary.itemCount,
		subtotal: summary.subtotal,
		href: listHref("/checkout", owner, { basket: summary.id }),
		isDefault: summary.isDefault,
		checkoutable: true,
		thumbnail: null,
	}));

	const parked = everyItem(account).filter((item) => item.savedForLater);
	lists.push({
		id: SAVED_LIST_ID,
		kind: "saved",
		label: "Saved for later",
		caption: clip(countNoun(parked.length, "item"), 160),
		itemCount: parked.length,
		// Nothing parked is checkout-eligible, so this is zero by construction rather than by rule.
		subtotal: money.derived(basketTotal(parked)),
		href: listHref("/checkout", owner, { basket: basket.id, list: SAVED_LIST_ID }),
		isDefault: false,
		checkoutable: false,
		thumbnail: null,
	});

	const tickets = derivedLists(basket.items, account, "ticket");
	const sessions = derivedLists(basket.items, account, "session");
	const every = [...lists, ...tickets, ...sessions];
	const active = every.find((entry) => entry.id === activeId) ??
		lists.find((entry) => entry.id === basket.id) ?? lists[0];

	return {
		lists: lists.slice(0, 40),
		tickets,
		sessions,
		activeId: active?.id ?? null,
		activeSubtotal: active?.subtotal ?? money.derived(0),
		activeCheckoutHref: checkoutHrefFor(account, basket.id, active),
	};
}
// #endregion

// #region Public reads
/** What every basket read and write answers with. */
export interface BasketView {
	owner: ResolvedOwner;
	money: MoneyProjector;
	baskets: BasketSummary[];
	basket: Basket;
	promo: AppliedPromo | null;
	/** The attached promo code of the resolved basket (before resolution). */
	promoCode: string | null;
	account: AccountBaskets;
	/** Resolve a code against a SUBSET of lines — the checkout prices only what the buyer submits. */
	resolvePromo(code: string | null, items: readonly BasketItem[]): Promise<ResolvedPromo | null>;
	/** Group a subset of lines the way the basket groups them. */
	groupsFor(items: readonly BasketItem[]): BasketGroup[];
}

/** The outcome of a live basket operation. */
export type BasketOutcome<T> =
	| { ok: true; message: string | null; value: T }
	| { ok: false; status: number; message: string; errors?: Record<string, string> };

function refuse<T>(
	status: number,
	message: string,
	errors?: Record<string, string>,
): BasketOutcome<T> {
	return { ok: false, status, message, errors };
}

const SIGNED_OUT: BasketOutcome<never> = {
	ok: false,
	status: 401,
	message: "Sign in to see your basket.",
};

/** Build the whole read for an open session. */
async function viewOf(
	session: Session,
	basketId: string | null | undefined,
): Promise<BasketView> {
	const account = await readAccount(session);
	const basket = basketOf(account, basketId, session);
	const row = isDerivedListId(basketId) ? null : targetRow(account.rows, basketId);
	const promoCode = row?.promo_code ?? null;
	return {
		owner: account.owner,
		money: account.money,
		baskets: summariesOf(account),
		basket,
		promo: await resolvePromo(session, promoCode, basket.items),
		promoCode,
		account,
		resolvePromo: (code, items) => resolvePromo(session, code, items),
		groupsFor: (items) => buildGroups(items, account.parents, account.money),
	};
}

/**
 * The resolved basket for a query, its siblings and its promo — the read every basket surface and the
 * checkout start from.
 */
export async function readBasket(
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession(query, actor);
	if (!session) return SIGNED_OUT;
	return { ok: true, message: null, value: await viewOf(session, query.basketId) };
}

/** The basket lane's navigation model. */
export async function readLists(
	query: BasketQuery,
	actor: ReadActor,
	activeId: string | null,
): Promise<BasketOutcome<BasketLists>> {
	const session = await openSession(query, actor);
	if (!session) return SIGNED_OUT;
	const view = await viewOf(session, query.basketId);
	return {
		ok: true,
		message: null,
		value: buildLists(view.account, view.basket, activeId ?? query.basketId ?? null),
	};
}

/** The switcher's kind for an owner scope key. */
function ownerKindOf(key: string): BasketOwnerKind {
	const prefix = key.slice(0, key.indexOf(":"));
	return prefix === "team" || prefix === "business" || prefix === "enterprise" ? prefix : "personal";
}

/**
 * Every account the caller can buy for (`listOwners`, narrowed to those they may SPEND from), each with
 * its baskets, counts and selected subtotals — the basket switcher. One account read per owner, in
 * parallel; the catalogue is loaded once and shared.
 */
export async function readOwners(
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketOwnerSummary[]>> {
	if (!canReadLive(actor)) return SIGNED_OUT;
	const [owners, catalog] = await Promise.all([
		listOwners(query, actor),
		loadCatalog().catch(() => null),
	]);
	const db = getUserClient(actor.accessToken);
	const value = await Promise.all(
		owners.filter((owner) => owner.actingIsMember).map(async (owner) => {
			const account = await readAccount({
				db,
				actor,
				owner,
				money: await moneyProjector(owner.display, query.locale),
				catalog,
			});
			return {
				owner: owner.key,
				kind: ownerKindOf(owner.key),
				name: clip(owner.name, 120) || "Account",
				avatar: owner.avatar,
				baskets: summariesOf(account),
			};
		}),
	);
	return { ok: true, message: null, value };
}

// #endregion

// #region Writes
/**
 * The basket a write answers with: the one the caller is LOOKING AT (`query.basketId`, which may be a
 * named list or a derived view), else the basket the write changed. Answering with the changed basket
 * instead would re-point the surface — a move out of a list would open the destination.
 */
export function echoBasketId(query: Pick<BasketQuery, "basketId">, changed: string): string {
	return query.basketId || changed;
}

/** Refuse an entity write by somebody who may not spend its money. */
function spendGate(session: Session): BasketOutcome<never> | null {
	if (session.owner.actingIsMember) return null;
	return refuse(
		403,
		session.owner.isEntity
			? "Only a member who can spend from this account can change its basket. Switch to your personal account to buy this yourself."
			: "You can't change this basket.",
	);
}

/** Map a write error onto a refusal a buyer can act on; anything unrecognised is a server failure. */
function writeFailure<T>(error: { code?: string; message: string }): BasketOutcome<T> {
	if (error.code === "42501") return refuse(403, "You can't change this basket.");
	if (error.code === "23514") {
		return refuse(422, "That change isn't valid for this line.", { basketItemId: "invalid" });
	}
	throw new Error(`basket write failed: ${error.message}`);
}

/** Stamp a basket as touched — `updated_at` is maintained by the service (schema convention). */
async function touch(session: Session, basketId: string): Promise<void> {
	await session.db.schema("finance").from("baskets")
		.update({ updated_at: new Date().toISOString() })
		.eq("id", basketId);
}

/**
 * The owner's default basket, created on first use. A concurrent first write that loses the race on
 * the one-default-per-owner index simply reads the winner's row.
 */
async function ensureDefault(session: Session): Promise<BasketRow> {
	const existing = targetRow(await readBaskets(session), null);
	if (existing) return existing;
	const { data, error } = await session.db.schema("finance").from("baskets")
		.insert({
			owner_type: session.owner.isEntity ? session.owner.ownerType : "user",
			owner_id: session.owner.ownerId,
			name: "Main Basket",
			is_default: true,
		})
		.select(BASKET_COLS)
		.single();
	if (!error && data) return data as BasketRow;
	if (error?.code === "23505") {
		const winner = targetRow(await readBaskets(session), null);
		if (winner) return winner;
	}
	throw new Error(`finance.baskets insert failed: ${error?.message ?? "no row"}`);
}

/** The stored basket a write addresses — one the owner keeps, or the default (created on demand). */
async function writeTarget(session: Session, basketId: string | null | undefined): Promise<BasketRow> {
	if (basketId && basketId !== DEFAULT_BASKET_ID && !isDerivedListId(basketId)) {
		const found = (await readBaskets(session)).find((r) => r.id === basketId);
		if (found) return found;
	}
	return ensureDefault(session);
}

/** A live line of one of the owner's baskets, or `null`. */
async function ownedLine(session: Session, lineId: string): Promise<LineRow | null> {
	if (!UUID_RE.test(lineId)) return null;
	const rows = await readBaskets(session);
	if (rows.length === 0) return null;
	const { data, error } = await session.db.schema("finance").from("basket_items")
		.select(LINE_COLS)
		.eq("id", lineId)
		.in("basket_id", rows.map((r) => r.id))
		.is("removed_at", null)
		.is("purchased_at", null)
		.maybeSingle();
	if (error) throw new Error(`finance.basket_items read failed: ${error.message}`);
	return (data as LineRow | null) ?? null;
}

/** Resolve a purchasable for an ADD, by its public slug or its uuid. */
async function purchasableForAdd(
	session: Session,
	kind: PurchasableItemKind,
	reference: string,
): Promise<Purchasable | null> {
	const family = FAMILY[kind];
	// A paid consultation is staged by addCall, never resolved as a listing.
	if (family === "call") return null;
	if (family === "project") {
		const column = UUID_RE.test(reference) ? "id" : "slug";
		const [project] = await readProjects(session, column, [reference]);
		return project ? projectPurchasable(project, session.owner, session.catalog) : null;
	}
	const catalog = session.catalog;
	if (!catalog) return null;
	if (UUID_RE.test(reference)) return listingPurchasable(catalog, family, reference.toLowerCase());
	const row = family === "product"
		? catalog.productBySlug.get(reference)
		: catalog.blueprintBySlug.get(reference);
	return row ? listingPurchasable(catalog, family, row.id) : null;
}

/** Resolve a stage reference (slug or uuid) that a ticket line may route through. */
async function stageForTicket(
	session: Session,
	kind: PurchasableItemKind,
	p: Purchasable,
	reference: string,
): Promise<StageFact | null> {
	const [stage] = await readStages(session, UUID_RE.test(reference) ? "id" : "slug", [reference]);
	if (!stage) return null;
	if (kind === "project_ticket") return stage.projectId === p.uuid ? stage : null;
	// A service ticket routes through a stage of the buyer's OWN engagement, instantiated from this
	// listing — never through somebody else's project that happens to have a stage of that name.
	const [project] = await readProjects(session, "id", [stage.projectId]);
	return project && project.source_blueprint_id === p.uuid &&
			projectBelongsTo(project, session.owner)
		? stage
		: null;
}

/** The buyer's own delivery address — their primary email, when the database knows it. */
function accountEmail(session: Session): string | null {
	return session.owner.person?.email ?? null;
}

/**
 * Add a purchasable to a basket.
 *
 * A `null` `basketId` lands in the owner's default basket. An untimed purchase already in the basket
 * at the same stage increments its quantity; a TIMED one is identified by its booked instant as well,
 * because two sittings on two dates are two commitments (merging them kept whichever time was stored
 * first and silently raised the quantity).
 */
export async function addItem(
	input: AddBasketItem,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	if (input.itemType === "paid_revision") {
		return addRevision(input.revisionId ?? input.itemId, input, query, actor);
	}
	if (input.itemType === "discovery_call") return addCall(input, query, actor);
	const session = await openSession({ ...query, basketId: input.basketId }, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;

	const p = await purchasableForAdd(session, input.itemType, input.itemId);
	if (!p) {
		return refuse(404, "We couldn't find that item — it may have been removed.", {
			itemId: "not_found",
		});
	}
	if (p.closed) return refuse(409, p.closed, { itemId: "unavailable" });
	if (
		p.family === "service" && p.blueprint &&
		SERVICE_MODEL[input.itemType] !== p.blueprint.delivery_model
	) {
		return refuse(422, "That listing can't be bought that way.", { itemType: "mismatch" });
	}

	const meta = itemKindMeta(input.itemType);
	let stage: StageFact | null = null;
	if (meta.needsStage && input.stageId) {
		stage = await stageForTicket(session, input.itemType, p, input.stageId);
		if (!stage) return refuse(422, "That stage isn't part of this engagement.", { stageId: "invalid" });
		if (CLOSED_STAGE.has(stage.status)) {
			return refuse(409, "That stage has finished.", { stageId: "closed" });
		}
	}
	const seats = input.seats ?? null;
	const price = unitPriceOf(input.itemType, p, stage, seats, input.metadata);
	if (!price) return refuse(409, "This isn't priced yet, so it can't be bought.", { itemId: "unpriced" });

	const scheduledAt = meta.needsSchedule && input.scheduledAt
		? new Date(input.scheduledAt).toISOString()
		: null;
	if (scheduledAt && Date.parse(scheduledAt) <= Date.now()) {
		return refuse(409, "That time has passed — pick a new one.", { scheduledAt: "past" });
	}

	const basket = await writeTarget(session, input.basketId);
	const quantity = input.quantity ?? 1;
	// A fresh builder per statement: supabase-js shares one URL across statements built from the same
	// `from()`, so a reused builder would carry the lookup's filters into the write that follows it.
	const items = () => session.db.schema("finance").from("basket_items");

	let existingQuery = items().select("id, quantity, scheduled_at")
		.eq("basket_id", basket.id)
		.eq("item_type", input.itemType)
		.eq("item_id", p.uuid)
		.eq("saved_for_later", false)
		.is("ticket_id", null)
		.is("removed_at", null)
		.is("purchased_at", null);
	existingQuery = stage ? existingQuery.eq("stage_id", stage.id) : existingQuery.is("stage_id", null);
	const existing = await existingQuery;
	if (existing.error) throw new Error(`finance.basket_items read failed: ${existing.error.message}`);
	const match = ((existing.data ?? []) as { id: string; quantity: number; scheduled_at: string | null }[])
		.find((row) =>
			!meta.needsSchedule ||
			(row.scheduled_at ? new Date(row.scheduled_at).toISOString() : null) === scheduledAt
		);

	if (match) {
		// A seat line is one booking of N seats against ONE hold (Decision #171): reserving again replaces
		// the seats and the hold it names, never stacks a quantity the hold does not cover.
		const patch = input.itemType === "course_group_session"
			? {
				seats: seats ?? 1,
				// The engagement keys are derived at read time, never stored (as on insert below).
				metadata: Object.fromEntries(
					Object.entries(input.metadata ?? {}).filter(([k]) =>
						k !== "projectId" && k !== "serviceId" && k !== "boardProjectId"
					),
				),
				updated_at: new Date().toISOString(),
			}
			: { quantity: Math.min(match.quantity + quantity, 999), updated_at: new Date().toISOString() };
		const { error } = await items()
			.update(patch)
			.eq("id", match.id);
		if (error) return writeFailure(error);
		await touch(session, basket.id);
		return {
			ok: true,
			message: `Updated ${clip(p.title, 80)} in your basket.`,
			value: await viewOf(session, basket.id),
		};
	}

	const nextPosition = await nextPositionIn(session, basket.id);

	const metadata: Record<string, unknown> = { ...(input.metadata ?? {}) };
	// Derived at read time from the row itself; never stored where the buyer could re-point them.
	delete metadata.projectId;
	delete metadata.serviceId;
	delete metadata.boardProjectId;

	const { error } = await items().insert({
		basket_id: basket.id,
		item_type: input.itemType,
		item_id: p.uuid,
		stage_id: stage?.id ?? null,
		revision_id: input.revisionId && UUID_RE.test(input.revisionId) ? input.revisionId : null,
		title: clip(p.title, 200),
		subtitle: stage ? stageLabelOf(stage) : null,
		unit_price_minor: price.minor,
		currency: price.currency,
		quantity,
		position: nextPosition,
		scheduled_at: scheduledAt,
		timezone: meta.needsSchedule ? (input.timezone ?? null) : null,
		seats: input.itemType === "course_group_session" ? (seats ?? 1) : null,
		// A deliverable defaults to the buyer's own address — they take delivery unless they say
		// otherwise — so adding a download does not block the checkout on a field nobody asked for.
		destination_email: input.destinationEmail ?? (meta.needsEmail ? accountEmail(session) : null),
		metadata,
	});
	if (error) return writeFailure(error);
	await touch(session, basket.id);
	return {
		ok: true,
		message: `Added ${clip(p.title, 80)} to ${clip(basket.name, 60)}.`,
		value: await viewOf(session, basket.id),
	};
}

/**
 * Stage one paid consultation (SCH-WP6): `itemId` is the host's schedule and `scheduledAt` the slot the
 * booking service resolved. Priced and judged by `scheduling.get_paid_call_quote` at that slot, so a
 * call the host cannot take now is refused here rather than at Pay; the slot itself is judged again by
 * the request gate when `finance.place_wallet_order` writes the call. One line per slot: the same slot
 * staged again is the line already there.
 */
async function addCall(
	input: AddBasketItem,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession({ ...query, basketId: input.basketId }, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;
	if (!UUID_RE.test(input.itemId)) {
		return refuse(404, "We couldn't find that provider's calendar.", { itemId: "not_found" });
	}
	const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt).toISOString() : null;
	if (!scheduledAt) return refuse(422, "Pick a time for the call.", { scheduledAt: "required" });
	if (Date.parse(scheduledAt) <= Date.now()) {
		return refuse(409, "That time has passed — pick a new one.", { scheduledAt: "past" });
	}
	const itemId = input.itemId.toLowerCase();
	const quote =
		(await readCallQuotes(session, [{ id: "new", item_id: itemId, scheduled_at: scheduledAt }]))
			.get("new") ?? null;
	const closed = callClosed(quote);
	if (closed) return refuse(409, closed, { itemId: "unavailable" });
	const price = callPrice(quote);
	if (!price) {
		return refuse(409, "This consultation isn't priced yet, so it can't be booked.", {
			itemId: "unpriced",
		});
	}

	const basket = await writeTarget(session, input.basketId);
	const items = () => session.db.schema("finance").from("basket_items");
	const existing = await items().select("id")
		.eq("basket_id", basket.id)
		.eq("item_type", "discovery_call")
		.eq("item_id", itemId)
		.eq("scheduled_at", scheduledAt)
		.eq("saved_for_later", false)
		.is("removed_at", null)
		.is("purchased_at", null)
		.limit(1);
	if (existing.error) {
		throw new Error(`finance.basket_items read failed: ${existing.error.message}`);
	}
	const p = callPurchasable({
		item_id: itemId,
		title: String(input.metadata?.title ?? ""),
		metadata: input.metadata ?? {},
	}, null);
	if ((existing.data ?? []).length > 0) {
		return {
			ok: true,
			message: `${clip(p.title, 80)} is already in your basket.`,
			value: await viewOf(session, basket.id),
		};
	}

	const metadata: Record<string, unknown> = { ...(input.metadata ?? {}) };
	delete metadata.projectId;
	delete metadata.serviceId;
	delete metadata.boardProjectId;
	const { error } = await items().insert({
		basket_id: basket.id,
		item_type: "discovery_call",
		item_id: itemId,
		title: p.title,
		subtitle: quote?.duration_minutes ? `${quote.duration_minutes}-minute paid consultation` : null,
		unit_price_minor: price.minor,
		currency: price.currency,
		quantity: 1,
		position: await nextPositionIn(session, basket.id),
		scheduled_at: scheduledAt,
		timezone: input.timezone ?? null,
		seats: null,
		destination_email: null,
		metadata,
	});
	if (error) return writeFailure(error);
	await touch(session, basket.id);
	return {
		ok: true,
		message: `Added ${clip(p.title, 80)} to ${clip(basket.name, 60)}.`,
		value: await viewOf(session, basket.id),
	};
}

/** The position a new line takes at the end of a basket. */
async function nextPositionIn(session: Session, basketId: string): Promise<number> {
	const positions = await session.db.schema("finance").from("basket_items").select("position")
		.eq("basket_id", basketId)
		.order("position", { ascending: false }).limit(1);
	return Math.min((((positions.data ?? []) as { position: number }[])[0]?.position ?? -1) + 1, 32_767);
}

/**
 * Add a board ticket's stages to a basket, one line per stage (Decisions #166, #430).
 *
 * The kind, the project, each stage's price and label are read from the ticket itself; an `itemId` the
 * caller sends must name the ticket's project. `stageIds` are the stages to buy — absent or empty, the
 * stage the ticket is funded in (where it sits, else a New ticket's first, #428) — and each must pass
 * the same rule `projects.fund_ticket` applies ({@link ticketPurchase}): the PRODUCT_SPEC §5 purchasing
 * gate, a stage the ticket still runs through, not finished, not already paid for, priced. One refused
 * stage refuses the whole add. Nobody need hold the ticket yet: it is bought prepaid (Decision #197).
 * One live line per ticket stage (`uq_basket_items_live_ticket`): a stage already in the basket is
 * re-selected and re-priced, never added twice, so a line staged before the ticket moved reads its stage
 * as it is now. `replaceStages` makes the ticket's lines exactly `stageIds` — Buy now's stage picker —
 * removing the rest; an empty selection then removes them all.
 */
export async function addTicket(
	ticketRef: string,
	input: Pick<AddBasketItem, "basketId" | "itemId" | "stageIds" | "replaceStages">,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession({ ...query, basketId: input.basketId }, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;

	const [ticket] = await readTickets(session, UUID_RE.test(ticketRef) ? "id" : "slug", [ticketRef]);
	const [project] = ticket ? await readProjects(session, "id", [ticket.project_id]) : [];
	if (!ticket || !project) {
		return refuse(404, "We couldn't find that ticket — it may have been removed.", {
			ticketId: "not_found",
		});
	}
	if (input.itemId && input.itemId !== project.id && input.itemId !== project.slug) {
		return refuse(422, "That ticket isn't part of this project.", { ticketId: "invalid" });
	}
	const p = projectPurchasable(project, session.owner, session.catalog);
	if (p.closed) return refuse(409, p.closed, { ticketId: "unavailable" });
	const fundingStageId = ticketFundingStageId(ticket);
	const replacing = input.replaceStages === true;
	const refs = [...new Set(input.stageIds ?? [])];
	const wanted = refs.length > 0 || replacing ? refs : fundingStageId ? [fundingStageId] : [];

	const byRef = new Map<string, StageFact>();
	const ids = wanted.filter((ref) => UUID_RE.test(ref));
	const slugs = wanted.filter((ref) => !UUID_RE.test(ref));
	for (const s of [...await readStages(session, "id", ids), ...await readStages(session, "slug", slugs)]) {
		if (s.projectId === project.id) {
			byRef.set(s.id, s);
			byRef.set(s.slug, s);
		}
	}
	const escrows = (await readTicketEscrows(session, [ticket.id])).get(ticket.id);
	const chosen: { stage: StageFact; price: LinePrice }[] = [];
	if (wanted.length === 0 && !replacing) {
		const { closed } = ticketPurchase(ticket, null, project, session.owner, escrows);
		return refuse(ticket.text_description.trim() ? 409 : 422, closed ?? STAGE_SELECTION_REFUSAL, {
			ticketId: "unavailable",
		});
	}
	for (const ref of wanted) {
		const stage = byRef.get(ref);
		if (!stage) return refuse(409, STAGE_SELECTION_REFUSAL, { stageIds: "not_fundable" });
		if (chosen.some((c) => c.stage.id === stage.id)) continue;
		const { price, closed } = ticketPurchase(ticket, stage, project, session.owner, escrows);
		if (closed || !price) {
			return refuse(ticket.text_description.trim() ? 409 : 422, closed ?? "This ticket isn't priced yet.", {
				ticketId: "unavailable",
				stageIds: "not_fundable",
			});
		}
		chosen.push({ stage, price });
	}

	const basket = await writeTarget(session, input.basketId);
	const items = () => session.db.schema("finance").from("basket_items");
	const liveLines = async (): Promise<{ id: string; stage_id: string | null }[]> => {
		const found = await items().select("id, stage_id").eq("basket_id", basket.id).eq("ticket_id", ticket.id)
			.is("removed_at", null).is("purchased_at", null);
		if (found.error) throw new Error(`finance.basket_items read failed: ${found.error.message}`);
		return (found.data ?? []) as { id: string; stage_id: string | null }[];
	};
	// A stage-less line from before stages were bought one by one stands for the funding stage.
	const lineFor = (lines: readonly { id: string; stage_id: string | null }[], stageId: string) =>
		lines.find((l) => l.stage_id === stageId) ??
			(stageId === fundingStageId ? lines.find((l) => l.stage_id === null) : undefined);

	const now = () => new Date().toISOString();
	let existing = await liveLines();
	let added = 0;
	for (const { stage, price } of chosen) {
		const fresh = {
			stage_id: stage.id,
			title: clip(ticket.title, 200),
			subtitle: stageLabelOf(stage),
			unit_price_minor: price.minor,
			currency: price.currency,
			saved_for_later: false,
			is_selected_for_checkout: true,
			updated_at: now(),
		};
		const line = lineFor(existing, stage.id);
		if (line) {
			const { error } = await items().update(fresh).eq("id", line.id);
			if (error) return writeFailure(error);
			continue;
		}
		const { error } = await items().insert({
			...fresh,
			basket_id: basket.id,
			item_type: ticketKindOf(project),
			item_id: project.id,
			ticket_id: ticket.id,
			quantity: 1,
			position: await nextPositionIn(session, basket.id),
			metadata: {},
		});
		if (error?.code === "23505") {
			// A concurrent add of the same stage won the dedupe key — re-select its line instead.
			existing = await liveLines();
			const won = lineFor(existing, stage.id);
			if (!won) return writeFailure(error);
			const retry = await items().update(fresh).eq("id", won.id);
			if (retry.error) return writeFailure(retry.error);
			continue;
		}
		if (error) return writeFailure(error);
		added++;
	}
	if (replacing) {
		const keep = new Set(chosen.map((c) => c.stage.id));
		const drop = (await liveLines()).filter((l) =>
			!keep.has(l.stage_id ?? fundingStageId ?? "")
		);
		if (drop.length > 0) {
			const { error } = await items().update({ removed_at: now(), updated_at: now() })
				.in("id", drop.map((l) => l.id));
			if (error) return writeFailure(error);
		}
	}
	await touch(session, basket.id);

	const title = clip(ticket.title, 80);
	const message = replacing
		? `${title} is ready to pay for.`
		: added === 0
		? `${title} is already in your basket.`
		: chosen.length === 1
		? `Added ${title} to ${clip(basket.name, 60)}.`
		: `Added ${chosen.length} stages of ${title} to ${clip(basket.name, 60)}.`;
	return { ok: true, message, value: await viewOf(session, basket.id) };
}

/**
 * Add ONE paid revision round (Decision #167) — the review's "Buy a revision". The round was raised
 * `awaiting_payment` by `projects.request_paid_revision`; its stage, project and snapshotted price are
 * read from the round, never the caller. A round already in the basket is re-selected, not added twice.
 */
async function addRevision(
	revisionRef: string,
	input: Pick<AddBasketItem, "basketId">,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession({ ...query, basketId: input.basketId }, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;

	const [revision] = UUID_RE.test(revisionRef) ? await readRevisions(session, [revisionRef]) : [];
	const [stage] = revision ? await readStages(session, "id", [revision.project_stage_id]) : [];
	const [project] = stage ? await readProjects(session, "id", [stage.projectId]) : [];
	if (!revision || !stage || !project) {
		return refuse(404, "We couldn't find that revision — it may have been withdrawn.", {
			itemId: "not_found",
		});
	}
	const { price, closed } = revisionPurchase(revision, project, session.owner);
	if (closed || !price) {
		return refuse(409, closed ?? "This revision isn't priced.", { itemId: "unavailable" });
	}

	const basket = await writeTarget(session, input.basketId);
	const items = () => session.db.schema("finance").from("basket_items");
	const found = await items().select("id").eq("basket_id", basket.id).eq("revision_id", revision.id)
		.is("removed_at", null).is("purchased_at", null).limit(1);
	if (found.error) throw new Error(`finance.basket_items read failed: ${found.error.message}`);
	const existing = ((found.data ?? []) as { id: string }[])[0];
	const { error } = existing
		? await items()
			.update({ saved_for_later: false, is_selected_for_checkout: true, updated_at: new Date().toISOString() })
			.eq("id", existing.id)
		: await items().insert({
			basket_id: basket.id,
			item_type: "paid_revision",
			item_id: revision.id,
			stage_id: stage.id,
			revision_id: revision.id,
			title: clip(`Paid revision · ${stage.name}`, 200),
			subtitle: clip(project.title, 200),
			unit_price_minor: price.minor,
			currency: price.currency,
			quantity: 1,
			position: await nextPositionIn(session, basket.id),
			metadata: {},
		});
	if (error) return writeFailure(error);
	await touch(session, basket.id);
	return {
		ok: true,
		message: `Added a paid revision to ${clip(basket.name, 60)}.`,
		value: await viewOf(session, basket.id),
	};
}

/** Patch one line. Every field but the id is optional; an omitted field is left untouched. */
export async function updateItem(
	input: UpdateBasketItem,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession(query, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;
	const line = await ownedLine(session, input.basketItemId);
	if (!line) return refuse(404, "That basket line no longer exists.");

	const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
	if (input.quantity !== undefined) patch.quantity = input.quantity;
	if (input.isSelectedForCheckout !== undefined) {
		patch.is_selected_for_checkout = input.isSelectedForCheckout;
	}
	if (input.savedForLater !== undefined) {
		patch.saved_for_later = input.savedForLater;
		// A parked line is never also queued for payment — the two states are exclusive by definition.
		if (input.savedForLater) patch.is_selected_for_checkout = false;
	}
	if (input.destinationEmail !== undefined) patch.destination_email = input.destinationEmail;
	const meta = itemKindMeta(line.item_type);
	if (input.scheduledAt !== undefined) {
		if (!meta.needsSchedule) {
			return refuse(422, "This line isn't booked for a time.", { scheduledAt: "not_scheduled" });
		}
		const at = input.scheduledAt ? new Date(input.scheduledAt).toISOString() : null;
		if (at && Date.parse(at) <= Date.now()) {
			return refuse(409, "That time has passed — pick a new one.", { scheduledAt: "past" });
		}
		patch.scheduled_at = at;
	}
	if (input.timezone !== undefined) patch.timezone = input.timezone;
	if (input.seats !== undefined) {
		if (line.item_type !== "course_group_session") {
			return refuse(422, "Only a group session holds seats.", { seats: "not_seated" });
		}
		patch.seats = input.seats;
	}
	if (input.stageId !== undefined) {
		if (!meta.needsStage) return refuse(422, "This line doesn't route through a stage.");
		if (input.stageId === null) {
			patch.stage_id = null;
		} else {
			const resolved = await resolveLines(session, [line]);
			const p = resolved.facts.get(line.id)?.purchasable ?? null;
			if (!p) return refuse(409, "This item is no longer available.");
			const stage = await stageForTicket(session, line.item_type, p, input.stageId);
			if (!stage) return refuse(422, "That stage isn't part of this engagement.", { stageId: "invalid" });
			if (CLOSED_STAGE.has(stage.status)) {
				return refuse(409, "That stage has finished.", { stageId: "closed" });
			}
			patch.stage_id = stage.id;
			patch.subtitle = stageLabelOf(stage);
		}
	}
	if (input.metadata !== undefined) {
		const merged: Record<string, unknown> = { ...(line.metadata ?? {}), ...input.metadata };
		delete merged.projectId;
		delete merged.serviceId;
		delete merged.boardProjectId;
		patch.metadata = merged;
	}

	const { error } = await session.db.schema("finance").from("basket_items")
		.update(patch)
		.eq("id", line.id);
	if (error) return writeFailure(error);
	await touch(session, line.basket_id);
	return {
		ok: true,
		message: "Basket updated.",
		value: await viewOf(session, echoBasketId(query, line.basket_id)),
	};
}

/**
 * Remove a line — the explicit user action, distinct from parking it. Soft: stamped `removed_at` and
 * dropped from every read, never destroyed.
 */
export async function removeItem(
	input: RemoveBasketItem,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession(query, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;
	const line = await ownedLine(session, input.basketItemId);
	if (!line) return refuse(404, "That basket line no longer exists.");
	const now = new Date().toISOString();
	const { error } = await session.db.schema("finance").from("basket_items")
		.update({ removed_at: now, updated_at: now })
		.eq("id", line.id);
	if (error) return writeFailure(error);
	await touch(session, line.basket_id);
	return {
		ok: true,
		message: "Removed from your basket.",
		value: await viewOf(session, echoBasketId(query, line.basket_id)),
	};
}

/** Move a line between baskets and/or park it. Nothing is removed by a move. */
export async function moveItem(
	input: MoveBasketItem,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession(query, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;
	const line = await ownedLine(session, input.basketItemId);
	if (!line) return refuse(404, "That basket line no longer exists.");

	const to = await writeTarget(session, input.toBasketId);
	const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
	if (to.id !== line.basket_id) patch.basket_id = to.id;
	if (input.position !== undefined) patch.position = Math.min(input.position, 32_767);
	if (input.savedForLater !== undefined) {
		patch.saved_for_later = input.savedForLater;
		if (input.savedForLater) patch.is_selected_for_checkout = false;
	}
	const { error } = await session.db.schema("finance").from("basket_items")
		.update(patch)
		.eq("id", line.id);
	if (error) return writeFailure(error);
	await touch(session, to.id);
	if (to.id !== line.basket_id) await touch(session, line.basket_id);
	return {
		ok: true,
		message: to.id === line.basket_id ? "Basket updated." : `Moved to ${clip(to.name, 60)}.`,
		value: await viewOf(session, echoBasketId(query, to.id)),
	};
}

/**
 * Attach (or clear, with `null`) a promotional code on a whole basket. A refused code is not attached,
 * but the refusal is returned so the surface can explain it against the field the buyer typed into.
 */
export async function applyPromo(
	basketId: string,
	code: string | null,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView & { applied: AppliedPromo | null }>> {
	const session = await openSession(query, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;
	const basket = await writeTarget(session, basketId);

	if (code === null) {
		const { error } = await session.db.schema("finance").from("baskets")
			.update({ promo_code: null, updated_at: new Date().toISOString() })
			.eq("id", basket.id);
		if (error) return writeFailure(error);
		return {
			ok: true,
			message: "Promo code removed.",
			value: { ...(await viewOf(session, basket.id)), applied: null },
		};
	}

	const before = await viewOf(session, basket.id);
	const promo = await resolvePromo(session, code, before.basket.items);
	const { error } = await session.db.schema("finance").from("baskets")
		.update({
			promo_code: promo?.valid ? promo.code : null,
			updated_at: new Date().toISOString(),
		})
		.eq("id", basket.id);
	if (error) return writeFailure(error);
	const after = await viewOf(session, basket.id);
	return {
		ok: true,
		message: promo?.valid
			? `${promo.label} applied — you save ${promo.amount.display}.`
			: (promo?.message ?? "We don't recognise that code."),
		value: { ...after, applied: promo },
	};
}

/** Create a further named basket for the owner (a wishlist, a project shopping list). */
export async function createBasket(
	name: string,
	query: BasketQuery,
	actor: ReadActor,
): Promise<BasketOutcome<BasketView>> {
	const session = await openSession(query, actor);
	if (!session) return SIGNED_OUT;
	const gate = spendGate(session);
	if (gate) return gate;
	const rows = await readBaskets(session);
	if (rows.length >= MAX_BASKETS) {
		return refuse(409, "You've reached the number of lists one account can keep.", { name: "limit" });
	}
	const { data, error } = await session.db.schema("finance").from("baskets")
		.insert({
			owner_type: session.owner.isEntity ? session.owner.ownerType : "user",
			owner_id: session.owner.ownerId,
			name: clip(name.trim(), 120),
			// The first basket an owner creates becomes their default — there is nothing else for an
			// add-to-basket to land in.
			is_default: rows.length === 0,
		})
		.select(BASKET_COLS)
		.single();
	if (error || !data) return writeFailure(error ?? { message: "no row" });
	const created = data as BasketRow;
	return {
		ok: true,
		message: `Created ${clip(created.name, 60)}.`,
		value: await viewOf(session, created.id),
	};
}

/** The lane model for a view, with `activeId` selected — what a list creation answers with. */
export function listsOf(view: BasketView, activeId: string | null): BasketLists {
	return buildLists(view.account, view.basket, activeId);
}
// #endregion
