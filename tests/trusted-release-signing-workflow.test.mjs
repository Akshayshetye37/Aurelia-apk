import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const workflow = await readFile(new URL("../.github/workflows/trusted-release-signing.yml", import.meta.url), "utf8");
const buildStart = workflow.indexOf("  build-unsigned:");
const signStart = workflow.indexOf("  sign-qualification:");
const build = workflow.slice(buildStart, signStart);
const sign = workflow.slice(signStart);
const signedUpload = sign.slice(sign.indexOf("actions/upload-artifact@"));

test("qualification signing is dispatched only from protected main with explicit owner authorization", () => {
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /candidate_sha:[\s\S]*type: string/);
  assert.match(workflow, /authorize_release:[\s\S]*type: boolean[\s\S]*default: false/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main' && github\.ref_protected && inputs\.authorize_release == true/);
  assert.doesNotMatch(workflow, /\n  push:|\n  pull_request:/);
});

test("the exact merged PR head must have an independent approval for the exact SHA", () => {
  assert.match(workflow, /\.state == "closed" and/);
  assert.match(workflow, /\.merged == true and/);
  assert.doesNotMatch(workflow, /\.state == "open"/);
  assert.match(workflow, /\.draft == false/);
  assert.match(workflow, /\.head\.ref == "feat\/first-launch-property-onboarding-20261203"/);
  assert.match(workflow, /\.head\.sha == \$sha/);
  assert.match(workflow, /\.base\.ref == "main"/);
  assert.match(workflow, /\.state == "APPROVED" and \.commit_id == \$sha and \.user\.login != \$author/);
  assert.equal((workflow.match(/pulls\/118\/reviews/g) || []).length, 2);
  assert.equal(workflow.split('all($latest[]; .state != "CHANGES_REQUESTED")').length - 1, 2);
  assert.equal((workflow.match(/commits\/\$CANDIDATE_SHA\/check-runs/g) || []).length, 2);
  assert.equal((workflow.match(/checks: read/g) || []).length, 2);
  for (const context of ["contract-tests", "compile-native", "npm-audit"]) assert.ok(workflow.includes(context));
});

test("candidate build runs without signing secrets and produces an unsigned digest-recorded APK", () => {
  assert.match(build, /ref: \$\{\{ inputs\.candidate_sha \}\}/);
  assert.match(build, /persist-credentials: false/);
  assert.match(build, /assembleRelease/);
  assert.match(build, /app-release-unsigned\.apk/);
  assert.match(build, /sha256sum/);
  assert.match(build, /actions\/upload-artifact@/);
  assert.match(build, /GH_TOKEN: \$\{\{ github\.token \}\}/);
  assert.doesNotMatch(build.slice(build.indexOf("actions/checkout@")), /GH_TOKEN/);
  assert.doesNotMatch(build, /RELEASE_KEYSTORE|RELEASE_KEY_PASSWORD|AURELIA_QUALIFICATION_RELEASE_KEY/);
  assert.ok(build.includes("secrets.AURELIA_SENTRY_DSN"), "only the public Sentry DSN may enter the unsigned candidate build");
});

test("signing is isolated to a protected environment and never checks out candidate code", () => {
  assert.match(sign, /environment:\s+name: aurelia-qualification/);
  assert.match(sign, /actions\/download-artifact@/);
  assert.match(sign, /checks: read/);
  const signStepStart = sign.indexOf("      - name: Sign and verify qualification APK");
  const validationAndDownload = sign.slice(0, signStepStart);
  const actualSigningStep = sign.slice(signStepStart, sign.indexOf("      - uses: actions/upload-artifact@", signStepStart));
  assert.doesNotMatch(validationAndDownload, /RELEASE_KEYSTORE_BASE64|RELEASE_KEYSTORE_PASSWORD|RELEASE_KEY_ALIAS|RELEASE_KEY_PASSWORD/);
  assert.match(actualSigningStep, /RELEASE_KEYSTORE_BASE64: \$\{\{ secrets\.AURELIA_QUALIFICATION_RELEASE_KEYSTORE_BASE64 \}\}/);
  assert.match(actualSigningStep, /RELEASE_KEYSTORE_PASSWORD: \$\{\{ secrets\.AURELIA_QUALIFICATION_RELEASE_KEYSTORE_PASSWORD \}\}/);
  assert.match(actualSigningStep, /RELEASE_KEY_ALIAS: \$\{\{ secrets\.AURELIA_QUALIFICATION_RELEASE_KEY_ALIAS \}\}/);
  assert.match(actualSigningStep, /RELEASE_KEY_PASSWORD: \$\{\{ secrets\.AURELIA_QUALIFICATION_RELEASE_KEY_PASSWORD \}\}/);
  assert.match(actualSigningStep, /for value in "\$RELEASE_KEYSTORE_BASE64"/);
  assert.doesNotMatch(sign, /actions\/checkout@/);
  assert.match(sign, /AURELIA_QUALIFICATION_RELEASE_KEYSTORE_BASE64/);
  assert.match(sign, /AURELIA_QUALIFICATION_RELEASE_KEYSTORE_PASSWORD/);
  assert.match(sign, /AURELIA_QUALIFICATION_RELEASE_KEY_ALIAS/);
  assert.match(sign, /AURELIA_QUALIFICATION_RELEASE_KEY_PASSWORD/);
  assert.match(sign, /\$apksigner\" sign/);
  assert.match(sign, /\$apksigner\" verify --verbose --print-certs/);
  assert.match(sign, /8e334d04fbd77f312b742f00231f66a82324922a/);
  assert.match(sign, /-P 16 4/);
  assert.match(sign, /cd unsigned && sha256sum app-release[.]apk/);
});

test("the signer uses only pinned GitHub actions and never uploads the keystore", () => {
  assert.match(workflow, /actions\/checkout@11bd71901bbe5b1630ceea73d27597364c9af683/);
  assert.match(workflow, /actions\/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020/);
  assert.match(workflow, /actions\/setup-java@dded0888837ed1f317902acf8a20df0ad188d165/);
  assert.match(workflow, /actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02/);
  assert.match(workflow, /actions\/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093/);
  assert.doesNotMatch(signedUpload, /release[.]p12|RELEASE_KEYSTORE/);
});

test("the trusted release build uses the exact candidate SHA for Sentry and uploads only matching maps after signing", () => {
  assert.ok(build.includes('AURELIA_SENTRY_DSN: ${{ secrets.AURELIA_SENTRY_DSN }}'));
  assert.ok(build.includes('AURELIA_SENTRY_RELEASE: aurelia-pms@${{ inputs.candidate_sha }}'));
  assert.ok(build.includes('GITHUB_SHA: ${{ inputs.candidate_sha }}'));
  assert.ok(build.includes('Verify exact-candidate Sentry metadata and external source maps'));
  assert.ok(build.includes('assertUploadableMaps'));
  assert.ok(build.includes('cp -a build/sentry-sourcemaps/.'));
  assert.ok(build.includes('sentry-sourcemaps.sha256'));
  assert.doesNotMatch(build, /SENTRY_AUTH_TOKEN|AURELIA_SENTRY_AUTH_TOKEN/);
  const syncIndex = build.indexOf('npx cap sync android');
  const patchIndex = build.indexOf('node scripts/patch-android.js');
  assert.ok(syncIndex >= 0 && patchIndex > syncIndex, 'Capacitor sync must run before Aurelia native template patching');
  const mapVerify = sign.indexOf('sha256sum -c ../sentry-sourcemaps.sha256');
  const signing = sign.indexOf('Sign and verify qualification APK');
  const mapUpload = sign.indexOf('Upload exact-candidate Sentry source maps');
  assert.ok(mapVerify >= 0 && signing > mapVerify && mapUpload > signing);
  assert.ok(sign.includes('npm install --global @sentry/cli@4.8.0'));
  const upload = sign.slice(mapUpload, sign.indexOf('      - uses: actions/upload-artifact@', mapUpload));
  assert.ok(upload.includes('SENTRY_AUTH_TOKEN: ${{ secrets.AURELIA_SENTRY_AUTH_TOKEN }}'));
  assert.ok(upload.includes('SENTRY_ORG: aurelia-9z'));
  assert.ok(upload.includes('SENTRY_PROJECT: aurelia-apk'));
  assert.ok(upload.includes('AURELIA_SENTRY_RELEASE: aurelia-pms@${{ inputs.candidate_sha }}'));
  assert.ok(upload.includes('sentry-cli sourcemap upload'));
  assert.ok(!upload.includes('--auth-token'));
});
