#!/bin/sh
# Erzeugt alle App-Icons aus design/icon.svg (transparent). Benötigt: rsvg-convert (brew install librsvg), iconutil (macOS).
set -eu
cd "$(dirname "$0")"
OUT=../src-tauri/icons
rm -rf Snapr.iconset && mkdir Snapr.iconset
for s in 16 32 128 256 512; do
  rsvg-convert -w "$s" -h "$s" icon.svg -o "Snapr.iconset/icon_${s}x${s}.png"
  rsvg-convert -w $((s * 2)) -h $((s * 2)) icon.svg -o "Snapr.iconset/icon_${s}x${s}@2x.png"
done
iconutil -c icns Snapr.iconset -o "$OUT/icon.icns"
rsvg-convert -w 512 -h 512 icon.svg -o "$OUT/icon.png"
rsvg-convert -w 1024 -h 1024 icon.svg -o icon-1024.png
rsvg-convert -w 256 -h 256 icon.svg -o icon-256.png   # für die README
cp Snapr.iconset/icon_32x32.png "$OUT/32x32.png"
cp Snapr.iconset/icon_128x128.png "$OUT/128x128.png"
cp Snapr.iconset/icon_128x128@2x.png "$OUT/128x128@2x.png"
rm -rf Snapr.iconset
echo "Icons erzeugt in $OUT"
