// Run: npm test
import assert from "node:assert/strict";
import { mock } from "node:test";
import { toaster } from "../src/toast.ts";

mock.timers.enable({ apis: ["setTimeout"] });
let shown = "";
const toast = toaster((m) => (shown = m));

// one toast: visible for 2.8 s, then gone
toast("ส่งออก PDF สำเร็จ — a.pdf");
mock.timers.tick(2799);
assert.equal(shown, "ส่งออก PDF สำเร็จ — a.pdf");
mock.timers.tick(1);
assert.equal(shown, "");

// same text again 2 s later: the second toast gets its own full 2.8 s (was hidden after 0.8 s)
toast("ส่งออก PDF สำเร็จ — a.pdf");
mock.timers.tick(2000);
toast("ส่งออก PDF สำเร็จ — a.pdf");
mock.timers.tick(2799);
assert.equal(shown, "ส่งออก PDF สำเร็จ — a.pdf");
mock.timers.tick(1);
assert.equal(shown, "");

// a different text restarts the timer too; clearing leaves no timer behind
toast("a");
mock.timers.tick(1000);
toast("b");
mock.timers.tick(2799);
assert.equal(shown, "b");
toast("");
mock.timers.tick(10_000);
assert.equal(shown, "");

mock.timers.reset();
console.log("toast tests passed");
