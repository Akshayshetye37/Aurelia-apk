import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/migrate-release-secrets.yml", import.meta.url), "utf8");

test("release secret migration is manual, main-only and protected by the qualification environment", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_migration:/);
  assert.match(workflow, /inputs\.confirm_migration == true/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /github\.ref_protected == true/);
  assert.match(workflow, /name: aurelia-qualification/);
  assert.match(workflow, /GH_TOKEN: \$\{\{ secrets\.AURELIA_SECRETS_ADMIN_TOKEN \}\}/);
  assert.match(workflow, /permissions:\s+contents: read/);
  assert.doesNotMatch(workflow, /actions: write/);
});

test("repository signing secrets are copied and verified before repository copies are deleted", () => {
  const copy = workflow.indexOf("gh secret set");
  const verify = workflow.indexOf("environment_secrets=");
  const remove = workflow.indexOf("gh api -X DELETE");
  const removeAdminToken = workflow.indexOf("gh secret remove AURELIA_SECRETS_ADMIN_TOKEN");
  assert.ok(copy >= 0 && verify > copy && remove > verify && removeAdminToken > remove);
  assert.match(workflow, /actions\/secrets\/public-key/);
  assert.match(workflow, /environments\/aurelia-qualification\/secrets\/public-key/);
  assert.match(workflow, /remaining_repository_secrets=/);
  assert.match(workflow, /AURELIA_SECRETS_ADMIN_TOKEN/);
  for (const name of ["AURELIA_RELEASE_KEYSTORE_BASE64","AURELIA_RELEASE_KEYSTORE_PASSWORD","AURELIA_RELEASE_KEY_ALIAS","AURELIA_RELEASE_KEY_PASSWORD"]) {
    assert.ok(workflow.includes(name));
  }
  assert.doesNotMatch(workflow, /echo\s+["']?\$AURELIA_RELEASE/);
  assert.doesNotMatch(workflow, /actions\/checkout@|npm |node scripts\//);
});
