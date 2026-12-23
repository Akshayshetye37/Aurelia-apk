import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/dependency-security-audit.yml", import.meta.url), "utf8");

test("dependency audit runs on the candidate push and PR base branches", () => {
  assert.match(workflow, /feat\/first-launch-property-onboarding-20261203/);
  assert.match(workflow, /feat\/secure-master-folio-v2-20261222/);
  assert.match(workflow, /feat\/optional-provider-backup-onboarding-20261202/);
  assert.match(workflow, /pull_request:/);
  assert.match(workflow, /push:/);
});

test("dependency audit installs the exact lockfile without lifecycle scripts and fails on any advisory", () => {
  assert.match(workflow, /npm ci --ignore-scripts --no-audit --no-fund/);
  assert.match(workflow, /npm audit --audit-level=low/);
  assert.doesNotMatch(workflow, /npm install --package-lock-only/);
});
