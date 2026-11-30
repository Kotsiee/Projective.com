import type { JSX } from "preact";
import { Button, Select } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import {
	SESSION_ATTACHMENTS_MAX,
	type SessionFileRevealPolicy,
	type SessionPlanAttachment,
} from "@projective/types/explore";
import { SESSION_FILE_POLICY_HINT, SESSION_FILE_POLICY_LABEL } from "@projective/types/projects";

const POLICIES: SessionFileRevealPolicy[] = [
	"on_booking",
	"at_session_start",
	"on_session_complete",
	"manual",
];
const POLICY_OPTIONS = POLICIES.map((value) => ({
	value,
	label: SESSION_FILE_POLICY_LABEL[value],
	description: SESSION_FILE_POLICY_HINT[value],
}));

/** Props for {@link PlanFiles}. */
export interface PlanFilesProps {
	/** The sitting's number as the seller reads it (1 is the first). */
	number: number;
	files: readonly SessionPlanAttachment[];
	/** Open the page's one file picker for this sitting. */
	onAttach: () => void;
	onRemove: (fileId: string) => void;
	onPolicy: (fileId: string, policy: SessionFileRevealPolicy) => void;
}

/**
 * PlanFiles — the files one sitting hands its buyer (`/catalogue/[id]/plan`, MARKETPLACE SC12, Decision
 * #638; DESIGN_SYSTEM §C.1). Each row is the file's name, the Select that says when it opens (On booking
 * · At session start · After session · Manual reveal, each with what it means) and Remove; under them,
 * Attach files opens the seller's library. A new file starts At session start. At most eight per
 * sitting. The buyer receives the copy frozen when the listing is published, never this list.
 */
export function PlanFiles(props: PlanFilesProps): JSX.Element {
	const { number: n, files } = props;
	return (
		<div class="cat-plan__files">
			{files.length > 0 && (
				<ul class="cat-plan__file-list" aria-label={`Session ${n} files`}>
					{files.map((file) => (
						<li key={file.fileId} class="cat-plan__file">
							<Icon name="attachment" size="xs" class="cat-plan__file-mark" />
							<span class="cat-plan__file-name">{file.name}</span>
							<Select
								class="cat-plan__file-policy"
								size="sm"
								options={POLICY_OPTIONS}
								value={file.revealPolicy}
								panelWidth="auto"
								onValueChange={(v) => {
									const policy = POLICIES.find((p) => p === v);
									if (policy && policy !== file.revealPolicy) props.onPolicy(file.fileId, policy);
								}}
								aria-label={`When ${file.name} opens`}
							/>
							<Button
								iconOnly
								icon={<Icon name="close" size="xs" />}
								variant="text"
								size="sm"
								aria-label={`Remove ${file.name}`}
								onClick={() => props.onRemove(file.fileId)}
							/>
						</li>
					))}
				</ul>
			)}
			{files.length < SESSION_ATTACHMENTS_MAX
				? (
					<Button
						class="cat-plan__attach"
						label={files.length > 0 ? "Attach more files" : "Attach files"}
						icon={<Icon name="attachment" size="xs" />}
						severity="neutral"
						variant="outlined"
						size="sm"
						aria-label={`Attach files to session ${n}`}
						onClick={props.onAttach}
					/>
				)
				: <p class="cat-sec__hint">A session hands over at most {SESSION_ATTACHMENTS_MAX} files.
				</p>}
		</div>
	);
}
