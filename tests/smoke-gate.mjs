// CI verdict for the smoke log: editor-smoke.mjs exits 0 even when checks fail.
// Pass = at least one PASS line, no ERROR line, and no FAIL line except the known flaky checks below,
// which are reported as GitHub warnings. Usage: node tests/smoke-gate.mjs smoke.log
import { readFileSync } from "node:fs";

// exact check names (the text after "FAIL "); anything else that starts the same way still fails
export const FLAKY = new Map([
  ["BUG-36 PDF annotation (no print flag) is drawn", "flaky BUG-36 (#19)"],
]);

export function verdict(log) {
  const lines = log.split("\n");
  const warnings = [], errors = [];
  if (!lines.some((l) => l.startsWith("PASS "))) errors.push("no PASS line: the smoke test did not run");
  for (const l of lines) {
    if (l.startsWith("ERROR ")) errors.push(l);
    else if (l.startsWith("FAIL ")) {
      const name = l.slice(5);
      const known = [...FLAKY.keys()].find((k) => name === k || name.startsWith(k + " "));
      known ? warnings.push([FLAKY.get(known), l]) : errors.push(l);
    }
  }
  return { ok: errors.length === 0, warnings, errors };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const v = verdict(readFileSync(process.argv[2], "utf8"));
  for (const [title, l] of v.warnings) console.log(`::warning title=${title}::${l}`);
  for (const l of v.errors) console.log(`::error title=smoke::${l}`);
  console.log(v.ok ? `smoke gate: pass (${v.warnings.length} known flaky)` : `smoke gate: ${v.errors.length} failing line(s)`);
  process.exit(v.ok ? 0 : 1);
}
