import { assertEquals } from "@std/assert";
import { test } from "@projective/testing";
import { assetFor, assetSrcSetFor, pinImageAssets } from "./runtime.ts";

test("assetFor pins the app's own files and leaves every other address as it is", () => {
	assertEquals(assetFor("/avatars/team.png", "b1"), "/avatars/team.png?__frsh_c=b1");
	for (const path of ["https://cdn.example/a.png", "//cdn.example/a.png", "data:image/png,x"]) {
		assertEquals(assetFor(path, "b1"), path);
	}
});

test("an /api/ picture keeps its address across builds, so a browser keeps its copy", () => {
	const src = "/api/media/sign-in-picture?p=lh3/a/face&s=AAAAAAAAAAAAAAAAAAAAAA";
	assertEquals(assetFor(src, "b1"), src);
	assertEquals(assetSrcSetFor(`${src} 1x`, "b1"), `${src} 1x`);
	const props: Record<string, unknown> = { src };
	pinImageAssets("img", props, "b1");
	assertEquals(props.src, src);
});
