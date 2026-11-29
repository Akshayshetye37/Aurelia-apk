import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const readme = read("../README.md");
const recovery = read("../docs/PROPERTY-LIFECYCLE-AND-RECOVERY-DECISIONS.md");
const google = read("../docs/GOOGLE-ACCOUNT-RECOVERY-ARCHITECTURE.md");
const legacyKms = read("../docs/BACKUP-KEY-RECOVERY-CONTRACT.md");
const architecture = read("../docs/ARCHITECTURE_DECISIONS.md");
const security = read("../docs/SECURITY.md");

test("native SAF backup is accurately documented as device-bound, not portable", () => {
  assert.match(readme, /Tink Streaming AEAD/);
  assert.match(readme, /device-bound/);
  assert.match(readme, /not portable cross-device recovery/);
  assert.match(security, /not a portable replacement-device backup/);
});

test("Restore Credentials is not described as an arbitrary backup DEK recovery key", () => {
  assert.match(recovery, /does \*\*not\*\* receive an exportable private key/);
  assert.match(recovery, /WebAuthn relying-party server/);
  assert.match(google, /not an application data-encryption-key export mechanism/);
  assert.match(readme, /does not expose an arbitrary encryption key/);
});

test("lost-original-device restore fails closed under the no-secret/no-key-service constraint", () => {
  assert.match(recovery, /lost-device cross-device restore is unavailable/);
  assert.match(recovery, /must fail closed/);
  assert.match(google, /lost-device restore is unavailable/);
});

test("global one-active-property enforcement requires an authoritative owner registry", () => {
  assert.match(recovery, /authoritative owner\/property registry/);
  assert.match(recovery, /one active property per installation\/device/);
  assert.match(readme, /trusted online owner registry/);
  assert.match(architecture, /Google owner\/property registry/);
});

test("legacy Cloud KMS contract is explicitly rejected, not a release design", () => {
  assert.match(legacyKms, /REJECTED \/ HISTORICAL PROTOTYPE/);
  assert.match(readme, /not approved for release/);
  assert.match(security, /not approved under the current no-central-key-service product constraint/);
});
