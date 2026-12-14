import { assertEquals } from "@std/assert";
import { isLowSpecDevice } from "./work-motion.ts";
import { test } from "@projective/testing";

/** work-motion_test — the low-spec rule Selected work rests its media on (Decision #688). */

test("two cores or 2 GB or less is low-spec", () => {
	assertEquals(isLowSpecDevice({ hardwareConcurrency: 2, deviceMemory: 8 }), true);
	assertEquals(isLowSpecDevice({ hardwareConcurrency: 8, deviceMemory: 2 }), true);
	assertEquals(isLowSpecDevice({ hardwareConcurrency: 1 }), true);
	assertEquals(isLowSpecDevice({ deviceMemory: 0.5 }), true);
});

test("a capable device, or one that reports nothing, is not", () => {
	assertEquals(isLowSpecDevice({ hardwareConcurrency: 4, deviceMemory: 4 }), false);
	assertEquals(isLowSpecDevice({ hardwareConcurrency: 8 }), false);
	assertEquals(isLowSpecDevice({}), false);
	assertEquals(isLowSpecDevice(null), false);
	assertEquals(isLowSpecDevice({ hardwareConcurrency: 0, deviceMemory: 0 }), false);
});
