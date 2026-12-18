import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/migrate-release-secrets.yml", import.meta.url), "utf8");

test("release-secret migration can execute only from protected main after explicit confirmation", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /confirm_migration:[\s\S]*type: boolean[\s\S]*default: false/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main' && github\.ref_protected && inputs\.confirm_migration == true/);
  assert.match(workflow, /environment:\s+name: aurelia-qualification/);
  assert.match(workflow, /permissions: \{\}/);
  assert.doesNotMatch(workflow, /actions\/checkout/);
});

test("migration requires protected environment reviewers and an exact main-only deployment policy", () => {
  assert.match(workflow, /required_reviewers/);
  assert.match(workflow, /deployment-branch-policies/);
  assert.match(workflow, /\[\[ "\$branch_policies" == "main" \]\]/);
  assert.match(workflow, /GITHUB_REF_PROTECTED/);
});

test("four signing secrets and the Sentry auth token are copied before repository copies are deleted", () => {
  const pairs = [
    ["AURELIA_RELEASE_KEYSTORE_BASE64", "AURELIA_QUALIFICATION_RELEASE_KEYSTORE_BASE64"],
    ["AURELIA_RELEASE_KEYSTORE_PASSWORD", "AURELIA_QUALIFICATION_RELEASE_KEYSTORE_PASSWORD"],
    ["AURELIA_RELEASE_KEY_ALIAS", "AURELIA_QUALIFICATION_RELEASE_KEY_ALIAS"],
    ["AURELIA_RELEASE_KEY_PASSWORD", "AURELIA_QUALIFICATION_RELEASE_KEY_PASSWORD"],
    ["SENTRY_AUTH_TOKEN", "AURELIA_SENTRY_AUTH_TOKEN"]
  ];
  const copyStep = workflow.indexOf("Copy signing and Sentry credentials");
  const verifyStep = workflow.indexOf("Verify destination secret names");
  const deleteStep = workflow.indexOf("Delete repository-scoped signing and Sentry credentials");
  assert.ok(copyStep >= 0 && verifyStep > copyStep && deleteStep > verifyStep);
  for (const [source, destination] of pairs) {
    assert.match(workflow, new RegExp("secrets\\." + source));
    assert.match(workflow, new RegExp("gh secret set " + destination));
    assert.ok(workflow.includes(source));
  }
  assert.match(workflow, /gh secret delete "\$name" --repo "\$GITHUB_REPOSITORY"/);
  assert.match(workflow, /AURELIA_SECRETS_ADMIN_TOKEN/);
  assert.match(workflow, /gh secret delete AURELIA_SECRETS_ADMIN_TOKEN --env aurelia-qualification/);
  assert.ok(workflow.includes('SOURCE_SENTRY_AUTH_TOKEN: ${{ secrets.SENTRY_AUTH_TOKEN }}'));
  assert.ok(workflow.includes('SENTRY_AUTH_TOKEN; do'));
});

test("other candidate workflows never receive production signing credentials", async () => {
  const paths = [
    "../.github/workflows/android-apk.yml",
    "../.github/workflows/android-debug-apk.yml",
    "../.github/workflows/android-native-compile.yml",
    "../.github/workflows/build-apk.yml",
    "../.github/workflows/dependency-security-audit.yml",
    "../.github/workflows/gate-3-real-sms-staging.yml",
    "../.github/workflows/node-contract-tests.yml",
    "../.github/workflows/sentry-runtime-apk.yml",
    "../.github/workflows/sentry-sourcemaps.yml"
  ];
  for (const path of paths) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(source, /secrets\.AURELIA_(?:RELEASE_|SECRETS_ADMIN_TOKEN)/, path);
  }
});
