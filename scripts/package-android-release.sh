#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ELISE_BUILD_NUMBER:?}" "${ELISE_ANDROID_KEYSTORE_BASE64:?}" "${ELISE_ANDROID_KEYSTORE_PASSWORD:?}" \
    "${ELISE_ANDROID_KEY_ALIAS:?}" "${ELISE_ANDROID_KEY_PASSWORD:?}"
if [[ ! "$ELISE_BUILD_NUMBER" =~ ^[1-9][0-9]{0,9}$ ]] || (( ELISE_BUILD_NUMBER > 2100000000 )); then
    echo "Use a positive Android build number up to 2,100,000,000." >&2
    exit 2
fi
if [[ -z "${ELISE_API_ORIGIN:-}" ]]; then unset ELISE_API_ORIGIN; fi
umask 077
ELISE_ANDROID_KEYSTORE=$(mktemp "${RUNNER_TEMP:-/tmp}/elise-signing.XXXXXXXX")
export ELISE_ANDROID_KEYSTORE
trap 'rm -f "$ELISE_ANDROID_KEYSTORE"' EXIT
python3 - <<'PY'
import base64, os
from pathlib import Path
encoded = "".join(os.environ["ELISE_ANDROID_KEYSTORE_BASE64"].split())
Path(os.environ["ELISE_ANDROID_KEYSTORE"]).write_bytes(base64.b64decode(encoded, validate=True))
PY

java_tools=${JAVA_HOME:+$JAVA_HOME/bin/}
certificate() {
    "${java_tools}keytool" -J-Duser.language=en -J-Duser.country=US "$@" \
      | awk '/SHA256:/ && !printed {print $2; printed=1} END {if (!printed) exit 1}'
}
expected=$(certificate -list -v -keystore "$ELISE_ANDROID_KEYSTORE" -alias "$ELISE_ANDROID_KEY_ALIAS" \
    -storepass:env ELISE_ANDROID_KEYSTORE_PASSWORD)
apps/android/gradlew -p apps/android :app:bundleRelease
bundle=apps/android/app/build/outputs/bundle/release/app-release.aab
"${java_tools}jarsigner" -verify "$bundle"
actual=$(certificate -printcert -jarfile "$bundle")
if [[ "$actual" != "$expected" ]]; then
    echo "The bundle certificate differs from the configured signing alias." >&2
    exit 1
fi
mkdir -p target/android-release
printf '%s\n' "$actual" | tee target/android-release/signing-certificate-sha256.txt
python3 - "$bundle" <<'PY' | tee target/android-release/sha256.txt
import hashlib, sys
with open(sys.argv[1], "rb") as bundle:
    print(hashlib.file_digest(bundle, "sha256").hexdigest(), sys.argv[1])
PY
