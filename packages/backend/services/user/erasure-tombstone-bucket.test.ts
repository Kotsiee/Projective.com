import { assert, assertEquals } from "@std/assert";
import type { ErasureLogRow } from "@projective/types/org";
import {
	tombstoneBody,
	tombstoneBucketConfig,
	tombstoneKey,
	tombstonePut,
} from "./erasure-tombstone-bucket.ts";
import { test } from "@projective/testing";

const T: ErasureLogRow = {
	subject_id: "aaaaaaaa-0000-4000-8000-000000000001",
	scope: "account",
	erased_at: "2026-11-30 04:03:01.123456+00",
};

const ENV = {
	erasureTombstoneBucketUrl: "https://objects.example.test/erasure-tombstones/",
	erasureTombstoneRegion: "eu-west-2",
	erasureTombstoneAccessKeyId: "AKIDEXAMPLE",
	erasureTombstoneSecretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
};

// #region Config
test("tombstone bucket: configured only when the address and both halves of the key are set", () => {
	assertEquals(tombstoneBucketConfig(ENV), {
		bucketUrl: "https://objects.example.test/erasure-tombstones",
		region: "eu-west-2",
		accessKeyId: "AKIDEXAMPLE",
		secretAccessKey: ENV.erasureTombstoneSecretAccessKey,
	});
	assertEquals(tombstoneBucketConfig({}), null);
	assertEquals(tombstoneBucketConfig({ ...ENV, erasureTombstoneBucketUrl: " " }), null);
	assertEquals(tombstoneBucketConfig({ ...ENV, erasureTombstoneAccessKeyId: undefined }), null);
	assertEquals(tombstoneBucketConfig({ ...ENV, erasureTombstoneSecretAccessKey: "" }), null);
});

test("tombstone bucket: the committed placeholder never reads as a key", () => {
	assertEquals(
		tombstoneBucketConfig({ ...ENV, erasureTombstoneAccessKeyId: "XXXX-XXXX" }),
		null,
	);
	assertEquals(
		tombstoneBucketConfig({ ...ENV, erasureTombstoneSecretAccessKey: "XXXX-XXXX" }),
		null,
	);
	assertEquals(tombstoneBucketConfig({ ...ENV, erasureTombstoneBucketUrl: "XXXX-XXXX" }), null);
});

test("tombstone bucket: an address that is not an absolute http(s) URL leaves the copy off", () => {
	for (
		const url of ["objects.example.test/bucket", "ftp://objects.example.test/bucket", "/bucket"]
	) {
		assertEquals(tombstoneBucketConfig({ ...ENV, erasureTombstoneBucketUrl: url }), null, url);
	}
});

test("tombstone bucket: an unset region signs as auto", () => {
	assertEquals(
		tombstoneBucketConfig({ ...ENV, erasureTombstoneRegion: undefined })?.region,
		"auto",
	);
});
// #endregion

// #region Object
test("tombstone bucket: one object per subject, scope and time, holding the tombstone alone", () => {
	assertEquals(tombstoneKey(T), `tombstones/${T.subject_id}/account/${T.erased_at}.json`);
	assertEquals(JSON.parse(tombstoneBody(T)), T);
	assertEquals(
		tombstoneBody({ ...T, ...{ legal_name: "never" } } as ErasureLogRow),
		tombstoneBody(T),
	);
});
// #endregion

// #region Put
test("tombstone bucket: a signed PUT of the JSON body to the encoded key under the bucket's path", async () => {
	const config = tombstoneBucketConfig(ENV)!;
	const sent: Request[] = [];
	const put = tombstonePut(config, (input, init) => {
		sent.push(new Request(input as string, init));
		return Promise.resolve(new Response(null, { status: 200 }));
	}, () => new Date("2026-11-30T05:00:00Z"));

	assertEquals(await put(T), true);
	assertEquals(sent.length, 1);
	const req = sent[0];
	assertEquals(req.method, "PUT");
	assertEquals(
		req.url,
		`https://objects.example.test/erasure-tombstones/tombstones/${T.subject_id}/account/` +
			"2026-11-30%2004%3A03%3A01.123456%2B00.json",
	);
	assertEquals(await req.text(), tombstoneBody(T));
	assertEquals(req.headers.get("content-type"), "application/json");
	assertEquals(req.headers.get("x-amz-date"), "20261130T050000Z");
	assertEquals(req.headers.get("x-amz-content-sha256")?.length, 64);
	const auth = req.headers.get("authorization") ?? "";
	assert(
		auth.startsWith("AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20261130/eu-west-2/s3/aws4_request"),
	);
	assert(auth.includes("SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date"));
	assert(!auth.includes(ENV.erasureTombstoneSecretAccessKey));
});

test("tombstone bucket: a refused status or a network failure answers false", async () => {
	const config = tombstoneBucketConfig(ENV)!;
	const refused = tombstonePut(config, () => Promise.resolve(new Response("no", { status: 403 })));
	assertEquals(await refused(T), false);
	const offline = tombstonePut(config, () => Promise.reject(new TypeError("network down")));
	assertEquals(await offline(T), false);
});
// #endregion
