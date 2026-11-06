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
WGT="$S/wgt"
BACKUP=/opt/usr/share/marea-backups/smarters-original.tmg

if [ "$MODE" = restore ]; then
    [ -f "$STAGE" ] || { echo "NO HAY RESPALDO en $STAGE"; exit 1; }
else
    mkdir -p "$(dirname "$BACKUP")"
    [ -f "$BACKUP" ] || { cp "$APPTMG" "$BACKUP"; echo "backup creado"; }
    [ "$STAGE" != "$BACKUP" ] || { echo "NO HAY RESPALDO en $BACKUP"; exit 1; }
fi

# 1) Apagar la app ANTES de pisar el .tmg: con el widget en uso, el montaje
#    queda colgado de un inode que ya no existe, las lecturas devuelven
#    "Input/output error" y la TV vuelve al inicio. Apagarla NO refresca el
#    montaje: eso es el paso 3.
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

# 2) Instalar el paquete nuevo y escribirlo al disco.
#    El sync no es decoracion: los loops leen en modo loopback_dio (acceso
#    directo), y mientras el sistema de archivos no haya bajado los bloques a
#    disco, un montaje nuevo sigue viendo el paquete anterior.
cp "$STAGE" "$APPTMG"
chown 201:0 "$APPTMG"
chmod 644 "$APPTMG"
chsmack -a '_' "$APPTMG"
sync
echo "instalado: $(sha256sum "$APPTMG" | cut -c1-16)"

if [ "$LAUNCH" != 1 ]; then
    echo "sin lanzamiento (--no-launch)"
    exit 0
fi

# 3) Reactualizar el montaje ANTES de levantar la app.
#    El firmware monta el widget con un LOOP sobre el .tmg (/dev/loopN). Ese
#    loop guarda en su cache los bytes del paquete con el que se creo, asi que
#    escribir un .tmg nuevo en el disco NO cambia lo que se lee por el loop:
#    se sigue viendo el widget anterior aunque el archivo sea el nuevo.
#    Por eso se desmonta, se sueltan TODOS los loops del paquete, se purga la
#    cache de pagina y se monta un loop NUEVO (sin cache) sobre el archivo
#    recien escrito.
mount_widget() {
    if grep -q " $WGT " /proc/mounts; then
        umount "$WGT" 2>/dev/null || umount -l "$WGT" 2>/dev/null || true
    fi
    for D in $(/usr/sbin/losetup -a 2>/dev/null | grep -F "($APPTMG)" | cut -d: -f1); do
        /usr/sbin/losetup -d "$D" 2>/dev/null || true
    done
    sync
    echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true
    LOOP=$(/usr/sbin/losetup -f 2>/dev/null || true)
    if [ -z "$LOOP" ]; then
        echo "AVISO: no queda ningun loop libre"
        return 1
    fi
    if /usr/sbin/losetup "$LOOP" "$APPTMG" 2>/dev/null &&
       mount -t squashfs -o ro,nosuid,nodev,noexec "$LOOP" "$WGT" 2>/dev/null; then
        echo "widget montado en $LOOP"
        return 0
    fi
    echo "AVISO: no se pudo montar $WGT"
    return 1
}
mount_widget || echo "AVISO: el montaje sigue sucio; apaga y enciende la TV con el control"

# 4) Levantar y comprobar que el widget esta vivo.
app_launcher -u 5001 -s "$APPID" 2>&1
i=0
while [ "$i" -lt 6 ]; do
    i=$((i+1))
    sleep 1
    echo "t+$i vivo=$(app_launcher -S 2>/dev/null | grep -c IPTVSmarters)"
done

# 5) Comprobar DESPUES del lanzamiento, y remontar si hace falta.
#    Diez segundos despues de un deploy que dio verde, el montaje del widget
#    puede volver a ser el del firmware (loop viejo, cache ajena al archivo):
#    las lecturas devuelven "Input/output error" y la app se queda con el
#    codigo anterior sin que nada lo avise. La unica comprobacion que vale es
#    la del arbol montado, y se hace sobre lo que la app esta leyendo ya.
tree_md5() {
    ( cd "$1" 2>/dev/null && find . -type f -print 2>/dev/null | LC_ALL=C sort |
      xargs md5sum 2>/dev/null | md5sum | cut -d' ' -f1 )
}
NEWMD5=""
CHKLOOP=$(/usr/sbin/losetup -f 2>/dev/null || true)
if [ -n "$CHKLOOP" ]; then
    /usr/sbin/losetup "$CHKLOOP" "$APPTMG" 2>/dev/null || true
    mkdir -p /tmp/marea-chk
    if mount -t squashfs -o ro "$CHKLOOP" /tmp/marea-chk 2>/dev/null; then
        NEWMD5=$(tree_md5 /tmp/marea-chk)
        umount /tmp/marea-chk 2>/dev/null || true
    fi
    /usr/sbin/losetup -d "$CHKLOOP" 2>/dev/null || true
fi

MOUNTED=""
intent=0
while [ "$intent" -lt 3 ]; do
    intent=$((intent+1))
    sleep 4
    MOUNTED=$(tree_md5 "$WGT")
    if [ -n "$NEWMD5" ] && [ "$MOUNTED" = "$NEWMD5" ]; then
        break
    fi
    if [ "$intent" -lt 3 ]; then
        echo "intento $intent: el montaje no es el paquete nuevo; se remonta"
        mount_widget || true
    fi
done

MOUNTED_LOOP=$(awk -v m="$WGT" '$2==m {print $1}' /proc/mounts 2>/dev/null | head -1)
if [ -z "$NEWMD5" ]; then
    echo "AVISO: no se pudo leer el paquete instalado (sin loop libre)"
elif [ -z "$MOUNTED" ]; then
    echo "AVISO: el widget no se deja leer (Input/output error); la app esta viendo el codigo anterior"
    echo "       Apaga y enciende la TV con el control (no basta standby) y abre la app."
elif [ "$NEWMD5" = "$MOUNTED" ]; then
    echo "widget verificado: lo montado es el paquete nuevo ($NEWMD5)"
    echo "       loop en uso: ${MOUNTED_LOOP:-?}"
    echo "       index.html montado: $(md5sum "$WGT/index.html" 2>/dev/null | cut -d' ' -f1)"
else
    echo "AVISO: el montaje sigue con el paquete viejo (montado=$MOUNTED nuevo=$NEWMD5)"
    echo "       Apaga y enciende la TV con el control (no basta standby) y abre la app."
fi

# 6) Comprobacion tardia: la que vale.
#    El firmware remonta su propio loop sobre $WGT unos segundos DESPUES del
#    lanzamiento, y ese loop0 no se suelta (esta ocupado): el contenido que
#    sirve es el de su cache, o sea el paquete anterior. La verificacion del
#    paso 5 puede dar verde y, diez segundos despues, la app estar leyendo el
#    codigo viejo. Se espera y se vuelve a medir; si cambia, no hay vuelta de
#    tuerca que valga: hace falta un apagado real.
if [ -n "$NEWMD5" ] && [ "$MOUNTED" = "$NEWMD5" ]; then
    echo "se esperaran 12 s para ver si el firmware revincula su propio loop..."
    sleep 12
    LATE=$(tree_md5 "$WGT")
    if [ "$LATE" = "$NEWMD5" ]; then
        echo "OK: el widget montado sigue siendo el paquete nuevo ($LATE)"
    else
        echo "AVISO: el firmware volvio a montar el paquete viejo ($LATE)."
        echo "       La pantalla seguira mostrando la version anterior."
        echo "       Apaga la TV del todo con el control, espera 10 s y enciende;"
        echo "       al abrir la app ya carga el codigo recien instalado."
    fi
fi
