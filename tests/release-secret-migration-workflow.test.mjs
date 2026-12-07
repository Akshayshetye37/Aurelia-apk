import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/migrate-release-secrets.yml", import.meta.url), "utf8");

test("release secret migration is manual, main-only and protected by qualification approval", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_migration:/);
  assert.match(workflow, /inputs\.confirm_migration == true/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /github\.ref_protected == true/);
  assert.match(workflow, /name: aurelia-qualification/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.match(workflow, /actions: write/);
});

test("repository signing secrets are copied and verified in the environment before repository copies are deleted", () => {
  const copy = workflow.indexOf("gh secret set");
  const verify = workflow.indexOf("environment_secrets=");
  const remove = workflow.indexOf("gh api -X DELETE");
  assert.ok(copy >= 0 && verify > copy && remove > verify);
  assert.match(workflow, /remaining_repository_secrets=/);
  for (const name of ["AURELIA_RELEASE_KEYSTORE_BASE64","AURELIA_RELEASE_KEYSTORE_PASSWORD","AURELIA_RELEASE_KEY_ALIAS","AURELIA_RELEASE_KEY_PASSWORD"]) {
    assert.ok(workflow.includes(name));
  }
  assert.doesNotMatch(workflow, /echo\s+["']?\$AURELIA_RELEASE/);
  assert.doesNotMatch(workflow, /actions\/checkout@|npm |node scripts\//);
});
