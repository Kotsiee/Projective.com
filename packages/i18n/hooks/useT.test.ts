import { assertEquals } from "@std/assert";
import { h } from "preact";
import { renderToString } from "npm:preact-render-to-string@^6.7.0";
import { i18nFor } from "../core/dictionaries.ts";
import {
	I18N_SCRIPT_ID,
	I18nProvider,
	readI18nPayloadFromDom,
	setAmbientI18nResolver,
	setI18n,
	useI18n,
	useT,
} from "./useT.ts";
import { test } from "@projective/testing";

function Label() {
	const t = useT();
	const { dir } = useI18n();
	return h("span", { dir }, t("nav.home"));
}

function withDocument<T>(scriptText: string | null, run: () => T): T {
	const global = globalThis as { document?: unknown };
	global.document = {
		getElementById: (id: string) =>
			id === I18N_SCRIPT_ID && scriptText !== null ? { textContent: scriptText } : null,
	};
	try {
		return run();
	} finally {
		delete global.document;
	}
}

test("useT: with nothing installed, a key echoes itself", () => {
	assertEquals(renderToString(h(Label, null)), '<span dir="ltr">nav.home</span>');
});

test("useT: a provider answers its subtree first", () => {
	setAmbientI18nResolver(() => i18nFor({ locale: "de-DE" }));
	try {
		const html = renderToString(
			h(I18nProvider, { value: i18nFor({ locale: "ar" }) }, h(Label, null)),
		);
		assertEquals(html, '<span dir="rtl">الرئيسية</span>');
	} finally {
		setAmbientI18nResolver(null);
	}
});

test("useT: the ambient resolver answers a server render outside any provider", () => {
	setAmbientI18nResolver(() => i18nFor({ locale: "fr-CA" }));
	setI18n(i18nFor({ locale: "de-DE" }).payload);
	try {
		assertEquals(renderToString(h(Label, null)), '<span dir="ltr">Accueil</span>');
	} finally {
		setAmbientI18nResolver(null);
		setI18n(null);
	}
});

test("useT: the live client context, then the page's payload", () => {
	setI18n(i18nFor({ locale: "it-IT" }).payload);
	try {
		assertEquals(renderToString(h(Label, null)), '<span dir="ltr">Home</span>');
	} finally {
		setI18n(null);
	}
	const payload = JSON.stringify(i18nFor({ locale: "pt-PT" }).payload);
	const html = withDocument(payload, () => renderToString(h(Label, null)));
	assertEquals(html, '<span dir="ltr">Início</span>');
});

test("readI18nPayloadFromDom: null without a document, a script or a sound payload", () => {
	assertEquals(readI18nPayloadFromDom(), null);
	assertEquals(withDocument(null, readI18nPayloadFromDom), null);
	assertEquals(withDocument("{not json", readI18nPayloadFromDom), null);
	assertEquals(withDocument('{"catalog":{"locale":"xx"}}', readI18nPayloadFromDom), null);
	const payload = i18nFor({ locale: "es-MX" }).payload;
	assertEquals(withDocument(JSON.stringify(payload), readI18nPayloadFromDom), payload);
});
