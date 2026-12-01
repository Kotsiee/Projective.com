import type { ComponentChildren, JSX } from "preact";
import "../styles/auth.css";
import ThemeToggle from "@web/features/theme/islands/ThemeToggle.island.tsx";

/**
 * AuthShell — the fixed, **non-scrolling** two-column auth frame. The whole surface is pinned to the
 * viewport (`100dvh`, `overflow: hidden`); the left `aside` is the rich interactive summary panel
 * (which owns the single Projective brand mark) and the right `main` carries a minimal top bar (any
 * page `utility` centred, the theme toggle at the end) over the active form. Softness over outlines
 * (DESIGN_SYSTEM.md §B.4): regions read through surface tint, depth, and spacing — the interactive
 * controls inside provide their own affordance.
 *
 * The right column IS the page's one `<main>` landmark: the `(auth)` routes render no other shell
 * (`(public)/_layout.tsx` passes them through bare), so nothing else can supply it, and the `aside`
 * stays its sibling — the form, not the overview, is where a screen reader's "main" lands.
 */
export interface AuthShellProps {
	/** The active form / step content (right column). */
	children: ComponentChildren;
	/** The left summary panel content (illustration, copy, glass card). */
	aside: ComponentChildren;
	/** Widen the form column (used by the onboarding wizard). */
	wide?: boolean;
	/** Optional footer row pinned under the form. */
	footer?: ComponentChildren;
	/** Icon-only utilities centred in the top bar (`/join`'s Google button); the theme toggle ends it. */
	utility?: ComponentChildren;
}

export function AuthShell(
	{ children, aside, wide, footer, utility }: AuthShellProps,
): JSX.Element {
	return (
		<div class={`auth${wide ? " auth--wide" : ""}`}>
			<aside class="auth__aside" aria-label="Overview">{aside}</aside>

			<main class="auth__main">
				{/* The brand mark lives once, in the aside; the top bar centres utilities, ends with the toggle. */}
				<header class="auth__topbar">
					<div class="auth__topbar-center">{utility}</div>
					<div class="auth__topbar-end">
						<ThemeToggle />
					</div>
				</header>

				<div class="auth__stage">
					<div class="auth__panel">{children}</div>
					{footer ? <div class="auth__footer">{footer}</div> : null}
				</div>
			</main>
		</div>
	);
}

/** AuthHeading — the title/subtitle block that opens a form panel (type weight + spacing, no boxes). */
export function AuthHeading(
	{ title, subtitle }: { title: string; subtitle?: ComponentChildren },
): JSX.Element {
	return (
		<div class="auth-heading">
			<h1 class="auth-heading__title">{title}</h1>
			{subtitle ? <p class="auth-heading__subtitle">{subtitle}</p> : null}
		</div>
	);
}
