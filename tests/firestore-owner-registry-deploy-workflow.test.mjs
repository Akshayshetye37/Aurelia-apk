import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(new URL("../.github/workflows/deploy-firestore-owner-registry.yml", import.meta.url), "utf8");

test("Firestore owner rules deployment is explicit, manual-only and scoped to rules", () => {
  assert.ok(workflow.includes("workflow_dispatch:"));
  assert.equal(workflow.includes("\npush:"), false);
  assert.equal(workflow.includes("\npull_request:"), false);
  assert.ok(workflow.includes("DEPLOY_AURELIA_OWNER_REGISTRY_RULES"));
  assert.ok(workflow.includes("FIREBASE_SERVICE_ACCOUNT_AURELIA_PRODUCTION_763B7"));
  assert.ok(workflow.includes("firebase-tools@15.38.1"));
  assert.ok(workflow.includes("--only firestore:rules"));
  assert.ok(workflow.includes("--project aurelia-production-763b7"));
  assert.equal(workflow.includes("assembleDebug"), false);
  assert.equal(workflow.includes("assembleRelease"), false);
});
