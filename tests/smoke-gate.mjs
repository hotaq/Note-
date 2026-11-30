// CI verdict for the smoke log: editor-smoke.mjs exits 0 even when checks fail.
// Pass = at least one PASS line, no ERROR line, and no FAIL line except the known flaky checks below,
// which are reported as GitHub warnings. Usage: node tests/smoke-gate.mjs smoke.log
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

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

// run as a script (also from paths with spaces or symlinks); importing it only gives verdict()
const isMain = (() => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } })();
if (isMain) {
  // every way of not judging a real log exits non-zero: no argument, unreadable file (an empty log fails: no PASS)
  if (!process.argv[2]) { console.log("::error title=smoke::smoke-gate: no log file given"); process.exit(2); }
  let log;
  try { log = readFileSync(process.argv[2], "utf8"); } catch (e) { console.log(`::error title=smoke::smoke-gate: cannot read ${process.argv[2]} (${e.code})`); process.exit(2); }
  const v = verdict(log);
  for (const [title, l] of v.warnings) console.log(`::warning title=${title}::${l}`);
  for (const l of v.errors) console.log(`::error title=smoke::${l}`);
  console.log(v.ok ? `smoke gate: pass (${v.warnings.length} known flaky)` : `smoke gate: ${v.errors.length} failing line(s)`);
  process.exit(v.ok ? 0 : 1);
}
