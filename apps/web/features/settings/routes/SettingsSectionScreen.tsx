import { page } from "@projective/render";
import { define } from "@web/utils/state.ts";
import { readActor } from "@web/utils/api-session.ts";
import { asAuthenticatedContext } from "@projective/types/auth";
import { isPayoutNotReadyRequest } from "@web/utils/payout-gate.ts";
import { ageOverrideOf } from "@web/utils/age-gate.ts";
import { DEFAULT_SETTINGS_SECTION, isSettingsSectionKey } from "@projective/types/settings";
import {
	attentionFactsFor,
	deliverabilityOverrideOf,
	deliveryOverrideOf,
	resolveSettingsSection,
} from "../core/settings-ssr.ts";
import { sectionMeta, settingsHref } from "../core/settings-registry.ts";
import { attentionBySection, attentionItems } from "../core/attention-model.ts";
import { SettingsBody, settingsStamp } from "../components/SettingsBody.tsx";
import SettingsConsole from "../islands/SettingsConsole.island.tsx";

/**
 * `/settings/[section]` — one section of the Settings console (Decision #150), re-exported by
 * `routes/(dashboard)/settings/[section].tsx`.
 *
 * Thin controller: validate the segment (an unknown one 303s to the canonical first section — a
 * mistyped or retired address still lands somewhere useful), read the section through the SAME
 * composer the modal's `/api/settings/[section]` uses, and hand it to the island. `verification`
 * never reaches here — its static route renders its own console in the same lane.
 * The guest bounce is the `(dashboard)` middleware's job.
 *
 * The body renders in `SettingsBody`, the console's swap frame (Decision #699): the attention marks
 * ride along for the lane (the same memoised read the lane's resolver makes), and the island carries
 * this render's stamp as its key, so a swap always mounts it fresh.
 */
export const handler = define.handlers({
	async GET(ctx) {
		const key = ctx.params.section;
		if (!isSettingsSectionKey(key)) {
			return new Response(null, {
				status: 303,
				headers: { location: settingsHref(DEFAULT_SETTINGS_SECTION) },
			});
		}
		const context = asAuthenticatedContext(ctx.state.userContext);
		const actor = readActor(ctx);
		const [initial, facts] = await Promise.all([
			resolveSettingsSection(key, {
				context,
				actor,
				a11y: ctx.state.a11y,
				screenShare: ctx.state.screenShare,
				deliveryOverride: deliveryOverrideOf(ctx.req),
				deliverabilityOverride: deliverabilityOverrideOf(ctx.req),
				payoutNotReady: isPayoutNotReadyRequest(ctx.req),
				ageOverride: ageOverrideOf(ctx.req),
			}),
			attentionFactsFor(ctx.state, actor),
		]);
		ctx.state.title = `${sectionMeta(key).label} · Settings · Projective`;
		return page({
			section: key,
			context,
			initial,
			marks: attentionBySection(attentionItems(facts)),
			stamp: settingsStamp(),
		});
	},
});

export default define.page<typeof handler>(function SettingsSectionPage({ data }) {
	return (
		<SettingsBody
			stamp={data.stamp}
			section={data.section}
			marks={data.marks}
			context={data.context}
		>
			<SettingsConsole
				key={data.stamp}
				section={data.section}
				context={data.context}
				initial={data.initial}
			/>
		</SettingsBody>
	);
});
