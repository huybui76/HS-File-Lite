#!/bin/bash
set -eu
cd "$(dirname "$0")"
clang -O2 -fobjc-arc -Wno-deprecated-declarations -mmacosx-version-min=13.0 -framework IOKit -framework MediaToolbox -framework QuartzCore -framework Cocoa -framework AVFoundation -framework CoreImage -framework CoreAudio -framework Metal -framework CoreMedia -framework AudioToolbox -framework CoreVideo -framework ScreenCaptureKit player.m -o "$1"
