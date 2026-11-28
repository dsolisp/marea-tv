#!/usr/bin/env bash
# Devuelve el contenedor firmado de IPTV Smarters a su imagen original.
# Usa el respaldo que creó tools/deploy.sh la primera vez que instaló Marea TV.
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
SDB="${SDB:-$HOME/tizen-studio/tools/sdb}"
TVHOST="${TVHOST:?define TVHOST con la IP de la TV}"
UNTIZEN="${UNTIZEN:-$HOME/Documents/GitHub/Personal/untizen}"
FW="${FW:-T-PTMCUABC-0090-2220.4}"
BACKUP="/opt/usr/share/marea-backups/smarters-original.tmg"

python3 "$UNTIZEN/tools/tv.py" --host "$TVHOST" --firmware "$FW" --sdb "$SDB" \
    exec --script "$REPO/tools/tv/apply-on-tv.sh" \
    --arg "$BACKUP" --arg 1 --arg restore
