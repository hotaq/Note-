// Run: node tests/smoke-gate.test.mjs   (CI web job runs it before the smoke test)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verdict } from "./smoke-gate.mjs";

const flaky = "FAIL BUG-36 PDF annotation (no print flag) is drawn [12,200,40]";
const cases = [
  ["all pass", "PASS a\nPASS b\n", true, 0],
  ["only the flaky BUG-36 check fails", `PASS a\n${flaky}\nPASS b\n`, true, 1],
  ["flaky name without detail", "PASS a\nFAIL BUG-36 PDF annotation (no print flag) is drawn\n", true, 1],
  ["BUG-36 import is broken (Tester's case)", "PASS a\nFAIL BUG-36 annotated PDF imports \n", false, 0],
  ["other BUG-36 check", "PASS a\nFAIL BUG-36 something new\n", false, 0],
  ["name only starts like the flaky one", "PASS a\nFAIL BUG-36 PDF annotation (no print flag) is drawnX\n", false, 0],
  ["flaky + a real failure", `PASS a\n${flaky}\nFAIL BUG-12 pen\n`, false, 1],
  ["any other FAIL", "PASS a\nFAIL pen colours\n", false, 0],
  ["ERROR line", "PASS a\nERROR crashed\n", false, 0],
  ["no PASS line (did not run)", "", false, 0],
  ["FAIL not at line start is ignored", "PASS a\nINFO earlier FAIL x\n", true, 0],
];
for (const [name, log, ok, warns] of cases) {
  const v = verdict(log);
  assert.equal(v.ok, ok, name);
  assert.equal(v.warnings.length, warns, `${name}: warnings`);
}

// the CLI: exit code and GitHub annotations
const dir = mkdtempSync(join(tmpdir(), "smoke-gate-"));
try {
  const run = (log) => { const f = join(dir, "smoke.log"); writeFileSync(f, log); try { return { code: 0, out: execFileSync(process.execPath, ["tests/smoke-gate.mjs", f], { encoding: "utf8" }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };
  const a = run(`PASS a\n${flaky}\n`);
  assert.equal(a.code, 0); assert.match(a.out, /^::warning title=flaky BUG-36 \(#19\)::FAIL BUG-36 PDF annotation/m);
  const b = run("PASS a\nFAIL BUG-36 annotated PDF imports \n");
  assert.equal(b.code, 1); assert.match(b.out, /^::error title=smoke::FAIL BUG-36 annotated PDF imports/m);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`smoke-gate: ${cases.length + 2} cases ok`);
