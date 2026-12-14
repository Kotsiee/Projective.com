import { assertEquals } from "@std/assert";
import {
	confirmFileDownload,
	confirmRiskyDownload,
	hostDownloadGate,
	pendingRiskyDownload,
} from "./download-risk-gate.ts";
import { test } from "@projective/testing";

/** Run `body` with `globalThis.confirm` answering `answer`, recording what it was asked. */
async function withConfirm(
	answer: boolean,
	body: (asked: string[]) => Promise<void>,
): Promise<void> {
	const original = globalThis.confirm;
	const asked: string[] = [];
	globalThis.confirm = (message?: string) => {
		asked.push(message ?? "");
		return answer;
	};
	try {
		await body(asked);
	} finally {
		globalThis.confirm = original;
	}
}

test("a download with no reason to ask goes ahead without a question", async () => {
	await withConfirm(false, async (asked) => {
		assertEquals(await confirmRiskyDownload(null, "brief.pdf"), true);
		assertEquals(await confirmFileDownload({ name: "brief.pdf" }), true);
		assertEquals(asked, []);
	});
});

test("with no bridge on the page, the browser's own prompt asks, never a silent download", async () => {
	await withConfirm(false, async (asked) => {
		assertEquals(await confirmFileDownload({ name: "deploy.ps1" }), false);
		assertEquals(asked.length, 1);
		assertEquals(asked[0].startsWith("This file can run code"), true);
		assertEquals(asked[0].includes("deploy.ps1"), true);
	});
});

test("with the bridge hosting, the question waits on its answer, and a second replaces the first", async () => {
	const release = hostDownloadGate();
	try {
		const first = confirmRiskyDownload("encrypted", "brief.zip");
		assertEquals(pendingRiskyDownload.value?.risk, "encrypted");
		const second = confirmRiskyDownload("macros", "budget.xlsm");
		assertEquals(await first, false);
		assertEquals(pendingRiskyDownload.value?.name, "budget.xlsm");
		const asking = pendingRiskyDownload.value!;
		asking.settle(true);
		asking.settle(false); // settling twice is a no-op
		assertEquals(await second, true);
		assertEquals(pendingRiskyDownload.value, null);
	} finally {
		release();
	}
});

test("the bridge unmounting cancels the question it was showing", async () => {
	const release = hostDownloadGate();
	const answer = confirmRiskyDownload("runs_code", "site.html");
	release();
	assertEquals(await answer, false);
	assertEquals(pendingRiskyDownload.value, null);
});
