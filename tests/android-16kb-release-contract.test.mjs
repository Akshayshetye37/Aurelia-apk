import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, chmod, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const script = new URL("../scripts/verify-android-16kb.sh", import.meta.url);

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "aurelia-16kb-"));
  const sdk = path.join(root, "sdk");
  const bin = path.join(root, "bin");
  const tools = path.join(sdk, "build-tools", "36.0.0");
  const llvm = path.join(sdk, "ndk", "28.2.13676358", "toolchains", "llvm", "prebuilt", "linux-x86_64", "bin");
  await Promise.all([mkdir(bin, { recursive: true }), mkdir(tools, { recursive: true }), mkdir(llvm, { recursive: true })]);
  const writeTool = async (file, body) => {
    await writeFile(file, body, "utf8");
    await chmod(file, 0o755);
  };
  await writeTool(path.join(tools, "zipalign"), "#!/bin/sh\nexit 0\n");
  await writeTool(path.join(llvm, "llvm-objdump"), "#!/bin/sh\necho \"LOAD off 0x0 vaddr 0x0 paddr 0x0 align 2**${ELF_ALIGN_EXP:-14}\"\n");
  await writeTool(path.join(bin, "java"), "#!/bin/bash\ncase \"$*\" in *'dump config'*) echo \"${BUNDLE_ALIGNMENT:-PAGE_ALIGNMENT_16K}\" ;; *'validate'*) exit 0 ;; *) exit 2 ;; esac\n");
  await writeTool(path.join(bin, "unzip"), "#!/bin/bash\narchive='' dest=''\nwhile (($#)); do case \"$1\" in -q) shift ;; -d) dest=\"$2\"; shift 2 ;; *) archive=\"$1\"; shift ;; esac; done\nif [[ \"$archive\" == *.aab ]]; then dest=\"$dest/base/lib/arm64-v8a\"; else dest=\"$dest/lib/arm64-v8a\"; fi\nmkdir -p \"$dest\"; : > \"$dest/libsqlcipher.so\"\n");
  const apk = path.join(root, "app.apk"), aab = path.join(root, "app.aab"), bundletool = path.join(root, "bundletool.jar");
  for (const file of [apk, aab, bundletool]) await writeFile(file, "fixture");
  return { root, sdk, bin, apk, aab, bundletool, env: { ...process.env, ANDROID_HOME: sdk, PATH: bin + path.delimiter + process.env.PATH } };
}

test("16 KB verifier accepts aligned APK, AAB and every native ELF load segment", async () => {
  const f = await fixture();
  try {
    await exec("bash", [script.pathname, f.apk, f.aab, f.bundletool], { env: { ...f.env, BUNDLE_ALIGNMENT: "PAGE_ALIGNMENT_16K", ELF_ALIGN_EXP: "14" } });
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test("16 KB verifier rejects 4 KB AAB zip alignment", async () => {
  const f = await fixture();
  try {
    await assert.rejects(exec("bash", [script.pathname, f.apk, f.aab, f.bundletool], { env: { ...f.env, BUNDLE_ALIGNMENT: "PAGE_ALIGNMENT_4K", ELF_ALIGN_EXP: "14" } }));
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test("16 KB verifier rejects native ELF LOAD segments below 16 KB", async () => {
  const f = await fixture();
  try {
    await assert.rejects(exec("bash", [script.pathname, f.apk, f.aab, f.bundletool], { env: { ...f.env, BUNDLE_ALIGNMENT: "PAGE_ALIGNMENT_16K", ELF_ALIGN_EXP: "12" } }));
  } finally { await rm(f.root, { recursive: true, force: true }); }
});
