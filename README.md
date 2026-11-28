# Marea TV

Reproductor IPTV para televisor con mando a distancia. Es una bifurcación de
[iptv-player-tizen](https://github.com/muratcode/iptv-player-tizen) (MIT),
adaptada a Xtream Codes y con la interfaz en español.

> **Marea TV no reparte canales ni contenido.** Solo reproduce las emisiones a
> las que tu cuenta tiene derecho. En el código no hay servidores reales: todos
> los ejemplos usan marcadores como `http://SERVER:PORT`, `USUARIO` y `CONTRASEÑA`.

## Qué hace

- **Una cuenta, Xtream Codes.** Servidor, usuario y contraseña guardados en el
  propio televisor. Varias cuentas conviven y se cambian desde **Mis listas**.
- **TV en vivo** ordenada por carpetas, temas y países. Cada grupo dice cuántos
  canales tiene, la lista es virtual (no congela) y se salta de letra con una
  tira A-Z porque el mando no tiene números.
- **Películas y series** con el catálogo indexado en el equipo: conteos, A-Z,
  temas y países, «Seguir viendo» y continuidad donde quedaste.
- **Filtros de verdad, sin teclado**: en vivo, películas, series y en los
  resultados de búsqueda se puede estrechar por plataforma, calidad e idioma.
  Se abre con **⚙ Filtrar** en la barra de acciones, se recorre con ◀ ▶ y OK
  aplica al instante. Cada opción dice cuántos elementos deja, los conteos salen
  de lo que se tiene delante (no del catálogo entero) y una elección que no
  existe en la carpeta que acabas de abrir se quita sola. Buscar deja de ser el
  único camino: escribir en el mando es lo último que uno quiere. La barra de
  acciones se repinta sola cuando cambia la lista, así que **⚙ Filtrar** se ve
  encendido en cuanto hay de donde elegir y atenuado donde no lo hay, sin
  prometer un botón muerto ni esperar a que el usuario entre en la barra. Y si
  pulsa OK sobre el atenuado, la pantalla explica el por qué: «Aquí no hay de
  donde filtrar: entra en un tema, en un país o en Todas».
- **⚙ Filtrar también vive arriba**: la barra de acciones está al pie de la
  lista, y en el catálogo completo ese pie queda a cien mil pulsaciones de ▼.
  El último chip de la fila de alcances hace lo mismo, se alcanza con ▶ desde
  cualquier fila y se atenúa junto con el botón de la barra. En Buscar, con la
  lista de 8 050 series puesta: ▶ ▶ ▶ ▶ ▶ y OK abre Plataforma (Netflix 1 150,
  Prime Video 516, Disney+ 240, Apple TV+ 201, HBO 143, Paramount 107, Hulu 76,
  Vix 62, Peacock 49, Crunchyroll 8, Telemundo 4, Starz 2).
- **Los conteos de las facetas salen de lo que se está viendo**: una sección
  sin elementos en la lista pedía su índice entero y el chip sumaba películas y
  canales que no estaban delante (en «Series» llegaba a decir Inglés 11 285
  sobre 8 050 títulos). Ahora una sección vacía no aporta ni un conteo, y el
  número del chip es la cantidad que de verdad deja el filtro. Lo mismo con una
  carpeta vacía: `facets([])` ya no hereda los conteos del índice entero, así
  que «Filtrar» se ve atenuado y el aviso «Aún no hay nada en la lista que
  filtrar» por fin puede aparecer.
- **Buscar ya no es un cuadro de texto**: al entrar muestra el catálogo completo
  del alcance elegido, ordenado A-Z, y se recorre con el carril de letras a la
  derecha (▶ desde la lista, ▲ ▼ para elegir letra, OK para saltar). Con
  la cuenta real son 102 657 títulos. El botón **SEARCH** del mando abre esa
  pantalla desde el Inicio, y volver a pulsarlo pasa al teclado si uno quiere
  escribir. La última búsqueda que dio resultados queda guardada y vuelve con
  **↺**, sin teclear nada. La lista se pinta por secciones: los canales aparecen
  y se pueden recorrer en un par de segundos mientras películas y series siguen
  llegando, en vez de veinte segundos de reloj de arena. El orden final es el
  mismo, porque las partes se combinan con un merge y no con un concatenado.
- **Reproductor**: audio y subtítulos se cambian desde el OSD, los subtítulos
  externos conservan retardo y tamaño, y la búsqueda usa una clave gratuita de
  OpenSubtitles.
- **Canales marcados antes de abrirlos**: `×2` si el proveedor lo manda
  repetido, `⚠` si no emite. Al abrir uno marcado sin señal la app avisa y
  ofrece saltar al siguiente.
- **Arranque que dice por dónde va**: la imagen de apertura lleva el porcentaje
  real de descarga y orden, no una cuenta atrás a ciegas.
- **Copias de seguridad** de cuentas, favoritos, historial y ajustes, con
  importación validada antes de aplicar.
- **Mando completo**: foco por flechas, OK, Atrás, colores, mantener para
  acelerar (un toque = una fila), y teclado en pantalla para editar texto.

## Dónde corre

| Plataforma | Cómo |
| --- | --- |
| Samsung Tizen | Widget servido dentro del contenedor firmado de IPTV Smarters (`rKpKZvmSog`). |
| Android TV | APK único `tv.marea.app` con reproducción nativa Media3: Haier, JVC, Sankey/Whale OS y Chromecast with Google TV. |
| Navegador | Misma interfaz con el reproductor HTML5, para desarrollar. |

La interfaz es la misma en todos los sitios: HTML5, CSS3 y JavaScript ES5, sin
framework y sin dependencias de ejecución. No hay bifurcación de UI para Android.

## Estructura

```
index.html          pantalla y orden de carga de los scripts
config.xml          permisos, teclado y API de Samsung
css/                tema, rejilla y componentes
js/core/            arranque, rutas, teclado, almacenamiento, red
js/ui/              listas virtuales, modales, avisos, campos, barra de arranque
views/              una pantalla por archivo (home, live, movies, series, player…)
services/           Xtream, caché, favoritos, historial, EPG, OpenSubtitles, copias
player/             AVPlay (hardware), HTML5, MSE + reempaquetador fMP4/MKV
android/            shell Android TV (Java, Media3, puente ES5)
docs/               traspaso del puerto Android TV
tools/              despliegue, restauración y comprobaciones de texto
tests/              unit, navegación, e2e, QR, subtítulos, geometría y puente Android
```

## Comprobaciones

```
npm --prefix tests ci
npm --prefix tests run verify        # suites ES5 + sintaxis + puente Android
npm --prefix tests run coverage      # cobertura medida de lo compartido
python3 tools/check-leftovers.py     # ¿queda turco en lo que se ve?
python3 tools/check-copy.py          # ¿queda texto que no parece español?
```

La geometría del Inicio se mide aparte, en Chromium y a 1920x1080:

```
node tests/mock-provider-server.js 8090    # en otra terminal
node tests/home-fit.js
```

Revisa que el halo del foco no se recorte en los bordes, que la última fila quede
por encima de la barra de acciones y que el carrusel se recorra hasta el último
título. Necesita Playwright, que no entra en `tests/package.json` porque las suites
ES5 corren con jsdom.

`check-leftovers.py` compara cada literal con un vocabulario turco derivado del
propio upstream (`tools/tr-words.txt`). Hace falta porque el upstream escribe su
interfaz sin tildes (`Canli TV`, `SONUCLAR`, `ETKIN`) y los diccionarios de
palabras acentuadas no lo ven. Con `--comments` también revisa los comentarios.

Los detalles de cada suite están en [tests/README.md](tests/README.md).

## Probar en el ordenador

```
python3 -m http.server 8080
```

Abre `http://localhost:8080`. El navegador no tiene `webapis.avplay`, así que se
usa el reproductor HTML5; la interfaz y la navegación funcionan igual.

## Samsung Tizen

### Instalar o actualizar

La app vive dentro del paquete firmado de IPTV Smarters: se reemplaza su imagen
`res/3202009021808.tmg` por una squashfs construida aquí. Con eso se evita
firmar y se conserva el arranque del contenedor.

1. TV encendida y **Modo desarrollador** activo, con la IP de este equipo aceptada
   en la TV (no al revés). En esta unidad el registry no tiene paquete de Developer
   Mode, así que no aparece en Apps: el panel se abre desde el shell de Samsung,
   enfocando **App Settings** en la tira de Apps y tecleando el PIN de Modo desarrollador (`<PIN_TV>`) con los números
   del mando. Como el HOME propio es el launcher de `untizen`, primero hay que pasar
   por la tesela **Samsung home** al final de «Your Apps», que es la única puerta al
   shell donde vive ese panel. Después: toggle ON, Host PC IP con la IP de este equipo
   (léala con `ipconfig getifaddr en0` en este equipo, no la suponga), y reiniciar
   la TV. Si la TV se apagó y encendió, el toggle vuelve a OFF.
2. `~/tizen-studio/tools/sdb connect <IP_TV>:26101`
   - `<IP_TV>` es la IP fija de la TV en tu red (reserva en el router). Abre el puerto
     cuando el Modo desarrollador está encendido. `tools/deploy.sh` y `tools/restore.sh`
     exigen `TVHOST`: `TVHOST=<IP_TV> bash tools/deploy.sh`.
   - Si el TCP entra pero responde `failed to connect to …:26101`, la TV está
     rechazando el origen: el campo Host PC IP dice otra máquina, o la que tenía
     este equipo antes de que el DHCP lo moviera. Se arregla en el panel del
     paso 1, no con `sdb kill-server`.
   - Si sale `failed to open sync channel`: `sdb kill-server`, `sdb start-server`
     y reconectar. El servidor sdb local se queda viejo con facilidad.
3. `bash tools/deploy.sh`

El script empaqueta, sube, respalda el `.tmg` original la primera vez, apaga la
app, instala, ajusta permisos SMACK y la relanza. Instalar escribe un archivo
aparte y lo renombra encima. Pisar el `.tmg` en su sitio, con un loop del
firmware todavía agarrado a ese inode, mezcla páginas cacheadas del paquete
viejo con bloques nuevos, y eso da un árbol con el conteo de archivos anterior y
la mayoría de lecturas en `Input/output error`. El orden también importa: con la
app viva el widget sigue leyendo un inode borrado y el televisor vuelve solo a
Inicio.

Al terminar la receta imprime el hash instalado, si el proceso sigue vivo y dos
ternas `archivos errores-de-lectura md5-del-index.html`. La primera sale del
`.tmg` montado en un loop limpio, que es la referencia del archivo en disco. La
segunda sale del montaje que está usando la app. Cuenta verde solo si coinciden
las dos, con cero errores de lectura y el `index.html` que se calculó en el
equipo local, que `tools/deploy.sh` baja como cuarto argumento. Antes se
comparaban hashes agregados del árbol entero y eso dio verde sobre montajes
podridos, porque una suma de lecturas rotas coincide consigo misma.

**Después de actualizar hay que apagar y encender la TV del todo**, no standby.
El firmware monta el widget en un loop propio y ese loop no se suelta desde
ningún usuario. Puede seguir sirviendo el paquete anterior, o una mezcla con
`Input/output error`, varios minutos después de un despliegue que dio verde. El
cotejo de la receta prueba el archivo instalado. Lo que ve la pantalla queda
garantizado solo después del arranque, cuando el loop del firmware se crea sobre
el archivo actual. Soltar ese loop no funciona: con la app apagada y el punto de
montaje libre, `fuser` no muestra dueños y `losetup -d` no devuelve error, pero
el loop sigue agarrado. Por eso la receta imprime la instrucción de apagado
también cuando el cotejo da verde. Síntoma clásico: la app no pasa de la imagen
de apertura.

### Desinstalar

```
bash tools/restore.sh
```

Devuelve el `.tmg` original de IPTV Smarters y relanza el contenedor. Para dejar
el TV limpio, borra antes los datos desde **Ajustes > Borrar todo** dentro de
Marea TV, y saca una copia antes: al reinstalar el contenedor firmado Tizen
borra los datos de la app.

### Tesela en el launcher

El launcher de Samsung no muestra las apps instaladas fuera de la tienda, así
que la tesela se agrega al launcher propio (repo `untizen`):

```
# 1. editar untizen/launcher/assets/apps.local.json  (Nombre, Id, Asset)
# 2. copiar el icono a untizen/launcher/assets/app-icons/marea-tv.png
python3 tools/build.py launcher && python3 tools/build.py package
python3 tools/tv.py ... push .local/package.tar.gz package.tar.gz
python3 tools/tv.py ... exec --script recipes/snapshot.sh --arg marea-tile
python3 tools/tv.py ... exec --script recipes/update-launcher.sh --arg marea-tile
```

El `Id` de la tesela es `rKpKZvmSog.IPTVSmartersPro`: la marca es Marea TV, pero
el contenedor firmado sigue siendo el de IPTV Smarters.

### Diagnosticar sin conectar el PC

**Ajustes > Errores registrados** guarda los últimos 12 errores del televisor
con fecha y hora, y permite borrarlos con OK. En la TV no hay consola accesible
y `sdb dlog` no devuelve nada en este firmware, así que lo que no aparece ahí es
difícil de reproducir.

## Android TV

El puerto es un shell Java con Media3 que mete la misma interfaz ES5 en un WebView.
[docs/android-tv-handoff.md](docs/android-tv-handoff.md) explica cómo se construye,
cómo se comprueba en un televisor de verdad y qué queda suelto; es el punto de
partida para retomar el puerto sin contexto.

### Compilar

Con JDK 17 y el SDK de Android instalados, desde este repo:

```sh
./android/gradlew -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest
python3 android/tools/inspect-apk.py
```

El inspector revisa la lista de assets empaquetados, que los bytes coincidan con
el fuente compartido, que no se cuelen archivos privados, el manifiesto y la
firma. Copia `dist/marea-tv-android.apk` e imprime su SHA-256.

### Instalar o actualizar

```sh
adb connect TV_IP:5555
adb -s TV_IP:5555 install -r dist/marea-tv-android.apk
adb -s TV_IP:5555 shell am start -n tv.marea.app/.MainActivity
```

La Chromecast con Google TV no trae puerto 5555 abierto: se empareja desde
**Ajustes del sistema > Android TV Enterprise > Depuración inalámbrica** y luego
`adb connect` al puerto que anuncia el servicio `_adb-tls-connect._tcp`. El
puerto de emparejamiento y el de conexión son distintos, y el de conexión cambia
en cada sesión.

Mientras el paquete y la clave de firma no cambien, la actualización conserva
cuentas, favoritos, historial y ajustes. Desinstalar sí borra todo: saca una
copia desde **Ajustes** antes.

### Salvapantallas

Android TV arranca su salvapantallas por tiempo sin teclas, no por falta de
imagen. Si ninguna ventana sujeta la pantalla, el ambient tapa un canal en vivo
a los pocos minutos aunque el audio siga sonando. La capa de video sujeta la
pantalla mientras el reproductor quiere emitir (ver `holdScreen` en
`NativePlayback`). Al pausar, al terminar el contenido o cuando la emisión se
cae, la bandera se quita y el salvapantallas del sistema vuelve a mandar. La
cubre `AndroidPortTest#playingVideoHoldsTheScreenAndIdleGivesItBack`, que mide el
`View` de video y la bandera real de la ventana.

Los dos lados se midieron en la Chromecast con la cuenta del dueño, sobre el APK
`20d264a8…90432e`. Con un canal en vivo abierto a las 21:32 y muestreando
`dumpsys window displays` cada 30 s, `mHoldScreenWindow` siguió puesto en
`Window{… tv.marea.app/tv.marea.app.MainActivity}` cuando se cumplió el
`screen_off_timeout` de diez minutos, y cinco minutos más tarde todavía: a las 21:45
seguía `mShowingDream=false`, `mWakefulness=Awake` y el reproductor en `PLAYING`
con la posición avanzando, sin haber tocado el mando. La captura entera está en
`.local/shots/112-canal-13min-sin-teclas.png`. Como control, con la app en primer
plano y nada sonando la bandera se suelta (`mHoldScreenWindow=null`) y el ambient
del sistema aparece a su hora, que es lo que debe pasar.

### Geometría del Inicio

El foco de una tarjeta crece por `scale` y su halo llega a unos 29 px por fuera del
cajón. La caja de recorte del Inicio (`css/views.css`) paraba justo en el margen
seguro, así que en las columnas extremas el anillo se cortaba contra el borde de la
pantalla. Se saca la caja con margen negativo y el mismo relleno: el contenido sigue
alineado en 56 px y el halo tiene dónde respirar. Lo mismo con la última fila, que
quedaba a medio tapar por la barra de acciones porque el Inicio medía 874 px sobre
una caja de 792 px.

`Nav.ensureVisible` (`js/core/nav.js`) solo movía el eje Y, y la tira del carrusel
era `overflow: hidden`: los títulos 9 a 12 de «Continuar viendo» no se podían
alcanzar nunca. Ahora la tira desliza en X y el último título se alcanza.

Las cuatro reglas las mide `tests/home-fit.js` y son las mismas que consume el widget
de Tizen, porque el CSS es compartido. Al cambiar algo de aquí hay que volver a mirar
la Samsung antes de dar el arreglo por cerrado.

### Artefacto

`dist/marea-tv-android.apk`, paquete `tv.marea.app`, versión 1.1.2 (código 4),
mínimo Android 7 / API 24, APK único sin cortes por ABI, firmado con la clave de
depuración local. Esa misma clave se usa para las actualizaciones. La firma de
una versión pública es trabajo aparte.

El splash pinta `v<versión> · <código> · <plataforma>` con los valores que
Gradle estampó al empaquetar. `inspect-apk.py` lee la versión del badging y la
contrasta con `android/app/build.gradle`, ya no con un valor fijo: un literal
ahí fue lo que permitió publicar un APK de la 1.0.0 (código 1) anunciándose como
el nuevo, y un TV actualizado desde `dist` mostraba la versión vieja. El build
vigente sale con SHA-256 `20d264a8…90432e`, 7 139 636 bytes y 71 assets.

### Compatibilidad

| Equipo | Estado |
| --- | --- |
| Chromecast with Google TV 4K, Android 14 | Verificado con cuenta real: arranque, login, vivo, VOD, subtítulos, marcas, salto de intro y paso al siguiente episodio al terminar. Con `945c014f…462810`: el botón SEARCH del mando abre el catálogo (`EXPLORAR (16822)` a los 5 s, canales y series ya recorribles), una película MKV arrancó en el punto guardado (2:14), el adelanto la dejó en 3:27 con imagen real en la captura (el reproductor ya no sale negro) y, tras cerrar la app de golpe y volver en frío, el historial decía 3:58 / 1:47:42. Con `fa9481e7…e44a0de`: arranque en frío, botón SEARCH del mando → `EXPLORAR (16822)` recorrible a los 10 s con `⚙ Filtrar` visible al final de la fila de alcances. Con `20d264a8…90432e` (1.1.2, código 4): el anillo de foco sale completo en las columnas extremas del Inicio (`112-foco-izq-chromecast.png`, `112-foco-der-chromecast.png`), la fila de abajo se ve entera por encima de la barra (`112-reposo-chromecast.png`) y el carrusel llega hasta el último título con el anillo sin cortar. |
| Haier 4K Android TV, Android 11 | Verificado con cuenta real: arranque, login, vivo, películas y series. |
| JVC 4K ISDB, Android 14 | Verificado con cuenta real: arranque, login, teclado, vivo con marcas `×2`/`⚠`, video a pantalla completa, menú de audio y subtítulos, zapping, persistencia tras actualizar y los filtros por facetas: 2 481 series «Por plataforma» estrechadas a 1 139 de Netflix, y 900 resultados de una búsqueda estrechados a 72. Tras actualizar el APK la elección sigue puesta (1 141 de 2 483 en «Por plataforma») y la barra enciende «Filtrar» en cuanto llegan los datos, sin mover el foco. Con `945c014f…462810`: el botón SEARCH del mando abre Buscar desde el Inicio y a los 2,5 s ya se recorrían 8 772 canales (`EXPLORAR (8772)`); al terminar de llegar todo, `EXPLORAR (102657)` con el mismo orden. La tira A-Z lee `# A B C … Z` corrido (antes salía `S I # A B C F H J…`) y saltar a «L» cae en `Kærlighed for voksne` → `L` → `L Storm`. Con `45a1c494…93d18e`, además, `⚙ Filtrar` está al final de la fila de alcances: ▶ ▶ ▶ ▶ ▶ y OK abre el panel de filtros. Con `6845fea4…eb41e` ese panel cuenta de verdad lo que se está viendo: sobre 8 050 series, Plataforma dice Netflix 1 150, Prime Video 516, Disney+ 240, Apple TV+ 201, HBO 143, Paramount 107, Hulu 76, Vix 62, Peacock 49, Crunchyroll 8, Telemundo 4, Starz 2 (antes sumaba películas y canales y llegaba a decir «Inglés 11 285» sobre 8 050 series). |
| Sankey / Whale OS, Android 13 | Sin verificar. Fuera de la ronda por decisión del dueño; el APK es único y no tiene código específico de este modelo. |
| Samsung QN85C Tizen | Referencia de diseño para las capturas lado a lado. Hace falta **Modo desarrollador** activo y la IP de este equipo aceptada en la TV: con la TV apagada y encendida el puerto `26101` deja de escuchar y `sdb connect` falla aunque el equipo responda ping. |

El panel de filtros se verificó en pantalla en el JVC con la cuenta del dueño,
incluido el aviso que da el botón de filtrar cuando la carpeta no tiene de
donde elegir.
El mismo APK queda instalado en la Chromecast, que corre la idéntica interfaz
ES5 compartida. Las capturas del reproductor se repitieron con `945c014f…`:
`/tmp/filtri/99-seek.jpg` (la película MKV en 3:27, con OSD y botones de
color) y `/tmp/filtri/103-resume-modal.jpg` (el historial tras el reinicio en
frío, con el punto guardado). Antes salían con la pantalla negra. En ese mismo
equipo se probaron las teclas de números del mando: teclear `5648` pinta el
cartel con el número y salta al canal de esa sintonía
(`/tmp/filtri/110-numpad.jpg`), y la columna izquierda recorre temas y países
con sus conteos (`CATEGORÍAS — PAÍSES`, Alemania 188, Canadá 269).

La reproducción de video usa `TextureView` y la página baja su propio fondo
mientras suena algo: la capa de video se dibuja **detrás** del documento, así
que cualquier fondo opaco (incluido el del elemento `<html>`) tapa la imagen.
Si se vuelve a `SurfaceView`, en estos firmwares el video se va a un plano de
hardware por debajo de la ventana y no se ve con el WebView encima.

## Límites que conviene conocer

- Los comentarios del código vienen en gran parte en turco del upstream. La
  interfaz está traducida; los comentarios, no todos.
- El almacenamiento del televisor no está cifrado: la contraseña se guarda
  ofuscada (XOR + Base64) para que no se lea a simple vista, nada más. Las
  copias de seguridad exportadas llevan credenciales en texto plano.
- La comprobación previa de señal pide el canal al panel por `/live/...`. Muchos
  paneles solo permiten esa ruta desde su propia página (cabeceras CORS), así
  que en algunos no se puede comprobar antes de abrir: en ese caso la marca `⚠`
  aparece sola cuando el reproductor falla, que es la señal más fiable.
- El soporte de códecs depende del hardware. Un formato no soportado usa el
  flujo de error del reproductor, con Reintentar y Siguiente.
- En Android el escalado se ajusta a 720p y 1080p verificados en pantalla; en
  paneles 4K el mismo factor (`panelWidth/1920`) no se ha comprobado aún en un
  panel real.
- La búsqueda de subtítulos necesita una clave gratuita de OpenSubtitles.
- La guía es el panel «AHORA / DESPUÉS» del en vivo y del reproductor: lo llena
  el proveedor (`get_short_epg`). En la cuenta del dueño, los canales muestreados
  en el Chromecast (Cultura HD, Discovery SCI, NBA Boston Celtics) no traen
  programa, y la pantalla lo dice en vez de inventarlo: «No hay información del
  programa». Sin un proveedor que mande la guía, no hay forma de verificarla.

## Licencia

MIT, igual que el upstream. Ver `LICENSE` y `NOTICE`.
