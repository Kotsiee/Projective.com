/**
 * @projective/ui/feedback — status & transient surfaces.
 *
 * Inline status (Message, Messages, Alert/Banner, InlineNotice, SaveStatus, ErrorBoundary), the session-wide Ribbon, transient
 * overlays (Toast, Dialog, DynamicDialog,
 * ConfirmDialog, ConfirmPopup, CommitReview, Drawer/Sidebar, Tooltip, Popover/OverlayPanel), and progress
 * indicators (ProgressBar, ProgressSpinner, ProgressRing, Spinner/Loader, Skeleton and its
 * useSkeletonGate). Modal overlays
 * coordinate z-index + scroll-lock via `@projective/ui/hooks/useOverlayStack`, trap focus, and defer
 * to a bottom sheet under `--bp-md`. Token-only BEM; ARIA + reduced-motion are merge gates.
 */

// #region Inline status
export { Message } from "./components/Message.tsx";
export type { MessageProps, MessageVariant } from "./components/Message.tsx";
export { Messages } from "./islands/Messages.tsx";
export type { MessagesProps } from "./islands/Messages.tsx";
export { Alert, Banner } from "./components/Alert.tsx";
export type { AlertProps, AlertVariant } from "./components/Alert.tsx";
export { InlineNotice } from "./components/InlineNotice.tsx";
export type { InlineNoticeProps } from "./components/InlineNotice.tsx";
export { SaveStatus } from "./components/SaveStatus.tsx";
export type {
	SaveStatusAction,
	SaveStatusAutoSave,
	SaveStatusProps,
	SaveStatusState,
} from "./components/SaveStatus.tsx";
export { ErrorBoundary } from "./components/ErrorBoundary.tsx";
export type { ErrorBoundaryProps } from "./components/ErrorBoundary.tsx";
// #endregion

// #region Session-wide status
/**
 * {@link Ribbon} — the viewport-pinned bottom strip for a fact about the whole session (offline, a
 * maintenance window). Controlled and network-agnostic; while open it reserves `--ribbon-inset` for
 * every other bottom-pinned surface through `:root[data-ribbon="open"]`.
 */
export { Ribbon } from "./islands/Ribbon.tsx";
export type { RibbonProps } from "./islands/Ribbon.tsx";
// #endregion

// #region Transient overlays
export { Toast, useToast } from "./islands/Toast.tsx";
export type { ToastApi, ToastProps } from "./islands/Toast.tsx";
export { Dialog } from "./islands/Dialog.tsx";
export type { DialogProps, DialogTemplateContext } from "./islands/Dialog.tsx";
export { DialogHost, useDialog } from "./islands/DynamicDialog.tsx";
export type { DialogConfig, DialogInstanceRef, DialogService } from "./islands/DynamicDialog.tsx";
export { ConfirmDialog } from "./islands/ConfirmDialog.tsx";
export type { ConfirmDialogProps } from "./islands/ConfirmDialog.tsx";
export { ConfirmPopup } from "./islands/ConfirmPopup.tsx";
export type { ConfirmPopupProps, ConfirmPopupTriggerApi } from "./islands/ConfirmPopup.tsx";
/**
 * {@link CommitReview} — the review step before money moves: the figure, the facts that bind it, the
 * consequence, then ONE tier-1 commit after a text Cancel (`alertdialog`, Cancel first, a bottom sheet
 * under `--bp-md`). {@link CommitReviewBody} is its stylesheet-free body, for a dialog that keeps its
 * own frame (the wallet's movement dialog).
 */
export { CommitReview } from "./islands/CommitReview.tsx";
export type { CommitReviewProps } from "./islands/CommitReview.tsx";
export { CommitLabel, CommitReviewBody } from "./components/CommitReviewBody.tsx";
export type { CommitReviewBodyProps } from "./components/CommitReviewBody.tsx";
export { commitLinkClass, commitReviewActions, commitReviewDialog } from "./core/commit-review.ts";
export type {
	CommitReviewAction,
	CommitReviewActionsInput,
	CommitReviewDialog,
	CommitReviewMode,
	CommitReviewRow,
} from "./core/commit-review.ts";
export { Drawer, Sidebar } from "./islands/Drawer.tsx";
export type { DrawerProps } from "./islands/Drawer.tsx";
export { Tooltip } from "./islands/Tooltip.tsx";
export type { TooltipProps } from "./islands/Tooltip.tsx";
export { OverlayPanel, Popover } from "./islands/Popover.tsx";
export type { PopoverProps, PopoverTriggerApi } from "./islands/Popover.tsx";
export { HintPopover } from "./islands/HintPopover.tsx";
export type { HintPopoverProps } from "./islands/HintPopover.tsx";
// #endregion

// #region Acknowledgement
/**
 * {@link ActionCelebration} — a one-shot spark burst around a control whose action just committed,
 * triggered by {@link useActionCelebration}; nothing renders under either reduced-motion channel.
 */
export { ActionCelebration } from "./components/ActionCelebration.tsx";
export type { ActionCelebrationProps } from "./components/ActionCelebration.tsx";
export { CELEBRATION_MS, useActionCelebration } from "./hooks/useActionCelebration.ts";
export type { ActionCelebrationApi } from "./hooks/useActionCelebration.ts";
// #endregion

// #region Progress & placeholders
export { ProgressBar } from "./components/ProgressBar.tsx";
export type { ProgressBarMode, ProgressBarProps } from "./components/ProgressBar.tsx";
export { ProgressSpinner } from "./components/ProgressSpinner.tsx";
export type { ProgressSpinnerProps } from "./components/ProgressSpinner.tsx";
export { ProgressRing } from "./components/ProgressRing.tsx";
export type { ProgressRingProps } from "./components/ProgressRing.tsx";
export { Loader, Spinner } from "./components/Spinner.tsx";
export type { LoaderProps, SpinnerProps } from "./components/Spinner.tsx";
export { Skeleton, SkeletonRegion } from "./components/Skeleton.tsx";
export type {
	SkeletonAnimation,
	SkeletonProps,
	SkeletonRegionProps,
	SkeletonShape,
} from "./components/Skeleton.tsx";
/**
 * {@link useSkeletonGate} — holds a skeleton back until its load has been slow for
 * {@link SKELETON_DELAY_MS} (180ms), so a quick answer never flashes a placeholder. Imperative
 * (`begin`/`end`) or driven by a derived `pending` signal.
 */
export { SKELETON_DELAY_MS } from "./core/skeleton-gate.ts";
export type { SkeletonGate } from "./core/skeleton-gate.ts";
export { useSkeletonGate } from "./hooks/useSkeletonGate.ts";
export type { SkeletonGateOptions } from "./hooks/useSkeletonGate.ts";
// #endregion

// #region Navigation progress
/**
 * {@link TopNavigationProgress} — the 2px brand line at the top of the viewport while a page loads,
 * rendering the shared {@link topLoader} (reveal after 120ms, decelerating trickle, snap + fade,
 * 12s safety). Mount once; drive it from anywhere with `topLoader.start()` / `.done()` / `.track()`
 * or {@link useTopLoader}.
 */
export { TopNavigationProgress } from "./components/TopNavigationProgress.tsx";
export type { TopNavigationProgressProps } from "./components/TopNavigationProgress.tsx";
export {
	createTopLoader,
	TOP_LOADER_TIMING,
	TOP_LOADER_TRICKLE,
	topLoader,
} from "./core/top-loader.ts";
export type { TopLoader, TopLoaderPhase, TopLoaderTiming, TrickleStep } from "./core/top-loader.ts";
export { useTopLoader } from "./hooks/useTopLoader.ts";
// #endregion

// #region Shared types
export type { MessageItem, ToastAction, ToastMessage } from "./types/mod.ts";
export { DEFAULT_TOAST_POSITION, resolveToastAnchor } from "./core/toast-position.ts";
export type { ToastAnchor, ToastLogicalAnchor, ToastPosition } from "./core/toast-position.ts";
// #endregion
