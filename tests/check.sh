#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
node tests/run.cjs
node tests/live.cjs
node tests/library.cjs
export HS_FIXTURES="$(mktemp -d)"
export HS_TEST="$HS_FIXTURES/sample.mp4"
trap 'rm -rf "$HS_FIXTURES"' EXIT
ffmpeg -loglevel error -f lavfi -i testsrc2=s=320x180:d=1 -f lavfi -i sine=d=1 -c:v libx264 -c:a aac "$HS_TEST"
ffmpeg -loglevel error -i "$HS_TEST" -vn -c:a pcm_s16le "$HS_FIXTURES/sound.wav"
ffmpeg -loglevel error -f lavfi -i 'color=red@0.5:s=322x182:d=1,format=rgba' -frames:v 1 "$HS_FIXTURES/a.png"
ffmpeg -loglevel error -loop 1 -i "$HS_FIXTURES/a.png" -t 1 -c:v prores_ks -profile:v 4 -pix_fmt yuva444p10le "$HS_FIXTURES/a.mov"
ffmpeg -loglevel error -i "$HS_TEST" -vf fps=10 "$HS_FIXTURES/a.gif"
ffmpeg -loglevel error -i "$HS_TEST" -frames:v 1 "$HS_FIXTURES/photo.jpg"
ffmpeg -loglevel error -i "$HS_TEST" -an -c:v libvpx-vp9 -deadline realtime "$HS_FIXTURES/movie.webm"
ffmpeg -loglevel error -i "$HS_TEST" -an -c:v libx265 -x265-params pools=1:log-level=error "$HS_FIXTURES/movie.mp4"
ffmpeg -loglevel error -i "$HS_TEST" -an -c:v mpeg4 "$HS_FIXTURES/movie.avi"
ffmpeg -loglevel error -i "$HS_TEST" -an -vf setfield=tff -flags +ilme+ildct -c:v mpeg2video "$HS_FIXTURES/fields.mpg"
cd src-tauri
cargo test --release --locked -- --nocapture --test-threads=1
