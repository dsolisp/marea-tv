#!/usr/bin/env bash
# Empaqueta el widget como squashfs (.tmg) y lo instala en el contenedor firmado
# de IPTV Smarters. Uso: tools/deploy.sh [--no-launch]
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
SDB="${SDB:-$HOME/tizen-studio/tools/sdb}"
TVHOST="${TVHOST:?define TVHOST con la IP de la TV}"
UNTIZEN="${UNTIZEN:-$HOME/Documents/GitHub/Personal/untizen}"
FW="${FW:-T-PTMCUABC-0090-2220.4}"
STAGE_NAME="marea-swap.tmg"
STAGE_DIR="/tmp/marea-stage"
LOCAL_TMG="/tmp/$STAGE_NAME"
REMOTE_STAGE="/home/owner/share/tmp/sdk_tools/untizen"

LAUNCH=1
[ "${1:-}" = "--no-launch" ] && LAUNCH=0

rm -rf "$STAGE_DIR"
mkdir -p "$STAGE_DIR"
cp -R "$REPO/css" "$REPO/js" "$REPO/player" "$REPO/services" "$REPO/views" "$STAGE_DIR/"
cp "$REPO/index.html" "$STAGE_DIR/index.html"
cp "$REPO/tools/tv/config.xml" "$STAGE_DIR/config.xml"
for icon in "$REPO/ic_launcher.png" "$REPO/tools/tv/ic_launcher.png"; do
    if [ -f "$icon" ]; then cp "$icon" "$STAGE_DIR/ic_launcher.png"; break; fi
done
[ -d "$REPO/assets" ] && cp -R "$REPO/assets" "$STAGE_DIR/"
find "$STAGE_DIR" -name '.DS_Store' -delete

mksquashfs "$STAGE_DIR" "$LOCAL_TMG" -comp gzip -noappend -no-xattrs -no-progress -b 131072 >/dev/null
echo "tmg: $(wc -c < "$LOCAL_TMG") bytes"
# El md5 del index.html montado debe coincidir con este; se baja como ancla para
# que la receta no pueda dar verde sumando hashes de lecturas rotas.
INDEX_MD5="$(md5 -q "$STAGE_DIR/index.html" 2>/dev/null || md5sum "$STAGE_DIR/index.html" | cut -d' ' -f1)"
echo "local md5: $INDEX_MD5"

"$SDB" connect "$TVHOST:26101" >/dev/null 2>&1 || true
"$SDB" -s "$TVHOST:26101" push "$LOCAL_TMG" "$REMOTE_STAGE/$STAGE_NAME" >/dev/null
echo "empujado a $REMOTE_STAGE/$STAGE_NAME"

python3 "$UNTIZEN/tools/tv.py" --host "$TVHOST" --firmware "$FW" --sdb "$SDB" \
    exec --script "$REPO/tools/tv/apply-on-tv.sh" \
    --arg "$REMOTE_STAGE/$STAGE_NAME" --arg "$LAUNCH" --arg deploy --arg "$INDEX_MD5"
