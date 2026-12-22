import type { JSX } from "preact";
import { type ChapterNavProps, ChapterNavView } from "../components/FeatureIndex.tsx";

/**
 * ChapterNav — `/features`' chapter navigation, hydrated so its row scrolls between chevrons where the
 * chapters overflow ({@link ChapterNavView}). The dialog island still moves its `aria-current` marker.
 */
export default function ChapterNav(props: ChapterNavProps): JSX.Element {
	return <ChapterNavView {...props} />;
}
