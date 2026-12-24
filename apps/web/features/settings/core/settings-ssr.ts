import type { AgeOverride, UserContext } from "@projective/types/auth";
import type {
	SettingsAttentionFacts,
	SettingsSectionData,
	SettingsSectionEnvelope,
	SettingsSectionKey,
} from "@projective/types/settings";
import type { ReadActor } from "@server/services/read-actor.ts";
import { SettingsBackendService } from "@server/services/user/SettingsBackendService.ts";
import { UserBackendService } from "@server/services/user/UserBackendService.ts";
import { EmailsBackendService } from "@server/services/user/EmailsBackendService.ts";
import { NotificationCenterBackendService } from "@server/services/user/NotificationCenterBackendService.ts";
import { isUnder16 } from "@server/services/user/marketing-age.ts";
import { MessagingBackendService } from "@server/services/messaging/MessagingBackendService.ts";
import { ProfileBackendService } from "@server/services/profile/ProfileBackendService.ts";
import { PaymentBackendService } from "@server/services/finance/PaymentBackendService.ts";
import { IntegrationsBackendService } from "@server/services/integrations/IntegrationsBackendService.ts";
import { AccountLifecycleBackendService } from "@server/services/user/AccountLifecycleBackendService.ts";
import { DataExportBackendService } from "@server/services/user/DataExportBackendService.ts";
import { MfaBackendService } from "@server/services/auth/MfaBackendService.ts";
import { IdentitiesBackendService } from "@server/services/auth/IdentitiesBackendService.ts";
import { PlanBackendService } from "@server/services/finance/PlanBackendService.ts";
import { CardsBackendService } from "@server/services/finance/CardsBackendService.ts";
import { channelLiveness } from "@server/services/comms/channel-liveness.ts";
import { pendingSetupSteps, type ResolvedUiSettings, type UserEmail } from "@projective/types/org";
import {
	CHANNEL_LIVENESS_OVERRIDE_COOKIE,
	type ChannelLivenessOverride,
	EMAIL_DELIVERABILITY_OVERRIDE_COOKIE,
	type EmailDeliverabilityOverride,
	NO_LIVE_CHANNELS,
	parseChannelLivenessOverride,
	parseEmailDeliverabilityOverride,
} from "@projective/types/comms";
import { cardExpiryCounts } from "./attention-model.ts";
import { defaultMessagingRole } from "@features/messaging/core/conversation-model.ts";
import { DEFAULT_MESSAGING_SETTINGS } from "@features/messaging/core/messaging-defaults.ts";
import { resolveConnections } from "@features/files/core/integrations-ssr.ts";
import type { A11yOverlays } from "@web/utils/a11y-context.ts";
import { readCookies } from "@web/utils/auth-cookies.ts";
import { isDevelopmentEnv } from "@web/utils/app-env.ts";
import { refuseIfRestricted } from "@web/utils/age-gate.ts";
import { isAdultOnlySection } from "./settings-registry.ts";

/**
 * settings-ssr — the server-only composer behind every Settings surface (Decision #150): ONE read per
 * section, answered both to the console page (server-rendered) and to the contextual modal
 * (`GET /api/settings/[section]`), so the two can never show different data for the same section.
 *
 * It composes the fat services that already own each section's data and adds no logic of its own
 * beyond "what does this section need" — the same role `integrations-ssr.ts` and
 * `conversations-ssr.ts` play for their pages. A part that cannot be read becomes `null` plus a
 * reason; a section renders what it has and says what it lacks.
 */

// #region Inputs
/** Everything a section read needs from the request. */
export interface SettingsReadInput {
	context: UserContext;
	actor: ReadActor;
	/** The device's own overlays (the `pj.a11y` cookie) — the appearance fallback. */
	a11y?: A11yOverlays | null;
	/** Screen sharing mode as this request reads it (`ctx.state.screenShare`, Decision #297). */
	screenShare?: boolean;
	/** The Dev Context Switcher's channel-delivery override ({@link deliveryOverrideOf}). */
	deliveryOverride?: ChannelLivenessOverride | null;
	/** The Dev Context Switcher's email-deliverability override ({@link deliverabilityOverrideOf}). */
	deliverabilityOverride?: EmailDeliverabilityOverride | null;
	/** The Dev Context Switcher's `payoutReadiness: not_ready` (`isPayoutNotReadyRequest`). */
	payoutNotReady?: boolean;
	/** The Dev Context Switcher's age position (`ageOverrideOf`), development only. */
	ageOverride?: AgeOverride | null;
}

/**
 * The `pj.dev.notification-delivery` override on a request, or `null`. Honoured only when `DENO_ENV`
 * is `development`, so no deploy can be made to claim a channel delivers.
 */
export function deliveryOverrideOf(req: Request): ChannelLivenessOverride | null {
	if (!isDevelopmentEnv()) return null;
	return parseChannelLivenessOverride(readCookies(req)[CHANNEL_LIVENESS_OVERRIDE_COOKIE]);
}

/**
 * The `pj.dev.email-deliverability` override on a request, or `null`. Honoured only when `DENO_ENV`
 * is `development`, so no deploy can be made to hide or invent a bounce.
 */
export function deliverabilityOverrideOf(req: Request): EmailDeliverabilityOverride | null {
	if (!isDevelopmentEnv()) return null;
	return parseEmailDeliverabilityOverride(readCookies(req)[EMAIL_DELIVERABILITY_OVERRIDE_COOKIE]);
}

/**
 * The account read's addresses under a development override: `bounced` draws the primary as
 * undeliverable (COMMS NT3), `deliverable` draws every address fine; `null` leaves the server's answer.
 */
export function withDeliverability(
	emails: UserEmail[] | null,
	override: EmailDeliverabilityOverride | null | undefined,
): UserEmail[] | null {
	if (!emails || !override) return emails;
	return emails.map((e) => ({ ...e, undeliverable: override === "bounced" && e.isPrimary }));
}
// #endregion

// #region Sections
/**
 * The age gate on one section's read: the `403` a restricted (13–17) account is answered for an
 * adult-only section (the registry's `adultOnly` gate: billing, verification, scheduling), or `null`
 * to carry on. Every reader of a section's payload calls it first, so a minor is refused the payload
 * itself, not only the link to it (IW-L5). The `(dashboard)` guard already refuses the console pages
 * by path (`RESTRICTED_PATH_PREFIXES`); this is the same rule for the modal's `GET /api/settings/:section`.
 */
export function refuseRestrictedSection(
	key: SettingsSectionKey,
	req: Request,
	context: UserContext | null | undefined,
): Response | null {
	return isAdultOnlySection(key) ? refuseIfRestricted(req, context) : null;
}

/** Read one section's payload. Total: never throws, never 500s a page. */
export async function resolveSettingsSection(
	key: SettingsSectionKey,
	input: SettingsReadInput,
): Promise<SettingsSectionEnvelope> {
	try {
		return await readSection(key, input);
	} catch {
		return { data: emptySection(key, input), error: "This section couldn't be loaded just now." };
	}
}

async function readSection(
	key: SettingsSectionKey,
	input: SettingsReadInput,
): Promise<SettingsSectionEnvelope> {
	const { actor, context } = input;
	switch (key) {
		case "account": {
			const [identity, emails, policy, lifecycle, connected, dataExport, twoStep] = await Promise
				.all([
					SettingsBackendService.identity(actor),
					EmailsBackendService.list(actor),
					AccountLifecycleBackendService.handlePolicy(actor),
					AccountLifecycleBackendService.lifecycle(actor),
					IdentitiesBackendService.list(actor),
					DataExportBackendService.state(actor),
					MfaBackendService.state(actor, context.aal ?? null),
				]);
			const data: SettingsSectionData = {
				section: "account",
				identity: identity.data?.identity ?? null,
				emails: withDeliverability(
					emails.ok && emails.data ? emails.data.emails : null,
					input.deliverabilityOverride,
				),
				handlePolicy: policy.ok && policy.data ? policy.data.policy : null,
				lifecycle: lifecycle.ok && lifecycle.data ? lifecycle.data.lifecycle : null,
				connected: connected.ok && connected.data ? connected.data : null,
				dataExport: dataExport.ok && dataExport.data ? dataExport.data.dataExport : null,
				twoStep: twoStep.ok && twoStep.data ? twoStep.data : null,
			};
			const error = !emails.ok
				? emails.message ?? "Your email addresses couldn't be loaded."
				: null;
			return { data, error };
		}
		case "profile": {
			const handle = await personHandle(actor);
			if (!handle) {
				return {
					data: emptySection(key, input),
					error: "Your profile couldn't be loaded just now.",
				};
			}
			const [res, own] = await Promise.all([
				ProfileBackendService.editModel(handle, actor),
				UserBackendService.setup({ context, accessToken: actor.accessToken }),
			]);
			const model = res.ok && res.data ? res.data.model : null;
			const setup = own.ok && own.data ? own.data.setup : null;
			return {
				data: {
					section: "profile",
					handle,
					visibility: model?.visibility ?? null,
					settings: model?.settings ?? null,
					presence: setup?.presence ?? null,
					presenceHours: setup?.hours ?? null,
				},
				error: model ? null : res.message ?? "Your profile couldn't be loaded just now.",
			};
		}
		case "workspaces":
			return { data: { section: "workspaces" }, error: null };
		case "language": {
			const res = await UserBackendService.preferences({ context, accessToken: actor.accessToken });
			if (!res.ok || !res.data) {
				return { data: emptySection(key, input), error: res.message ?? null };
			}
			return { data: { section: "language", preferences: res.data.preferences }, error: null };
		}
		case "appearance": {
			const device = deviceUi(input);
			const [res, ui] = await Promise.all([
				SettingsBackendService.appearance({ actor, device: input.a11y }),
				SettingsBackendService.uiSettings({ actor, device }),
			]);
			const look = res.data ?? { appearance: emptyAppearance(input), live: false };
			return {
				data: {
					section: "appearance",
					appearance: look.appearance,
					reduceTransparency: (ui.data?.uiSettings ?? device).reduce_transparency,
					live: look.live,
				},
				error: null,
			};
		}
		case "shortcuts": {
			const res = await SettingsBackendService.uiSettings({ actor, device: deviceUi(input) });
			const ui = res.data ?? { uiSettings: deviceUi(input), live: false };
			return {
				data: { section: "shortcuts", uiSettings: ui.uiSettings, live: ui.live },
				error: null,
			};
		}
		case "privacy":
			return { data: emptySection(key, input), error: null };
		case "notifications": {
			const [res, under16] = await Promise.all([
				NotificationCenterBackendService.center(actor),
				isUnder16(actor, input.ageOverride),
			]);
			return {
				data: {
					section: "notifications",
					center: res.ok && res.data ? res.data.center : null,
					delivery: await channelLiveness(input.deliveryOverride ?? null),
					under16,
				},
				error: res.ok
					? res.message && res.data?.center.live === false ? res.message : null
					: res.message ?? null,
			};
		}
		case "messaging": {
			const res = await MessagingBackendService.settings(defaultMessagingRole(context), actor);
			return {
				data: {
					section: "messaging",
					settings: res.ok && res.data ? res.data.settings : DEFAULT_MESSAGING_SETTINGS,
				},
				error: res.ok ? null : res.message ?? "Your messaging settings couldn't be loaded.",
			};
		}
		case "scheduling": {
			const handle = await personHandle(actor);
			const [res, calendar, verification] = await Promise.all([
				handle ? ProfileBackendService.availability(handle, actor) : null,
				SettingsBackendService.calendarPrefs(actor),
				PaymentBackendService.verificationStatus(actor).catch(() => null),
			]);
			const availability = res?.ok && res.data ? res.data.availability : null;
			const v = verification?.ok && verification.data ? verification.data : null;
			const payoutReady = !input.payoutNotReady && !!v && v.kycStatus === "verified" &&
				v.payoutReady;
			return {
				data: { section: "scheduling", handle, availability, calendar, payoutReady },
				error: availability ? null : res?.message ?? "Your schedule couldn't be loaded just now.",
			};
		}
		case "billing": {
			const res = await PlanBackendService.current(actor);
			return {
				data: { section: "billing", plan: res.ok && res.data ? res.data.plan : null },
				error: null,
			};
		}
		case "verification": {
			const res = await PaymentBackendService.verificationStatus(actor);
			return {
				data: { section: "verification", status: res.ok && res.data ? res.data : null },
				error: res.ok ? null : res.message ?? "We couldn't read your verification just now.",
			};
		}
		case "integrations": {
			const { view, error } = await resolveConnections(actor);
			return { data: { section: "integrations", view: error ? null : view }, error };
		}
	}
}

/** A section's payload with nothing read — what an outage renders as. */
function emptySection(key: SettingsSectionKey, input: SettingsReadInput): SettingsSectionData {
	switch (key) {
		case "account":
			return {
				section: "account",
				identity: null,
				emails: null,
				handlePolicy: null,
				lifecycle: null,
				connected: null,
				dataExport: null,
			};
		case "profile":
			return { section: "profile", handle: null, visibility: null, settings: null };
		case "workspaces":
			return { section: "workspaces" };
		case "language":
			return {
				section: "language",
				preferences: {
					displayCurrency: input.context.displayCurrency,
					locale: input.context.locale,
					layoutDirection: "auto",
					dateFormat: input.context.dateFormat ?? null,
				},
			};
		case "appearance":
			return {
				section: "appearance",
				appearance: emptyAppearance(input),
				reduceTransparency: deviceUi(input).reduce_transparency,
				live: false,
			};
		case "shortcuts":
			return { section: "shortcuts", uiSettings: deviceUi(input), live: false };
		case "privacy":
			return { section: "privacy", screenShare: input.screenShare === true };
		case "notifications":
			return { section: "notifications", center: null, delivery: NO_LIVE_CHANNELS, under16: false };
		case "messaging":
			return { section: "messaging", settings: DEFAULT_MESSAGING_SETTINGS };
		case "scheduling":
			return {
				section: "scheduling",
				handle: null,
				availability: null,
				calendar: null,
				payoutReady: false,
			};
		case "billing":
			return { section: "billing", plan: null };
		case "verification":
			return { section: "verification", status: null };
		case "integrations":
			return { section: "integrations", view: null };
	}
}

function emptyAppearance(input: SettingsReadInput) {
	return {
		theme: "system" as const,
		contrast: input.a11y?.contrast ?? "standard",
		font: input.a11y?.font ?? "sans",
		cvd: input.a11y?.cvd ?? "none",
		motion: input.a11y?.motion ?? "standard",
	};
}

/** This device's copy of the cookie-mirrored half of `ui_settings` — the `pj.a11y` cookie. */
function deviceUi(input: SettingsReadInput): ResolvedUiSettings {
	return {
		show_tooltip_shortcuts: input.a11y?.tips ?? false,
		disabled_shortcuts: input.a11y?.keysOff ?? [],
		reduce_transparency: input.a11y?.solid ?? false,
	};
}

/**
 * The PERSON's handle — never `UserContext.handle`, which is the acting ENTITY's slug while acting as
 * a team or business (the Decision #149(A) trap). Read from the person's own `users_public` row.
 */
async function personHandle(actor: ReadActor): Promise<string | null> {
	const res = await SettingsBackendService.identity(actor);
	return res.data?.identity?.username ?? null;
}
// #endregion

// #region Attention facts
const factsMemo = new WeakMap<object, Promise<SettingsAttentionFacts>>();

/**
 * The attention facts for the request, read once per request no matter how many callers ask (the
 * lane and the dashboard page both do). Memoised on the request's `ctx.state` object, which the
 * server shares between a page's handler and its layout.
 */
export function attentionFactsFor(
	state: object,
	actor: ReadActor,
): Promise<SettingsAttentionFacts> {
	const cached = factsMemo.get(state);
	if (cached) return cached;
	const pending = readAttentionFacts(actor);
	factsMemo.set(state, pending);
	return pending;
}

async function readAttentionFacts(actor: ReadActor): Promise<SettingsAttentionFacts> {
	const [
		verification,
		connections,
		emails,
		progress,
		handle,
		cards,
		plan,
		identities,
		lifecycle,
	] = await Promise.all([
		PaymentBackendService.verificationStatus(actor).catch(() => null),
		IntegrationsBackendService.connections(actor).catch(() => null),
		EmailsBackendService.list(actor).catch(() => null),
		UserBackendService.getSetupProgress(actor).catch(() => null),
		personHandle(actor).catch(() => null),
		CardsBackendService.list({}, actor).catch(() => null),
		PlanBackendService.current(actor).catch(() => null),
		IdentitiesBackendService.list(actor).catch(() => null),
		AccountLifecycleBackendService.lifecycle(actor).catch(() => null),
	]);
	const v = verification?.ok && verification.data ? verification.data : null;
	const setup = progress?.ok && progress.data ? progress.data : null;
	const accounts = identities?.ok && identities.data ? identities.data : null;
	const scheduled = lifecycle?.ok && lifecycle.data ? lifecycle.data.lifecycle : null;
	return {
		verification: v
			? {
				isFreelancer: v.isFreelancer,
				kycStatus: v.kycStatus,
				payoutReady: v.payoutReady,
				payoutStatus: v.payoutAccount?.status ?? null,
				processorConnected: v.processorConnected,
				businessesNeedingKyb: v.businesses
					.filter((b) => b.kybStatus !== "verified")
					.map((b) => ({ id: b.id, name: b.name, canManage: b.canManage })),
			}
			: null,
		connections: connections?.ok && connections.data
			? connections.data.connections.map((c) => ({
				id: c.id,
				label: c.providerLabel,
				status: c.status,
			}))
			: null,
		unverifiedEmails: emails?.ok && emails.data
			? emails.data.emails.filter((e) => !e.verifiedAt).length
			: null,
		profile: setup && handle
			? {
				handle,
				score: setup.score,
				pendingSteps: pendingSetupSteps(setup).length,
				nextAction: setup.nextSuggestedAction,
			}
			: null,
		billing: cards?.ok && cards.data
			? {
				...cardExpiryCounts(cards.data.cards, new Date()),
				subscriptionState: plan?.ok && plan.data?.plan ? plan.data.plan.state : null,
			}
			: null,
		security: accounts || scheduled
			? {
				signInMethods: accounts?.identities.length ?? 0,
				canAddSignIn: accounts
					? accounts.available.some((provider) =>
						!accounts.identities.some((identity) => identity.provider === provider)
					)
					: false,
				accountDeletionAt: scheduled?.accountDeletion?.scheduledFor ?? null,
				freelancerRemovalAt: scheduled?.freelancerRemoval?.scheduledFor ?? null,
			}
			: null,
	};
}
// #endregion
