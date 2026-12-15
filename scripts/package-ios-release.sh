#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ELISE_BUILD_NUMBER:?}" "${APPLE_TEAM_ID:?}" "${APPLE_PROFILE_NAME:?}" "${IOS_DISTRIBUTION_P12_B64:?}" \
  "${IOS_DISTRIBUTION_P12_PASSWORD:?}" "${IOS_PROFILE_B64:?}"
[[ "$ELISE_BUILD_NUMBER" =~ ^[1-9][0-9]*$ ]]
api_origin=${ELISE_API_ORIGIN:-https://elise-wait.chosenconcept.workers.dev}
[[ "$api_origin" =~ ^https://[^/[:space:]]+$ ]]
submit=${ELISE_SUBMIT_INTERNAL:-false}
case "$submit" in
    true)
        : "${APPLE_CONNECT_KEY_ID:?}" "${APPLE_CONNECT_ISSUER_ID:?}" "${APPLE_CONNECT_KEY_BASE64:?}"
        [[ "$APPLE_CONNECT_KEY_ID" =~ ^[A-Z0-9]{10}$ ]]
        [[ "$APPLE_CONNECT_ISSUER_ID" =~ ^[0-9a-fA-F-]{36}$ ]]
        ;;
    false) ;;
    *) echo "ELISE_SUBMIT_INTERNAL must be true or false." >&2; exit 2 ;;
esac
umask 077
scratch=$(mktemp -d "${RUNNER_TEMP:-/tmp}/elise-signing.XXXXXXXX")
keychain="$scratch/elise.keychain-db"
password=$(openssl rand -hex 32)
profile=""
old_keychains=()
keychain_added=false
cleanup() {
    if [[ "$keychain_added" == true ]]; then
        security list-keychains -d user -s ${old_keychains[@]+"${old_keychains[@]}"} >/dev/null || true
    fi
    security delete-keychain "$keychain" >/dev/null 2>&1 || true
    if [[ -n "$profile" ]]; then rm -f "$profile"; fi
    rm -rf "$scratch"
}
trap cleanup EXIT
security list-keychains -d user > "$scratch/keychains"
while IFS= read -r entry; do
    if [[ -n "$entry" ]]; then old_keychains+=("$entry"); fi
done < <(python3 -c 'import shlex, sys; print(*shlex.split(open(sys.argv[1]).read()), sep="\n")' "$scratch/keychains")
printf '%s' "$IOS_DISTRIBUTION_P12_B64" | base64 -D > "$scratch/distribution.p12"
printf '%s' "$IOS_PROFILE_B64" | base64 -D > "$scratch/profile.mobileprovision"
security create-keychain -p "$password" "$keychain"
security set-keychain-settings -lut 7200 "$keychain"
security unlock-keychain -p "$password" "$keychain"
security list-keychains -d user -s "$keychain" ${old_keychains[@]+"${old_keychains[@]}"}
keychain_added=true
security import "$scratch/distribution.p12" -f pkcs12 -k "$keychain" -P "$IOS_DISTRIBUTION_P12_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
security cms -D -i "$scratch/profile.mobileprovision" > "$scratch/profile.plist"
uuid=$(python3 - "$scratch/profile.plist" <<'PYCODE'
import os, plistlib, re, sys
with open(sys.argv[1], "rb") as stream:
    profile = plistlib.load(stream)
entitlements = profile["Entitlements"]
uid = profile["UUID"]
if not (
    re.fullmatch(r"[a-fA-F0-9-]{36}", uid)
    and os.environ["APPLE_TEAM_ID"] in profile["TeamIdentifier"]
    and entitlements["application-identifier"].endswith(".tw.elisewait.app")
    and entitlements.get("aps-environment") == "production"
    and not entitlements.get("get-task-allow")
    and "ProvisionedDevices" not in profile
    and not profile.get("ProvisionsAllDevices")
):
    sys.exit("The provisioning profile must be an App Store profile for this app with production APNs.")
print(uid)
PYCODE
)
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$profiles" target/ios-release
profile="$profiles/$uuid.mobileprovision"
if [[ -e "$profile" ]]; then profile=""; else cp "$scratch/profile.mobileprovision" "$profile"; fi
if [[ "$submit" == true ]]; then
    python3 scripts/ios-export-options.py export "$scratch/export.plist" --internal
else
    python3 scripts/ios-export-options.py export "$scratch/export.plist"
fi
xcodebuild -project apps/ios/EliseWait.xcodeproj -scheme EliseWait -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$PWD/target/ios-release/EliseWait.xcarchive" \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" PROVISIONING_PROFILE_SPECIFIER="$APPLE_PROFILE_NAME" CODE_SIGN_STYLE=Manual \
  CODE_SIGN_IDENTITY='Apple Distribution' OTHER_CODE_SIGN_FLAGS="--keychain $keychain" \
  CURRENT_PROJECT_VERSION="$ELISE_BUILD_NUMBER" ELISE_APNS_ENVIRONMENT=production ELISE_API_ORIGIN="$api_origin" archive
app="$PWD/target/ios-release/EliseWait.xcarchive/Products/Applications/EliseWait.app"
codesign --verify --strict "$app"
codesign -d --entitlements :- "$app" > "$scratch/app-entitlements.plist"
python3 - "$scratch/app-entitlements.plist" <<'PYCODE'
import plistlib, sys
with open(sys.argv[1], "rb") as stream:
    permissions = plistlib.load(stream)
if (
    permissions.get("aps-environment") != "production"
    or "applinks:elise-wait.chosenconcept.workers.dev" not in
       permissions.get("com.apple.developer.associated-domains", [])
):
    sys.exit("The signed archive must carry production APNs and the published app-link domain.")
PYCODE
xcodebuild -exportArchive -archivePath "$PWD/target/ios-release/EliseWait.xcarchive" \
  -exportOptionsPlist "$scratch/export.plist" -exportPath "$PWD/target/ios-release"

shopt -s nullglob
packages=(target/ios-release/*.ipa)
if [[ "${#packages[@]}" != 1 ]]; then
    echo "Expected exactly one exported IPA." >&2
    exit 1
fi
python3 - "${packages[0]}" "$ELISE_BUILD_NUMBER" <<'PYCODE'
import plistlib, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as ipa:
    bundle = plistlib.loads(ipa.read("Payload/EliseWait.app/Info.plist"))
if bundle.get("CFBundleIdentifier") != "tw.elisewait.app" or bundle.get("CFBundleVersion") != sys.argv[2]:
    sys.exit("The IPA bundle ID or build number differs from the requested release.")
PYCODE
shasum -a 256 "${packages[0]}" | tee target/ios-release/sha256.txt

if [[ "$submit" == true ]]; then
    auth_key="$scratch/AuthKey_${APPLE_CONNECT_KEY_ID}.p8"
    printf '%s' "$APPLE_CONNECT_KEY_BASE64" | base64 -D > "$auth_key"
    python3 scripts/ios-export-options.py upload "$scratch/upload.plist" --internal
    xcodebuild -exportArchive -archivePath "$PWD/target/ios-release/EliseWait.xcarchive" \
      -exportOptionsPlist "$scratch/upload.plist" -exportPath "$scratch/upload" \
      -allowProvisioningUpdates -authenticationKeyPath "$auth_key" \
      -authenticationKeyID "$APPLE_CONNECT_KEY_ID" -authenticationKeyIssuerID "$APPLE_CONNECT_ISSUER_ID"
fi
