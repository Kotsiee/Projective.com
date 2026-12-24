import type { JSX, Ref } from "preact";
import { useComputed, useSignal, useSignalEffect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { MoneyView, VerificationStampBadge } from "@projective/ui/display";
import { Button, ToggleSwitch } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import { cycleThemePreference, type ThemePreference, themePreference } from "@projective/ui/system";
import { screenShareActive } from "@projective/ui/utils/screen-share";
import { AllowanceMeter } from "@features/proposals/components/AllowanceMeter.tsx";
import { AuthService } from "@web/features/auth/core/AuthService.ts";
import { openFeedback } from "@web/features/feedback/core/feedback-bridge.ts";
import { AccountSetupNudge } from "@web/features/shell/components/AccountSetupNudge.tsx";
import { ContextSwitcherView } from "@web/features/shell/components/ContextSwitcherView.tsx";
import { DiscoveryScoreMenuRow } from "@web/features/shell/components/DiscoveryScoreMenuRow.tsx";
import { ProfileProgressAvatar } from "@web/features/shell/components/ProfileProgressAvatar.tsx";
import {
	UserStatusPicker,
	UserStatusTrigger,
} from "@web/features/shell/components/UserStatusPicker.tsx";
import { setupStepHref } from "@web/features/shell/core/account-setup.ts";
import { type IconName, NavIcon } from "@web/features/shell/core/nav-icons.tsx";
import { setScreenShareMode } from "@web/features/shell/core/screen-share-request.ts";
import { screenShareChordOff } from "@web/features/shell/core/screen-share-state.ts";
import { isAppleDevice, screenShareShortcutLabel } from "@web/features/shell/core/shortcuts.ts";
import { useActingBalance } from "@web/features/shell/hooks/useActingBalance.ts";
import type { ActingContexts } from "@web/features/shell/hooks/useActingContexts.ts";
import type { ShellAccountView } from "@web/features/shell/hooks/useShellAccount.ts";

// #region Vocabulary
/** The panel's views. */
type AccountView = "main" | "context" | "status";

/** What takes focus when a view opens; Main hands it back to the row that opened the one being left. */
const VIEW_ENTRY: Record<AccountView, string> = {
	main: ".shell-account__identity-hit",
	context: ".shell-subview__back",
	status: ".shell-subview__back",
};

/** The theme control's glyph and spoken name per preference, and the one a press moves to. */
const THEME_CONTROL: Record<ThemePreference, { icon: IconName; label: string; next: string }> = {
	light: { icon: "sun", label: "Light", next: "Dark" },
	dark: { icon: "moon", label: "Dark", next: "System" },
	system: { icon: "monitor", label: "System", next: "Light" },
};
// #endregion

/** Props for {@link AccountPanel}. */
export interface AccountPanelProps {
	account: ShellAccountView;
	contexts: ActingContexts;
	/** The surface it is drawn in; both can be in the page at once, so it also keeps their ids apart. */
	surface: "popover" | "sheet";
	/** Signing out of a protected route leaves for `/`; a public one reloads in place as a guest. */
	protectedRoute: boolean;
	/** Close the surface: a row was followed. */
	onNavigate: () => void;
	/** The identity block's button, for the surface's first focus. */
	focusRef?: Ref<HTMLButtonElement>;
}

/** One link row of the main view. */
function PanelLink(
	{ href, icon, label, accent, value, onClick }: {
		href: string;
		icon: IconName;
		label: string;
		accent?: boolean;
		/** The row's figure, at its inline end. */
		value?: JSX.Element | null;
		onClick: (event: MouseEvent) => void;
	},
): JSX.Element {
	return (
		<a
			class={`ui-menu-item shell-menu__item${accent ? " shell-menu__item--accent" : ""}`}
			href={href}
			onClick={onClick}
		>
			<span class="ui-menu-item__icon shell-menu__icon">
				<NavIcon name={icon} />
			</span>
			<span class="shell-menu__label">{label}</span>
			{value ? <span class="shell-menu__value">{value}</span> : null}
		</a>
	);
}

/**
 * AccountPanel — what the header's avatar opens: a popover from `--bp-md` up, a side sheet on a phone,
 * the same body in both. Three views:
 *
 *  - **main** — who you are and who you are acting as (the identity block opens the switcher), with the
 *    acting account's **Wallet** and its spendable balance beneath it; the proposal allowance, for anyone who sends proposals
 *    (Decisions #154, #520); your **status** (Decision #701); then your own places (View profile ·
 *    Become a Freelancer · Availability & hours · Saved · Settings · Feedback); the Discovery Score or
 *    the setup nudge; screen sharing mode (Decision #297); and theme and Log out.
 *  - **context** — {@link ContextSwitcherView}; choosing one re-stamps the session.
 *  - **status** — {@link UserStatusPicker}.
 *
 * It opens on `main` every time because its surface unmounts it on close. Where the work lives is not
 * here: that is the rail, and on a phone the bottom bar and its Menu sheet (`nav-model.ts`). Display
 * currency is not here either: it is switched from the wallet and at checkout (Decision #149).
 */
export function AccountPanel(
	{ account, contexts, surface, protectedRoute, onNavigate, focusRef }: AccountPanelProps,
): JSX.Element {
	const rootRef = useRef<HTMLDivElement>(null);
	const view = useSignal<AccountView>("main");
	const checklistOpen = useSignal(false);
	const loggingOut = useSignal(false);
	const { restricted, setup, setupHandle } = account;
	const idSuffix = surface === "sheet" ? "-sheet" : "";
	const balance = useActingBalance(!restricted && !account.simulated);

	// Screen sharing mode's switch reads the store and asks the bridge to change it, so cookie, sweep
	// and announcement run once wherever the change starts. The chord hint is read once mounted (the
	// server cannot tell an Apple device) and drops when the chord is off.
	const shareOn = useComputed(() => screenShareActive.value);
	const shareChord = useSignal<string | null>(null);
	useEffect(() => {
		if (screenShareChordOff()) return;
		const nav = globalThis.navigator;
		shareChord.value = screenShareShortcutLabel(isAppleDevice(nav.platform || nav.userAgent));
	}, []);

	// Read every list the first time the switcher shows.
	useSignalEffect(() => {
		if (view.value === "context") contexts.loadAll();
	});

	/**
	 * Move between views and land focus on the new one's entry control: the old one unmounts with its
	 * view, and a keyboard user must not be dropped onto `<body>`.
	 */
	function goTo(next: AccountView): void {
		const entry = next === "main" && view.peek() === "status"
			? ".shell-status-trigger"
			: VIEW_ENTRY[next];
		view.value = next;
		setTimeout(() => rootRef.current?.querySelector<HTMLElement>(entry)?.focus(), 0);
	}

	/**
	 * Revoke and clear the session, then leave a protected route for the public landing or reload a
	 * public one in place. The call resolves even on a network error (the cookies are cleared
	 * server-side), so the redirect always runs.
	 */
	async function logOut(): Promise<void> {
		if (loggingOut.peek()) return;
		loggingOut.value = true;
		await AuthService.logout();
		if (protectedRoute) globalThis.location.href = "/";
		else globalThis.location.reload();
	}

	// #region Views
	/**
	 * Ringed avatar, name, acting context, `@handle` · Standing. The whole block opens the switcher (one
	 * stretched button under it); the crest sits above that button and keeps its own behaviour.
	 */
	const identity = (): JSX.Element => {
		const meta = [
			setupHandle ? `@${setupHandle}` : null,
			account.standing ? `${account.standing.label} standing` : null,
		].filter(Boolean).join(" · ");
		return (
			<div class="shell-account__identity">
				<button
					ref={focusRef}
					type="button"
					class="shell-account__identity-hit"
					aria-label={`${account.displayName}, acting as ${account.actingName}. Switch context`}
					onClick={() => goTo("context")}
				/>
				<ProfileProgressAvatar
					label={account.displayName}
					image={account.avatarUrl}
					size="md"
					percent={account.percent}
					presence={account.presence.tone}
					celebrate={account.celebrate}
				/>
				<div class="shell-account__ident">
					<span class="shell-account__nameline">
						<span class="shell-account__name">{account.displayName}</span>
						<VerificationStampBadge
							stamp={account.stamp}
							size="xs"
							placement="bottom"
							celebrate={account.celebrate}
							class="shell-account__crest"
						/>
					</span>
					<span class="shell-account__acting-name">{account.actingName}</span>
					{meta ? <span class="shell-account__meta">{meta}</span> : null}
				</div>
				<NavIcon name="chevron" class="shell-account__identity-chevron" />
			</div>
		);
	};

	/** Screen sharing mode: a switch, not a `menuitemcheckbox`, because the panel is a dialog. */
	const screenShare = (): JSX.Element => {
		const id = `acct-share${idSuffix}`;
		const keysId = `acct-share-keys${idSuffix}`;
		return (
			<div class="shell-account__share">
				<span class="ui-menu-item__icon shell-menu__icon" aria-hidden="true">
					<Icon name={shareOn.value ? "eye-off" : "eye"} />
				</span>
				<label class="shell-account__share-text" for={id}>
					<span class="shell-menu__label">Screen sharing mode</span>
					{shareChord.value
						? <span class="shell-account__share-chord" id={keysId}>{shareChord.value}</span>
						: null}
				</label>
				<ToggleSwitch
					id={id}
					size="sm"
					value={shareOn}
					onValueChange={(on) => setScreenShareMode(on)}
					aria-label="Screen sharing mode"
					aria-describedby={shareChord.value ? keysId : undefined}
				/>
			</div>
		);
	};

	const mainView = (): JSX.Element => {
		const theme = THEME_CONTROL[themePreference.value];
		return (
			<>
				{identity()}
				{
					/* `/wallet` opens the acting account's own, so the shortcut and its balance sit with who
				    that is. `/home` prints the same figure in its band (Decision #680). */
				}
				{restricted ? null : (
					<PanelLink
						href="/wallet"
						icon="wallet"
						label="Wallet & payouts"
						value={balance
							? (
								<>
									<span class="ui-visually-hidden">, balance</span>
									{balance.estimated ? <span aria-hidden="true">≈</span> : null}
									<MoneyView
										minor={balance.minor}
										currency={balance.currency}
										displayCurrency={balance.currency}
										size="body"
									/>
								</>
							)
							: null}
						onClick={onNavigate}
					/>
				)}
				{account.allowance
					? <AllowanceMeter snapshot={account.allowance} onNavigate={onNavigate} />
					: null}
				{setup
					? (
						<UserStatusTrigger
							reading={account.presence.reading}
							shown={account.presence.shown}
							class="shell-account__status"
							onClick={() => goTo("status")}
						/>
					)
					: null}

				<div class="ui-menu-separator" role="separator" />

				<PanelLink
					href={account.links.viewProfile}
					icon="user"
					label="View profile"
					onClick={onNavigate}
				/>
				{account.isClient && !restricted
					? (
						<PanelLink
							href="/become-partner"
							icon="services"
							label="Become a Freelancer"
							accent
							onClick={onNavigate}
						/>
					)
					: null}
				{setupHandle && !restricted
					? (
						<PanelLink
							href={setupStepHref("working_hours", setupHandle)}
							icon="clock"
							label="Availability & hours"
							onClick={onNavigate}
						/>
					)
					: null}
				<PanelLink href="/saved" icon="saved" label="Saved" onClick={onNavigate} />
				<PanelLink
					href={account.links.settings}
					icon="settings"
					label="Settings"
					onClick={onNavigate}
				/>
				{/* The board opens over the page in its drawer; a modified click opens /feedback. */}
				<PanelLink
					href="/feedback"
					icon="feedback"
					label="Feedback & roadmap"
					onClick={(event) => {
						if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
						event.preventDefault();
						onNavigate();
						openFeedback();
					}}
				/>

				{account.discovery
					? (
						<>
							<div class="ui-menu-separator" role="separator" />
							<DiscoveryScoreMenuRow summary={account.discovery} onNavigate={onNavigate} />
						</>
					)
					: setup && setupHandle
					? (
						<>
							<div class="ui-menu-separator" role="separator" />
							<AccountSetupNudge
								setup={setup}
								handle={setupHandle}
								open={checklistOpen.value}
								onToggle={() => (checklistOpen.value = !checklistOpen.value)}
								onNavigate={onNavigate}
								celebrate={account.celebrate}
							/>
						</>
					)
					: null}

				<div class="ui-menu-separator" role="separator" />
				{screenShare()}
				<div class="shell-account__foot">
					<Button
						variant="text"
						severity="secondary"
						size="sm"
						iconOnly
						class="shell-account__theme"
						icon={<NavIcon name={theme.icon} />}
						aria-label={`Theme: ${theme.label}. Switch to ${theme.next}`}
						title={`Theme: ${theme.label}`}
						onClick={() => cycleThemePreference()}
					/>
					<Button
						variant="text"
						severity="danger"
						size="sm"
						class="shell-account__logout"
						icon={<NavIcon name="logout" />}
						label={loggingOut.value ? "Signing out…" : "Log out"}
						disabled={loggingOut.value}
						onClick={() => void logOut()}
					/>
				</div>
			</>
		);
	};

	const statusView = (): JSX.Element => (
		<div class="shell-subview">
			<div class="shell-subview__head">
				<button
					type="button"
					class="shell-subview__back"
					aria-label="Back"
					onClick={() => goTo("main")}
				>
					<NavIcon name="arrowLeft" />
				</button>
				<span class="shell-subview__title">Status</span>
			</div>
			<UserStatusPicker
				hours={setup?.hours ?? null}
				now={account.now}
				idPrefix={`acct-status${idSuffix}`}
			/>
			{setupHandle && !restricted
				? (
					<PanelLink
						href={setupStepHref("working_hours", setupHandle)}
						icon="clock"
						label="Working hours"
						onClick={onNavigate}
					/>
				)
				: null}
		</div>
	);

	const contextView = (): JSX.Element => (
		<ContextSwitcherView
			effCtx={account.effCtx}
			displayName={account.displayName}
			avatarUrl={account.avatarUrl}
			memberships={contexts.memberships}
			membershipsError={contexts.error}
			enterprises={contexts.enterprises}
			switching={contexts.switching}
			switchError={contexts.switchError}
			onBack={() => goTo("main")}
			onPersonal={contexts.exitToPersonal}
			onSwitch={contexts.switchTo}
			onNavigate={onNavigate}
		/>
	);
	// #endregion

	return (
		<div
			ref={rootRef}
			class={`shell-account${surface === "sheet" ? " shell-account--sheet" : ""}`}
		>
			{view.value === "status"
				? statusView()
				: view.value === "context"
				? contextView()
				: mainView()}
		</div>
	);
}
