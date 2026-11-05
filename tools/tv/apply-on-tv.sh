#!/bin/sh
# Se ejecuta como root dentro de la TV. args: <tmg> <lanzar:1|0> <modo:deploy|restore>
# deploy: pisa el widget del contenedor firmado de IPTV Smarters con Marea TV.
# restore: vuelve a la imagen original respaldada, sin tocar el respaldo.
set -e

STAGE="$1"
LAUNCH="${2:-1}"
MODE="${3:-deploy}"

APPID="rKpKZvmSog.IPTVSmartersPro"
S=/opt/usr/apps/rKpKZvmSog/res
APPTMG="$S/3202009021808.tmg"
BACKUP=/opt/usr/share/marea-backups/smarters-original.tmg

if [ "$MODE" = restore ]; then
    [ -f "$STAGE" ] || { echo "NO HAY RESPALDO en $STAGE"; exit 1; }
else
    mkdir -p "$(dirname "$BACKUP")"
    [ -f "$BACKUP" ] || { cp "$APPTMG" "$BACKUP"; echo "backup creado"; }
    [ "$STAGE" != "$BACKUP" ] || { echo "NO HAY RESPALDO en $BACKUP"; exit 1; }
fi

# 1) Apagar la app ANTES de pisar el .tmg. El squashfs queda montado en el inode
#    viejo; si se reemplaza el archivo con la app viva, el widget en pantalla lee
#    de un dispositivo loop roto ("Input/output error") y la TV vuelve al inicio.
app_launcher -u 5001 -k "$APPID" >/dev/null 2>&1 || true
i=0
LEFT=""
while [ "$i" -lt 5 ]; do
    i=$((i+1))
    LEFT=$(ps -eo pid,cmd | grep IPTVSmartersPro | grep -v grep | awk '{print $1}' || true)
    [ -z "$LEFT" ] && break
    sleep 1
done
if [ -n "$LEFT" ]; then
    echo "app_launcher -k no bastó; kill -9 $LEFT"
    kill -9 $LEFT 2>/dev/null || true
    sleep 2
fi

# 2) Instalar el paquete nuevo.
cp "$STAGE" "$APPTMG"
chown 201:0 "$APPTMG"
chmod 644 "$APPTMG"
chsmack -a '_' "$APPTMG"
echo "instalado: $(sha256sum "$APPTMG" | cut -c1-16)"

if [ "$LAUNCH" != 1 ]; then
    echo "sin lanzamiento (--no-launch)"
    exit 0
fi

# 3) Levantar y comprobar que el widget montado es el nuestro.
app_launcher -u 5001 -s "$APPID" 2>&1
i=0
while [ "$i" -lt 6 ]; do
    i=$((i+1))
    sleep 1
    echo "t+$i vivo=$(app_launcher -S 2>/dev/null | grep -c IPTVSmarters)"
done
# root no puede leer dentro de res/wgt (smack): lo verificable es que el loop
# montado apunte al .tmg que acabamos de instalar, no a un inode viejo.
BT=""
for L in /sys/block/loop*; do
    F=$(cat "$L/loop/backing_file" 2>/dev/null)
    case "$F" in "$APPTMG") BT="$F"; break;; esac
done
if [ -n "$BT" ]; then
    echo "widget montado: inode=$(stat -c %i "$BT") instalado=$(stat -c %i "$APPTMG")"
else
    echo "AVISO: ningun loop apunta al widget; la app no esta usando el paquete nuevo"
fi
