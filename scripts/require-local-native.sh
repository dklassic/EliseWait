# Sourced before mobile builds, device tests or access to signing credentials.
if [[ ${GITHUB_ACTIONS:-} == true || (${CI:-} != "" && $CI != false && $CI != 0) ]]; then
  echo "EliseWait app builds and releases run locally only. See docs/native-release.md." >&2
  exit 2
fi
