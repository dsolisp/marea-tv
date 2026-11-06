# Marea TV

Reproductor IPTV para Samsung Tizen, hecho para usarse con un mando a distancia.
Es una bifurcación de [iptv-player-tizen](https://github.com/muratcode/iptv-player-tizen)
(MIT), adaptada a Xtream Codes y con la interfaz en español.

> **Marea TV no reparte canales ni contenido.** Solo reproduce las emisiones a las
> que tu cuenta tiene derecho. En el código no hay servidores reales: todos los
> ejemplos usan marcadores como `http://SERVER:PORT`, `USUARIO` y `CONTRASEÑA`.

## Qué trae frente al upstream

- **Solo Xtream Codes.** Se quitaron las listas M3U/M3U8 como fuente de contenido
  (el formato `.m3u8` sigue siendo un formato de emisión).
- **Interfaz en español** (es-CR), incluida la lista de idiomas de audio y
  subtítulos, que antes venía en turco.
- **Cambio de subtítulos y de pista de audio** desde el reproductor, con menú claro.
- **Listas largas sin congelaciones**: lista virtual, carga de imágenes por lotes y
  catálogo en IndexedDB.
- **Catálogo indexado en el televisor**: con una sola descarga los canales quedan
  en orden A-Z, cada carpeta muestra cuántos tiene y cambiar de carpeta no vuelve
  a la red. Como el mando no tiene números, se salta de letra con una tira A-Z y
  mantener ▲ o ▼ pasa de pantalla en las listas largas.
- **Recuperación sola**: si un canal no abre en un formato, prueba el otro
  (`.m3u8` ↔ `.ts`) y reabre el stream si el reproductor se queda colgado.
- **Canales repetidos y sin señal, marcados antes de abrirlos**: los canales que
  el proveedor manda dos veces con el mismo nombre salen con una bandera `×2` (y
  se pueden esconder), y los que no emiten se marcan con `⚠`. Al abrir un canal
  marcado sin señal la app avisa y ofrece saltar al siguiente, para no perder
  medio minuto en reconexiones de un canal muerto.
- Marca propia: nombre, icono y imagen de apertura.

## Estructura

```
index.html          pantalla y orden de carga de los scripts
config.xml          permisos, teclado y API de Samsung
css/                tema, rejilla y componentes
js/core/            arranque, rutas, teclado, almacenamiento, red
js/ui/              listas virtuales, modales, avisos, campos de texto
views/              una pantalla por archivo (home, live, movies, series, player…)
services/           Xtream, caché, favoritos, historial, EPG, OpenSubtitles, copias
player/             AVPlay (hardware), HTML5, MSE + reempaquetador fMP4/MKV
tools/              despliegue, restauración y comprobaciones de texto
tests/              unit, navegación y e2e con un servidor Xtream simulado
```

Sin framework y sin dependencias de ejecución: HTML5, CSS3 y JavaScript ES5.

## Probar en el ordenador

```
python3 -m http.server 8080
```

Abre `http://localhost:8080`. El navegador no tiene `webapis.avplay`, así que se
usa el reproductor HTML5; la interfaz y la navegación funcionan igual.

## Comprobaciones

```
node tests/unit.test.js        # lógica suelta (Xtream, subtítulos, utilidades)
node tests/nav.test.js         # mapa de foco con el mando
node tests/e2e.test.js         # arranque + pantallas contra un servidor simulado
node tests/qr.test.js          # generador de códigos QR
python3 tools/check-leftovers.py        # ¿queda turco en lo que se ve?
python3 tools/check-copy.py             # ¿queda texto que no parece español?
```

`check-leftovers.py` compara cada literal con un vocabulario turco derivado del
propio upstream (`tools/tr-words.txt`). Hace falta porque el upstream escribe su
interfaz sin tildes (`Canli TV`, `SONUCLAR`, `ETKIN`) y los diccionarios de
palabras acentuadas no lo ven. Con `--comments` también revisa los comentarios.

## Instalar en la TV

La app vive dentro del paquete firmado de IPTV Smarters (`rKpKZvmSog`): se
reemplaza su imagen `res/3202009021808.tmg` por una squashfs construida aquí.
Con eso se evita firmar y se conserva el arranque del contenedor.

1. TV encendida, **Modo desarrollador** activo y la IP de este equipo aceptada.
2. `~/tizen-studio/tools/sdb connect 192.168.x.x:26101`
   - La IP es la de la TV; `tools/deploy.sh` usa `192.168.x.x` por defecto
     (`TVHOST=... bash tools/deploy.sh` si cambia). En el Modo desarrollador de la
     TV hay que aceptar la IP de este equipo, no al revés.
   - Si sale `failed to open sync channel`: `sdb kill-server`, `sdb start-server`
     y volver a conectar. El servidor sdb local se queda viejo con facilidad.
3. `bash tools/deploy.sh`

El script empaqueta, sube, respalda el `.tmg` original en
`/opt/usr/share/marea-backups/smarters-original.tmg` (solo la primera vez),
**apaga la app**, instala, ajusta permisos SMACK y la relanza. El orden importa:
el widget queda montado como `res/wgt` sobre un dispositivo loop, y si se pisa el
`.tmg` con la app viva, la pantalla sigue leyendo un inode borrado
(`Input/output error`) y el televisor vuelve solo a Inicio.

Al final imprime los 16 primeros caracteres del SHA-256 instalado, si el proceso
sigue vivo y el `inode` del loop montado contra el del archivo instalado; si son
distintos, la TV está mostrando un build viejo.

La verificación se hace así porque `root` no puede leer dentro de `res/wgt`: el
SMACK del contenedor lo bloquea.

## Abrir la app desde Inicio

El launcher de Samsung no muestra las apps instaladas fuera de la tienda, así que
la tesela se agrega al launcher propio (repo `untizen`):

```
# 1. editar untizen/launcher/assets/apps.local.json  (Nombre, Id, Asset)
# 2. copiar el icono a untizen/launcher/assets/app-icons/marea-tv.png
python3 tools/build.py launcher && python3 tools/build.py package
python3 tools/tv.py ... push .local/package.tar.gz package.tar.gz
python3 tools/tv.py ... exec --script recipes/snapshot.sh --arg marea-tile
python3 tools/tv.py ... exec --script recipes/update-launcher.sh --arg marea-tile
```

El `Id` de la tesela es `rKpKZvmSog.IPTVSmartersPro`: la marca es Marea TV, pero
el contenedor firmado sigue siendo el de IPTV Smarters. `update-launcher.sh` deja
el build anterior en `/opt/usr/share/untizen-backups/<nombre>/update-previous`.

## Actualizar

Vuelve a ejecutar `bash tools/deploy.sh` con el código cambiado. La app se cierra
sola y vuelve a arrancar; los datos (listas, favoritos, historial) se conservan
porque viven en el almacenamiento del contenedor.

**Después de actualizar hay que apagar y encender la TV.** No es superstición: el
firmware monta el widget en `/dev/loop0` al arrancar y ese loop no se suelta desde
ningún usuario, ni con `umount`, ni con `losetup -d`: mientras la TV no se apague,
todo lo que se lea por ahí es el paquete que estaba instalado en el momento del
arranque. El despliegue mata la app, pisa el `.tmg`, hace `sync` y monta un loop
libre sobre el archivo nuevo para que el primer lanzamiento tenga chances de leer el
código nuevo, pero al **reabrir** la app el framework vuelve a su loop del
arranque y sales con el build anterior. Por eso el «no veo el layout nuevo» era
cierto aunque el despliegue imprimiera `widget verificado`.

Apaga la TV del todo (con el control, o `sync; systemctl poweroff` por sdb) y
vuelve a encenderla. No basta standby.

El despliegue termina comparando **todos los archivos** del montaje con los del
paquete instalado (hash del árbol, no solo `index.html`: hay builds que no tocan
el HTML y darían verde con la pantalla vieja). Si imprime
`AVISO: el montaje sigue con el paquete viejo`, la TV está sirviendo el build
anterior mezclado con archivos nuevos — síntoma: la app no pasa de la imagen de
apertura — y el apagado completo es la solución.

## Desinstalar

```
bash tools/restore.sh
```

Devuelve el `.tmg` original de IPTV Smarters y relanza el contenedor. Si quieres
dejar el TV limpio, borra antes los datos desde **Ajustes > Borrar todo** dentro
de Marea TV.

## Diagnosticar sin conectar el PC

**Ajustes > Errores registrados** guarda los últimos 12 errores del televisor,
con fecha y hora, y permite borrarlos con OK. Lo que no se ve aquí no se puede
reproducir: en la TV no hay consola accesible y `sdb dlog` no devuelve nada en
este firmware.

## Límites que conviene conocer

- Los comentarios del código vienen en gran parte en turco del upstream. La
  interfaz está traducida; los comentarios, no todos.
- El almacenamiento del televisor no está cifrado: la contraseña se guarda
  ofuscada (XOR + Base64) para que no se lea a simple vista, nada más.
- Al reinstalar el contenedor firmado, Tizen borra los datos de la app. Saca una
  copia desde **Ajustes** antes.
- La búsqueda de subtítulos necesita una clave gratuita de OpenSubtitles.
- La comprobación previa de señal pide el canal al panel por `/live/...`. muchos
  paneles solo permiten esa ruta desde su propia página (cabeceras CORS), así que
  en algunos no se puede comprobar antes de abrir: en ese caso la marca `⚠`
  aparece sola cuando el reproductor falla, que es la señal más fiable que hay.

## Licencia

MIT, igual que el upstream. Ver `LICENSE` y `NOTICE`.
