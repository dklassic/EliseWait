#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/native-release-options.sh
: "${ELISE_ANDROID_KEYSTORE_BASE64:?}" "${ELISE_ANDROID_KEYSTORE_PASSWORD:?}" \
    "${ELISE_ANDROID_KEY_ALIAS:?}" "${ELISE_ANDROID_KEY_PASSWORD:?}"
if [[ ! "$ELISE_BUILD_NUMBER" =~ ^[1-9][0-9]{0,9}$ ]] || (( ELISE_BUILD_NUMBER > 2100000000 )); then
    echo "Use a positive Android build number up to 2,100,000,000." >&2
    exit 2
fi
if [[ "$submit" == true ]]; then
    : "${ELISE_PLAY_SERVICE_ACCOUNT_BASE64:?}"
fi
if [[ -z "${ELISE_API_ORIGIN:-}" ]]; then unset ELISE_API_ORIGIN; fi
# Only the optional Play client needs access to the service account.
export -n ELISE_PLAY_SERVICE_ACCOUNT_BASE64
umask 077
ELISE_ANDROID_KEYSTORE=$(mktemp "${TMPDIR:-/tmp}/elise-signing.XXXXXXXX")
export ELISE_ANDROID_KEYSTORE
trap 'rm -f "$ELISE_ANDROID_KEYSTORE"' EXIT
python3 - <<'PY'
import base64, os
from pathlib import Path
encoded = "".join(os.environ["ELISE_ANDROID_KEYSTORE_BASE64"].split())
Path(os.environ["ELISE_ANDROID_KEYSTORE"]).write_bytes(base64.b64decode(encoded, validate=True))
PY
unset ELISE_ANDROID_KEYSTORE_BASE64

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
output="$PWD/target/android-release/$ELISE_BUILD_NUMBER"
mkdir -p "$output"
cp "$bundle" "$output/app-release.aab"
bundle="$output/app-release.aab"
printf '%s\n' "$actual" | tee "$output/signing-certificate-sha256.txt"
python3 - "$bundle" <<'PY' | tee "$output/sha256.txt"
import hashlib, sys
from pathlib import Path
path = Path(sys.argv[1])
with path.open("rb") as bundle:
    print(hashlib.file_digest(bundle, "sha256").hexdigest(), path.name, sep="  ")
PY

if [[ "$submit" == true ]]; then
    ELISE_PLAY_SERVICE_ACCOUNT_BASE64="$ELISE_PLAY_SERVICE_ACCOUNT_BASE64" \
        node scripts/publish-play-internal.mjs "$bundle" "$ELISE_BUILD_NUMBER"
fi
