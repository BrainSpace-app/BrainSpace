#!/bin/sh
# Builds the speech recognition helper into build/speech/ (macOS only; needs the Xcode command line tools).
# The Info.plist is built into the binary, so macOS can ask for the microphone and speech permissions.
set -e
[ "$(uname)" = Darwin ] || { echo "speech helper: macOS only, skipped"; exit 0; }
command -v swiftc >/dev/null || { echo "speech helper: swiftc not found (xcode-select --install), skipped"; exit 0; }
cd "$(dirname "$0")/../.."
mkdir -p build/speech
out=build/speech/brainspace-speech
# only when the source changed
if [ -f "$out" ] && [ "$out" -nt native/speech/main.swift ] && [ "$out" -nt native/speech/Info.plist ]; then exit 0; fi
swiftc -O native/speech/main.swift -o "$out" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker native/speech/Info.plist
codesign --force --sign - --identifier com.brainspace.speech "$out"
echo "speech helper: built $out"
