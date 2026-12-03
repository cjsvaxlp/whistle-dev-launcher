#!/bin/zsh
# Build the authorization helper with the same minimum OS as the app.
set -eu
set -o pipefail
desktop_dir=${0:A:h:h}
output=$1
cache=$2
export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-11.0}"
architecture=$(/usr/bin/uname -m)
/usr/bin/swiftc -Osize -target "$architecture-apple-macosx$MACOSX_DEPLOYMENT_TARGET" \
  -module-cache-path "$cache" "$desktop_dir/src/system_proxy/session.swift" -o "$output"
/usr/bin/strip -x "$output"
python3 "$desktop_dir/packaging/check-macos-target.py" --minimum "$MACOSX_DEPLOYMENT_TARGET" "$output" >&2
/usr/bin/codesign --force --sign - "$output" >&2
/usr/bin/codesign --verify --strict "$output" >&2
