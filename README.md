<p align="center">
  <img src="assets/icon.png" width="112" alt="Marea TV">
</p>

<h1 align="center">Marea TV</h1>

<p align="center">
  Reproductor IPTV para televisor, pensado para el mando a distancia.<br>
  Samsung Tizen y Android TV, con interfaz en español.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/versi%C3%B3n-1.2.4-informational" alt="Versión 1.2.4">
  <img src="https://img.shields.io/badge/Samsung-Tizen-1428A0?logo=samsung&logoColor=white" alt="Samsung Tizen">
  <img src="https://img.shields.io/badge/Android%20TV-Media3-3DDC84?logo=android&logoColor=white" alt="Android TV">
  <img src="https://img.shields.io/badge/JavaScript-ES5-F7DF1E?logo=javascript&logoColor=black" alt="JavaScript ES5">
  <img src="https://img.shields.io/badge/licencia-MIT-blue" alt="Licencia MIT">
</p>

> [!IMPORTANT]
> Marea TV no incluye canales ni contenido. Reproduce únicamente las emisiones
> a las que tu proveedor te da acceso. El código usa marcadores de ejemplo
> (`http://SERVER:PORT`, `USUARIO`, `CONTRASEÑA`), no servidores reales.

---

## ✨ Características

| | Función | Detalle |
| :-: | --- | --- |
| 🔐 | **Cuentas Xtream Codes** | Varias cuentas en el mismo televisor. Cambio desde **Mis listas**. |
| 📡 | **TV en vivo** | Carpetas, temas y países con conteo. Lista virtual y carril A-Z. Número de canal visible. |
| 🎬 | **Películas y series** | Catálogo indexado en el equipo. Orden A-Z, temas, países y **Seguir viendo**. |
| 🎚️ | **Filtros sin teclado** | Plataforma, calidad e idioma. Los conteos salen de lo que está en pantalla. |
| 🔎 | **Búsqueda** | Catálogo completo ordenado A-Z. El botón SEARCH abre la pantalla directamente. |
| 👁️ | **Vista previa** | OK sobre un canal lo reproduce en el panel lateral. Al moverse, el preview sigue el foco. |
| ⛶ | **Pantalla completa** | Un OK más pasa a pantalla completa sin abrir una segunda conexión. |
| ▶️ | **Reproductor** | Audio y subtítulos desde el OSD. Subtítulos de OpenSubtitles con clave gratuita. |
| ⚠️ | **Estado de canales** | `×2` si el proveedor repite el canal. `⚠` si no emite. Aviso antes de abrirlo. |
| 🔒 | **Carpeta Adultos** | PIN que se crea en el primer acceso. Sus canales no aparecen en búsqueda, favoritos ni recientes. |
| 💾 | **Copias de seguridad** | Cuentas, favoritos, historial y ajustes. La importación se valida antes de aplicarse. |
| 🎮 | **Mando completo** | Flechas, OK, Atrás, colores, teclas numéricas y teclado en pantalla. |

## 📺 Plataformas

| Plataforma | Cómo se instala | Estado |
| --- | --- | --- |
| Samsung Tizen | Widget dentro de un contenedor firmado. Ver [Samsung Tizen](#-samsung-tizen). | Soportado. Requiere Modo desarrollador |
| Android TV | APK único `tv.marea.app` con reproducción nativa Media3. | Probado en Chromecast with Google TV, Haier y JVC |
| Navegador | Servidor HTTP local. Ver [Probar en el navegador](#-probar-en-el-navegador). | Desarrollo |

La interfaz es la misma en todas las plataformas. Usa HTML5, CSS3 y JavaScript ES5,
sin frameworks ni dependencias en tiempo de ejecución.

## 🚀 Instalación

### Android TV

Requisitos: JDK 17, SDK de Android y depuración ADB activa en el televisor.

```sh
./android/gradlew -p android assembleDebug
python3 android/tools/inspect-apk.py          # copia dist/marea-tv-android.apk y muestra su SHA-256

adb connect <IP_TV>:5555
adb -s <IP_TV>:5555 install -r dist/marea-tv-android.apk
adb -s <IP_TV>:5555 shell am start -n tv.marea.app/.MainActivity
```

> [!NOTE]
> Chromecast with Google TV no abre el puerto 5555. Hay que emparejarlo desde
> **Ajustes del sistema > Android TV Enterprise > Depuración inalámbrica** y conectar
> al puerto que anuncia `_adb-tls-connect._tcp`. Ese puerto cambia en cada sesión.

Mientras no cambie la clave de firma, las actualizaciones conservan cuentas,
favoritos, historial y ajustes. Desinstalar borra todo, así que conviene hacer una
copia de seguridad antes.

### 📺 Samsung Tizen

Marea TV se instala reemplazando el recurso de un contenedor firmado existente.
Así se conserva el arranque del televisor sin firmar un paquete propio. El
despliegue necesita el repositorio `untizen` clonado junto a este.

1. Activa el **Modo desarrollador** en el televisor e indica la IP de tu equipo en
   el campo **Host PC IP**. Lee la IP con `ipconfig getifaddr en0` (macOS) o el
   equivalente de tu sistema.
2. Conecta sdb al televisor:

   ```sh
   ~/tizen-studio/tools/sdb connect <IP_TV>:26101
   ```

3. Despliega:

   ```sh
   TVHOST=<IP_TV> bash tools/deploy.sh
   ```

   El script empaqueta el widget, lo sube, respalda el recurso original la primera
   vez, reinicia la app y comprueba el archivo instalado.

> [!WARNING]
> Después de actualizar, **apaga y enciende el televisor por completo**. El modo de
> espera no basta: el firmware puede seguir sirviendo el paquete anterior.

Para devolver el contenedor a su estado original:

```sh
TVHOST=<IP_TV> bash tools/restore.sh
```

Antes de desinstalar, saca una copia de seguridad desde **Ajustes**. Reinstalar el
contenedor firmado borra los datos de la app.

### 🌐 Probar en el navegador

```sh
python3 -m http.server 8080
```

Abre `http://localhost:8080`. El navegador no tiene `webapis.avplay`, así que usa el
reproductor HTML5. La navegación y la interfaz se comportan igual.

## 🧪 Pruebas

```sh
npm --prefix tests ci
npm --prefix tests run verify       # suites ES5, sintaxis y puente Android
npm --prefix tests run coverage     # cobertura de los módulos compartidos
python3 tools/check-leftovers.py    # busca restos de texto sin traducir
python3 tools/check-copy.py         # revisa que el texto sea español
```

La geometría del Inicio se mide en Chromium a 1920×1080. Requiere Playwright:

```sh
node tests/mock-provider-server.js 8090   # en otra terminal
node tests/home-fit.js
```

El detalle de cada suite está en [tests/README.md](tests/README.md).

## 🗂️ Estructura

```
index.html          pantalla y orden de carga de los scripts
config.xml          permisos, teclado y API de Samsung
css/                tema, rejilla y componentes
js/core/            arranque, rutas, teclado, almacenamiento y red
js/ui/              listas virtuales, modales, avisos y campos
views/              una pantalla por archivo: home, live, movies, series, player…
services/           Xtream, caché, favoritos, historial, EPG, OpenSubtitles y copias
player/             AVPlay (Tizen), HTML5, MSE y reempaquetado fMP4/MKV
android/            shell de Android TV en Java con Media3 y puente ES5
docs/               notas de traspaso del puerto Android TV
tools/              despliegue, restauración y comprobaciones de texto
tests/              unit, navegación, e2e, QR, subtítulos y puente Android
```

## ⚠️ Límites conocidos

- **Almacenamiento sin cifrar.** La contraseña se guarda ofuscada (XOR y Base64)
  para que no se lea a simple vista. Las copias de seguridad exportadas incluyen las
  credenciales en texto plano.
- **PIN de Adultos local.** Es un control de acceso dentro de la app, no un cifrado.
  Quien tenga acceso al almacenamiento del dispositivo puede borrarlo. No hay
  opción para cambiarlo desde la interfaz.
- **Comprobación de señal.** Algunos paneles solo permiten consultar `/live/...` desde
  su propia página (CORS). En esos casos la marca `⚠` aparece cuando el reproductor
  falla.
- **Códecs.** Dependen del hardware. Un formato no compatible muestra el error del
  reproductor, con las opciones Reintentar y Siguiente.
- **Escalado en 4K.** Está verificado en paneles 720p y 1080p. El comportamiento en
  paneles 4K no se ha comprobado en hardware real.
- **Subtítulos.** La búsqueda necesita una clave gratuita de OpenSubtitles.
- **Guía de programas.** La llena el proveedor (`get_short_epg`). Si el proveedor no
  la envía, la app muestra «No hay información del programa».
- **Comentarios.** Parte de los comentarios del código original están en turco.
  La interfaz ya está en español.

## 📄 Licencia

Marea TV es una bifurcación de
[iptv-player-tizen](https://github.com/muratcode/iptv-player-tizen) y se distribuye
bajo la licencia MIT, igual que el original. Consulta `LICENSE` y `NOTICE`.
