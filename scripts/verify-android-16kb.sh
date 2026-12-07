#!/usr/bin/env bash
set -euo pipefail

APK_PATH="${1:?signed APK path is required}"
AAB_PATH="${2:?signed AAB path is required}"
BUNDLETOOL_JAR="${3:?pinned bundletool jar path is required}"
ANDROID_SDK_ROOT="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"

[[ -s "$APK_PATH" ]] || { echo "::error::Signed APK is missing or empty."; exit 1; }
[[ -s "$AAB_PATH" ]] || { echo "::error::Signed AAB is missing or empty."; exit 1; }
[[ -s "$BUNDLETOOL_JAR" ]] || { echo "::error::Pinned bundletool jar is missing or empty."; exit 1; }
[[ -n "$ANDROID_SDK_ROOT" ]] || { echo "::error::Android SDK root is not configured."; exit 1; }

ZIPALIGN="$ANDROID_SDK_ROOT/build-tools/36.0.0/zipalign"
LLVM_OBJDUMP="$ANDROID_SDK_ROOT/ndk/28.2.13676358/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-objdump"
[[ -x "$ZIPALIGN" ]] || { echo "::error::Android 36 zipalign tool is unavailable."; exit 1; }
[[ -x "$LLVM_OBJDUMP" ]] || { echo "::error::NDK r28 llvm-objdump is unavailable."; exit 1; }

"$ZIPALIGN" -c -P 16 -v 4 "$APK_PATH"
java -jar "$BUNDLETOOL_JAR" validate --bundle="$AAB_PATH"
bundle_config="$(java -jar "$BUNDLETOOL_JAR" dump config --bundle="$AAB_PATH")"
grep -Fq "PAGE_ALIGNMENT_16K" <<< "$bundle_config" || {
  echo "::error::AAB does not request PAGE_ALIGNMENT_16K."
  exit 1
}
if grep -Fq "PAGE_ALIGNMENT_4K" <<< "$bundle_config"; then
  echo "::error::AAB requests PAGE_ALIGNMENT_4K, not 16 KB alignment."
  exit 1
fi

tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT
mkdir -p "$tmpdir/apk" "$tmpdir/aab"
unzip -q "$APK_PATH" -d "$tmpdir/apk"
unzip -q "$AAB_PATH" -d "$tmpdir/aab"

so_count=0
while IFS= read -r -d '' library; do
  so_count=$((so_count + 1))
  load_alignments="$("$LLVM_OBJDUMP" -p "$library" | sed -n 's/.*LOAD.*align 2\\*\\*\\([0-9][0-9]*\\).*/\\1/p')"
  [[ -n "$load_alignments" ]] || {
    echo "::error::No ELF LOAD segment alignment could be read from $library."
    exit 1
  }
  while IFS= read -r alignment; do
    [[ "$alignment" =~ ^[0-9]+$ ]] && (( alignment >= 14 )) || {
      echo "::error::Unaligned native library (less than 16 KB ELF alignment): $library"
      exit 1
    }
  done <<< "$load_alignments"
  echo "16 KB ELF aligned: $library"
done < <(find "$tmpdir/apk" "$tmpdir/aab" -type f -name '*.so' -print0)

(( so_count > 0 )) || { echo "::error::No native shared libraries were found to verify."; exit 1; }
echo "APK ZIP alignment, AAB page alignment and all native ELF LOAD segments passed 16 KB verification."
