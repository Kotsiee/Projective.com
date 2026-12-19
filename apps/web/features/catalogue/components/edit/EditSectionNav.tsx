import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import { Icon, type IconName } from "@projective/ui/icons";
import { dockedStripBottom, DockTabs } from "@projective/ui/navigation";
import { type EditSection, workspaceHref } from "../../types/catalogue-types.ts";
import { SECTION_LABELS } from "../../core/workspace-model.ts";
import { setWorkspaceUrl } from "../../core/workspace-store.ts";
import { revealSection, sectionDomId } from "./EditSectionFrame.tsx";

/** Props for {@link EditSectionNav}. */
export interface EditSectionNavProps {
	/** The listing's slug, for each row's `?section=` address. */
	slug: string;
	/** The team whose catalogue the listing is in, when it is (Decision #312). */
	team?: string;
	/** The Edit sections in page order. */
	sections: readonly EditSection[];
	/** The section being read. */
	active: EditSection | null;
}

/** Each Edit section's glyph, shared with the loading skeleton so the two draw the same rail. */
export const SECTION_ICONS: Readonly<Record<EditSection, IconName>> = {
	media: "image",
	basics: "info",
	offer: "service",
	pricing: "tag",
	availability: "calendar",
	questions: "help",
	seo: "globe",
};

/** The room left between the docked strip's lower edge and a section's first line. */
const STRIP_ROOM = 16;

function jumpToSection(section: EditSection, bar: HTMLElement | null): boolean {
	if (!document.getElementById(sectionDomId(section))) return false;
	const strip = dockedStripBottom(bar);
	revealSection(section, strip > 0 ? strip + STRIP_ROOM : 0);
	setWorkspaceUrl({ section }, "replace");
	return true;
}

/**
 * EditSectionNav — the Edit tab's section nav on `/catalogue/[id]`: the shared `DockTabs` in its rail
 * mode (Decision #776), the project setup nav (`SetupSectionNav`) on the same component. One real
 * `?section=` anchor per section, the one being read marked by ink and a mark; a sticky vertical rail
 * while the `cat-edit` container is wider than 52rem, and below that a strip across the top of the
 * sections that docks into `/home`'s floating pill under the header band. A plain click reveals the
 * section in place (below the docked strip, when there is one) and replaces `?section=`; a modified
 * click, or one before hydration, is left to the browser.
 */
export function EditSectionNav({ slug, team, sections, active }: EditSectionNavProps): JSX.Element {
	const bar = useRef<HTMLElement>(null);
	return (
		<DockTabs
			rail
			barRef={bar}
			class="cat-secnav"
			aria-label="Listing sections"
			activeKey={active}
			items={sections.map((section) => ({
				key: section,
				label: SECTION_LABELS[section],
				href: workspaceHref(slug, { team, section }),
				icon: <Icon name={SECTION_ICONS[section]} size="sm" />,
			}))}
			onNavigate={(event, key) => {
				if (
					event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0
				) {
					return;
				}
				if (jumpToSection(key as EditSection, bar.current)) event.preventDefault();
			}}
		/>
	);
}
