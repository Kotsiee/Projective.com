import type { JSX } from "preact";
import {
	PublishWorkspaceButton,
	type PublishWorkspaceButtonProps,
} from "../components/PublishWorkspaceButton.tsx";

/**
 * PublishWorkspace — {@link PublishWorkspaceButton} as an island, for the server-rendered command
 * center hero (Decision #719). The lane, already an island, draws the component itself.
 */
export default function PublishWorkspace(props: PublishWorkspaceButtonProps): JSX.Element {
	return <PublishWorkspaceButton {...props} />;
}
