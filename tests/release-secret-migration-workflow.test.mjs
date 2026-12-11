import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/migrate-release-secrets.yml", import.meta.url), "utf8");

test("candidate secret migration workflow is disabled and fails closed", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /This candidate-controlled workflow cannot access or migrate release credentials/);
  assert.match(workflow, /exit 1/);
  assert.doesNotMatch(workflow, /secrets\.|AURELIA_RELEASE_KEY|AURELIA_SECRETS_ADMIN_TOKEN|gh secret|actions\/secrets/);
});

test("no candidate-controlled workflow can access production signing credentials", async () => {
  const paths = [
    "../.github/workflows/android-apk.yml",
    "../.github/workflows/android-debug-apk.yml",
    "../.github/workflows/android-native-compile.yml",
    "../.github/workflows/build-apk.yml",
    "../.github/workflows/dependency-security-audit.yml",
    "../.github/workflows/gate-3-real-sms-staging.yml",
    "../.github/workflows/migrate-release-secrets.yml",
    "../.github/workflows/node-contract-tests.yml"
  ];
  for (const path of paths) {
    const source = await readFile(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(
      source,
      /secrets\.AURELIA_(?:RELEASE_|SECRETS_ADMIN_TOKEN)/,
      `${path} must not receive production signing credentials`
    );
  }
});
