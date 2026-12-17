/**
 * Tests for the elements that keep their state when their vnode comes back unchanged.
 *
 * A component that re-renders by itself returns the same `children` vnodes, and Preact compares them
 * with the live elements again. These tests render such a component into a small stand-in DOM, type
 * into its inputs and change its signals, and hold both to surviving the re-render. The last test shows
 * the two losses without the guard, so a Preact or signals release that ends them is noticed and the
 * guard can go.
 */
import { assert, assertEquals } from "@std/assert";
import { Component, type ComponentChildren, createRef, h, options, render } from "preact";
import { signal } from "@preact/signals";
import { renderToString } from "preact-render-to-string";
import { test } from "@projective/testing";
import { keepElement } from "./kept-elements.ts";

// #region DOM stand-in
/** The part of the DOM Preact's public `render()` touches for elements and text. */
class FakeNode {
	childNodes: FakeNode[] = [];
	parentNode: FakeNode | null = null;
	namespaceURI = "http://www.w3.org/1999/xhtml";
	attributes: { name: string; value: string }[] = [];
	style = {};
	[name: string]: unknown;

	constructor(readonly nodeType: number, readonly localName: string, public data = "") {
		// A browser has these as properties, which is what makes Preact compare with the live value.
		if (localName === "input" || localName === "select" || localName === "textarea") {
			this.value = "";
			this.checked = false;
		}
	}
	get firstChild(): FakeNode | null {
		return this.childNodes[0] ?? null;
	}
	get nextSibling(): FakeNode | null {
		const row = this.parentNode?.childNodes ?? [];
		return row[row.indexOf(this) + 1] ?? null;
	}
	insertBefore(node: FakeNode, before: FakeNode | null): FakeNode {
		node.remove();
		const at = before === null ? -1 : this.childNodes.indexOf(before);
		this.childNodes.splice(at < 0 ? this.childNodes.length : at, 0, node);
		node.parentNode = this;
		return node;
	}
	appendChild(node: FakeNode): FakeNode {
		return this.insertBefore(node, null);
	}
	removeChild(node: FakeNode): FakeNode {
		node.remove();
		return node;
	}
	remove(): void {
		const row = this.parentNode?.childNodes;
		if (row?.includes(this)) row.splice(row.indexOf(this), 1);
		this.parentNode = null;
	}
	setAttribute(name: string, value: unknown): void {
		this.removeAttribute(name);
		this.attributes.push({ name, value: String(value) });
	}
	getAttribute(name: string): string | null {
		return this.attributes.find((attribute) => attribute.name === name)?.value ?? null;
	}
	removeAttribute(name: string): void {
		this.attributes = this.attributes.filter((attribute) => attribute.name !== name);
	}
}

const DOCUMENT = {
	createElementNS: (_: string, name: string) => new FakeNode(1, name),
	createTextNode: (data: string) => new FakeNode(3, "#text", data),
};
// #endregion

// #region Harness
/** Re-renders by itself with the `children` it was given; a test asks it to through `onMount`. */
class Panel extends Component<{ onMount: (panel: Panel) => void; children?: ComponentChildren }> {
	override componentDidMount() {
		this.props.onMount(this);
	}
	override render() {
		return h("section", null, this.props.children);
	}
}

/** Runs `body` with the stand-in document and, unless `guard` is false, the client's vnode rule. */
async function withDom(
	guard: boolean,
	body: (root: FakeNode) => void | Promise<void>,
): Promise<void> {
	const globals = globalThis as Record<string, unknown>;
	const before = { document: globals.document, vnode: options.vnode };
	globals.document = DOCUMENT;
	if (guard) {
		options.vnode = (vnode) => {
			before.vnode?.(vnode);
			keepElement(vnode);
		};
	}
	const root = new FakeNode(1, "div");
	try {
		await body(root);
	} finally {
		render(null, root as unknown as Element);
		options.vnode = before.vnode;
		if (before.document === undefined) delete globals.document;
		else globals.document = before.document;
	}
}
/** Past every queued render and signal update. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** What a control and a signal-bound element hold after the panel around them re-rendered by itself. */
async function reRender(guard: boolean) {
	const seen: Record<"typed" | "ticked" | "bound", unknown> = { typed: 0, ticked: 0, bound: 0 };
	await withDom(guard, async (root) => {
		const tone = signal("calm");
		let panel!: Panel;
		render(
			h(
				Panel,
				{
					onMount: (mounted) => {
						panel = mounted;
					},
				},
				h("input", { value: "first" }),
				h("input", { type: "checkbox", checked: true }),
				h("p", { "data-tone": tone }),
			),
			root as unknown as Element,
		);
		const [text, box, line] = root.childNodes[0].childNodes;
		text.value = "typed";
		box.checked = false;

		panel.setState({});
		await settled();
		tone.value = "loud";
		await settled();
		seen.typed = text.value;
		seen.ticked = box.checked;
		seen.bound = line.getAttribute("data-tone");
	});
	return seen;
}
// #endregion

test("an unchanged control keeps what the reader typed, an unchanged element its signal", async () => {
	assertEquals(await reRender(true), { typed: "typed", ticked: false, bound: "loud" });
});

test("a new vnode still sets a control's value", async () => {
	await withDom(true, (root) => {
		const mount = (value: string) => render(h("input", { value }), root as unknown as Element);
		mount("one");
		const input = root.childNodes[0];
		input.value = "typed";
		mount("two");
		assertEquals(root.childNodes[0], input, "the element is kept");
		assertEquals(input.value, "two");
	});
});

test("a kept element's ref, key and HTML are its own", async () => {
	await withDom(true, (root) => {
		const ref = createRef<HTMLInputElement>();
		const vnode = h("input", { ref, key: "k", value: "v", class: "field" });
		assertEquals(vnode.key, "k");
		assertEquals(renderToString(vnode), '<input value="v" class="field"/>');
		render(h("input", { ref, value: "v" }), root as unknown as Element);
		assert(ref.current === (root.childNodes[0] as unknown));
		render(null, root as unknown as Element);
		assertEquals(ref.current, null);
	});
});

test("an ordinary element is left as it is", async () => {
	await withDom(true, () => {
		assertEquals(h("div", { class: "a" }).type, "div");
		assertEquals(h("p", null, signal("text")).type, "p");
	});
});

test("without the guard both are lost, which is why it exists", async () => {
	assertEquals(await reRender(false), { typed: "first", ticked: true, bound: "calm" });
});
