#!/bin/sh
# Checks that `npm ci` refuses an xlsx tarball whose hash differs from package-lock.json.
# Run inside the dev container: docker compose run --rm dev sh scripts/check-lockfile-integrity.sh
# Not part of the gate. Needs cdn.sheetjs.com and the npm registry reachable.
# The project is copied (without node_modules) to a throwaway directory under /tmp,
# so the repo is not changed.

SRC=$(pwd)
TMP=$(mktemp -d /tmp/lockfile-integrity.XXXXXX) || exit 1
WORK="$TMP/work"

cleanup() {
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

mkdir -p "$WORK" || exit 1
# Copy in two separate commands so each exit status is checked (a POSIX sh pipeline
# reports only its last command). The archive lives under the throwaway directory.
tar -cf "$TMP/project.tar" --exclude=./node_modules --exclude=./.git --exclude=./dist . || {
  echo "FAIL: could not archive the project (tar -c)"
  exit 1
}
tar -xf "$TMP/project.tar" -C "$WORK" || {
  echo "FAIL: could not copy the project to $WORK (tar -x)"
  exit 1
}
[ -f "$WORK/package-lock.json" ] || { echo "FAIL: no package-lock.json in $SRC"; exit 1; }
cp "$WORK/package-lock.json" "$TMP/package-lock.original.json" || exit 1

fail=0

# Step 1: real lockfile, empty cache.
rm -rf "$WORK/node_modules"
(cd "$WORK" && npm ci --no-audit --no-fund --cache "$TMP/cache1") >"$TMP/step1.log" 2>&1
code1=$?

# Step 2: different well-formed sha512 value, fresh empty cache.
node -e '
const fs = require("fs");
const crypto = require("crypto");
const file = process.argv[1];
const pinnedFile = process.argv[2];
const changedFile = process.argv[3];
const lock = JSON.parse(fs.readFileSync(file, "utf8"));
const entry = lock.packages && lock.packages["node_modules/xlsx"];
if (!entry || typeof entry.integrity !== "string") {
  console.error("no integrity value for node_modules/xlsx");
  process.exit(1);
}
const changed = "sha512-" + crypto.createHash("sha512").update("coldspot-integrity-check").digest("base64");
if (changed === entry.integrity) {
  console.error("replacement equals the original");
  process.exit(1);
}
fs.writeFileSync(pinnedFile, entry.integrity);
fs.writeFileSync(changedFile, changed);
entry.integrity = changed;
fs.writeFileSync(file, JSON.stringify(lock, null, 2) + "\n");
' "$WORK/package-lock.json" "$TMP/pinned.digest" "$TMP/changed.digest"
edit=$?
code2=""
modules_state="unknown"
match_line=""
other_integrity=""
if [ "$edit" -eq 0 ]; then
  pinned=$(cat "$TMP/pinned.digest")
  changed=$(cat "$TMP/changed.digest")
  rm -rf "$WORK/node_modules"
  (cd "$WORK" && npm ci --no-audit --no-fund --cache "$TMP/cache2") >"$TMP/step2.log" 2>&1
  code2=$?
  # Nothing may be installed. node_modules must not exist, or be an empty directory:
  # npm may create the directory before it extracts a package, so an empty one still
  # means nothing was installed. Checked before anything removes node_modules.
  if [ ! -e "$WORK/node_modules" ]; then
    modules_state="absent"
  elif [ -d "$WORK/node_modules" ] && [ -z "$(ls -A "$WORK/node_modules")" ]; then
    modules_state="empty"
  else
    modules_state="not empty"
  fi
  # Pass only for an xlsx integrity error: wanted equals the replacement digest and
  # got equals the pinned digest, compared as exact strings (never as patterns).
  grep -E 'EINTEGRITY|integrity checksum failed' "$TMP/step2.log" >"$TMP/step2.integrity" 2>/dev/null
  while IFS= read -r line; do
    wanted=$(printf '%s\n' "$line" | sed -n 's/.* integrity checksum failed when using sha512: wanted \([^ ]*\) but got \([^ ]*\)\. ([0-9]* bytes)$/\1/p')
    got=$(printf '%s\n' "$line" | sed -n 's/.* integrity checksum failed when using sha512: wanted \([^ ]*\) but got \([^ ]*\)\. ([0-9]* bytes)$/\2/p')
    if [ -n "$wanted" ] && [ -n "$got" ] && [ "$wanted" = "$changed" ] && [ "$got" = "$pinned" ]; then
      [ -n "$match_line" ] || match_line=$line
    else
      other_integrity="${other_integrity}${line}
"
    fi
  done <"$TMP/step2.integrity"
fi
integrity_line=$match_line
if [ -z "$integrity_line" ]; then integrity_line=$(head -n 2 "$TMP/step2.integrity" 2>/dev/null); fi

# Step 3: original lockfile restored, empty cache.
cp "$TMP/package-lock.original.json" "$WORK/package-lock.json"
rm -rf "$WORK/node_modules"
(cd "$WORK" && npm ci --no-audit --no-fund --cache "$TMP/cache3") >"$TMP/step3.log" 2>&1
code3=$?

echo "step 1 (real lockfile) npm ci exit code: $code1"
if [ "$edit" -ne 0 ]; then
  echo "step 2 (changed integrity) not run: the lockfile edit failed"
else
  echo "step 2 (changed integrity) npm ci exit code: $code2 (node_modules afterwards: $modules_state)"
fi
echo "step 3 (restored lockfile) npm ci exit code: $code3"
echo "integrity error line:"
if [ -n "$integrity_line" ]; then echo "$integrity_line"; else echo "(none found)"; fi

if [ "$code1" -ne 0 ]; then
  echo "FAIL step 1: npm ci with the real lockfile did not exit 0. Last lines:"
  tail -n 15 "$TMP/step1.log"
  fail=1
fi
if [ "$edit" -ne 0 ]; then
  echo "FAIL step 2: could not edit the copied lockfile."
  fail=1
elif [ "$code2" -eq 0 ]; then
  echo "FAIL step 2: npm ci accepted a changed integrity value. The pin gives no protection, and the gate needs another check."
  fail=1
elif [ -z "$match_line" ]; then
  if [ -n "$other_integrity" ]; then
    echo "FAIL step 2: integrity error found, but not for xlsx (wanted must be the replacement digest and got the pinned digest). Error lines:"
    printf '%s' "$other_integrity"
  else
    echo "FAIL step 2: npm ci failed but with no integrity error. Last lines:"
    tail -n 15 "$TMP/step2.log"
  fi
  fail=1
elif [ "$modules_state" != "absent" ] && [ "$modules_state" != "empty" ]; then
  echo "FAIL step 2: node_modules is not empty after the refused install."
  fail=1
fi
if [ "$code3" -ne 0 ]; then
  echo "FAIL step 3: npm ci with the restored lockfile did not exit 0. Last lines:"
  tail -n 15 "$TMP/step3.log"
  fail=1
fi

if [ "$fail" -eq 0 ]; then
  echo "PASS: npm ci refused the changed integrity value and accepted the real one."
  exit 0
fi
exit 1
