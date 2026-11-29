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

test("native SAF backup remains documented as device-bound until Block Store v2 is qualified", () => {
  assert.match(readme, /Tink Streaming AEAD/);
  assert.match(readme, /device-bound/);
  assert.match(readme, /Block Store has been selected/);
  assert.match(security, /same-device only/);
});

test("Restore Credentials is not described as an arbitrary backup DEK recovery key", () => {
  assert.match(recovery, /does \*\*not\*\* receive an exportable private key/);
  assert.match(recovery, /WebAuthn relying-party server/);
  assert.match(google, /not a general-purpose exportable key/);
  assert.match(readme, /Block Store has been selected as the no-Aurelia-server recovery-key carrier/);
});

test("lost-phone restore is conditional on Block Store and fails closed when the RRK is unavailable", () => {
  assert.match(recovery, /Block Store does not guarantee cloud availability/);
  assert.match(recovery, /fail closed/);
  assert.match(google, /Lost-phone restore is conditional/);
});

test("global one-active-property enforcement is not falsely attributed to Block Store", () => {
  assert.match(recovery, /authoritative owner\/property registry/);
  assert.match(recovery, /one active property per local installation/);
  assert.match(readme, /trusted online owner registry/);
  assert.match(architecture, /Google owner\/property registry/);
});

test("legacy Cloud KMS contract remains rejected, not a release design", () => {
  assert.match(legacyKms, /REJECTED \/ HISTORICAL PROTOTYPE/);
  assert.match(readme, /not approved for release/);
  assert.match(security, /not approved under the no-central-key-service product constraint/);
});
