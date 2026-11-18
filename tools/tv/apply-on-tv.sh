#!/bin/sh
# Se ejecuta como root dentro de la TV.
# args: <tmg> <lanzar:1|0> <modo:deploy|restore> [md5-del-index.html-esperado]
# deploy: pisa el widget del contenedor firmado de IPTV Smarters con Marea TV.
# restore: vuelve a la imagen original respaldada, sin tocar el respaldo.
set -e

STAGE="$1"
LAUNCH="${2:-1}"
MODE="${3:-deploy}"
# El md5 que el equipo local calculo para el index.html del paquete. Sin esta
# ancla, la unica forma de comprobar el montaje es sumar hashes, y una suma de
# lecturas rotas puede coincidir consigo misma y dar verde mentira.
EXPECT_INDEX="${4:-}"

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
#    Se escribe en un archivo aparte y se renombra encima. Pisar el .tmg en su
#    sitio, con un loop del firmware todavia agarrado a ese mismo inode, mezcla
#    paginas cacheadas del paquete viejo con bloques del nuevo: el listado muestra
#    el arbol anterior y casi todas las lecturas devuelven "Input/output error".
#    Con rename el inode cambia de una vez; el loop viejo sigue viendo el paquete
#    anterior entero y coherente, y el montaje nuevo se hace sobre el archivo ya
#    completo.
#    El sync tampoco es decoracion: los loops leen en modo loopback_dio (acceso
#    directo), y mientras el sistema de archivos no haya bajado los bloques a
#    disco, un montaje nuevo sigue viendo el paquete anterior.
cp "$STAGE" "$APPTMG.new"
chown 201:0 "$APPTMG.new"
chmod 644 "$APPTMG.new"
chsmack -a '_' "$APPTMG.new"
mv -f "$APPTMG.new" "$APPTMG"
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

# 5) Comprobar el arbol montado, y remontar si hace falta.
#    La unica comprobacion que vale es leer entero lo que la app esta leyendo ya.
#    Antes se comparaba un hash agregado del arbol contra el agregado del paquete,
#    y eso dio verde dos veces sobre un montaje podrido: cuando casi todos los
#    archivos fallan, la suma de lo unico legible coincide entre las dos medidas,
#    porque ambas se tomaron mal. Ahora se exige cero lecturas rotas y que el
#    conteo y el index.html del montaje coincidan con el archivo instalado, leido
#    en un loop limpio.
read_tree() {
    D="$1"
    F=$(find "$D" -type f 2>/dev/null | wc -l | tr -d ' ')
    E=$(find "$D" -type f -print 2>/dev/null | xargs md5sum 2>&1 | grep -c 'I/O error\|Input/output' || true)
    I=$(md5sum "$D/index.html" 2>/dev/null | cut -d' ' -f1)
    echo "${F:-0} ${E:-0} ${I:-ninguno}"
}
healthy() {
    set -- $1
    FILES="$1"; ERR="$2"; IDX="$3"
    [ "${FILES:-0}" -gt 0 ] || return 1
    [ "$ERR" = 0 ] || return 1
    if [ -n "$EXPECT_INDEX" ] && [ "$IDX" != "$EXPECT_INDEX" ]; then return 1; fi
    if [ -n "$REF" ]; then
        set -- $REF
        [ "$1" = "$FILES" ] || return 1
        [ "$3" = "$IDX" ] || return 1
    fi
    return 0
}

# Referencia: el .tmg instalado montado en un loop recien creado. Da el conteo y
# el index reales, y demuestra que el archivo en disco esta entero.
REF=""
REFLOOP=$(/usr/sbin/losetup -f 2>/dev/null || true)
if [ -n "$REFLOOP" ]; then
    /usr/sbin/losetup "$REFLOOP" "$APPTMG" 2>/dev/null || true
    mkdir -p /tmp/marea-chk
    if mount -t squashfs -o ro "$REFLOOP" /tmp/marea-chk 2>/dev/null; then
        REF=$(read_tree /tmp/marea-chk)
        umount /tmp/marea-chk 2>/dev/null || true
    fi
    /usr/sbin/losetup -d "$REFLOOP" 2>/dev/null || true
fi

echo "referencia del archivo instalado: ${REF:-no se pudo montar (sin loop libre)}"
LIVE=""
intent=0
while [ "$intent" -lt 3 ]; do
    intent=$((intent+1))
    sleep 4
    LIVE=$(read_tree "$WGT")
    if healthy "$LIVE"; then
        break
    fi
    if [ "$intent" -lt 3 ]; then
        echo "intento $intent: el montaje ($LIVE) no es el paquete nuevo; se remonta"
        mount_widget || true
    fi
done

MOUNTED_LOOP=$(awk -v m="$WGT" '$2==m {print $1}' /proc/mounts 2>/dev/null | head -1)
if ! healthy "$LIVE"; then
    echo "AVISO: el widget montado no es el paquete nuevo (montado=$LIVE)"
    echo "       La app esta leyendo el codigo anterior o un arbol con errores de lectura."
    echo "       Apaga la TV del todo con el control, espera 10 s y enciende;"
    echo "       al abrir la app ya carga el codigo recien instalado."
    exit 0
fi
echo "widget verificado: montaje $MOUNTED_LOOP con $LIVE"

# 6) Comprobacion tardia: la que vale.
#    El firmware remonta su propio loop sobre $WGT unos segundos DESPUES del
#    lanzamiento, y ese loop no se suelta (esta ocupado): el contenido que sirve
#    es el de su cache, o sea el paquete anterior, o una mezcla con lecturas
#    rotas. La verificacion del paso 5 puede dar verde y, quince segundos
#    despues, la app estar leyendo el codigo viejo. Se espera y se vuelve a
#    medir; si cambia, no hay vuelta de tuerca que valga: hace falta un apagado
#    real, porque el loop del firmware solo se suelta al arrancar.
if healthy "$LIVE"; then
    echo "se esperaran 15 s para ver si el firmware revincula su propio loop..."
    sleep 15
    LATE=$(read_tree "$WGT")
    LATE_LOOP=$(awk -v m="$WGT" '$2==m {print $1}' /proc/mounts 2>/dev/null | head -1)
    if healthy "$LATE"; then
        echo "OK a 15 s: el montaje sigue siendo el paquete nuevo ($LATE via ${LATE_LOOP:-?})"
        echo "     Techo medido en esta TV: el firmware revincula su propio loop minutos"
        echo "     despues y ese loop no se afloja ni con la app apagada y el punto"
        echo "     de montaje libre (fuser no muestra duuenos y losetup -d no falla,"
        echo "     pero el loop sigue agarrado). Un despliegue verde no promete pantalla"
        echo "     nueva. Apaga la TV del todo con el control, espera 10 s y enciende: al"
        echo "     arrancar, el loop del firmware se crea sobre el archivo actual."
    else
        echo "AVISO: el firmware volvio a montar otra cosa ($LATE via ${LATE_LOOP:-?})."
        echo "       La pantalla seguira mostrando la version anterior."
        echo "       Apaga la TV del todo con el control, espera 10 s y enciende;"
        echo "       al abrir la app ya carga el codigo recien instalado."
    fi
fi
