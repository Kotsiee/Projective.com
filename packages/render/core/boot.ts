/**
 * The client boot module of the page and island layer (Decision #756 (C)(3), (E)(a); (G)(6)). The
 * boot script the server writes at the end of `<body>` imports `boot` from here and every island the
 * page rendered, then calls `boot(islands, props)`. `boot` starts the client navigation runtime
 * (`navigation.ts`), finds each root in the server HTML (`revive.ts`) and mounts it with Preact's
 * public `render()`, so a first render in the browser repairs whatever its
 * server HTML differs in (Decision #760 (c)):
 *
 * - An island is the range between `<!--pj:island:<name>:<index>:<key>-->` and `<!--/pj:island-->`.
 *   Its props and slots are rebuilt and it mounts into a range root: a stand-in parent exposing only
 *   the members Preact reads on a render root, the pattern Preact documents as
 *   `preact-root-fragment`.
 * - A slot (`<!--pj:slot:<id>:<name>-->` … `<!--/pj:slot-->`, or a `<template id="pj-slot-…">` when no
 *   island rendered it) is read back from the server DOM into vnodes, nested islands included, and
 *   handed to the island as that prop, so it is part of the island's own tree.
 * - A partial is the range between `<!--pj:partial:<name>-->` and `<!--/pj:partial-->`. Its whole
 *   content is read back into vnodes, the islands inside it as their components, under a
 *   `PartialHost` (`revive.ts`) that the navigation runtime swaps when a fetched page brings that
 *   partial again. A partial no island encloses mounts as a root of its own; one inside an island's
 *   slot (on this app, every one: the slot of `DesignSystemRoot`) is part of that island's tree. An
 *   island inside a partial is part of the partial's tree, not a root of its own.
 * - Each root mounts in its own task.
 *
 * `globalThis.__pjMount = "hydrate"`, set before the page's scripts run, mounts with `hydrate()`
 * instead, for the hydration walk to measure what `hydrate()` would keep over the same URL. It
 * becomes the default once the walk finds no difference (#760 (c));
 * `globalThis.__pjBoot` counts the roots found (`islands`, partials included) and mounted.
 *
 * The module also installs the client half of the rules `island.ts` applies to every vnode: `<img>`
 * and `<source>` URLs pinned to the build, and a boolean `f-client-nav` written as a string. And it
 * keeps a form control's and a signal-bound element's state when their vnode comes back unchanged
 * (`kept-elements.ts`).
 */

import { type ComponentChild, type ComponentType, h, hydrate, options, render } from "preact";
import { parse } from "./serialize.ts";
import { pinImageAssets } from "./runtime.ts";
import { BUILD_ID } from "./build-id.ts";
import { CLIENT_NAV_ATTR } from "./markers.ts";
import {
	discover,
	domToVNodes,
	PARSER,
	PartialHost,
	type PropsEntry,
	rangeRoot,
	type Reader,
	resolveSlots,
} from "./revive.ts";
import { startNavigation } from "./navigation.ts";
import { keepElement } from "./kept-elements.ts";

// #region Client vnode rules

const previousVNode = options.vnode;
options.vnode = (vnode) => {
	const props = vnode.props as Record<string, unknown>;
	pinImageAssets(vnode.type, props, BUILD_ID);
	if (
		typeof vnode.type === "string" && CLIENT_NAV_ATTR in props &&
		typeof props[CLIENT_NAV_ATTR] === "boolean"
	) {
		props[CLIENT_NAV_ATTR] = String(props[CLIENT_NAV_ATTR]);
	}
	previousVNode?.(vnode);
	keepElement(vnode);
};

// #endregion

// #region Boot

/** Counts the boot module keeps for tests and the hydration walk. */
const marks = { islands: 0, mounted: 0 };
(globalThis as { __pjBoot?: typeof marks }).__pjBoot = marks;

/** Runs `fn` in a task of its own. */
function schedule(fn: () => void): void {
	const scheduler = (globalThis as { scheduler?: { postTask(f: () => void): unknown } }).scheduler;
	if (scheduler !== undefined) scheduler.postTask(fn);
	else setTimeout(fn, 0);
}

/**
 * Mounts every root island and partial the page rendered. `registry` maps island names to
 * components; `propsJson` is the serialised props table the server wrote.
 */
export function boot(registry: Readonly<Record<string, ComponentType>>, propsJson: string): void {
	startNavigation(registry);
	const props = parse<PropsEntry[]>(propsJson, PARSER);
	const found = discover(document.body);
	const reader: Reader = { registry, props, slots: found.slots, doc: document };
	const mount = (globalThis as { __pjMount?: string }).__pjMount === "hydrate" ? hydrate : render;
	marks.islands = found.roots.length;

	for (const root of found.roots) {
		let vnode: ComponentChild;
		if (root.kind === "island") {
			const component = registry[root.name];
			if (component === undefined) continue;
			vnode = h(component, resolveSlots(props[root.index].props, reader));
		} else {
			vnode = h(
				PartialHost,
				{ name: root.name },
				...domToVNodes(root.start.nextSibling, root.end, reader),
			);
		}
		schedule(() => {
			const parent = root.start.parentNode;
			if (root.end !== null && parent !== null && parent === root.end.parentNode) {
				mount(vnode, rangeRoot(parent, root.start, root.end));
			}
			marks.mounted++;
		});
	}
}

// #endregion
