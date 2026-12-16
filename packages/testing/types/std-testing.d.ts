/**
 * `FakeTime` is disposable: its class has `[Symbol.dispose]`, so `using time = new FakeTime()` restores
 * the clock at the end of the block. The declarations `npm.jsr.io` generates for `@std/testing` leave
 * symbol-named members out, so the member is declared here.
 */
import "@std/testing/time";

declare module "@std/testing/time" {
	interface FakeTime {
		[Symbol.dispose](): void;
	}
}
