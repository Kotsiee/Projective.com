/**
 * @projective/ui/fields — form controls, actions & adornments (DESIGN_SYSTEM.md §C.1).
 *
 * A full PrimeNG-parity control set adapted to the Projective contract: Pure CSS + strict BEM,
 * token-only (`var(--*)`), signal-first (`@preact/signals`), with comprehensive ARIA + keyboard and
 * reduced-motion honoured throughout. Interactive controls live in `islands/`; zero-JS adornments
 * and the Button in `components/`; the field wrapper in `wrappers/`. Shared state/positioning logic
 * lives in `hooks/`, shared vocabulary in `types/`.
 *
 * Every bound control accepts the {@link Bindable} value contract — a raw value (uncontrolled) or a
 * `Signal<T>` (controlled) — via the `useControllable` hook. PrimeNG-familiar aliases are provided
 * where our canonical name differs (`Dropdown`→`Select`, `InputSwitch`→`ToggleSwitch`).
 */

// #region Shared vocabulary & hooks
export type {
	BaseFieldProps,
	Bindable,
	FieldSize,
	FieldStatus,
	FieldVariant,
	Option,
	OptionGroup,
	Severity,
	ValueChange,
} from "./types/mod.ts";

export { useControllable } from "./hooks/useControllable.ts";
export type { Controllable } from "./hooks/useControllable.ts";
/**
 * The field-validation state policy (§A.7.5) — when a control is given a status at all, as opposed
 * to what each status paints. `useFieldValidation` is the signal-first form; `resolveFieldVerdict`
 * is the pure rule underneath it, exported so a non-hook caller (an SSR resolver, a test) reaches
 * the same answer rather than re-deriving one.
 */
export { useFieldValidation } from "./hooks/useFieldValidation.ts";
export type {
	FieldFlagSource,
	FieldFocusHandlers,
	FieldProblemSource,
	FieldValidation,
	FieldValidationOptions,
} from "./hooks/useFieldValidation.ts";
export { resolveFieldVerdict } from "./core/field.ts";
export type { FieldVerdict, FieldVerdictInput } from "./core/field.ts";
export { useId } from "./hooks/useId.ts";
export { useDismiss } from "./hooks/useDismiss.ts";
export type { DismissOptions } from "./hooks/useDismiss.ts";
export { useFloating } from "./hooks/useFloating.ts";
export type { FloatingState, Placement, UseFloatingOptions } from "./hooks/useFloating.ts";
export { useListNavigation } from "./hooks/useListNavigation.ts";
export type { ListNavigation } from "./hooks/useListNavigation.ts";
// #endregion

// #region Buttons & actions
export {
	Button,
	type ButtonAccentTone,
	type ButtonBaseProps,
	type ButtonNeutralTone,
	type ButtonProps,
	type ButtonSemanticTone,
	type ButtonSeverity,
	type ButtonStructuralTone,
	type ButtonVariant,
} from "./components/Button.tsx";
export {
	ActionButton,
	type ActionButtonProps,
	FilePickButton,
	type FilePickButtonProps,
} from "./components/ActionButton.tsx";
export {
	ButtonContentTransition,
	type ButtonContentTransitionProps,
} from "./components/ButtonContentTransition.tsx";
export { type MenuAction, SplitButton, type SplitButtonProps } from "./islands/SplitButton.tsx";
export {
	SpeedDial,
	type SpeedDialDirection,
	type SpeedDialProps,
	type SpeedDialType,
} from "./islands/SpeedDial.tsx";
// #endregion

// #region Text inputs & adornments
export { InputText, type InputTextProps } from "./islands/InputText.tsx";
export { Textarea, type TextareaProps } from "./islands/Textarea.tsx";
export { ResizeFrame, type ResizeFrameProps } from "./islands/ResizeFrame.tsx";
export { InlineEdit, type InlineEditField, type InlineEditProps } from "./islands/InlineEdit.tsx";
/** The one editor for a short written list: a stage's default steps, what a listing includes. */
export { LineListEditor, type LineListEditorProps } from "./islands/LineListEditor.tsx";
export { keyLines, type LineListItem } from "./core/line-list-model.ts";
/**
 * The numeric control — type, hold-to-ramp steppers, wheel, scrub (Decision #522 retired the quieter
 * `InputNumber`; every numeric field is this one). `core/number-field.ts` is the only place it
 * decides what a number becomes.
 */
export {
	NumberInput,
	type NumberInputMode,
	type NumberInputProps,
	type StepperLayout,
} from "./islands/NumberInput.tsx";
export {
	clampNumber,
	parseNumericInput,
	roundDecimals,
	scrubAcceleration,
	type ScrubAccelerationOptions,
	scrubDelta,
	type ScrubDeltaInput,
	snapToStep,
	stepDecimals,
} from "./core/number-field.ts";
export { MoneyInput, type MoneyInputProps } from "./islands/MoneyInput.tsx";
export {
	clampMinor,
	type CurrencyAdornment,
	currencyAdornment,
	formatMoneyInput,
	type NumberSeparators,
	numberSeparators,
	parseMoneyInput,
} from "./core/money-input.ts";
export { NumberStepper, type NumberStepperProps } from "./islands/NumberStepper.tsx";
export { settleStepper, type StepperBounds, stepperKey } from "./core/number-stepper.ts";
export { DurationPicker, type DurationPickerProps } from "./islands/DurationPicker.tsx";
export {
	DURATION_CUSTOM,
	DURATION_CUSTOM_KEY,
	DURATION_PRESETS,
	durationLabel,
	durationSegment,
} from "./core/duration.ts";
export { useHoldRepeat } from "./hooks/useHoldRepeat.ts";
export type { HoldRepeat, HoldRepeatOptions } from "./hooks/useHoldRepeat.ts";
export { useScrub } from "./hooks/useScrub.ts";
export type { Scrub, ScrubAxis, ScrubOptions } from "./hooks/useScrub.ts";
export { InputMask, type InputMaskProps, type MaskDefinitions } from "./islands/InputMask.tsx";
export { Password, type PasswordProps } from "./islands/Password.tsx";
export {
	InputGroup,
	InputGroupAddon,
	type InputGroupAddonProps,
	type InputGroupProps,
} from "./components/InputGroup.tsx";
export {
	FloatLabel,
	type FloatLabelProps,
	type FloatLabelVariant,
} from "./components/FloatLabel.tsx";
export { IftaLabel, type IftaLabelProps } from "./components/IftaLabel.tsx";
export {
	IconField,
	type IconFieldProps,
	InputIcon,
	type InputIconProps,
} from "./components/IconField.tsx";
// #endregion

// #region Choice & toggle controls
export {
	Checkbox,
	type CheckboxProps,
	TriStateCheckbox,
	type TriStateCheckboxProps,
} from "./islands/Checkbox.tsx";
export {
	RadioButton,
	type RadioButtonProps,
	RadioGroup,
	type RadioGroupProps,
} from "./islands/RadioButton.tsx";
export { InputSwitch, ToggleSwitch, type ToggleSwitchProps } from "./islands/ToggleSwitch.tsx";
export { ToggleButton, type ToggleButtonProps } from "./islands/ToggleButton.tsx";
export {
	SelectButton,
	type SelectButtonOption,
	type SelectButtonProps,
} from "./islands/SelectButton.tsx";
/**
 * Seven circular weekday letters, ordered from a locale's first day, for "repeats on…" choices; the
 * value is weekday numbers (0 = Sunday), never positions.
 */
export { weekdayOrder, WeekdayRail, type WeekdayRailProps } from "./islands/WeekdayRail.tsx";
export { SwatchPicker, type SwatchPickerProps } from "./islands/SwatchPicker.tsx";
export { type Swatch, SWATCH_COLUMNS, SWATCHES, swatchFor } from "./core/swatches.ts";
export { Rating, type RatingProps } from "./islands/Rating.tsx";
// #endregion

// #region Selection controls (listbox family & advanced)
export { Dropdown, Select, type SelectProps } from "./islands/Select.tsx";
export { CurrencySelect, type CurrencySelectProps } from "./islands/CurrencySelect.tsx";
export {
	MultiSelect,
	type MultiSelectDisplay,
	type MultiSelectProps,
} from "./islands/MultiSelect.tsx";
export { Listbox, type ListboxProps } from "./islands/Listbox.tsx";
export {
	AutoComplete,
	type AutoCompleteProps,
	type AutoCompleteSection,
	type AutoCompleteValue,
	type Suggestion,
} from "./islands/AutoComplete.tsx";
export { Chips, type ChipsProps } from "./islands/Chips.tsx";
export { TagCombobox, type TagComboboxProps } from "./islands/TagCombobox.tsx";
export {
	EntityCombobox,
	type EntityComboboxProps,
	type EntityOption,
} from "./islands/EntityCombobox.tsx";
export {
	hasTag,
	initialTagCombo,
	normaliseTag,
	reduceTagCombo,
	type TagComboAction,
	type TagComboResult,
	type TagComboState,
	tagCount,
} from "./core/tag-combobox.ts";
export { EmojiPicker, type EmojiPickerProps } from "./islands/EmojiPicker.tsx";
export {
	buildEmojiDataset,
	EMOJI_CATEGORIES,
	type EmojiCategory,
	type EmojiCategoryId,
	type EmojiDataset,
	type EmojiEntry,
} from "./core/emoji-data.ts";
export { normaliseEmojiQuery, searchEmoji } from "./core/emoji-search.ts";
export {
	EMOJIBASE_DATA_URL,
	EMOJIBASE_SHORTCODES_URL,
	EMOJIBASE_VENDOR,
	EMOJIBASE_VERSION,
} from "./core/emoji-vendor.ts";
export {
	type TreeNode,
	TreeSelect,
	type TreeSelectCreate,
	type TreeSelectionMode,
	type TreeSelectProps,
} from "./islands/TreeSelect.tsx";
export {
	type CascadeOption,
	CascadeSelect,
	type CascadeSelectProps,
} from "./islands/CascadeSelect.tsx";
// #endregion

// #region Range & value controls
export { Slider, type SliderProps, type SliderValue } from "./islands/Slider.tsx";
/**
 * The dual-thumb range with handle pass-through and two adorned numeric boxes, the half-precision
 * star slider, and the discrete non-linear milestone track. All three fold their arithmetic onto
 * `core/range.ts` — the one place a handle decides where it lands and which end it now speaks for.
 */
export {
	DualSlider,
	RangeSlider,
	type RangeSliderProps,
	type RangeValue,
} from "./islands/RangeSlider.tsx";
export {
	type StarPrecision,
	StarRatingInput,
	type StarRatingInputProps,
} from "./islands/StarRatingInput.tsx";
export {
	type Milestone,
	MilestoneSlider,
	type MilestoneSliderProps,
} from "./islands/MilestoneSlider.tsx";
export {
	clampRange,
	nearestMilestone,
	nearestOfPair,
	type PairMove,
	resolvePairMove,
	snapValue,
} from "./core/range.ts";
export { Knob, type KnobProps } from "./islands/Knob.tsx";
export {
	SortControl,
	type SortControlProps,
	type SortDirection,
	type SortOption,
} from "./islands/SortControl.tsx";
export { ZoomSlider, type ZoomSliderProps } from "./islands/ZoomSlider.tsx";
/**
 * The proportional basis-point split: one rail, a `role="slider"` handle between each pair of
 * neighbours. `core/split-bar-model.ts` owns every number — the 10 000 bp invariant, held segments,
 * floors and key steps — and is exported so a consumer validating or seeding a split reaches the same
 * answer the handles will.
 */
export { SplitBar, type SplitBarProps } from "./islands/SplitBar.tsx";
export {
	assertBalancedSplit,
	boundaryAt,
	bpToPercent,
	dragHandleTo,
	formatSplitPercent,
	handleRange,
	isBalancedSplit,
	keyToSplit,
	nudgeHandle,
	setHandle,
	SPLIT_TOTAL_BP,
	type SplitChangeSource,
	type SplitHandleRange,
	type SplitSegment,
	splitTotal,
} from "./core/split-bar-model.ts";
// #endregion

// #region Pickers
export {
	DatePicker,
	type DatePickerProps,
	type DateSelectionMode,
	type DateTemplate,
	type DateValue,
} from "./islands/DatePicker.tsx";
export type { DateDelimiter } from "./core/calendar-nav.ts";
export { TimeTumbler, type TimeTumblerProps } from "./islands/TimeTumbler.tsx";
export { DateTimePicker, type DateTimePickerProps } from "./islands/DateTimePicker.tsx";
export { MonthPicker, type MonthPickerProps } from "./islands/MonthPicker.tsx";
/** The month picker's value grammar (`"2019-03"`), for consumers that map it to their own fields. */
export {
	formatMonthValue,
	type MonthParts,
	parseMonthText,
	parseMonthValue,
	toMonthValue,
} from "./core/month-value.ts";
/**
 * The picker family's pure arithmetic. Exported because a consumer that seeds or validates a
 * date-time must reach the SAME answer the reels will offer — `resolveMinutes` is what makes a
 * caller's default land on a value the tumbler can actually display, and `dayTimeBounds` is how a
 * form works out which times a boundary day allows without re-deriving the rule.
 */
export {
	dayTimeBounds,
	formatDatePattern,
	formatTimeOfDay,
	MINUTES_PER_DAY,
	minutesOfDay,
	type TimeWindow,
	toLocalIsoMinute,
	withMinutes,
} from "./core/datetime.ts";
export { DEFAULT_MINUTE_STEP, resolveMinutes, type TumblerItem } from "./core/tumbler.ts";
export { type ColorFormat, ColorPicker, type ColorPickerProps } from "./islands/ColorPicker.tsx";
export {
	FileUpload,
	type FileUploadContext,
	type FileUploadProps,
	type UploadControls,
	type UploadFile,
	type UploadStatus,
} from "./islands/FileUpload.tsx";
// #endregion

// #region Field wrapper
export {
	FieldLegend,
	FormControl,
	type FormControlProps,
	type FormControlRenderArgs,
} from "./wrappers/FormControl.tsx";
// #endregion

// #region Status marks (the §A.5 icon channel — a state never rides on hue alone)
export { AlertMark, BusyMark, CheckMark, FieldMark, GateMark } from "./components/field-marks.tsx";
export { SelectionCheck, type SelectionCheckProps } from "./components/SelectionCheck.tsx";
export {
	ChoiceCardBody,
	type ChoiceCardBodyProps,
	ChoiceCardGrid,
	type ChoiceCardGridProps,
} from "./components/ChoiceCard.tsx";
export {
	ChoiceRow,
	type ChoiceRowProps,
	ChoiceRows,
	type ChoiceRowsProps,
} from "./components/ChoiceRow.tsx";
export { statusMark } from "./core/field.ts";
// #endregion
