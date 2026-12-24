import type { RefObject } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";

/**
 * The height a windowed list places its rows by: the size it was given, or the option row's own floor
 * where the stylesheet asks for more (a phone's 44px, `--fld-opt-h`).
 *
 * A windowed row is positioned by arithmetic, so a row the stylesheet made taller than `size` would lie
 * over the next one. The floor is read after every render of an open list, because it belongs to a media
 * query and a phone can be turned while the list is open.
 *
 * @param listRef The `role="listbox"` element.
 * @param size The caller's row height, px.
 * @param windowed Whether the list is open and windowed; nothing is read otherwise.
 */
export function useOptionRowHeight(
	listRef: RefObject<HTMLElement | null>,
	size: number,
	windowed: boolean,
): number {
	const [floor, setFloor] = useState(0);

	useLayoutEffect(() => {
		const row = windowed ? listRef.current?.querySelector<HTMLElement>("[role=option]") : null;
		if (row) setFloor(Number.parseFloat(getComputedStyle(row).minBlockSize) || 0);
	});

	return Math.max(size, floor);
}
