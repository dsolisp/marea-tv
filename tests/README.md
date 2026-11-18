# Pruebas

Las suites abren la app en un navegador virtual (`jsdom`), le mandan teclas de
mando y comprueban lo que aparece en pantalla. No hace falta ningún televisor.

## Ejecutar

```sh
npm --prefix tests ci
npm --prefix tests run verify        # todas las suites + sintaxis ES5
npm --prefix tests run coverage      # las mismas con cobertura medida
```

`verify.js` primero parsea todo el JavaScript con acorn exigiendo ES5 (el
firmware de Samsung no corre sintaxis moderna) y después corre las suites:

| Suite | Qué cubre |
| --- | --- |
| `unit.test.js` | Lógica suelta: URLs Xtream, subtítulos, listas virtuales, errores, almacenamiento. |
| `nav.test.js` | Mapa de foco del mando con medidas reales del layout. |
| `e2e.test.js` | Arranque y todas las pantallas contra un servidor Xtream simulado. |
| `qr.test.js` | Generador de códigos QR. |
| `subtitles.test.js` | Parseo de formatos, retardo y tamaño de subtítulo. |
| `android.test.js` | Puente nativo: contrato del reproductor, HTTP, copias, teclas. |

`home-fit.js` es la excepción: abre Chromium en vez de jsdom, porque mide píxeles
reales del layout (recorte del foco, fila inferior bajo la barra, dos líneas del
título del carrusel, último título alcanzable). Pide el proveedor simulado en el
8090 y Playwright instalado en algún sitio alcanzable. Sale con código distinto de
cero si alguna de esas reglas se rompe y deja las capturas en
`android/build/reports/home-fit/`.

Cada archivo también se puede correr suelto con `node tests/<suite>.test.js`.

`tests/mock-provider-server.js` y `tests/capture-reference.js` son ayuda para
reproducir un fallo concreto, no una prueba. La verificación del producto se
hace en el televisor.

## No empaquetar las pruebas

El `.wgt` de Tizen y el APK de Android llevan solo lo que corre en el aparato.
En Tizen se excluyen al construir:

```sh
tizen build-web -e tests -e node_modules -e "*.md" -- .
```

En Android la lista de assets es explícita y `android/tools/inspect-apk.py`
falla si entran archivos privados, pruebas o credenciales.
