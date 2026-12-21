import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import "../styles/project-setup.css";
import {
	ConfirmDialog,
	InlineNotice,
	SaveStatus,
	type SaveStatusAction,
	Tooltip,
} from "@projective/ui/feedback";
import { Button } from "@projective/ui/fields";
import { Icon, type IconName } from "@projective/ui/icons";
import { type ProjectSetup, STALE_SETUP_MESSAGE } from "../types/projects-types.ts";
import { PublishDialog } from "../components/setup/PublishDialog.tsx";
import { openPublishItems } from "../core/publish-checklist.ts";
import { useSaveShortcut } from "../hooks/useSaveShortcut.ts";
import { useRelativeClock } from "../hooks/useRelativeClock.ts";
import { resolveSaveStatus } from "../core/save-status.ts";
import {
	archiveSetup,
	autoSaveEnabled,
	currentSetup,
	discardSetup,
	hydrateAutoSave,
	isOnline,
	publishSetup,
	reloadSetup,
	requestSave,
	setAutoSave,
	setupDirty,
	setupDraft,
	setupQueued,
	setupSavedAt,
	setupSaving,
	setupStale,
} from "../core/setup-state.ts";

/**
 * ProjectSetupRig — the owner's middle-nav FOOTER band on `/projects/[slug]/details`, drawn like the
 * catalogue workspace's (`ListingActionRig`, Decision #304): at the start the shared
 * {@link SaveStatus} — the Auto-save switch, the pip and sentence, and Save now (plus Discard while
 * auto-save is off) as text actions beside an unsaved edit; at the end Archive as a neutral outlined
 * circle named by a Tooltip, and Publish, the one filled commit, icon and text (Decision #310).
 *
 * The band owns every action and the body owns viewing and editing (DESIGN_SYSTEM Part D), so the
 * form carries no commit control of its own. The two are separate hydration roots and share the draft
 * through `core/setup-state.ts`, which is also where the writes live — the rig presses an intent, it
 * does not know what a PATCH is. Every control is inline at every width: the secondaries are already
 * glyphs, so nothing needs a menu to stay reachable on a phone.
 *
 * **Publish is absent once the project is live**, and for a personal project, which is never listed.
 * **Neither Publish nor Archive renders on a bought service** (Decision #456): its seller configures it
 * but never sets its status, which its money moves (active at the first held escrow), and only its
 * client cancels it, from the lane.
 * **Publish always opens {@link PublishDialog}** (Decision #781). While a required step is outstanding
 * the dialog is the checklist, each open row going to its field, and the button's Tooltip names what is
 * missing; once none is, the dialog is the confirmation. It opens during a save too: `publishSetup`
 * waits for that save before it sends, so an edit committed by the press itself never swallows it.
 */
export interface ProjectSetupRigProps {
	/** The server-resolved configuration; the live draft supersedes it once the body has hydrated. */
	setup: ProjectSetup;
}

function RigIcon(props: {
	label: string;
	icon: IconName;
	loading?: boolean;
	disabled?: boolean;
	onClick: () => void;
}): JSX.Element {
	return (
		<Tooltip content={props.label} placement="top">
			<Button
				rounded
				iconOnly
				size="sm"
				severity="neutral"
				variant="outlined"
				class="psu-rig__icon ui-hit"
				aria-label={props.label}
				icon={<Icon name={props.icon} size="sm" />}
				loading={props.loading}
				disabled={props.disabled}
				onClick={props.onClick}
			/>
		</Tooltip>
	);
}

export default function ProjectSetupRig({ setup }: ProjectSetupRigProps): JSX.Element {
	const confirmArchive = useSignal(false);
	const publishOpen = useSignal(false);
	const publishing = useSignal(false);

	/** Adopt the device's auto-save preference after mount; `localStorage` does not exist on the server. */
	useEffect(hydrateAutoSave, []);

	/** Ctrl+S / Cmd+S, shared with the single-stage rig so the shortcut behaves the same on both. */
	useSaveShortcut();

	/** Ticks as often as the catalogue's line, which counts seconds. */
	const now = useRelativeClock(5_000);

	const live = setupDraft.value ?? currentSetup(setup);
	const dirty = setupDirty.value;
	const saving = setupSaving.value;
	const autoSave = autoSaveEnabled.value;
	const archived = live.archivedAt !== null;
	const service = live.kind === "service";
	const canPublish = live.status === "draft" && !live.personal && !service;
	const outstanding = openPublishItems(live);

	const status = resolveSaveStatus({
		saving,
		dirty,
		queued: setupQueued.value,
		online: isOnline.value,
		archived,
		savedAt: setupSavedAt.value,
		now: now.value,
	});

	const saveActions: SaveStatusAction[] = [];
	if (dirty && !saving && !archived && isOnline.value) {
		saveActions.push({ label: "Save now", onAction: () => void requestSave() });
	}
	if (dirty && !saving && !autoSave) {
		saveActions.push({ label: "Discard", onAction: discardSetup });
	}

	const publishButton = (
		<Button
			size="sm"
			label="Publish"
			icon={<Icon name="upload" size="sm" />}
			loading={publishing.value}
			class="psu-rig__commit"
			onClick={() => (publishOpen.value = true)}
		/>
	);

	return (
		<div class="psu-rig">
			{/* A stale copy (ST1) is refused until Reload, so the save line gives way to the one way on. */}
			{setupStale.value
				? (
					<InlineNotice
						assertive
						align="start"
						text={STALE_SETUP_MESSAGE}
						actionLabel="Reload"
						onAction={() => void reloadSetup()}
						busy={saving}
					/>
				)
				: (
					/* No `announce`: the body already reports a save's outcome through the toast stack. */
					<SaveStatus
						state={status.pip}
						text={status.label}
						actions={saveActions}
						autoSave={{
							value: autoSaveEnabled,
							onChange: setAutoSave,
							hint: autoSave
								? "Auto-save is on — edits save when a field loses focus"
								: "Auto-save is off — save with Save now or Ctrl+S",
						}}
					/>
				)}

			<div class="psu-rig__actions">
				{!archived && !service && (
					<RigIcon
						label="Archive project"
						icon="archive-box"
						disabled={saving}
						onClick={() => (confirmArchive.value = true)}
					/>
				)}
				{canPublish && (outstanding.length > 0
					? (
						<Tooltip
							content={`Left to do: ${outstanding.map((item) => item.label).join(" · ")}`}
							placement="top"
						>
							{publishButton}
						</Tooltip>
					)
					: publishButton)}
			</div>

			{canPublish && (
				<PublishDialog
					open={publishOpen}
					setup={live}
					onPublish={() => {
						publishing.value = true;
						void publishSetup().finally(() => (publishing.value = false));
					}}
				/>
			)}

			<ConfirmDialog
				visible={confirmArchive}
				header="Archive this project?"
				message={`"${
					live.title || "This project"
				}" leaves circulation and stops accepting applications. Its history, tickets and files are kept.`}
				acceptLabel="Archive project"
				rejectLabel="Keep it"
				acceptSeverity="danger"
				onAccept={() => {
					void archiveSetup();
				}}
			/>
		</div>
	);
}
