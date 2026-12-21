import { lazyComponent } from "@web/utils/lazy-component.ts";
import type { NavEntityActionsProps } from "../components/NavEntityActions.tsx";

/**
 * The rail rows' own menus and the dialogs behind them, in a chunk of their own: fetched when a pointer
 * or the keyboard first reaches a sub-menu row, which is before a right-click can land on it.
 */
export const navEntityActions = lazyComponent<NavEntityActionsProps>(
	"the navigation menus",
	() => import("../components/NavEntityActions.tsx").then((m) => m.NavEntityActions),
);
