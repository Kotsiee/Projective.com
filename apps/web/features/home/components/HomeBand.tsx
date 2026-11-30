import type { HomeVerificationBadge, HomeViewModel } from "@projective/types/home";
import type { VerificationStamp } from "@projective/types/org";
import { MetaLine, VerificationStampBadge } from "@projective/ui/display";
import type { IconName } from "@projective/ui/icons";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import HomeHeaderActions from "../islands/HomeHeaderActions.island.tsx";
import HomeTabStrip from "../islands/HomeTabStrip.island.tsx";
import { homeTabs } from "../core/home-view.ts";

/**
 * HomeBand — the band every `/home` tab shares (Decision #633): the controls row (the acting-as
 * switcher, then the wallet pill, More and `+ Create`), the centred editorial identity — the setup
 * ring around the avatar, the display-register name with its verification crest, and one MetaLine of
 * facts (handle · Standing or client trust · availability · how far set up) — and the underlined tab
 * strip of the three addresses. Nothing here is a pill: the facts are text (§B.11), the crest is an
 * icon (§B.11.4).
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
	const { identity, links, switcher, wallet, createActions } = home.header;
	const pct = identity.profileCompletenessPct;
	const trust = identity.clientTrustScore;
	const handle = identity.handle ? `@${identity.handle}` : null;
	const facts = [
		// An account with no display name is shown by its handle already; the line does not repeat it.
		handle && handle !== identity.displayName ? handle : null,
		identity.standingRung ? `${identity.standingRung.label} standing` : null,
		trust
			? {
				text: `Client trust ${trust.score.toFixed(1)} of 5`,
				tabular: true,
				title: `${trust.reviewCount} ${trust.reviewCount === 1 ? "review" : "reviews"}`,
			}
			: null,
		identity.availabilityLabel,
		pct !== null && pct < 100 ? { text: `${pct}% set up`, tabular: true } : null,
	];
	return (
		<header class="home-band">
			<div class="home-band__bar">
				<HomeHeaderActions
					switcher={switcher}
					wallet={wallet}
					links={links}
					createActions={createActions}
				/>
			</div>
			<div class="home-band__identity">
				<ProfileProgressAvatar
					label={identity.displayName}
					image={identity.avatarUrl ?? undefined}
					size="md"
					percent={pct}
					presence={identity.availabilityStatus}
				/>
				<h1 class="home-band__name">
					<span>{identity.displayName}</span>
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
