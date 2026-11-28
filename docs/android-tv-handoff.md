# Android TV: traspaso

Documento para quien continúe el puerto de Android TV sin contexto previo. El README
explica el producto, este archivo explica cómo se opera el puerto: qué está hecho,
cómo se construye, cómo se comprueba en un televisor de verdad y qué queda suelto.

Última actualización: 2026-11-17, con la versión 1.1.2 (código 4) instalada.

## Estado del artefacto

| Campo | Valor |
| --- | --- |
| Archivo | `dist/marea-tv-android.apk` |
| Paquete | `tv.marea.app` |
| Versión | 1.1.2, código 4 |
| SHA-256 | `20d264a8a28b4808d45acb36984dec8cafebe3afa37e9bd3f7d387d79290432e` |
| Tamaño | 7 139 636 bytes, 71 assets |
| Mínimo | Android 7 / API 24, APK único sin cortes por ABI |
| Firma | Clave de depuración local, la misma para actualizar |
| Instalado | Chromecast with Google TV (Android 14) y Haier 4K (Android 11) |
| Git | Nada comitado en esta ronda. `android/` y `dist/` siguen sin seguimiento |

El splash pinta `v<versión> · <código>` con los valores que Gradle estampó, así que
ese texto es la prueba de instalación: si el televisor muestra otra cosa, el APK que
correría no es el de `dist/`.

## Cómo se construye

```sh
./android/gradlew -p android testDebugUnitTest lintDebug assembleDebug assembleDebugAndroidTest
python3 android/tools/inspect-apk.py
```

`inspect-apk.py` es el publicador, no un revisor pasivo. Verifica la lista de assets,
que cada byte empaquetado coincida con el fuente compartido, que no se cuelen
pruebas ni credenciales, el manifiesto, la firma y el badging. La versión esperada la
lee de `android/app/build.gradle` y falla si el APK dice otra cosa. Fue un literal
fijo lo que permitió publicar un APK viejo anunciándose como el nuevo, así que no
vuelva a hardcodearse ahí.

### Subir de versión

Cuatro archivos, y hay que moverlos juntos:

1. `android/app/build.gradle` → `versionCode` / `versionName` (la fuente de verdad)
2. `js/core/version.js` → `App.VERSION` / `App.BUILD`
3. `index.html` → `#splash-ver`
4. `config.xml` → `widget @version` (lo lee Tizen)

El empaquetado reestampa 2 y 3 dentro del APK desde Gradle, e `inspect-apk.py`
compara bytes contra el fuente compartido. Si Gradle sube y el fuente compartido se
queda, el inspector falla. Es incómodo a propósito.

## Cómo se verifica en el televisor

Con `adb` por wifi. La Chromecast no trae el 5555 abierto: se empareja desde
Ajustes del sistema > Android TV Enterprise > Depuración inalámbrica, y el puerto de
conexión cambia en cada sesión.

```sh
adb connect <IP_CHROMECAST>:<PUERTO>      # Chromecast, el puerto es de esta sesión
adb -s <serial> shell am start -n tv.marea.app/.MainActivity
adb -s <serial> shell input keyevent <código>
adb -s <serial> exec-out screencap -p > .local/shots/prueba.png
adb -s <serial> shell dumpsys window displays | grep -m2 "mHoldScreenWindow\|mShowingDream"
```

Teclas útiles: 19 arriba, 20 abajo, 21 izquierda, 22 derecha, 23 OK, 4 volver,
88 despertar, 26 power. El foco de la app no sigue al DOM: `App.Nav.bind(el, onEnter)`
escucha OK de mando, por eso un `.click()` de Playwright no entra nada. En el navegador
se enfoca y se activa con `App.Nav.focus(el); App.Nav.activate()`.

Regla de oro: **si la captura sale toda negra y las teclas no responden, el televisor
está dormido, no roto.** Compruébalo antes de sospechar de la app:

```sh
adb -s <serial> shell dumpsys power | grep -m1 mWakefulness
```

Con `Asleep`, `input keyevent` se tira y `screencap` devuelve negro. `keyevent 88`
a veces no despierta, `keyevent 26` sí.

## Las dos correcciones de esta ronda

### Foco recortado en los bordes y última fila tapada

Síntoma: al enfocar «TV en vivo», «Vistos hace poco», «Favoritos» o «Ajustes» el anillo
celeste se cortaba en el borde exterior de la pantalla, y en reposo la fila de abajo
quedaba a medio tapar por la barra de acciones.

Causa: `.body--home` era la caja de recorte y paraba justo en el margen seguro (56 px).
El foco escala 1.05 (≈11 px por lado en una tarjeta de 437 px) y el halo llega a ≈29 px,
así que el anillo se salía del recorte. Sumado, el contenido medía 874 px sobre una caja
de 792 px.

Arreglo en `css/views.css`: la caja de recorte sale del margen seguro con margen negativo
y el mismo relleno, el contenido sigue alineado en 56 px y el anillo tiene dónde respirar.
El Inicio se compacta para entrar entero sin deslizar. La tira del carrusel pasó de
`overflow: hidden` a `overflow-x: auto`, y `Nav.ensureVisible` en `js/core/nav.js` ahora
mueve también el eje X, no solo el Y.

Medido a 1920x1080, con historial:

```
scrollH=792 clientH=792
fila=872 barra=957
holgura izq/arriba/der/abajo=29/372/29/39
12 títulos, caja=53px para 48px
borde derecho=1873
```

Antes de tocar nada era `scrollH=874` sobre `clientH=792`, la fila inferior bajaba hasta
982 con la barra en 957, y el foco crecía 11 px por fuera del recorte.

Efecto extra: los títulos 9 a 12 del carrusel «Continuar viendo» eran inalcanzables
porque el recorte horizontal no se movía. Ahora se recorre hasta el último.

Guarda esto `tests/home-fit.js`, con capturas en `android/build/reports/home-fit/`.

La comparación visual está en dos archivos generados con ffmpeg, izquierda antes y
derecha después, ambos sobre el mismo recorte de 1920x1080:

- `.local/shots/112-comparativa-fila-inferior.png` (fila tapada vs fila completa)
- `.local/shots/112-comparativa-foco-zoom.png` (anillo pegado al borde vs anillo con holgura)

Se rehacen así, con la captura que se quiera comparar en el segundo argumento:

```sh
cd .local/shots
ffmpeg -y -i home-antes-01.png -i 112-reposo-chromecast.png \
  -filter_complex "[0:v]scale=1280:720[a];[1:v]scale=1280:720[b];[a][b]hstack=inputs=2" \
  comparativa.png
```

### Salvapantallas encima de un canal en vivo

Android TV lanza el salvapantallas por tiempo sin teclas, no por falta de imagen. Un
canal en vivo sin teclas se tapaba con el ambient a los pocos minutos aunque siguiera
sonando.

Arreglo en `NativePlayback.holdScreen()` (`android/app/src/main/java/tv/marea/app/`): la
bandera la pone el `View` de video con `setKeepScreenOn`, no la `Activity`, así que
desaparece con la capa de video. Se sujeta solo cuando hay intención de emitir:
`getPlayWhenReady`, estado distinto de `STATE_IDLE` y sin supresión de audio. Al pausar,
al terminar el contenido o cuando la emisión se cae, la bandera se quita y manda el
sistema otra vez.

Cubre la lógica `AndroidPortTest#playingVideoHoldsTheScreenAndIdleGivesItBack`, que mide
el `View` y la bandera real de la ventana.

Medido en la Chromecast con la cuenta del dueño. Canal en vivo abierto a las 21:32,
muestreo de `dumpsys window displays` cada 30 s. A las 21:42 se cumplía el
`screen_off_timeout` de diez minutos sin una sola tecla, y la muestra dice
`mHoldScreenWindow=Window{… tv.marea.app/tv.marea.app.MainActivity}` con
`mShowingDream=false`. Cinco minutos más tarde seguía igual, con el reproductor en
`PLAYING` y la posición avanzando. Captura: `.local/shots/112-canal-13min-sin-teclas.png`.
El lado contrario también se vio: app en primer plano y nada sonando, bandera suelta
(`mHoldScreenWindow=null`) y ambient del sistema a su hora.

## Comprobaciones

| Comando | Qué prueba |
| --- | --- |
| `node tests/verify.js` | Sintaxis ES5 de todo el fuente + suites: unit, nav, e2e, QR, subtítulos y puente Android. |
| `node tests/home-fit.js` | Geometría del Inicio: recorte del foco, fila inferior, dos líneas del título, carrusel alcanzable. |
| `./android/gradlew -p android testDebugUnitTest lintDebug` | Unitarios JVM del shell y lint. |
| `python3 android/tools/inspect-apk.py` | Que el APK de `dist/` sea lo que dice ser. |
| `./android/gradlew -p android assembleDebug` | Empaquetar. |

`tests/home-fit.js` necesita el servidor simulado
(`node tests/mock-provider-server.js 8090`, en otra terminal) y Playwright. No es
dependencia de `tests/package.json`, porque las suites ES5 corren con jsdom y un
navegador completo pesa demasiado ahí. El script busca Playwright primero en `tests/`
y luego en el workspace de al lado; si no lo encuentra, sale con código 2 y lo dice.
Instalarlo con `npm --prefix tests i playwright` deja la comprobación autónoma.

## Trampas conocidas

- **Dormido.** Captura negra y teclas mudas es el televisor dormido. Revisa `mWakefulness`.
- **Foco de mando.** `App.Nav.bind` escucha OK de mando. Un click de prueba no activa nada.
- **`box-sizing: border-box` es global** (`css/reset.css`). Todo `height` incluye el
  relleno. `.rail__name` quedó en 3.3rem porque 2 líneas de `clamp-2` piden 48 px de caja
  y el padding entra ahí. Bajar esa altura corta la segunda línea sin puntos suspensivos.
- **La unidad es `vw/120`.** `css/theme.css` fija 1 rem = 16 px a 1920 de ancho. Un cambio
  de px a 1080p no escala igual en un panel 4K.
- **Versiones literales.** Ni `inspect-apk.py` ni ningún check deben llevar la versión
  escrita a mano. Se lee de Gradle.
- **El splash no se oculta solo.** `App.hideSplash` existe en `js/app.js` pero nadie la
  llama. El cartel «CASi LISTO» se quita cuando el flujo de catálogo llama
  `App.Splash.done()`. Con sesión restaurada y catálogo sin cargar, el splash se queda
  encima del Inicio. Es un defecto real, sin abrir, y `tests/home-fit.js` lo quita a mano
  para poder medir.
- **`connectedDebugAndroidTest` borra la cuenta.** El `@Before` del test de instrumento
  limpia los datos de la app. En un televisor con la cuenta del dueño en uso, no se corre.
- **CSS compartido.** `css/views.css` también lo consume el widget Tizen. Lo que se arregla
  aquí hay que volver a mirarlo en la Samsung antes de dar el cambio por cerrado.

## Pendiente

1. **Revisión visual en el Haier 4K.** La ronda de capturas del arreglo geométrico se hizo
   en la Chromecast. Queda el mismo par de fotos en el panel 4K para descartar recortes por
   escalado distinto. Ojo: el Haier responde en `<IP_HAIER>:5555` y el puerto de la
   Chromecast cambia en cada sesión.
2. **Reempaquetar el widget Tizen** con los cambios de `css/views.css` y `js/core/nav.js`,
   y verificar el Inicio en la Samsung. El CSS es compartido, así que el arreglo llega al
   widget sin avisar.
3. **Defecto del splash.** Nadie llama a `App.hideSplash`. Decidir si se arregla o se deja.
4. **Commit.** Nada de esta ronda está comitado. `android/` sigue sin seguimiento y hay que
   decidir si entra al repo o se queda como herramienta local.
5. **Firma de release.** Hoy manda la clave de depuración. Publicar una versión fuera de
   prueba es trabajo aparte.

Cerrado en esta ronda, para que nadie lo vuelva a medir: el salvapantallas sobre canal en
vivo quedó comprobado en la Chromecast con 13 minutos sin teclas.

## Reglas del proyecto

- No se comita ni se empuja sin que el dueño lo pida.
- No se corre instrumentación en un televisor con cuenta real.
- No se edita el archivo de plan aprobado.
- La verificación de producto es en televisor. Un navegador verde no cierra un bug.
