import type { HomeVerificationBadge, HomeViewModel } from "@projective/types/home";
import type { VerificationStamp } from "@projective/types/org";
import { MetaLine, VerificationStampBadge } from "@projective/ui/display";
import type { IconName } from "@projective/ui/icons";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import HomeHeaderActions from "../islands/HomeHeaderActions.island.tsx";
import HomeTabStrip from "../islands/HomeTabStrip.island.tsx";
import { greetingAt, greetingName, homeTabs } from "../core/home-view.ts";

/**
 * HomeBand — the header every `/home` tab shares (Decisions #633, #676, #677). The sheet's two
 * corners hold only the acting-as switcher (inline start) and `+ Create` (inline end), in
 * `HomeHeaderActions`. Centred under them, with generous space around it, the identity: the avatar
 * inside its setup ring, the greeting in the display register — both links to the principal's profile
 * (a person's `/@handle`, an entity's console) — and one centred MetaLine of facts (handle ·
 * Standing or client trust · availability · workload). Then the underlined tab strip of the three
 * addresses, centred on one hairline. Nothing here is a pill: the facts are text (§B.11), the crest
 * is an icon (§B.11.4).
 */

const STAMP_OF: Readonly<Record<HomeVerificationBadge, VerificationStamp>> = {
	none: "none",
	"seal-check": "id_verified",
	"shield-check": "vault_verified",
	"keystone-check": "corporate_verified",
};

const TAB_ICON: Readonly<Record<string, IconName>> = {
	overview: "dashboard",
	analytics: "analytics",
	activity: "history",
};

export function HomeBand({ home }: { home: HomeViewModel }) {
	const { identity, links, switcher, createActions } = home.header;
	const pct = identity.profileCompletenessPct;
	const trust = identity.clientTrustScore;
	const workload = identity.workload ?? null;
	const handle = identity.handle ? `@${identity.handle}` : null;
	const person = home.context.kind === "personal" || home.context.kind === "restricted";
	const heading = person
		? `${greetingAt(home.generatedAt, home.viewer.timeZone)}, ${
			greetingName(identity.displayName, true)
		}`
		: identity.displayName;
	const facts = [
		// An account with no display name is addressed by its handle already; the line does not repeat it.
		handle && handle !== identity.displayName ? handle : null,
		identity.standingRung ? `${identity.standingRung.label} standing` : null,
		trust
			? {
				text: `Client trust ${trust.score.toFixed(1)} of 5`,
				tabular: true,
				title: `${trust.reviewCount} ${trust.reviewCount === 1 ? "review" : "reviews"}`,
			}
			: null,
		// Derived from the working hours (Decision #408), never asserted: a fact, read-only here.
		identity.availabilityStatus && identity.availabilityLabel
			? { text: identity.availabilityLabel, title: "Set from your working hours" }
			: null,
		workload
			? {
				text: `Workload ${workload.currentWi.toFixed(1)} / ${workload.maxWi.toFixed(1)}`,
				tabular: true,
				title: "Workload Intensity you hold, against your capacity",
			}
			: null,
	];
	return (
		<header class="home-band">
			<HomeHeaderActions switcher={switcher} createActions={createActions} />
			<div class="home-band__identity">
				{/* The avatar repeats the heading's link for the pointer; the keyboard reaches it once. */}
				<a class="home-band__avatar" href={links.profile} tabIndex={-1} aria-hidden="true">
					<ProfileProgressAvatar
						label={identity.displayName}
						image={identity.avatarUrl ?? undefined}
						size="md"
						percent={pct}
						presence={identity.availabilityStatus}
					/>
				</a>
				<h1 class="home-band__name">
					<a class="home-band__name-link" href={links.profile}>
						{heading}
						<span class="ui-visually-hidden">
							{person ? ". Open your profile" : ". Open its profile"}
						</span>
					</a>
					<VerificationStampBadge stamp={STAMP_OF[identity.verificationBadge]} size="sm" />
				</h1>
				<MetaLine class="home-band__meta" items={facts} />
			</div>
			<HomeTabStrip
				class="home-band__tabs"
				label="Home pages"
				activeKey={home.tab}
				items={homeTabs(home.context.kind, home.tab).map((tab) => ({
					key: tab.key,
					label: tab.label,
					href: tab.href,
					icon: TAB_ICON[tab.key] ?? "dashboard",
				}))}
			/>
		</header>
	);
}
