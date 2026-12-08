#!/usr/bin/env bash
# يبني WorksTracker.exe (ويندوز 64 بت). يتطلب Node.js وGo.
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci
npm run build
rm -rf desktop/web && cp -r dist desktop/web
cd desktop
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -H windowsgui" -o ../WorksTracker.exe .
echo "تم: WorksTracker.exe"
