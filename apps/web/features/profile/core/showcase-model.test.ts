import { assertEquals } from "@std/assert";
import type { ProfileShowcase, ProfileShowcaseItem } from "../types/profile-types.ts";
import {
	advancePlan,
	SHOWCASE_DWELL_MS,
	showcaseGallery,
	slidesOf,
	withPrimaryImage,
} from "./showcase-model.ts";
import { test } from "@projective/testing";

const still = (src: string): ProfileShowcaseItem => ({ kind: "image", src, alt: src });
const reel: ProfileShowcaseItem = { kind: "video", src: "reel.mp4", poster: "p.jpg", alt: "reel" };
const showcase: ProfileShowcase = {
	primary: { kind: "image", src: "cover.jpg", alt: "cover" },
	extras: [reel, still("a.jpg")],
};

test("slidesOf leads with the primary and keeps the extras in order", () => {
	assertEquals(slidesOf(null), []);
	assertEquals(slidesOf(showcase).map((s) => s.src), ["cover.jpg", "reel.mp4", "a.jpg"]);
});

test("withPrimaryImage replaces only the lead still, and mints a set from nothing", () => {
	assertEquals(withPrimaryImage(showcase, null, "x"), showcase);
	const edited = withPrimaryImage(showcase, "new.jpg", "Ivy — showcase");
	assertEquals(edited?.primary, { kind: "image", src: "new.jpg", alt: "cover" });
	assertEquals(edited?.extras, showcase.extras);
	assertEquals(withPrimaryImage(null, "new.jpg", "Ivy — showcase"), {
		primary: { kind: "image", src: "new.jpg", alt: "Ivy — showcase" },
		extras: [],
	});
});

test("showcaseGallery maps slides index for index, a video carrying its poster", () => {
	const gallery = showcaseGallery([
		{ kind: "image", src: "a-md.jpg", srcset: "a-sm.jpg 480w, a-lg.jpg 2400w", alt: "a" },
		still("b.jpg"),
		reel,
	]);
	assertEquals(gallery, [
		{ kind: "image", src: "a-lg.jpg", thumb: "a-md.jpg", poster: undefined, alt: "a" },
		{ kind: "image", src: "b.jpg", thumb: "b.jpg", poster: undefined, alt: "b.jpg" },
		{ kind: "video", src: "reel.mp4", thumb: undefined, poster: "p.jpg", alt: "reel" },
	]);
});

test("advancePlan dwells on a still, waits on a playing video, holds after it ends", () => {
	const base = { count: 3, paused: false, reduced: false, videoEnded: false };
	assertEquals(advancePlan({ ...base, slide: still("a") }), {
		kind: "dwell",
		ms: SHOWCASE_DWELL_MS,
	});
	assertEquals(advancePlan({ ...base, slide: reel }), { kind: "await-video" });
	assertEquals(advancePlan({ ...base, slide: reel, videoEnded: true }), {
		kind: "dwell",
		ms: SHOWCASE_DWELL_MS,
	});
	// Nothing to advance to, nothing to arm.
	assertEquals(advancePlan({ ...base, slide: still("a"), count: 1 }), { kind: "none" });
	// A read slide is not taken away; a reduced-motion viewer never sees one move on its own.
	assertEquals(advancePlan({ ...base, slide: still("a"), paused: true }), { kind: "none" });
	assertEquals(advancePlan({ ...base, slide: still("a"), reduced: true }), { kind: "none" });
	assertEquals(advancePlan({ ...base, slide: undefined }), { kind: "none" });
});
