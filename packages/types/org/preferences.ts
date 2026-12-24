import { z } from "zod";
import { DEFAULT_LOCALE, PLATFORM_BASE_CURRENCY } from "../finance/fx.ts";
import { CalendarInspectMode, EntryRemindersSchema } from "../scheduling/reminders.ts";

/**
 * org.user_preferences — the Zod SSOT for per-user preferences, including the additive i18n /
 * localization columns (`preferred_display_currency`, `layout_direction`) from migration
 * 20260723090000. Mirrors the table column-for-column and backs `documentation/database/org/*` — the
 * three land together (root CLAUDE.md §1).
 *
 * NOTE: `locale` (BCP-47, default `en-GB`) already carries language + region, so no separate
 * `preferred_locale`/`language` column exists; `layoutDirection` is deliberately INDEPENDENT of it
 * (`auto` resolves to the locale's natural direction). See DESIGN_SYSTEM.md §A.6 (RtL/LtR contract).
 */

/** `org.layout_direction` — the document `dir` a user prefers, independent of language. */
export const LayoutDirection = z.enum(["ltr", "rtl", "auto"]);
export type LayoutDirection = z.infer<typeof LayoutDirection>;

/**
 * `org.user_preferences.date_format` — an explicit numeric date order. `null` (the column's
 * default) follows the locale, so a language change re-orders dates unless the person chose one.
 */
export const DateFormat = z.enum(["dmy", "mdy", "ymd"]);
export type DateFormat = z.infer<typeof DateFormat>;

// #region Direction
/** Languages written right to left (ISO 639 primary subtags). */
const RTL_LANGUAGES: ReadonlySet<string> = new Set([
	"ar",
	"arc",
	"ckb",
	"dv",
	"fa",
	"he",
	"iw",
	"ji",
	"ps",
	"sd",
	"syr",
	"ug",
	"ur",
	"yi",
]);

/** Scripts written right to left (ISO 15924, lower-cased), for an explicit `-Arab`-style subtag. */
const RTL_SCRIPTS: ReadonlySet<string> = new Set([
	"adlm",
	"arab",
	"hebr",
	"mand",
	"nkoo",
	"rohg",
	"samr",
	"syrc",
	"thaa",
]);

/** The natural direction of a BCP-47 locale's script. An explicit script subtag wins. */
export function localeDirection(locale: string): "ltr" | "rtl" {
	const parts = locale.trim().toLowerCase().replace(/_/g, "-").split("-").filter(Boolean);
	const script = parts.slice(1).find((part) => part.length === 4);
	if (script) return RTL_SCRIPTS.has(script) ? "rtl" : "ltr";
	return RTL_LANGUAGES.has(parts[0] ?? "") ? "rtl" : "ltr";
}

/** The direction to lay a document out in: an explicit choice, or `auto` resolved by the locale. */
export function resolveLayoutDirection(dir: LayoutDirection, locale: string): "ltr" | "rtl" {
	return dir === "auto" ? localeDirection(locale) : dir;
}
// #endregion

// #region Appearance & accessibility
/**
 * `org.user_preferences.theme` — the colour-scheme CHOICE. `system` follows `prefers-color-scheme`
 * live; the painted mode is derived on the client (DESIGN_SYSTEM.md §A.2, Decision #149(F)).
 */
export const ThemeChoice = z.enum(["system", "light", "dark"]);
export type ThemeChoice = z.infer<typeof ThemeChoice>;

/**
 * `org.user_preferences.contrast`. `standard` is NOT "force normal contrast": it adds no overlay, so
 * the reader's OS `prefers-contrast: more` still applies. `high` forces the AAA overlay.
 */
export const ContrastPreference = z.enum(["standard", "high"]);
export type ContrastPreference = z.infer<typeof ContrastPreference>;

/** `org.user_preferences.font` — `dyslexic` remaps every family to OpenDyslexic (§A.5). */
export const FontPreference = z.enum(["sans", "dyslexic"]);
export type FontPreference = z.infer<typeof FontPreference>;

/** `org.user_preferences.cvd` — the colour-vision shift; mirrors `@projective/ui/system` `CvdMode`. */
export const CvdPreference = z.enum(["none", "protan", "deutan", "tritan"]);
export type CvdPreference = z.infer<typeof CvdPreference>;

/**
 * `org.user_preferences.motion`. Like contrast, `standard` adds nothing — the OS
 * `prefers-reduced-motion` still collapses motion; `reduced` forces it on every device.
 */
export const MotionPreference = z.enum(["standard", "reduced"]);
export type MotionPreference = z.infer<typeof MotionPreference>;

/**
 * The appearance slice of `org.user_preferences` — the theme choice plus the four accessibility
 * overlays. The durable, cross-device copy; the `pj.a11y` cookie is its per-device mirror, which
 * is what server rendering reads so the overlays paint in the first byte.
 */
export const AppearancePreferencesSchema = z.object({
	theme: ThemeChoice,
	contrast: ContrastPreference,
	font: FontPreference,
	cvd: CvdPreference,
	motion: MotionPreference,
});
export type AppearancePreferences = z.infer<typeof AppearancePreferencesSchema>;

/** The column DEFAULTs — what a row nobody has touched behaves as. */
export const DEFAULT_APPEARANCE: AppearancePreferences = {
	theme: "system",
	contrast: "standard",
	font: "sans",
	cvd: "none",
	motion: "standard",
};
// #endregion

// #region UI settings — the `ui_settings` jsonb
/**
 * The keyboard shortcuts a person may switch off: every platform shortcut except the protected ones
 * (Escape, Tab, Ctrl/Cmd+B, the board's keyboard move and the file explorer's arrows, Enter and Space),
 * which are the keyboard's only route to something. Labels, keys and grouping are presentation and live in the app's registry
 * (`apps/web/features/shortcuts/core/shortcut-registry.ts`); this enum owns only the ids, so the stored
 * list and the registry cannot disagree about what a shortcut is called.
 */
export const ToggleableShortcutId = z.enum([
	"focus-search",
	"focus-header-search",
	"focus-lane-search",
	"screen-share",
	"open-feedback",
	"save",
	"emoji-picker",
	"attach-library",
	"attach-device",
	"voice-message",
	"find-in-conversation",
	"board-new-ticket",
	"ticket-switch-tab",
	"ticket-cycle-tabs",
	"files-find",
	"files-details",
	"files-select-all",
	"files-copy",
	"files-cut",
	"files-paste",
	"files-delete",
	"files-rename",
	"files-up",
]);
export type ToggleableShortcutId = z.infer<typeof ToggleableShortcutId>;

/**
 * The keys the platform keeps in `org.user_preferences.ui_settings`, spelled as stored. All optional:
 * an absent key means its default. Strict, so a patch cannot write a key nothing reads; a protected
 * or unknown shortcut id is refused here, at the trust boundary.
 */
export const UiSettingsSchema = z.object({
	/** Show each control's keyboard shortcut beside its tooltip label (default off). */
	show_tooltip_shortcuts: z.boolean().optional(),
	/** The shortcuts switched off (default none). */
	disabled_shortcuts: z.array(ToggleableShortcutId).max(ToggleableShortcutId.options.length)
		.optional(),
	/** How a picked calendar entry opens (default `panel`). */
	calendar_inspect_mode: CalendarInspectMode.optional(),
	/**
	 * The alerts every calendar entry gets unless overridden. `[]` is none; absent is the default
	 * (`DEFAULT_ENTRY_REMINDERS`). `scheduling.fn_event_alerts` reads this key.
	 */
	calendar_reminders: EntryRemindersSchema.optional(),
	/** Draw the header, bottom bar and sheets solid instead of as glass (default off). */
	reduce_transparency: z.boolean().optional(),
}).strict();
export type UiSettings = z.infer<typeof UiSettingsSchema>;

/**
 * The half of {@link UiSettings} the `pj.a11y` cookie mirrors, with every default applied: the
 * keyboard keys and `reduce_transparency`. The calendar keys resolve apart (`resolveCalendarPrefs`), on the page that reads them.
 */
export const ResolvedUiSettingsSchema = UiSettingsSchema.pick({
	show_tooltip_shortcuts: true,
	disabled_shortcuts: true,
	reduce_transparency: true,
}).required();
export type ResolvedUiSettings = z.infer<typeof ResolvedUiSettingsSchema>;

/** What an untouched `ui_settings` (`'{}'`) behaves as. */
export const DEFAULT_UI_SETTINGS: ResolvedUiSettings = {
	show_tooltip_shortcuts: false,
	disabled_shortcuts: [],
	reduce_transparency: false,
};

/**
 * Resolve a stored `ui_settings` value field by field. Total: an id the enum no longer knows (a retired
 * shortcut) is dropped and a malformed value falls back to its default, so an old row never fails a read.
 */
export function resolveUiSettings(raw: unknown): ResolvedUiSettings {
	const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
	const ids = Array.isArray(value.disabled_shortcuts) ? value.disabled_shortcuts : [];
	return {
		show_tooltip_shortcuts: value.show_tooltip_shortcuts === true,
		disabled_shortcuts: [
			...new Set(ids.filter((id) => ToggleableShortcutId.safeParse(id).success)),
		] as ToggleableShortcutId[],
		reduce_transparency: value.reduce_transparency === true,
	};
}
// #endregion

/**
 * The `preferred_display_currency` / `locale` column DEFAULTs, re-exported from the finance FX SSOT
 * rather than restated. The currency vocabulary is a finance concern and there is exactly one of it;
 * a second literal `"GBP"` here would be a value that could silently disagree with the rate table.
 * (Cross-domain import within `@projective/types`, matching `user/current-user.ts` → `auth`;
 * `finance` imports nothing outside itself, so the graph stays acyclic.)
 */
export {
	DEFAULT_LOCALE as DEFAULT_USER_LOCALE,
	PLATFORM_BASE_CURRENCY as DEFAULT_DISPLAY_CURRENCY,
};

/** A row of `org.user_preferences`. */
export const UserPreferencesSchema = z.object({
	userId: z.string(),
	theme: z.string().max(20),
	/** BCP-47 locale (language + region), e.g. `en-GB`. */
	locale: z.string().max(20),
	/** Presentational display-conversion target (ISO-4217); `null` = follow the origin/locale default. */
	preferredDisplayCurrency: z.string().min(3).max(3).nullable(),
	layoutDirection: LayoutDirection,
	uiSettings: z.record(z.string(), z.unknown()),
	contrast: ContrastPreference,
	font: FontPreference,
	cvd: CvdPreference,
	motion: MotionPreference,
	/** `null` = follow the locale's date order. */
	dateFormat: DateFormat.nullable(),
	/**
	 * Whether the person's own activity may choose the promoted listings on their Explore home (Decision
	 * #770). Read and saved through `/api/user/promotions`, not the preferences patch below.
	 */
	personalisedPromotions: z.boolean(),
	/**
	 * The country the person confirmed at sign-up (ISO 3166-1 alpha-2): the currency of every team,
	 * business or listing they create comes from it, never from the display currency (Decision #337,
	 * ruling M5 (b)). `null` = never confirmed, which maps to the platform base.
	 */
	country: z.string().regex(/^[A-Z]{2}$/).nullable(),
});
export type UserPreferences = z.infer<typeof UserPreferencesSchema>;

/**
 * The `PATCH /api/user/preferences` payload — a **partial** update, so a caller changing only the
 * display currency cannot accidentally clear a locale or a theme it never sent. Every field is
 * optional and validated independently; the fat service applies exactly what is present. Strict: the
 * email/push toggles are refused here — they are `comms.notification_prefs`, saved through
 * `NotificationCenterUpdateSchema` (Decision #204).
 *
 * `preferredDisplayCurrency` accepts `null` explicitly (the "follow the origin currency" state), so
 * clearing the preference is expressible and is not the same message as omitting the field.
 */
export const UserPreferencesUpdateSchema = z.object({
	theme: ThemeChoice.optional(),
	locale: z.string().max(20).optional(),
	preferredDisplayCurrency: z.string().min(3).max(3).nullable().optional(),
	layoutDirection: LayoutDirection.optional(),
	contrast: ContrastPreference.optional(),
	font: FontPreference.optional(),
	cvd: CvdPreference.optional(),
	motion: MotionPreference.optional(),
	/** `null` returns dates to the locale's own order. */
	dateFormat: DateFormat.nullable().optional(),
	/** Merged key by key into the stored `ui_settings`; a key it omits keeps its stored value. */
	uiSettings: UiSettingsSchema.optional(),
}).strict();
export type UserPreferencesUpdate = z.infer<typeof UserPreferencesUpdateSchema>;

/** The appearance keys of a {@link UserPreferencesUpdate} — the half a settings save splits off. */
export const APPEARANCE_KEYS = ["theme", "contrast", "font", "cvd", "motion"] as const;

/**
 * The preference keys the access-token hook stamps into `active_context` (`displayCurrency`,
 * `locale`, `dateFormat`, `layoutDirection`; Decision #341, ruling E1 Q9) — a save that changes one
 * needs a re-minted token to take effect, because the account chrome reads them from the token.
 */
export const CLAIM_PREFERENCE_KEYS = [
	"locale",
	"preferredDisplayCurrency",
	"dateFormat",
	"layoutDirection",
] as const;

/** Whether a preferences patch changes anything the access token carries. */
export function touchesTokenClaims(patch: UserPreferencesUpdate): boolean {
	return CLAIM_PREFERENCE_KEYS.some((key) => patch[key] !== undefined);
}

/**
 * Split a preferences patch into its appearance half, its display half (currency · locale ·
 * direction · date format) and its `ui_settings` half. Pure; an empty half comes back as `{}`.
 */
export function splitPreferencesPatch(
	patch: UserPreferencesUpdate,
): { appearance: Partial<AppearancePreferences>; display: UserPreferencesUpdate; ui: UiSettings } {
	const appearance: Partial<AppearancePreferences> = {};
	const display: UserPreferencesUpdate = {};
	for (const [key, value] of Object.entries(patch) as [keyof UserPreferencesUpdate, unknown][]) {
		if (value === undefined || key === "uiSettings") continue;
		if ((APPEARANCE_KEYS as readonly string[]).includes(key)) {
			(appearance as Record<string, unknown>)[key] = value;
		} else {
			(display as Record<string, unknown>)[key] = value;
		}
	}
	return { appearance, display, ui: patch.uiSettings ?? {} };
}

/**
 * The presentation slice of a user's preferences — the pair every money figure on the platform is
 * formatted with. Resolved server-side (JWT claim → preferences row → platform defaults) and shipped
 * into SSR so the first byte is already correct; also the shape the currency switcher PATCHes.
 *
 * Both fields are non-null here even though the column is nullable: this is the RESOLVED view, so
 * "follow the origin" has already been collapsed to a concrete currency by the resolver. A consumer
 * of this shape never has to decide what `null` meant.
 */
export const DisplayPreferencesSchema = z.object({
	/** The ISO-4217 currency every figure is formatted in for this viewer. */
	displayCurrency: z.string().min(3).max(3),
	/** The BCP-47 locale `Intl.NumberFormat` is given. */
	locale: z.string().max(20),
	/** The resolved document direction (`auto` already collapsed by the caller when it needs to be). */
	layoutDirection: LayoutDirection,
	/** The explicit date order, or `null` to follow {@link locale}. */
	dateFormat: DateFormat.nullable(),
});
export type DisplayPreferences = z.infer<typeof DisplayPreferencesSchema>;
