import type { JSX } from "preact";
import { useSignal } from "@preact/signals";
import "../styles/report-dialog.css";
import { Button } from "@projective/ui/fields";
import { Icon } from "@projective/ui/icons";
import type { ReportSubjectType } from "@projective/types/ops";
import { ReportDialog } from "../components/ReportDialog.tsx";
import { REPORT_NOUN } from "../core/report-form.ts";

/** Props for {@link ReportButton}. */
export interface ReportButtonProps {
	subjectType: ReportSubjectType;
	subjectId: string;
	/**
	 * `inline` (default) sits in a toolbar or bar beside other controls; `foot` is the quiet line at
	 * the end of a page (a profile, a listing, a service, a project), aligned to the end.
	 */
	placement?: "inline" | "foot";
}

/**
 * ReportButton — the Report entry point for a surface without a menu of its own (a profile, a listing,
 * a service, a project, a submission; T&S R2, Decision #635). The caller renders it only where the
 * viewer may report the subject (`canReport`: signed in, not its author), decided where the author is
 * known, so no person's id travels to the page with it. It opens the shared {@link ReportDialog}.
 * Island surfaces with their own menus open the dialog from a menu item instead.
 */
export default function ReportButton(props: ReportButtonProps): JSX.Element {
	const open = useSignal(false);
	return (
		<span class={props.placement === "foot" ? "rpt-entry rpt-entry--foot" : "rpt-entry"}>
			<Button
				label="Report"
				severity="secondary"
				variant="text"
				size="sm"
				icon={<Icon name="flag" />}
				aria-label={`Report ${REPORT_NOUN[props.subjectType]}`}
				onClick={() => (open.value = true)}
			/>
			<ReportDialog
				open={open}
				subject={{ subjectType: props.subjectType, subjectId: props.subjectId }}
			/>
		</span>
	);
}
