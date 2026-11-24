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
tar -cf - --exclude=./node_modules --exclude=./.git --exclude=./dist . | tar -xf - -C "$WORK" || {
  echo "FAIL: could not copy the project to $WORK"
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
entry.integrity = changed;
fs.writeFileSync(file, JSON.stringify(lock, null, 2) + "\n");
' "$WORK/package-lock.json"
edit=$?
code2=""
xlsx_present="unknown"
if [ "$edit" -eq 0 ]; then
  rm -rf "$WORK/node_modules"
  (cd "$WORK" && npm ci --no-audit --no-fund --cache "$TMP/cache2") >"$TMP/step2.log" 2>&1
  code2=$?
  if [ -e "$WORK/node_modules/xlsx" ]; then xlsx_present="yes"; else xlsx_present="no"; fi
fi
integrity_line=$(grep -E 'EINTEGRITY|integrity checksum failed' "$TMP/step2.log" 2>/dev/null | head -n 2)

# Step 3: original lockfile restored, empty cache.
cp "$TMP/package-lock.original.json" "$WORK/package-lock.json"
rm -rf "$WORK/node_modules"
(cd "$WORK" && npm ci --no-audit --no-fund --cache "$TMP/cache3") >"$TMP/step3.log" 2>&1
code3=$?

echo "step 1 (real lockfile) npm ci exit code: $code1"
if [ "$edit" -ne 0 ]; then
  echo "step 2 (changed integrity) not run: the lockfile edit failed"
else
  echo "step 2 (changed integrity) npm ci exit code: $code2 (node_modules/xlsx installed: $xlsx_present)"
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
elif [ -z "$integrity_line" ]; then
  echo "FAIL step 2: npm ci failed but not with an integrity error. Last lines:"
  tail -n 15 "$TMP/step2.log"
  fail=1
elif [ "$xlsx_present" != "no" ]; then
  echo "FAIL step 2: node_modules/xlsx exists after the refused install."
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
