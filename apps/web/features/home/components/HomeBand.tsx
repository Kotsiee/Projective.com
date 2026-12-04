import type { HomeVerificationBadge, HomeViewModel } from "@projective/types/home";
import type { VerificationStamp } from "@projective/types/org";
import { MetaLine, VerificationStampBadge } from "@projective/ui/display";
import { Button } from "@projective/ui/fields";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import HomeHeaderActions from "../islands/HomeHeaderActions.island.tsx";
import { greetingAt, greetingName, OPEN_BRIEFS_HREF } from "../core/home-view.ts";

/**
 * HomeBand — the header every `/home` tab shares (Decision #680, refining #633, #676 and #677).
 *
 * A spacious, centred column held to `--home-band-max` (720px). At its top centre the acting-as pill
 * — `[avatar] Personal · £0.00 ▾`, the live balance restored to the header — and in its inline-end
 * corner the `···` kebab and the circular Settings button (`HomeHeaderActions`). The band's empty
 * space answers a right-click with the kebab's menu. Under them, the identity: the avatar inside its
 * setup ring, its pip the derived availability (teal available, half-amber busy, hollow away); the
 * greeting in the display register, a link to the principal's profile; and one centred line of facts.
 *
 * The facts are a MetaLine — text, never controls (§B.11). The availability is the one fact that is
 * also a door, so it is drawn BESIDE the MetaLine as its own small control: the status, a link to the
 * working hours it is derived from (Decision #676 (A): there is no manual override). The page tabs
 * are not here: they dock under the top bar, so they are the page's child (`HomeDockTabs`).
 */

const STAMP_OF: Readonly<Record<HomeVerificationBadge, VerificationStamp>> = {
	none: "none",
	"seal-check": "id_verified",
	"shield-check": "vault_verified",
	"keystone-check": "corporate_verified",
};

/** The band's id: the surface a right-click opens the action menu on. */
export const HOME_BAND_ID = "home-band";

export function HomeBand({ home }: { home: HomeViewModel }) {
	const { identity, links, switcher, wallet, createActions } = home.header;
	const pct = identity.profileCompletenessPct;
	const trust = identity.clientTrustScore;
	const workload = identity.workload ?? null;
	const handle = identity.handle ? `@${identity.handle}` : null;
	const person = home.context.kind === "personal" || home.context.kind === "restricted";
	const seller = home.context.persona === "freelancer" && home.context.kind !== "restricted";
	const heading = person
		? `${greetingAt(home.generatedAt, home.viewer.timeZone)}, ${
			greetingName(identity.displayName, true)
		}`
		: identity.displayName;
	const status = identity.availabilityStatus && identity.availabilityLabel
		? { tone: identity.availabilityStatus, label: identity.availabilityLabel }
		: null;
	const statusHref = identity.availabilityHref ?? null;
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
		workload
			? {
				text: `Workload ${workload.currentWi.toFixed(1)} / ${workload.maxWi.toFixed(1)}`,
				tabular: true,
				title: "Workload Intensity you hold, against your capacity",
			}
			: null,
		// With nowhere to change it, the status is only a fact: text in the line, never a pill (§B.11).
		status && !statusHref ? { text: status.label, title: "Set from your working hours" } : null,
	];

	return (
		<header class="home-band" id={HOME_BAND_ID}>
			<HomeHeaderActions
				switcher={switcher}
				wallet={wallet}
				acting={{
					kind: home.context.principal.type,
					name: identity.displayName,
					avatarUrl: identity.avatarUrl,
				}}
				createActions={createActions}
				settingsHref={links.settings}
				availabilityHref={statusHref}
				proposalHref={seller ? OPEN_BRIEFS_HREF : null}
				surfaceId={HOME_BAND_ID}
			/>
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
				<div class="home-band__facts">
					<MetaLine class="home-band__meta" items={facts} />
					{status && statusHref
						? (
							<Button
								href={statusHref}
								class="home-status"
								severity="neutral"
								variant="outlined"
								size="sm"
								rounded
								data-presence={status.tone}
								title="Set from your working hours"
								icon={<span class="home-status__dot" />}
							>
								{status.label}
								<span class="ui-visually-hidden">. Change your working hours</span>
							</Button>
						)
						: null}
				</div>
			</div>
		</header>
	);
}
