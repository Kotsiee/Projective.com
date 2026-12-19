/**
 * @projective/ui/display — data & content display.
 *
 * Roster (DESIGN_SYSTEM.md §C.1, expanded for PrimeNG parity): high-performance collections
 * (DataTable, TreeTable, Tree, DataView, VirtualScroller, Scroller) that virtualize rows via
 * `@projective/ui/hooks/useVirtualScroll` and scroll within their own container OR the window;
 * hierarchical + temporal views (OrgChart, Timeline); media (Image, Galleria, Carousel, GMap,
 * AudioVisualizer, VideoPlayer, ProgressiveImage, MediaSlotGrid, ShowcaseGrid); charts (AreaChart, FunnelChart,
 * HeatmapGrid, Sparkline, StatTile — SVG escalating to Canvas2D by density);
 * content atoms (Card, Badge, Tag, Avatar, AvatarGroup, Chip, List, ListItem, Accordion); and the
 * editorial reading family (DocumentLayout, DocumentHeader, DocumentBody, Prose, ContentRenderer,
 * AnchorHeading, TableOfContents, ReadingProgress — `./display/editorial` + `./editorial-islands`).
 *
 * Styling contract: Pure CSS + strict BEM, token-only. Interactive pieces are islands; atoms are
 * zero-JS server components.
 */

// #region Collections
export { DataTable } from "./islands/DataTable.tsx";
export type { DataTableProps, DataTableScroll } from "./islands/DataTable.tsx";
export type {
	CellImagePlaceholder,
	ColumnFilterSpec,
	ColumnFilterState,
	ColumnFilterValue,
	ColumnLayout,
	DataColumn,
	DataColumnAlign,
	DataColumnBase,
	DataColumnType,
	DataSort,
	DataSortDir,
	DateFormat,
	FileCellValue,
	FilterOption,
	ImageCellValue,
	MoneyCellValue,
	MoneyFlow,
	NumberFormat,
	PersonCellValue,
	RatingCellValue,
	SelectionMode,
	SortCycle,
	StatusCellValue,
} from "./types/data-table.ts";
export {
	formatBytes,
	formatDate,
	formatDuration,
	formatNumber,
	formatRelative,
} from "./core/table-format.ts";
export { headerCheckState, pruneSelection } from "./core/table-selection.ts";
export { TreeTable } from "./islands/TreeTable.tsx";
export type { TreeTableProps } from "./islands/TreeTable.tsx";
export { Tree } from "./islands/Tree.tsx";
export type {
	TreeDropEvent,
	TreeDropPosition,
	TreeProps,
	TreeSelectionMode,
} from "./islands/Tree.tsx";
export type { ColumnAlign, TableColumn } from "./types/mod.ts";
export { DataView } from "./islands/DataView.tsx";
export type { DataViewLayout, DataViewProps, DataViewSortOption } from "./islands/DataView.tsx";
export { VirtualScroller } from "./islands/VirtualScroller.tsx";
export type {
	VirtualScrollerItemContext,
	VirtualScrollerOrientation,
	VirtualScrollerProps,
	VirtualScrollerRange,
} from "./islands/VirtualScroller.tsx";
export { Scroller } from "./islands/Scroller.tsx";
export type {
	ScrollerContentMode,
	ScrollerHandle,
	ScrollerPosition,
	ScrollerProps,
} from "./islands/Scroller.tsx";
export { VirtualGrid } from "./islands/VirtualGrid.tsx";
export type { VirtualGridProps } from "./islands/VirtualGrid.tsx";
// #endregion

// #region Permission matrix (§B.13)
export { PermissionMatrix } from "./components/PermissionMatrix.tsx";
export type {
	PermissionMatrixGlyphs,
	PermissionMatrixProps,
} from "./components/PermissionMatrix.tsx";
export {
	cellAccessibleName,
	cellLockReason,
	cellPressed,
	cellToggleable,
	groupRuns,
	lockReasonIds,
	matrixKeyIntent,
	moveFocus,
	PERMISSION_STATE_LABELS,
} from "./core/permission-matrix-nav.ts";
export type {
	MatrixDims,
	MatrixIntent,
	MatrixKey,
	MatrixPos,
	PermissionCellState,
	PermissionMatrixColumn,
	PermissionMatrixRow,
	PermissionRowRun,
} from "./core/permission-matrix-nav.ts";
// #endregion

// #region Hierarchy & time
export { OrgChart } from "./islands/OrgChart.tsx";
export type { OrgChartProps } from "./islands/OrgChart.tsx";
export { Timeline } from "./components/Timeline.tsx";
export type {
	TimelineAlign,
	TimelineEvent,
	TimelineLayout,
	TimelineProps,
} from "./components/Timeline.tsx";
// #endregion

// #region Media
export { Image } from "./islands/Image.tsx";
export type { ImageProps } from "./islands/Image.tsx";
export { Galleria } from "./islands/Galleria.tsx";
export type {
	GalleriaIndicatorsPosition,
	GalleriaItem,
	GalleriaProps,
	GalleriaThumbnailsPosition,
} from "./islands/Galleria.tsx";
export { Carousel } from "./islands/Carousel.tsx";
export type { CarouselProps, CarouselResponsiveOption } from "./islands/Carousel.tsx";
export { useSnapCarousel } from "./hooks/useSnapCarousel.ts";
export type {
	SnapCarousel,
	SnapCarouselGoOptions,
	SnapCarouselOptions,
} from "./hooks/useSnapCarousel.ts";
export { CarouselPager } from "./components/CarouselPager.tsx";
export type { CarouselPagerProps } from "./components/CarouselPager.tsx";
export {
	clampSlide,
	keyStep,
	restSlide,
	scrollForSlide,
	slideAtScroll,
	stepSlide,
	wrapSlide,
} from "./core/snap-carousel.ts";
export type { RestInput as SnapCarouselRestInput } from "./core/snap-carousel.ts";
export { GMap } from "./islands/GMap.tsx";
export type { GMapCenter, GMapMarker, GMapProps, GMapUrlContext } from "./islands/GMap.tsx";
export { AudioVisualizer } from "./islands/AudioVisualizer.tsx";
export type { AudioVisualizerProps } from "./islands/AudioVisualizer.tsx";
export { drawWaveform, formatClock, resamplePeaks } from "./core/audio.ts";
export type { DrawWaveformOptions } from "./core/audio.ts";
export { ProgressiveImage } from "./components/ProgressiveImage.tsx";
export type { ImagePlaceholder, ProgressiveImageProps } from "./components/ProgressiveImage.tsx";
export {
	PIMG_ATTR,
	settleProgressiveImage,
	settleProgressiveImages,
	watchProgressiveImages,
} from "./core/progressive-image.ts";
export type { ProgressiveImageState } from "./core/progressive-image.ts";
export { blurHashAverage, decodeBlurHash, isBlurHash } from "./core/blurhash.ts";
export { VideoPlayer } from "./islands/VideoPlayer.tsx";
export type {
	VideoPlayerCorner,
	VideoPlayerProps,
	VideoPlayerVariant,
} from "./islands/VideoPlayer.tsx";
export {
	clockLabel,
	controlsVisible,
	isPlayableSource,
	progressRatio,
	seekValueText,
} from "./core/video.ts";
export type { ControlsVisibilityInput } from "./core/video.ts";
export { MediaSlotAction, MediaSlotGrid } from "./islands/MediaSlotGrid.tsx";
export type {
	MediaSlotActionProps,
	MediaSlotGridItem,
	MediaSlotGridLayout,
	MediaSlotGridProps,
	MediaSlotGridRatio,
	MediaSlotRenderCtx,
} from "./islands/MediaSlotGrid.tsx";
export {
	denseCells,
	emptyIndices,
	filledIndices,
	moveCells,
	nextSlotTarget,
} from "./core/media-slots.ts";
export { useFlipReorder } from "./hooks/useFlipReorder.ts";
export { ShowcaseGrid } from "./islands/ShowcaseGrid.tsx";
export type { ShowcaseGridProps } from "./islands/ShowcaseGrid.tsx";
export {
	addPositions,
	emptyPositions,
	filledPositions,
	legalMove,
	moveSlots,
	nextMoveTarget,
	refusalMessage,
	reorderedPositions,
	SHOWCASE_GRID_SLOTS,
} from "./core/showcase.ts";
export type {
	ShowcaseGridSlot,
	ShowcaseMoveRefusal,
	ShowcaseMoveVerdict,
	ShowcasePlaceholder,
} from "./core/showcase.ts";
// #endregion

// #region Charts (SVG → Canvas2D by density, #217(m) / §C.5)
export { AreaChart } from "./charts/AreaChart.tsx";
export type { AreaChartProps, AreaChartSeries } from "./charts/AreaChart.tsx";
export { CashFlowChart } from "./charts/CashFlowChart.tsx";
export type {
	CashFlowChartProps,
	CashFlowPeriod,
	CashFlowPoint,
	CashFlowSeriesId,
} from "./charts/CashFlowChart.tsx";
export { FunnelChart } from "./charts/FunnelChart.tsx";
export type { FunnelChartProps } from "./charts/FunnelChart.tsx";
export { HeatmapGrid } from "./charts/HeatmapGrid.tsx";
export type { HeatmapGridProps } from "./charts/HeatmapGrid.tsx";
export { Sparkline } from "./charts/Sparkline.tsx";
export type { SparklineProps } from "./charts/Sparkline.tsx";
export { StatTile, StatTileRow } from "./charts/StatTile.tsx";
export type { StatTileProps, StatTileRowProps } from "./charts/StatTile.tsx";
export {
	areaGeometry,
	CHART_VIEW,
	chartTier,
	compactCount,
	compactMoney,
	DEFAULT_TIER_POLICY,
	deltaDirection,
	funnelGeometry,
	HEAT_STEPS,
	heatSteps,
	nearestIndex,
	percentLabel,
	seriesEmpty,
	SPARK_VIEW,
	sparkGeometry,
	stepCell,
	stepIndex,
	timeAxis,
	xTickIndices,
} from "./charts/geometry.ts";
export type {
	AreaGeometry,
	AreaSeriesGeometry,
	AreaSeriesInput,
	AxisTick,
	ChartTier,
	ChartTierPolicy,
	DeltaDirection,
	FunnelStep,
	FunnelStepInput,
	PlacedItem,
	SparkGeometry,
	TimeAxis,
} from "./charts/geometry.ts";
// #endregion

// #region Content atoms
export { Card } from "./components/Card.tsx";
export type { CardProps, CardVariant } from "./components/Card.tsx";
export { Badge, OverlayBadge } from "./components/Badge.tsx";
export type { BadgeProps, OverlayBadgeProps } from "./components/Badge.tsx";
export { RatingStars } from "./components/RatingStars.tsx";
export type { RatingStarsProps } from "./components/RatingStars.tsx";
export { VerificationStampBadge } from "./components/VerificationStampBadge.tsx";
export type { VerificationStampBadgeProps } from "./components/VerificationStampBadge.tsx";
export { TrustAdornments } from "./components/TrustAdornments.tsx";
export type { TrustAdornmentItem, TrustAdornmentsProps } from "./components/TrustAdornments.tsx";
export { Tag } from "./components/Tag.tsx";
export type { TagProps, TagVariant } from "./components/Tag.tsx";
export { MetaLine } from "./components/MetaLine.tsx";
export type {
	MetaLineElement,
	MetaLineEntry,
	MetaLineProps,
	MetaLineSize,
} from "./components/MetaLine.tsx";
export { StatusDot } from "./components/StatusDot.tsx";
export type { StatusDotProps, StatusDotStatus } from "./components/StatusDot.tsx";
export { Flag } from "./components/Flag.tsx";
export type { FlagProps, FlagSize } from "./components/Flag.tsx";
export { FLAG_CODES, hasFlagArt } from "./core/flag-art.tsx";
export { currencyHeadline, CurrencyLabel } from "./components/CurrencyLabel.tsx";
export type { CurrencyChoice, CurrencyLabelProps } from "./components/CurrencyLabel.tsx";
export { Avatar } from "./components/Avatar.tsx";
export type { AvatarProps, AvatarShape, AvatarSize } from "./components/Avatar.tsx";
export { AvatarGroup } from "./components/AvatarGroup.tsx";
export type { AvatarGroupProps } from "./components/AvatarGroup.tsx";
export { AvatarStack } from "./components/AvatarStack.tsx";
export type { AvatarStackPerson, AvatarStackProps } from "./components/AvatarStack.tsx";
export { Chip } from "./components/Chip.tsx";
export type { ChipProps } from "./components/Chip.tsx";
export { MoneyView } from "./components/MoneyView.tsx";
export type {
	MoneyReference,
	MoneySize,
	MoneyTone,
	MoneyViewProps,
} from "./components/MoneyView.tsx";
export { MoneyNote, useMoneyEstimate } from "./components/MoneyNote.tsx";
export type { MoneyEstimateView, MoneyNoteProps } from "./components/MoneyNote.tsx";
export {
	BASE_CURRENCY,
	BASE_LOCALE,
	bootstrapCurrency,
	combineEstimates,
	convertMinorUnits,
	CurrencyContext,
	currencyExponent,
	displayCurrency,
	displayLocale,
	estimateNoteItems,
	EXACT_ESTIMATE,
	formatMoney,
	fxRateLabel,
	fxTable,
	hydrateFromDom,
	moneyEstimate,
	projectMoney,
	rateDateLabel,
	resolveRate,
	setAmbientCurrencyResolver,
	setDisplayCurrency,
	setDisplayLocale,
	setRateTable,
	spokenMoneyLabel,
	useCurrencyView,
} from "./core/currency-store.ts";
export type {
	CurrencyBootstrap,
	CurrencyRateTable,
	CurrencyView,
	EstimateNoteForm,
	MoneyEstimate,
	MoneyOriginValue,
	MoneyValue,
	ProjectedMoney,
} from "./core/currency-store.ts";
export { PaymentCard, paymentCardArt, PaymentCardOption } from "./components/PaymentCard.tsx";
export type {
	PaymentCardArt,
	PaymentCardData,
	PaymentCardOptionProps,
	PaymentCardProps,
	PaymentCardSize,
	PaymentCardVariant,
	PaymentCardWalletFace,
} from "./components/PaymentCard.tsx";
export { List } from "./components/List.tsx";
export type { ListOrder, ListProps } from "./components/List.tsx";
export { ListItem } from "./components/ListItem.tsx";
export type { ListItemProps } from "./components/ListItem.tsx";
export { Accordion, AccordionTab } from "./islands/Accordion.tsx";
export type { AccordionProps, AccordionTabModel, AccordionTabProps } from "./islands/Accordion.tsx";
export { SectionFold } from "./islands/SectionFold.tsx";
export type { SectionFoldLevel, SectionFoldProps } from "./islands/SectionFold.tsx";
// #endregion

// #region Editorial (DocumentLayout · Prose · ContentRenderer · TOC · ReadingProgress)
export * from "./editorial.ts";
export * from "./editorial-islands.ts";
// #endregion
