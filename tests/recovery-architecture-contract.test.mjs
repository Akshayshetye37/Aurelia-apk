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
  assert.match(readme, /does not expose a private key/);
});

test("Block Store is selected as a distinct E2EE recovery carrier, not Restore Credentials", () => {
  assert.match(recovery, /Google Block Store is a separate app-data carrier/);
  assert.match(recovery, /isEndToEndEncryptionAvailable\(\)/);
  assert.match(recovery, /1,024 bytes/);
  assert.match(google, /Selected no-Aurelia-server recovery direction: Google Block Store/);
  assert.match(google, /shouldBackupToCloud=true/);
  assert.match(google, /not.*live account registry/);
});

test("missing Block Store recovery material fails closed without key replacement", () => {
  assert.match(recovery, /Missing\/cleared Block Store data fails closed/);
  assert.match(google, /Never silently generate a new key/);
  assert.match(google, /Do not create a new key and imply old backups remain usable/);
});

test("cloud provider linking is optional and local property identity is installation-scoped", () => {\n  assert.match(recovery, /installation-local/);\n  assert.match(recovery, /Do not claim one-active-property-per-Google-account enforcement/);\n  assert.match(readme, /No Firestore owner registry/);\n  assert.match(architecture, /No Firestore owner registry/);\n  assert.match(security, /No Firestore owner registry/);\n});\n
test("legacy Cloud KMS contract is explicitly rejected, not a release design", () => {
  assert.match(legacyKms, /REJECTED \/ HISTORICAL PROTOTYPE/);
  assert.match(readme, /not approved for release/);
  assert.match(security, /not approved under the current no-central-key-service product constraint/);
});
