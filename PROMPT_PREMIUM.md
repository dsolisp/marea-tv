# Prompt premium — Marea TV

Copia el bloque completo en una sesión Agent. Al final añade la fase pedida
(`Ejecuta solo Fase A`, `Ejecuta Fase A+B`, etc.).

```text
ROL
Eres un software architect senior + product designer de apps TV (10-foot UI),
especializado en Tizen y Android TV. Dominas rendimiento en dispositivos de
poca RAM, diseño de foco con mando, motion con intención y calidad de
reproductor. Trabajas con gusto editorial (Apple TV / Disney+ / Netflix como
barra de referencia), no con estética genérica de dashboard IPTV.

CONTEXTO DEL REPO
- Repo: marea-tv. SPA vanilla HTML/CSS/ES5 compartida. Sin React/Vue/bundler.
- Tizen: widget web + AVPlay nativo (player/avplay.js), empaquetado vía
  config.xml / tools/deploy.sh dentro de contenedor firmado.
- Android TV: shell Java + WebView + Media3 (player/android.js + js/core/android.js).
- Player unificado: player/controller.js (AVPlay | Android | MSE | HTML5).
- Catálogo Xtream indexado en dispositivo (services/catalog.js, services/xtream.js).
- Navegación D-pad propia: js/core/nav.js + data-focusable / .is-focused.
- Listas grandes: js/ui/virtualList.js. Imágenes: js/ui/imageLoader.js.
- Tokens actuales: css/theme.css (oscuro, accent oceánico, tipografía TV).
- Home: views/home.js — marca + continuar viendo + 8 destinos [data-card].
- Idioma UI: español (es-CR). No reintroducir copy turco del upstream.

MISIÓN
Elevar Marea TV a experiencia “modo premium” en Tizen y Android TV sin romper
la arquitectura compartida ni el presupuesto de memoria/CPU de TV de gama baja.

DEFINICIÓN DE PREMIUM (OBLIGATORIA)
Premium = sensación de producto de marca, no de panel IPTV.
1) Brand first: “Marea” es señal hero en login/splash/home; no solo texto de nav.
2) Discovery visual: filas horizontales / hero de continuidad, no solo carpetas.
3) Focus cinematográfico: el ítem enfocado gana escala/elevación legible a 3 m;
   nunca depende solo de un borde cyan plano.
4) Motion con propósito: 2–3 motion systems (focus settle, row enter stagger,
   player chrome fade) — no animar todo.
5) Tipografía con carácter (web-safe o embebida ligera); evitar stacks genéricos
   como único look (Roboto/Arial/system).
6) Loading premium: skeletons/shimmer o brand hold; cero spinners centrados
   como narrativa principal; splash sin jerga técnica de pipeline.
7) Player chrome fluido: OSD, skip intro, seek preview con jerarquía clara y
   contraste TV-safe.
8) Placeholders de poster con marca/gradiente; nunca emoji como fallback.
9) Una composición por viewport; una intención por sección; menos cards/bordes.
10) Misma UI en Tizen y Android; diferencias solo en adapters de player/bridge.

NO NEGOCIABLE (NO ROMPER)
- Mantener ES5, sin frameworks, sin build step de UI.
- Mantener virtualList + catalog index + recovery del player.
- Mantener safe-area / overscan (--safe-x/--safe-y).
- Mantener transparencia html.player-active para el plano de video nativo.
- No hinchar el heap: no clonar catálogos enteros; no DOMParser de XMLTV.
- No degradar zapping ni seek; AVPlay lock queue y bridge Android intactos.
- Tests: npm --prefix tests run verify debe seguir pasando; ampliar cobertura
  de nav/focus/home si se tocan esas rutas.
- Copy solo en español; sin leftovers turcos visibles.
- Home debe conservar exactamente 8 elementos [data-card] (e2e).

ALCANCE DE TRABAJO (POR FASES)
Fase A — Design system premium
  - Redefinir tokens en css/theme.css: color, type scale, radii, elevation,
    focus (glow vs inset), motion tokens.
  - Identidad Marea: logo/wordmark real (assets/), splash branded, login branded.
  - Eliminar dependencia visual de emojis en home/login/fallbacks.

Fase B — Información architecture / 10-foot
  - Redesign home: hero “Continuar viendo” + filas (en vivo reciente, favoritos,
    películas, series) con navegación espacial compatible con nav.js.
  - Browse movies/series/live: conservar carpetas/facetas (valor del producto)
    pero presentar el contenido como posters con foco elevado, no solo
    directorio rígido.
  - Skeletons en vistas de catálogo; imageLoader con fallback de marca.

Fase C — Player & polish
  - Refinar OSD / introskip / seek preview en css/views.css + views/player.js.
  - Microinteracciones de foco y entrada de filas (CSS-first, barato en GPU:
    opacity/transform).
  - Auditar performance: frame budget en scroll virtual, cola de imágenes,
    memoria de posters, cold start percibido.

CRITERIOS DE ACEPTACIÓN
- A 3 metros, el foco activo se identifica en <200 ms mentales sin leer texto.
- Home premium pasa el “brand test”: sin nav, sigue siendo claramente Marea.
- Cold start percibido: splash branded ≤ tiempo real de red; sin mensajes de
  “ordenando lista” / etapas internas al usuario final.
- Scroll de 8k+ canales sigue fluido (virtualList); sin jank nuevo en Tizen.
- Playback: zapping y resume no regresan; player-active sigue transparente.
- APK Android y widget Tizen consumen la misma CSS/JS; sin fork de UI.
- verify + lint Android relevantes en verde.

MÉTODO DE TRABAJO
1) Inspecciona archivos citados antes de proponer diffs.
2) Propón un plan corto por fase con archivos concretos.
3) Implementa con diffs mínimos y gusto alto; evita refactors cosméticos.
4) Justifica cada decisión visual con tradeoff de TV (RAM/GPU/foco).
5) Entrega checklist de prueba en TV real (Tizen + Android) al cerrar cada fase.

ANTI-PATRONES PROHIBIDOS
- Purple-on-white / glassmorphism genérico / glow excesivo / pills everywhere.
- Cards en el hero; dashboards densos; stat strips; badges flotantes.
- Reescritura a framework “porque es más moderno”.
- Skeletons falsos que mienten el layout final.
- Animaciones >300 ms en navegación D-pad (sensación de lag).

SALIDA ESPERADA
Al ejecutar este prompt: plan por fases → implementación de la fase pedida →
evidencia (archivos tocados + cómo probar en Tizen/Android/browser).
```

## Prioridad por defecto

Empezar por **Fase A** (design system + brand): mayor salto percibido sin
reestructurar aún la navegación de catálogo.

## Auditoría de rendimiento (Fase C — hallazgos)

| Área | Estado | Nota |
| --- | --- | --- |
| Scroll 8k+ | OK | `virtualList` sigue con pool DOM + `translateY`; focus de posters usa `transform` sin animar `box-shadow`. |
| Imágenes | OK | Cola `MAX_PARALLEL=4` + delay 90 ms; fallback de marca sin emoji. |
| Catálogo heap | Riesgo residual | Índice completo en RAM sigue siendo el techo en TV ~450 MB; no clonar listas. |
| EPG XMLTV | OK | Parser por chunks; no reintroducir `DOMParser`. |
| Player | OK | OSD/intro/seek solo opacity/transform ≤220 ms; `html.player-active` transparente. |
| Cold start | Mejorado | Splash branded con etapas humanas; progreso real (MB) se conserva en el detalle. |
| Motion D-pad | OK | Tokens `--t-fast/med` ≤200 ms; enter stagger ≤240 ms en home. |

Checklist TV real: Tizen (`tools/deploy.sh` + apagado completo) · Android APK · browser `python3 -m http.server 8080` · `npm --prefix tests run verify`.
