// Run: node tests/workflows.test.mjs   (CI web job runs it)
// Guards the workflow rules from #20 across ci.yml and qa.yml, and the required check names.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const dir = ".github/workflows";
const files = readdirSync(dir).filter((f) => f.endsWith(".yml"));
assert.deepEqual(files.sort(), ["ci.yml", "qa.yml"], "workflow files");
let n = 0;
for (const f of files) {
  const y = readFileSync(`${dir}/${f}`, "utf8");
  const check = (ok, what) => { assert.ok(ok, `${f}: ${what}`); n++; };
  check(/^permissions:\n  contents: read\n(?! )/m.test(y), "top-level permissions are contents: read only");
  check(!/^\s+permissions:/m.test(y.replace(/^permissions:/m, "")), "no job widens permissions");
  check(/^on:\n  pull_request:\n  push:\n    branches: \[main\]\n/m.test(y), "runs on pull_request and push to main only");
  check(!/pull_request_target|workflow_run|secrets\.|GITHUB_TOKEN/.test(y), "no pull_request_target, workflow_run or secrets");
  const uses = [...y.matchAll(/uses: ([^\s]+)/g)].map((m) => m[1]);
  check(uses.length > 0 && uses.every((u) => /@[0-9a-f]{40}$/.test(u)), `every action pinned to a full SHA (${uses.join(", ")})`);
  const checkouts = y.split("actions/checkout@").length - 1;
  check(checkouts > 0 && (y.match(/persist-credentials: false/g) ?? []).length === checkouts, "every checkout has persist-credentials: false");
  const jobs = (y.match(/^  [\w-]+:\n    name:/gm) ?? []).length;
  check(jobs > 0 && (y.match(/^    timeout-minutes: \d+$/gm) ?? []).length === jobs, "every job has a timeout");
  check(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/.test(y), "old PR runs are cancelled");
}
const ci = readFileSync(`${dir}/ci.yml`, "utf8"), qa = readFileSync(`${dir}/qa.yml`, "utf8");
// branch protection requires these exact names: they must stay in ci.yml
assert.ok(ci.includes("    name: web (unit, build, smoke)\n") && ci.includes("    name: rust (check, clippy, test)\n"), "required check names");
assert.ok(!/web QA/.test(ci) && /continue-on-error: true/.test(qa) && /name: web QA \(non-blocking\)/.test(qa), "QA lives in qa.yml and is non-blocking");
// separate concurrency groups, or one workflow would cancel the other
assert.ok(/group: ci-/.test(ci) && /group: qa-/.test(qa), "own concurrency groups");
console.log(`workflows: ${n + 3} checks ok`);
