import type { SupabaseClient } from "supabaseClient";
import type {
	ApplyMedia,
	ProfileOwnerType,
	ProfileSavePatch,
	SavePortfolioPiece,
	SaveShowcase,
	ShowcaseSlot,
	WorkPieceMediaKind,
} from "@projective/types/profile";
import type { CropState, ImagePlaceholder as ProfileImagePlaceholder } from "@projective/types/files";
import { fail, type FieldErrors, ok, type ServiceResult } from "../ServiceResult.ts";
import { getServiceClient, getUserClient } from "../../core/supabase.ts";
import { flattenRichText } from "@projective/types/richtext";
import { clearPublicCopyWrite } from "../moderation/public-text-screen.ts";
import { publicCopyRefusal } from "../../core/public-copy.ts";
import { blockRefusal } from "../../core/block-gate.ts";
import { canReadLive, type ReadActor } from "../read-actor.ts";
import { readLibrarySource } from "../media/library.ts";
import {
	cutShowcaseRendition,
	type Rendition,
	renditionRefusal,
	retireRendition,
	writeRendition,
} from "../media/showcase-rendition.ts";
import { cutModelRendition } from "../media/model-rendition.ts";
import { mediaPlaceholder, mediaUrl, parseMediaRef } from "../files/public-media.ts";
import { showcaseSlotsOf } from "./live-profile.ts";

/**
 * live-profile-writes — every OWNER write to a profile, live.
 *
 * The profile tables carry no client write policy at all: the only doors are the definer RPCs
 * (`org.save_profile`, `org.set_profile_avatar`, `org.save_showcase`, `org.save_portfolio_piece`),
 * each of which re-checks that the acting person MANAGES the profile (`org.fn_profile_manages`) and
 * every hard limit, whatever the route already validated. A door that writes public copy is the
 * service role's: the write screens its words first (Sightengine), then calls it for the verified
 * owner (T&S SN4; Decisions #621 (C), #748), so no client can skip the screen. The rest run under the
 * caller's own session. A refusal from the database is the final word, mapped onto a field-keyed
 * {@link ServiceResult} by {@link refusalFrom}.
 *
 * Media is the one two-stage write. The pipeline (service role) cuts a public RENDITION from one of
 * the caller's own library assets and records it (`media/showcase-rendition.ts`, shared with the
 * listing showcase); only then does the definer RPC decide whether that rendition may go on this
 * profile. If it refuses, the rendition is retired again, so a refused write never leaves a public
 * object behind.
 */

// #region Types

/** The profile a write is addressed to — resolved from the handle, never taken from the request. */
export interface ProfileOwner {
	type: ProfileOwnerType;
	id: string;
}

/** The profile's media as the editor redraws it after a media write. */
export interface ProfileMediaState {
	avatar: { url: string; full?: string; placeholder?: ProfileImagePlaceholder } | null;
	showcase: ShowcaseSlot[];
}

// #endregion

// #region Refusals

const UNAVAILABLE = "Your changes couldn't be saved right now. Try again in a moment.";

/**
 * The profile columns the editor names differently: the story is stored as `bio`, a portfolio piece's
 * client as `client_name`, and an organisation's name as `trading_name`.
 */
const PROFILE_COPY_FIELDS: Readonly<Record<string, string>> = {
	bio: "story",
	client_name: "client",
	trading_name: "name",
};

/** `first_name` → `firstName`; a dotted path keeps its index (`experience.2`). */
function camelField(field: string): string {
	const [head, ...rest] = field.split(".");
	const camel = head.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
	return [camel, ...rest].join(".");
}

/**
 * Map a database refusal onto the result a route returns. The definer functions raise `22023` with
 * `<field>: <reason>` and `42501` for authority; anything else is the database being unavailable, and
 * says so rather than blaming the input.
 */
export function refusalFrom(
	error: { code?: string; message?: string; details?: string | null; hint?: string | null } | null,
): ServiceResult<never> {
	const message = error?.message ?? "";
	if (error?.code === "PGRST301" || error?.code === "PGRST302" || /jwt/i.test(message)) {
		return fail(401, { message: "Your session has expired. Sign in again to save." });
	}
	// A headline or story carrying a contact or payment detail (T&S P2a, #634), or any other public
	// word on the profile (PRD-D17): a name, a skill, a ledger row (`experience.2.orgName`), a
	// portfolio piece or a showcase slot's alternative text, each under the field its form shows.
	const publicCopy = publicCopyRefusal(error, PROFILE_COPY_FIELDS);
	if (publicCopy) {
		return fail(422, {
			message: publicCopy.message,
			errors: { [publicCopy.field]: publicCopy.message },
		});
	}
	const match = /^([a-z_]+(?:\.\d+)?):\s*(.+)$/i.exec(message);
	if (error?.code === "42501") {
		return fail(403, { message: match ? capitalise(match[2]) : "You can't edit this profile." });
	}
	if (error?.code === "22023" || error?.code === "23514" || error?.code === "22P02") {
		if (match) {
			const reason = capitalise(match[2]);
			const errors: FieldErrors = { [camelField(match[1])]: reason };
			return fail(422, { message: reason, errors });
		}
		return fail(422, { message: "Some of these details aren't valid." });
	}
	return fail(503, { message: UNAVAILABLE });
}

function capitalise(s: string): string {
	const trimmed = s.trim();
	return trimmed ? trimmed[0].toUpperCase() + trimmed.slice(1) : trimmed;
}

function denied(): ServiceResult<never> {
	return fail(401, { message: "Sign in to edit your profile." });
}

// #endregion

// #region Save

/** The snake_case patch `org.save_profile` reads. Only the keys present in `patch` travel. */
export function savePayload(patch: ProfileSavePatch): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	const copy = (from: keyof ProfileSavePatch, to: string) => {
		if (patch[from] !== undefined) out[to] = patch[from];
	};
	copy("firstName", "first_name");
	copy("lastName", "last_name");
	copy("name", "name");
	copy("headline", "headline");
	copy("story", "story");
	copy("city", "city");
	copy("country", "country");
	copy("timezone", "timezone");
	copy("visibility", "visibility");
	if (patch.languages) out.languages = patch.languages.map((l) => ({ code: l.code, level: l.level }));
	if (patch.skills) out.skills = patch.skills;
	if (patch.experience) {
		out.experience = patch.experience.map((e) => ({
			id: e.id ?? null,
			org_name: e.orgName,
			// A directory or business match travels as picked; the database keeps it only while
			// `org_name` is still its name, and never both (Decision #694). The logo never travels.
			organization_id: e.organizationId ?? null,
			business_id: e.organizationId ? null : e.businessId ?? null,
			role: e.role,
			start_year: e.startYear,
			start_month: e.startMonth ?? null,
			end_year: e.isCurrent ? null : e.endYear ?? null,
			// An end month travels only beside an end year; a current role has neither.
			end_month: e.isCurrent || !e.endYear ? null : e.endMonth ?? null,
			is_current: e.isCurrent,
			summary: e.summary,
		}));
	}
	if (patch.education) {
		out.education = patch.education.map((d) => ({
			id: d.id ?? null,
			school: d.school,
			university_id: d.universityId ?? null,
			credential: d.credential,
			field: d.field,
			start_year: d.startYear,
			start_month: d.startMonth ?? null,
			end_year: d.endYear ?? null,
			// An end month travels only beside an end year (Decision #695).
			end_month: d.endYear ? d.endMonth ?? null : null,
		}));
	}
	if (patch.certifications) {
		// `verified` never travels: it is the platform's claim, not the owner's. Nor do `logo` and
		// `proof`, which the read derives; the proof file travels as its id, re-checked as the owner's own.
		out.certifications = patch.certifications.map((c) => ({
			id: c.id ?? null,
			name: c.name,
			issuer: c.issuer,
			issuer_id: c.issuerId ?? null,
			catalog_id: c.catalogId ?? null,
			issued_year: c.issuedYear,
			issued_month: c.issuedMonth ?? null,
			expires_year: c.expiresYear ?? null,
			// An expiry month travels only beside an expiry year (Decision #695).
			expires_month: c.expiresYear ? c.expiresMonth ?? null : null,
			credential_url: c.credentialUrl ?? null,
			credential_id: c.credentialId?.trim() || null,
			proof_file_id: c.proofFileId ?? null,
		}));
	}
	if (patch.settings) {
		const s = patch.settings;
		out.settings = {
			...(s.allowAvatarExpand !== undefined ? { allow_avatar_expand: s.allowAvatarExpand } : {}),
			...(s.showLocation !== undefined ? { show_location: s.showLocation } : {}),
			...(s.showLocalTime !== undefined ? { show_local_time: s.showLocalTime } : {}),
		};
	}
	return out;
}

/**
 * The words a save writes that Sightengine screens, keyed by the field the editor shows each on: the
 * headline, the story, a team's, business's or organisation's name, the skills as one field, and each
 * ledger row as one field keyed by its row (`experience.2`), which the editor shows on that row
 * (PRD-D23, Decision #748). A person's own name is the database floor's alone (PRD-D24).
 */
export function profileScreenFields(patch: ProfileSavePatch): Record<string, string | undefined> {
	const lines = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join("\n");
	const fields: Record<string, string | undefined> = {
		headline: patch.headline,
		story: patch.story === undefined ? undefined : flattenRichText(patch.story),
		name: patch.name,
		skills: patch.skills?.join("\n"),
	};
	patch.experience?.forEach((e, i) =>
		fields[`experience.${i}`] = lines(e.orgName, e.role, e.summary)
	);
	patch.education?.forEach((d, i) =>
		fields[`education.${i}`] = lines(d.school, d.credential, d.field)
	);
	patch.certifications?.forEach((c, i) => fields[`certifications.${i}`] = lines(c.name, c.issuer));
	return fields;
}

/**
 * Save the owner-editable fields in one transaction. Its public words ({@link profileScreenFields})
 * are screened first (Sightengine, T&S SN4), and `org.save_profile` is called as `service_role` for
 * the verified owner (Decision #621 (C)); a client holds no grant on it.
 */
export async function saveProfile(
	owner: ProfileOwner,
	patch: ProfileSavePatch,
	actor: ReadActor,
): Promise<ServiceResult<{ saved: true }>> {
	if (!canReadLive(actor)) return denied();
	const cleared = await clearPublicCopyWrite(actor, "profile", profileScreenFields(patch));
	if (!cleared.ok) return cleared.refusal;
	try {
		const { error } = await getServiceClient().schema("org").rpc("save_profile", {
			p_actor: cleared.actorId,
			p_owner_type: owner.type,
			p_owner_id: owner.id,
			p_patch: savePayload(patch),
		});
		if (error) return refusalFrom(error);
		return ok({ saved: true as const });
	} catch {
		return fail(503, { message: UNAVAILABLE });
	}
}

// #endregion

// #region Media state

interface RawMediaState {
	avatar: unknown;
	showcase: Array<{ position: number; alt: string; media: unknown }>;
}

/** Read back the profile's media as the editor draws it — what is STORED, after a write. */
export async function readMediaState(
	client: SupabaseClient,
	handle: string,
): Promise<ProfileMediaState | undefined> {
	const { data, error } = await client.schema("org").rpc("get_profile_view", { p_handle: handle });
	if (error || !data) return undefined;
	const raw = data as RawMediaState;
	const avatarRef = parseMediaRef(raw.avatar);
	return {
		avatar: avatarRef
			? {
				url: mediaUrl(avatarRef, "md") ?? "",
				full: mediaUrl(avatarRef, "lg") ?? undefined,
				placeholder: mediaPlaceholder(avatarRef),
			}
			: null,
		showcase: showcaseSlotsOf(raw.showcase ?? []),
	};
}

// #endregion

// #region Apply media

/**
 * Put one of the caller's library assets on the profile — as the profile photo, or into one
 * showcase slot (replacing whatever was there). Answers with the profile's media as now stored.
 */
export async function applyProfileMedia(
	owner: ProfileOwner,
	handle: string,
	input: ApplyMedia,
	actor: ReadActor,
): Promise<ServiceResult<ProfileMediaState>> {
	if (!canReadLive(actor)) return denied();
	const source = await readLibrarySource(actor, input.sourceAssetId);
	if (!source) {
		return fail(404, {
			message: "That file isn't in your library any more.",
			errors: { sourceAssetId: "not_found" },
		});
	}
	if (source.kind === "video" && input.target === "avatar") {
		return fail(422, { message: "A profile photo has to be a still image.", errors: { sourceAssetId: "video" } });
	}
	// A slot's alternative text is public copy: screened before anything is cut, and the showcase door
	// is the service role's, called for the verified owner (PRD-D23, Decision #748).
	let showcaseActor = "";
	if (input.target !== "avatar") {
		const cleared = await clearPublicCopyWrite(actor, "profile", { alt: input.alt });
		if (!cleared.ok) return cleared.refusal;
		showcaseActor = cleared.actorId;
	}

	const client = getUserClient(actor.accessToken);
	let rendition: Rendition;
	if (input.target === "avatar") {
		try {
			rendition = await writeRendition(owner, actor, source, input);
		} catch (error) {
			const refusal = renditionRefusal(error);
			return fail(refusal.status, { message: refusal.message, errors: refusal.errors });
		}
	} else {
		const cut = await cutShowcaseRendition(input.sourceAssetId, input.crop, actor, {
			owner,
			position: input.position ?? 1,
			stillOnly: "The first slot is your profile's thumbnail and has to be a still image.",
		});
		if (!cut.ok || !cut.data) return fail(cut.status, { message: cut.message, errors: cut.errors });
		rendition = cut.data.rendition;
	}

	try {
		if (input.target === "avatar") {
			const { error } = await client.schema("org").rpc("set_profile_avatar", {
				p_owner_type: owner.type,
				p_owner_id: owner.id,
				p_file_id: rendition.id,
			});
			if (error) {
				await retireRendition(rendition);
				return refusalFrom(error);
			}
		} else {
			const current = await client.schema("org").from("profile_showcase_items")
				.select("position, file_id, alt")
				.eq("owner_type", owner.type)
				.eq("owner_id", owner.id);
			if (current.error) {
				await retireRendition(rendition);
				return fail(503, { message: UNAVAILABLE });
			}
			const position = input.position ?? 1;
			const rows = (current.data ?? []) as Array<{ position: number; file_id: string; alt: string }>;
			const previous = rows.find((r) => r.position === position);
			const slots = [
				...rows.filter((r) => r.position !== position).map((r) => ({
					position: r.position,
					file_id: r.file_id,
					alt: r.alt,
				})),
				{ position, file_id: rendition.id, alt: input.alt ?? previous?.alt ?? "" },
			].sort((a, b) => a.position - b.position);
			const { error } = await getServiceClient().schema("org").rpc("save_showcase", {
				p_actor: showcaseActor,
				p_owner_type: owner.type,
				p_owner_id: owner.id,
				p_slots: slots,
			});
			if (error) {
				await retireRendition(rendition);
				return refusalFrom(error);
			}
		}
	} catch {
		await retireRendition(rendition);
		return fail(503, { message: UNAVAILABLE });
	}

	const state = await readMediaState(client, handle);
	return state ? ok(state) : fail(503, { message: UNAVAILABLE });
}

// #endregion

// #region Showcase grid

/**
 * Save the whole showcase grid — used to empty a slot, move items between slots or edit alt text.
 * Every file must already be one of this profile's showcase renditions; the database checks it. The
 * alternative text is screened first, and the door called as `service_role` for the verified owner
 * (PRD-D23, Decision #748).
 */
export async function saveShowcaseGrid(
	owner: ProfileOwner,
	handle: string,
	input: SaveShowcase,
	actor: ReadActor,
): Promise<ServiceResult<ProfileMediaState>> {
	if (!canReadLive(actor)) return denied();
	const cleared = await clearPublicCopyWrite(actor, "profile", {
		alt: input.slots.map((s) => s.alt).join("\n"),
	});
	if (!cleared.ok) return cleared.refusal;
	try {
		const client = getUserClient(actor.accessToken);
		const { error } = await getServiceClient().schema("org").rpc("save_showcase", {
			p_actor: cleared.actorId,
			p_owner_type: owner.type,
			p_owner_id: owner.id,
			p_slots: input.slots.map((s) => ({ position: s.position, file_id: s.fileId, alt: s.alt })),
		});
		if (error) return refusalFrom(error);
		const state = await readMediaState(client, handle);
		return state ? ok(state) : fail(503, { message: UNAVAILABLE });
	} catch {
		return fail(503, { message: UNAVAILABLE });
	}
}

// #endregion

// #region Portfolio pieces

/** One item as `org.save_portfolio_piece` reads it: a stored file, what it was added as, its caption. */
export interface PortfolioItemPayload {
	file_id: string;
	/** Absent for a KEPT item — the door keeps the kind it stored. */
	kind?: WorkPieceMediaKind;
	caption: string | null;
}

/**
 * The snake_case piece `org.save_portfolio_piece` reads (Decision #688). An empty client or category
 * travels as none. `media` absent keeps the stored items; `cover` absent keeps the stored cover, and
 * `null` clears it — the door tells the two apart by whether the key is there at all.
 */
export function portfolioPayload(
	input: SavePortfolioPiece,
	media: readonly PortfolioItemPayload[] | undefined,
	cover: string | null | undefined,
): Record<string, unknown> {
	const blank = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
	return {
		id: input.id ?? null,
		title: input.title.trim(),
		client: blank(input.client),
		category: blank(input.category),
		description: input.description ?? "",
		is_public: input.isPublic,
		...(media ? { media } : {}),
		...(cover !== undefined ? { cover_file_id: cover } : {}),
	};
}

/**
 * Publish one NEW item of a piece from the owner's library: a still or a video through the showcase
 * cut (a video may lead — a portfolio tile plays), else a glTF model through the model path. The
 * library row decides which: a file the media reader does not know as a picture or a video is tried
 * as a model, and one that is neither is "not in your library".
 */
async function cutPortfolioItem(
	owner: ProfileOwner,
	sourceAssetId: string,
	crop: CropState | undefined,
	actor: ReadActor,
	position: number,
): Promise<ServiceResult<{ rendition: Rendition; kind: WorkPieceMediaKind }>> {
	const cut = await cutShowcaseRendition(sourceAssetId, crop, actor, {
		owner,
		position,
		videoFirst: true,
		displayName: `Portfolio item ${position}`,
	});
	if (cut.ok && cut.data) return ok({ rendition: cut.data.rendition, kind: cut.data.kind });
	if (cut.status !== 404) return fail(cut.status, { message: cut.message, errors: cut.errors });
	const model = await cutModelRendition(sourceAssetId, actor, owner, `Portfolio model ${position}`);
	if (model.ok && model.data) return ok({ rendition: model.data.rendition, kind: "model" as const });
	return model.status === 404
		? fail(404, { message: cut.message, errors: cut.errors })
		: fail(model.status, { message: model.message, errors: model.errors });
}

/**
 * Create or edit one portfolio piece and its one to five items (Decision #688). Every NEW item and a
 * new cover are cut first — public renditions from the caller's library assets, each screened — and
 * then the definer door decides whether the piece and those files may go on this profile. A refusal
 * anywhere retires every rendition this call cut, so a refused write leaves no public object behind.
 * The piece's words (title, client, category, description and the items' captions, under `media`) are
 * screened before anything is cut, and the door is the service role's, called for the verified owner
 * (PRD-D23, Decision #748).
 */
export async function savePortfolioPiece(
	owner: ProfileOwner,
	input: SavePortfolioPiece,
	actor: ReadActor,
): Promise<ServiceResult<{ id: string }>> {
	if (!canReadLive(actor)) return denied();
	const cleared = await clearPublicCopyWrite(actor, "profile", {
		title: input.title,
		client: input.client,
		category: input.category,
		description: input.description,
		media: input.media?.map((item) => item.caption ?? "").join("\n"),
	});
	if (!cleared.ok) return cleared.refusal;
	const cut: Rendition[] = [];
	const retireAll = async () => {
		for (const rendition of cut) await retireRendition(rendition);
	};
	let media: PortfolioItemPayload[] | undefined;
	if (input.media) {
		media = [];
		for (const [i, item] of input.media.entries()) {
			const caption = item.caption?.trim() || null;
			if ("fileId" in item) {
				media.push({ file_id: item.fileId, caption });
				continue;
			}
			const made = await cutPortfolioItem(owner, item.sourceAssetId, item.crop, actor, i + 1);
			if (!made.ok || !made.data) {
				await retireAll();
				const errors: FieldErrors | undefined = made.status === 404 || made.status === 422
					? { media: made.message ?? "That file can't be added to a piece." }
					: undefined;
				return fail(made.status, { message: made.message, errors });
			}
			cut.push(made.data.rendition);
			media.push({ file_id: made.data.rendition.id, kind: made.data.kind, caption });
		}
	}
	let cover: string | null | undefined;
	if (input.cover === null) cover = null;
	else if (input.cover) {
		const made = await cutShowcaseRendition(input.cover.sourceAssetId, input.cover.crop, actor, {
			owner,
			position: 1,
			stillOnly: "A portfolio cover has to be a still image.",
			displayName: "Portfolio cover",
		});
		if (!made.ok || !made.data) {
			await retireAll();
			const errors: FieldErrors | undefined = made.status === 404 || made.status === 422
				? { cover: made.message ?? "That picture can't be used as a cover." }
				: undefined;
			return fail(made.status, { message: made.message, errors });
		}
		cut.push(made.data.rendition);
		cover = made.data.rendition.id;
	}
	try {
		const { data, error } = await getServiceClient().schema("org").rpc(
			"save_portfolio_piece",
			{
				p_actor: cleared.actorId,
				p_owner_type: owner.type,
				p_owner_id: owner.id,
				p_piece: portfolioPayload(input, media, cover),
			},
		);
		if (error) {
			await retireAll();
			return refusalFrom(error);
		}
		const id = (data as { id?: string } | null)?.id ?? input.id;
		if (!id) {
			await retireAll();
			return fail(503, { message: UNAVAILABLE });
		}
		return ok({ id });
	} catch {
		await retireAll();
		return fail(503, { message: UNAVAILABLE });
	}
}

/** Take one piece off the profile: archived (never deleted), its cover and items retired. */
export async function archivePortfolioPiece(
	owner: ProfileOwner,
	id: string,
	actor: ReadActor,
): Promise<ServiceResult<{ archived: true }>> {
	if (!canReadLive(actor)) return denied();
	try {
		const { error } = await getUserClient(actor.accessToken).schema("org").rpc("archive_portfolio_piece", {
			p_owner_type: owner.type,
			p_owner_id: owner.id,
			p_piece_id: id,
		});
		if (error) return refusalFrom(error);
		return ok({ archived: true as const });
	} catch {
		return fail(503, { message: UNAVAILABLE });
	}
}

// #endregion

// #region Follow

/**
 * Follow or unfollow a profile as the caller. Idempotent both ways: a repeat follow adds no second
 * edge (the table is unique on the pair) and unfollowing somebody not followed is a no-op. Answers
 * with the follower count as it now stands.
 */
export async function setFollow(
	owner: ProfileOwner,
	follow: boolean,
	actor: ReadActor,
): Promise<ServiceResult<{ follows: boolean; followers: number }>> {
	if (!canReadLive(actor)) return fail(401, { message: "Sign in to follow." });
	if (owner.type === "user" && owner.id === actor.userId) {
		return fail(422, { message: "You can't follow yourself." });
	}
	try {
		const client = getUserClient(actor.accessToken);
		const table = client.schema("org").from("profile_follows");
		const write = follow
			? await table.upsert(
				{ follower_user_id: actor.userId, target_entity_type: owner.type, target_entity_id: owner.id },
				{ onConflict: "follower_user_id,target_entity_type,target_entity_id", ignoreDuplicates: true },
			)
			: await table.delete()
				.eq("follower_user_id", actor.userId)
				.eq("target_entity_type", owner.type)
				.eq("target_entity_id", owner.id);
		// A follow of someone in a block with the caller (Decision #749): the floor's own sentence.
		const blocked = blockRefusal(write.error);
		if (blocked) {
			return fail(blocked.status, { message: blocked.message, details: blocked.details });
		}
		if (write.error) return refusalFrom(write.error);
		const count = await client.schema("org").from("profile_follows")
			.select("id", { count: "exact", head: true })
			.eq("target_entity_type", owner.type)
			.eq("target_entity_id", owner.id);
		return ok({ follows: follow, followers: count.count ?? 0 });
	} catch {
		return fail(503, { message: UNAVAILABLE });
	}
}

// #endregion
