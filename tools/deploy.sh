#!/usr/bin/env bash
# Empaqueta el widget como squashfs (.tmg) y lo instala en el contenedor firmado
# de IPTV Smarters. Uso: tools/deploy.sh [--no-launch]
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
SDB="${SDB:-$HOME/tizen-studio/tools/sdb}"
TVHOST="${TVHOST:-192.168.x.x}"
UNTIZEN="${UNTIZEN:-$HOME/Documents/GitHub/Personal/untizen}"
FW="${FW:-T-PTMCUABC-0090-2220.4}"
STAGE_NAME="marea-swap.tmg"
STAGE_DIR="/tmp/marea-stage"
LOCAL_TMG="/tmp/$STAGE_NAME"
REMOTE_STAGE="/home/owner/share/tmp/sdk_tools/untizen"

APPID="rKpKZvmSog.IPTVSmartersPro"
APPTMG="/opt/usr/apps/rKpKZvmSog/res/3202009021808.tmg"
BACKUP="/opt/usr/share/marea-backups/smarters-original.tmg"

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

"$SDB" connect "$TVHOST:26101" >/dev/null 2>&1 || true
"$SDB" -s "$TVHOST:26101" push "$LOCAL_TMG" "$REMOTE_STAGE/$STAGE_NAME" >/dev/null
echo "empujado a $REMOTE_STAGE/$STAGE_NAME"

SCRIPT="$(mktemp "/tmp/marea-deploy-$$-XXXX")"
{
  echo "S=/opt/usr/apps/rKpKZvmSog/res"
  echo "mkdir -p /opt/usr/share/marea-backups"
  echo "if [ ! -f '$BACKUP' ]; then cp -f \"\$S/3202009021808.tmg\" '$BACKUP'; echo 'backup creado'; fi"
  echo "cp -f '$REMOTE_STAGE/$STAGE_NAME' '$APPTMG'"
  echo "chown 201:0 '$APPTMG'"
  echo "chmod 644 '$APPTMG'"
  echo "chsmack -a \"_\" '$APPTMG'"
  echo "echo \"instalado: \$(sha256sum '$APPTMG' | cut -c1-16)\""
  if [ "${1:-}" != "--no-launch" ]; then
    echo "app_launcher -u 5001 -k $APPID >/dev/null 2>&1"
    echo "app_launcher -u 5001 -s $APPID 2>&1"
    echo "for i in 1 2 3 4; do sleep 1; echo \"t+\$i vivo=\$(app_launcher -S 2>/dev/null | grep -c IPTVSmarters)\"; done"
  fi
  echo "exit 0"
} > "$SCRIPT"

python3 "$UNTIZEN/tools/tv.py" --host "$TVHOST" --firmware "$FW" --sdb "$SDB" \
    exec --script "$SCRIPT"
