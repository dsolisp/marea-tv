#!/usr/bin/env bash
# Devuelve el contenedor firmado de IPTV Smarters a su imagen original.
# Usa el respaldo que creó tools/deploy.sh la primera vez que instaló Marea TV.
set -euo pipefail

SDB="${SDB:-$HOME/tizen-studio/tools/sdb}"
TVHOST="${TVHOST:-192.168.x.x}"
UNTIZEN="${UNTIZEN:-$HOME/Documents/GitHub/Personal/untizen}"
FW="${FW:-T-PTMCUABC-0090-2220.4}"
APPID="rKpKZvmSog.IPTVSmartersPro"
APPTMG="/opt/usr/apps/rKpKZvmSog/res/3202009021808.tmg"
BACKUP="/opt/usr/share/marea-backups/smarters-original.tmg"

SCRIPT="$(mktemp "/tmp/marea-restore-$$-XXXX")"
{
  echo "if [ ! -f '$BACKUP' ]; then echo 'NO HAY RESPALDO en $BACKUP; la app nunca se reemplazó desde este equipo'; exit 1; fi"
  echo "cp -f '$BACKUP' '$APPTMG'"
  echo "chown 201:0 '$APPTMG'"
  echo "chmod 644 '$APPTMG'"
  echo "chsmack -a '_' '$APPTMG'"
  echo "echo \"restaurado: \$(sha256sum '$APPTMG' | cut -c1-16)\""
  echo "app_launcher -u 5001 -k $APPID >/dev/null 2>&1"
  echo "app_launcher -u 5001 -s $APPID 2>&1"
  echo "exit 0"
} > "$SCRIPT"

python3 "$UNTIZEN/tools/tv.py" --host "$TVHOST" --firmware "$FW" --sdb "$SDB" \
    exec --script "$SCRIPT"
