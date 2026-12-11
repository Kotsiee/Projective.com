import type { ComponentChildren, JSX } from "preact";
import { PLATFORM_BASE_CURRENCY } from "@projective/types/finance";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import ProfileHero from "../islands/ProfileHero.island.tsx";
import OwnerContextBar from "../islands/OwnerContextBar.island.tsx";
import OwnerBar from "../islands/OwnerBar.island.tsx";
import ProfileTabs from "../islands/ProfileTabs.island.tsx";
import ProfileStyleAnchor from "../islands/ProfileStyleAnchor.island.tsx";
import { ProfileServicesSection } from "./ProfileServicesSection.tsx";
import { ProfileProductsSection } from "./ProfileProductsSection.tsx";
import { ProfilePanels } from "./ProfilePanels.tsx";
import { TABS_ANCHOR } from "../core/profile-model.ts";
import { ownerBlockPoints } from "@features/discovery/core/owner-hints.ts";
import type { ConsoleProfile, ConsoleProfilePage } from "../core/console-profile-ssr.ts";

/**
 * ConsoleProfileHost — a team's or business's console Profile (Decision #715, amending #713's R1): the
 * `/[handle]` owner page itself, hosted in the console canvas under its own lane row. Nothing here is a
 * copy — every block is the page's own island or component, on the page's own save path:
 *
 * - **The owner bar** — `← Back` to the console's Overview at the start; the score's split pill in the
 *   centre (a team's Discovery Score, a business's Readiness Score — `pill`, drawn by the caller from
 *   the same server data the Overview reads); and at the end {@link OwnerBar}'s View as a visitor
 *   (`eye`), View public profile (`globe`, a link to `/@handle`) and Settings, icon-only, each with a
 *   `Tooltip` and an `aria-label`.
 * - **The page** — {@link ProfileHero}, {@link OwnerContextBar}, Services, Products, and the sections
 *   ({@link ProfileTabs} over {@link ProfilePanels}: Work's showcase, About, Members, Reviews…), every
 *   section rendered and switched in place at `?tab=` on the console's own address (`hostPath`).
 *
 * The public `/@handle` stays the visitor's route, with its member notice for a member who opens it.
 * The profile sheets arrive through the islands' barrel; {@link ProfileStyleAnchor} carries them for the
 * server-rendered parts too (server-component CSS imports are dropped in Fresh 2, Decision #39).
 */
export interface ConsoleProfileHostProps {
	/** The owner context, from `resolveConsoleProfile` — render this host only when it is non-null. */
	data: ConsoleProfile;
	/** The page's other reads, from `resolveConsoleProfilePage`. */
	page: ConsoleProfilePage;
	/** The console's Overview — where Back returns. */
	backHref: string;
	/** The console's Settings. */
	settingsHref: string | null;
	/** The entity's public page (`/@handle`) — the owner bar's View public profile. */
	publicHref: string;
	/** The console Profile's own address — where the sections live (`?tab=`). */
	hostPath: string;
	/** The score's split pill, compact, or `null` for a viewer it is not read for. */
	pill: ComponentChildren | null;
	/** Whether the viewer is signed in (always, in the console) — the page's own flag. */
	authed?: boolean;
}

/** The console's Profile: the owner bar, then `/@handle`'s owner page. */
export function ConsoleProfileHost(props: ConsoleProfileHostProps): JSX.Element {
	const { data, page, pill } = props;
	const { profile, owner } = data;
	const authed = props.authed ?? true;
	const hints = ownerBlockPoints(page.score?.score);
	return (
		<div
			class="pf-scope pf-scope--console"
			data-pf-mode={owner.edit.preview ? "preview" : "edit"}
		>
			<ProfileStyleAnchor />
			<div class="pf-ownerbar" data-score={pill ? "true" : "false"}>
				<div class="pf-ownerbar__start">
					<Button
						href={props.backHref}
						variant="text"
						size="sm"
						icon={<Icon name="arrow-left" />}
						label="Back"
						aria-label="Back to Overview"
						class="shell-back shell-back--page pf-ownerbar__back"
					/>
				</div>
				{pill ? <div class="pf-ownerbar__centre">{pill}</div> : null}
				<OwnerBar
					personal={false}
					consoleSettingsHref={props.settingsHref}
					publicHref={props.publicHref}
					edit={owner.edit}
				/>
			</div>
			<div class="pf">
				<ProfileHero
					profile={profile}
					services={page.services}
					consultation={null}
					spend={null}
					preview
					authed={authed}
					hireProjects={[]}
					defaultCurrency={PLATFORM_BASE_CURRENCY}
					scopeId=""
					ownerEdit={owner.edit}
					ownerModel={owner.model}
				/>
				<OwnerContextBar
					profile={profile}
					model={owner.model}
					edit={owner.edit}
					weekStartsOn={data.weekStartsOn}
					hints={hints}
				/>
				<ProfileServicesSection services={page.services} authed={authed} ownerEmpty={null} />
				<ProfileProductsSection products={page.products} authed={authed} />
				<section id={TABS_ANCHOR} class="pf-sections" aria-label="Profile sections">
					<ProfileTabs
						profile={profile}
						active={page.active}
						edit={owner.edit}
						hostPath={props.hostPath}
					/>
					{/* `.ex` carries the explore-card `--ex-*` tokens the reused collections read. */}
					<div class="ex pf-tabpanel">
						<ProfilePanels
							profile={profile}
							active={page.active}
							panels={page.panels}
							authed={authed}
							owner={owner}
						/>
					</div>
				</section>
			</div>
		</div>
	);
}
