import { assert, assertEquals } from "@std/assert";
import { WalletService } from "./WalletService.ts";
import { test } from "@projective/testing";

/**
 * A statement, bill or receipt PDF is fetched, never followed (Audit R10, R11): only a PDF answer is
 * a file, and a refusal is its sentence — what the page shows in an InlineNotice — never raw JSON.
 */

const STATEMENT = "/api/finance/statements/0b9d2f43-6a58-4a3c-9d5e-1c1f2f6f7a10/pdf";

function stubFetch(answer: (url: string, init?: RequestInit) => Response): {
	calls: string[];
	restore: () => void;
} {
	const original = globalThis.fetch;
	const calls: string[] = [];
	globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		calls.push(url);
		return Promise.resolve(answer(url, init));
	}) as typeof fetch;
	return { calls, restore: () => (globalThis.fetch = original) };
}

test("a PDF answer is a file named by its disposition", async () => {
	const stub = stubFetch(() =>
		new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
			status: 200,
			headers: {
				"content-type": "application/pdf",
				"content-disposition": 'attachment; filename="statement-2026-10.pdf"',
			},
		})
	);
	try {
		const res = await WalletService.document(STATEMENT);
		assert(res.ok);
		assertEquals(res.filename, "statement-2026-10.pdf");
		assertEquals(res.blob.size, 4);
		assertEquals(stub.calls, [STATEMENT]);
	} finally {
		stub.restore();
	}
});

test("a 403 is the refusal's own sentence, never a file", async () => {
	const stub = stubFetch(() =>
		Response.json(
			{ ok: false, code: "forbidden", message: "You can't download this statement." },
			{ status: 403 },
		)
	);
	try {
		assertEquals(await WalletService.document(STATEMENT), {
			ok: false,
			message: "You can't download this statement.",
		});
	} finally {
		stub.restore();
	}
});

test("an answer that is neither a PDF nor a refusal says the download failed", async () => {
	const stub = stubFetch(() =>
		new Response("<html>gateway</html>", { status: 502, headers: { "content-type": "text/html" } })
	);
	try {
		const res = await WalletService.document(STATEMENT);
		assertEquals(res, { ok: false, message: "That document couldn't be downloaded just now." });
	} finally {
		stub.restore();
	}
});

test("only the finance PDF doors are fetched", async () => {
	const stub = stubFetch(() => new Response("never", { status: 200 }));
	try {
		for (const href of ["https://evil.test/a.pdf", "/api/wallet/export", "//evil.test/x"]) {
			const res = await WalletService.document(href);
			assertEquals(res.ok, false);
		}
		assertEquals(stub.calls, [], "nothing outside the PDF doors is requested");
	} finally {
		stub.restore();
	}
});
