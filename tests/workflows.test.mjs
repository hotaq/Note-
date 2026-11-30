// Run: node tests/workflows.test.mjs   (CI web job runs it)
// Guards the workflow rules from #20 across ci.yml and qa.yml, and the required check names.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = ".github/workflows";
const files = readdirSync(dir); // every file: a stray .yaml workflow would run unchecked
assert.deepEqual(files.sort(), ["ci.yml", "qa.yml"], "workflow files");
let n = 0;
for (const f of files) {
  const y = readFileSync(`${dir}/${f}`, "utf8");
  const check = (ok, what) => { assert.ok(ok, `${f}: ${what}`); n++; };
  check(/^permissions:\n  contents: read\n(?! )/m.test(y), "top-level permissions are contents: read only");
  check(!/^\s+permissions:/m.test(y.replace(/^permissions:/m, "")), "no job widens permissions");
  check(/^on:\n  pull_request:\n  push:\n    branches: \[main\]\n/m.test(y), "runs on pull_request and push to main only");
  check(!/pull_request_target|workflow_run|secrets\.|GITHUB_TOKEN/.test(y), "no pull_request_target, workflow_run or secrets");
  const uses = [...y.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
  check(uses.length > 0 && uses.every((u) => /@[0-9a-f]{40}$/.test(u)), `every action pinned to a full SHA (${uses.join(", ")})`);
  const checkouts = y.split("actions/checkout@").length - 1;
  check(checkouts > 0 && (y.match(/persist-credentials: false/g) ?? []).length === checkouts, "every checkout has persist-credentials: false");
  // jobs = the 2-space keys under "jobs:"; each has its own name and timeout
  const jobBlocks = y.slice(y.indexOf("\njobs:\n") + 7).split(/\n(?=  [\w-]+:\s*$)/m).filter((b) => /^  [\w-]+:\s*$/m.test(b.split("\n")[0]));
  check(jobBlocks.length > 0 && jobBlocks.every((b) => /\n    name: \S/.test(b) && /\n    timeout-minutes: \d+\n/.test(b)), `every job has a name and a timeout (${jobBlocks.length} jobs)`);
  check(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/.test(y), "old PR runs are cancelled");
  // Chrome without its sandbox only where a browser runs: each line with CHROME_ARGS / --no-sandbox must sit inside
  // a step (a "      - " block, not workflow or job env) whose run command starts editor-smoke.mjs or editor-qa.mjs
  const lines = y.split("\n"), stepOf = (i) => {
    for (let j = i; j >= 0; j--) {
      if (lines[j].startsWith("      - ")) { let k = j + 1; while (k < lines.length && (lines[k].startsWith("        ") || !lines[k].trim())) k++; return lines.slice(j, k).join("\n"); }
      if (j < i && lines[j].trim() && !lines[j].startsWith("        ")) return null; // left the step: job or workflow level
    }
    return null;
  };
  const flagged = lines.map((l, i) => (/CHROME_ARGS|--no-sandbox/.test(l) ? stepOf(i) : undefined)).filter((x) => x !== undefined);
  check(flagged.every((st) => st && /node tests\/editor-(smoke|qa)\.mjs/.test(st)), "CHROME_ARGS / --no-sandbox only inside browser steps");
}
const ci = readFileSync(`${dir}/ci.yml`, "utf8"), qa = readFileSync(`${dir}/qa.yml`, "utf8");
// branch protection requires these exact names: they must stay in ci.yml
assert.ok(ci.includes("    name: web (unit, build, smoke)\n") && ci.includes("    name: rust (check, clippy, test)\n"), "required check names");
assert.ok(!/web QA/.test(ci) && /continue-on-error: true/.test(qa) && /name: web QA \(non-blocking\)/.test(qa), "QA lives in qa.yml and is non-blocking");
// required jobs can neither be skipped nor pass while failing; the web job really gates on the smoke verdict
const ciJobs = ci.slice(ci.indexOf("\njobs:\n") + 7).split(/\n(?=  [\w-]+:\s*$)/m);
const required = ciJobs.filter((b) => /\n    name: (web \(unit, build, smoke\)|rust \(check, clippy, test\))\n/.test(b));
assert.equal(required.length, 2, "both required jobs found");
assert.ok(required.every((b) => !/^\s+continue-on-error:/m.test(b) && !/^    if:/m.test(b)), "required jobs have no continue-on-error / if");
const web = required.find((b) => b.includes("name: web (unit, build, smoke)"));
assert.ok(/node tests\/editor-smoke\.mjs shots \| tee smoke\.log\n\s+test "\$\{PIPESTATUS\[0\]\}" -eq 0\n(\s+#.*\n)*\s+node tests\/smoke-gate\.mjs smoke\.log\n/.test(web), "smoke step ends with the smoke gate");
assert.ok(web.includes("- run: node tests/smoke-gate.test.mjs") && web.includes("- run: node tests/workflows.test.mjs"), "web job runs the gate and workflow tests");
// the Rust cache is restored on PRs but written only by pushes to main (a PR cannot poison it)
const cache = ci.split(/\n(?=      - )/).filter((st) => st.includes("Swatinem/rust-cache@"));
assert.ok(cache.length === 1 && cache[0].includes("save-if: ${{ github.event_name == 'push' && github.ref == 'refs/heads/main' }}"), "rust-cache save-if limited to push to main");
// separate concurrency groups, or one workflow would cancel the other
assert.ok(/group: ci-/.test(ci) && /group: qa-/.test(qa), "own concurrency groups");
console.log(`workflows: ${n + 8} checks ok`);
