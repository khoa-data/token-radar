#!/usr/bin/env sh
# Dev build: write /output to out/, retake the screenshots from it, then rebuild so the
# dossier carries the fresh screenshots. Needs Node 22.18+, Playwright and Chrome for the shots.
set -e
cd "$(dirname "$0")/.."
rm -rf out && node main.ts --input input/snapshot.json --output out >/dev/null
node "${SHOOT:-tools/shoot.mjs}" out screenshots
rm -rf out && node main.ts --input input/snapshot.json --output out
