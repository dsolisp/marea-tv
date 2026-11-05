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
- **Recuperación sola**: si un canal no abre en un formato, prueba el otro
  (`.m3u8` ↔ `.ts`) y reabre el stream si el reproductor se queda colgado.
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
   - Si sale `failed to open sync channel`: `sdb kill-server`, `sdb start-server`
     y volver a conectar. El servidor sdb local se queda viejo con facilidad.
3. `bash tools/deploy.sh`

El script empaqueta, sube, respalda el `.tmg` original en
`/opt/usr/share/marea-backups/smarters-original.tmg` (solo la primera vez),
instala, ajusta permisos SMACK y lanza la app. Al final imprime los 16 primeros
caracteres del SHA-256 instalado y si el proceso sigue vivo en los primeros
cuatro segundos.

Para saber qué build tienes puesto, compara ese hash con el de un despliegue.

## Actualizar

Vuelve a ejecutar `bash tools/deploy.sh` con el código cambiado. La app se cierra
sola y vuelve a arrancar; los datos (listas, favoritos, historial) se conservan
porque viven en el almacenamiento del contenedor.

## Desinstalar

```
bash tools/restore.sh
```

Devuelve el `.tmg` original de IPTV Smarters y relanza el contenedor. Si quieres
dejar el TV limpio, borra antes los datos desde **Ajustes > Borrar todo** dentro
de Marea TV.

## Límites que conviene conocer

- Los comentarios del código vienen en gran parte en turco del upstream. La
  interfaz está traducida; los comentarios, no todos.
- El almacenamiento del televisor no está cifrado: la contraseña se guarda
  ofuscada (XOR + Base64) para que no se lea a simple vista, nada más.
- Al reinstalar el contenedor firmado, Tizen borra los datos de la app. Saca una
  copia desde **Ajustes** antes.
- La búsqueda de subtítulos necesita una clave gratuita de OpenSubtitles.

## Licencia

MIT, igual que el upstream. Ver `LICENSE` y `NOTICE`.
