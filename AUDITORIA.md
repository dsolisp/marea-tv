# Auditoría Marea TV — mapa y hallazgos

Fecha: 2025-11-25 · Alcance: Tizen + Android (SPA compartida) · build **v1.2.3**

## Mapa de la app

```
Boot (js/app.js + splash)
  ├─ sin cuenta → login
  └─ con cuenta → Content.init → Catalog.build → home
Home → live | movies | series | search | favorites | recent | settings
Live → catálogo (temas / países / carpetas) → preview lateral → player full
Movies/Series → posters → detalle/player
Player → AVPlay (Tizen) | Media3 (Android) | MSE/HTML5 fallback
```

| Capa | Rol |
| --- | --- |
| `views/*` | Pantallas ES5, DOM manual |
| `js/core/*` | Router, nav D-pad, storage, bridge Android |
| `services/*` | Xtream, catálogo, health, EPG, historial |
| `player/*` | Controller + engines nativos |
| `android/` | WebView + Media3 shell |
| `config.xml` + `tools/deploy.sh` | Empaque Tizen |

## Problemas de usuario (confirmados)

1. **Sin preview** — OK abría player full y perdía la grilla. *(arreglado: preview en panel)*
2. **Carpetas mal agrupadas** — `Premier League` no entraba en Deportes (diccionario incompleto). *(arreglado)*
3. **Canales que se pegan** — sin timeout de apertura en vivo + demasiados reintentos + zap ignoraba `sin`. *(arreglado)*

## Bugs / olores (prioridad)

| Sev | Hallazgo | Estado |
| --- | --- | --- |
| Alta | Preview inexistente; OK → full player | Corregido |
| Alta | `FAM_WORDS.deportes` incompleto (Premier/League/…) | Corregido |
| Alta | Live sin watchdog de apertura → cuelgue infinito | Corregido |
| Alta | Zap no salta canales `sin` | Corregido |
| Media | Reintentos excesivos en vivo tras alt-formato | Corregido |
| Media | Default UI en temas (cuesta encontrar carpetas reales) | Corregido → carpetas |
| Media | `checkTimer` no se limpia en unmount live | Corregido |
| Media | Modal detrás de `Field.isEditing` en teclado | Corregido |
| Media | Etiqueta turca `S01B02` en episodios | Corregido → `T01E02` |
| Baja | `tizen_web_project.yaml` desactualizado vs deploy.sh | Documentado |
| Baja | Race `Catalog.build(force)` puede anular `building` | Mitigado (gen) |

## Cómo verificar en TV

1. Splash muestra `v1.2.3`
2. TV en vivo abre en **Carpetas del proveedor**
3. Carpeta tipo Premier League sigue junta; en temas cae en Deportes
4. OK en canal = preview en panel derecho; segundo OK o “Pantalla completa” = full
5. Canal muerto: aviso → saltar / probar; zap no se queda en muertos conocidos
6. Canal colgado: corta ~15 s y marca sin señal
