# Shared by the two local package commands. Upload requires an explicit flag.
source scripts/require-local-native.sh

if [[ $# -gt 0 && $1 != --submit-internal ]]; then
  ELISE_BUILD_NUMBER=$1
  shift
fi
if [[ ! ${ELISE_BUILD_NUMBER:-} =~ ^[1-9][0-9]*$ || $# -gt 1 || ($# == 1 && $1 != --submit-internal) ]]; then
  echo "usage: $0 BUILD_NUMBER [--submit-internal]" >&2
  exit 2
fi
export ELISE_BUILD_NUMBER
submit=false
if [[ $# == 1 ]]; then submit=true; fi
