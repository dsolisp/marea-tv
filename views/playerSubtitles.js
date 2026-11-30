/* ============================================================
   views/playerSubtitles.js
   FLUJO DE SUBTITULOS EXTERNOS (OpenSubtitles + retardo)
   Extraido de views/player.js (SOLID) para mantener el
   reproductor enfocado en reproduccion, OSD y navegacion.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;

    App.Views = App.Views || {};

    var OFFSETS = [-3000, -2000, -1500, -1000, -500, 0, 500, 1000, 1500, 2000, 3000];

    /**
     * Crea los manejadores de OpenSubtitles y retardo para una instancia de player.
     * @param {Object} hooks
     *   - batch: { running: boolean, cancel: boolean }
     *   - isDestroyed: function () -> boolean
     *   - hideSubtitle: function ()
     *   - renderExternalSubtitle: function (posMs)
     *   - autoLoadCachedSubtitle: function (item)
     */
    App.Views.PlayerSubtitles = {
        create: function (hooks) {
            var batch = hooks.batch;

            function seriesTitleFromContext() {
                var ctx = App.Player.getContext();
                for (var i = 0; i < ctx.items.length; i++) {
                    if (ctx.items[i] && ctx.items[i].seriesName) { return ctx.items[i].seriesName; }
                }
                return '';
            }

            function loadFromCache(item, rec) {
                try {
                    var n = App.Subtitles.load(rec.text, { name: rec.name, language: rec.language });
                    App.Player.setSubtitleHidden(true);
                    hooks.hideSubtitle();
                    hooks.renderExternalSubtitle(App.Player.getPosition());
                    App.UI.Toast.success('Subtítulo guardado cargado (' + n + ' líneas)');
                } catch (e) {
                    App.SubtitleCache.remove(item);
                    App.UI.Toast.error('El subtítulo guardado estaba dañado y se borró. Descárgalo otra vez.');
                }
            }

            function applyDownloaded(fileId, list) {
                App.UI.Loading.show('Descargando subtítulo...', { delay: 0 });

                App.OpenSubtitles.download(fileId).then(function (res) {
                    App.UI.Loading.hide(true);

                    var picked = null;
                    for (var i = 0; i < list.length; i++) {
                        if (list[i].fileId === fileId) { picked = list[i]; }
                    }

                    var n = App.Subtitles.load(res.text, {
                        name: (picked && picked.release) || res.fileName,
                        language: picked && picked.language
                    });

                    /* Guardar en caché local para no gastar cuota al reabrir el episodio */
                    App.SubtitleCache.put(App.Player.getItem(), picked && picked.language, {
                        text: res.text,
                        name: (picked && picked.release) || res.fileName,
                        language: picked && picked.language
                    });

                    /* Ocultar subtítulo embebido; el render pasa al motor externo */
                    App.Player.setSubtitleHidden(true);
                    hooks.hideSubtitle();

                    var extra = (res.remaining !== null && res.remaining !== undefined)
                        ? ('  •  descargas que quedan hoy: ' + res.remaining) : '';
                    App.UI.Toast.success('Subtítulo cargado (' + n + ' líneas)' + extra, 6000);

                    if (App.Player.getState() === App.Player.STATE.PLAYING) {
                        hooks.renderExternalSubtitle(App.Player.getPosition());
                    }
                }, function (err) {
                    App.UI.Loading.hide(true);
                    var e = App.AppError.wrap(err);
                    App.UI.Modal.alert('No se pudo descargar el subtítulo',
                        e.message + (e.detail ? '\n\n(' + e.detail + ')' : ''));
                });
            }

            function runSearch(q, label) {
                App.UI.Loading.show('Buscando subtítulos:  ' + label, { delay: 0 });

                App.OpenSubtitles.search(q).then(function (list) {
                    App.UI.Loading.hide(true);

                    if (!list.length) {
                        App.UI.Modal.alert('No se encontraron subtítulos',
                            '"' + label + '" no tiene resultados.\n\n' +
                            'El nombre del contenido en la fuente puede no servir para buscar\n' +
                            'y el idioma se elige en Ajustes > Servicio de subtítulos.');
                        return;
                    }

                    var opts = [];
                    for (var i = 0; i < list.length; i++) {
                        var r = list[i];
                        var tags = [];
                        if (r.fromTrusted) { tags.push('confiable'); }
                        if (r.aiTranslated || r.machineTranslated) { tags.push('traducción automática'); }
                        if (r.hearingImpaired) { tags.push('para sordos'); }
                        opts.push({
                            icon: r.fromTrusted ? '⭐' : '💬',
                            label: U.truncate(r.release || r.fileName, 58) +
                                   (tags.length ? ('   [' + tags.join(', ') + ']') : ''),
                            hint: r.downloads ? (r.downloads + '↓') : '',
                            value: r.fileId
                        });
                    }

                    App.UI.Modal.choose('Elegir subtítulo  (' + list.length + ' resultados)', opts, {
                        message: label + '  •  idioma:  ' +
                                 (App.Settings.get('subtitleSearchLang') || 'es').toUpperCase()
                    }).then(function (fileId) {
                        if (fileId === undefined) { return; }
                        applyDownloaded(fileId, list);
                    });
                }, function (err) {
                    App.UI.Loading.hide(true);
                    var e = App.AppError.wrap(err);
                    App.UI.Modal.alert('No se pudo buscar subtítulos',
                        e.message + (e.detail ? '\n\n(' + e.detail + ')' : ''));
                });
            }

            function downloadSubtitleFlow() {
                var item = App.Player.getItem();

                if (!App.OpenSubtitles.isConfigured()) {
                    App.UI.Modal.alert('El servicio de subtítulos no está configurado',
                        'Esta función es gratis. Solo hace falta una clave de API, UNA SOLA VEZ.\n\n' +
                        'El servicio (OpenSubtitles) pide que cada app use su propia clave\n' +
                        'y la cuota queda a nombre de quien la creó. Por eso la clave\n' +
                        'no viene incluida en la app.\n\n' +
                        'Cómo obtenerla (~3 minutos):\n\n' +
                        '1. Crea una cuenta gratis en opensubtitles.com\n' +
                        '2. Mi cuenta > API Consumers > New Consumer\n' +
                        '3. Pega la API Key en Ajustes > Servicio de subtítulos\n\n' +
                        'Usuario y contraseña son OPCIONALES (si los pones, sube la cuota).');
                    return;
                }

                var q = App.OpenSubtitles.queryFor(item, seriesTitleFromContext());

                if (!q) {
                    App.UI.Toast.warn('No se puede buscar para este contenido');
                    return;
                }
                if (!q.query) {
                    App.UI.Modal.alert('No se encontró el nombre de la serie',
                        'En este registro solo hay la etiqueta del episodio ' +
                        '("' + U.truncate(item.name, 40) + '"), sin nombre de serie.\n\n' +
                        'Si abres el episodio desde Series, también se guarda el nombre de la serie y\n' +
                        'la búsqueda de subtítulos funciona.');
                    return;
                }

                var label = q.query + (q.season ? ('  T' + U.pad2(q.season) + 'E' + U.pad2(q.episode)) : '');

                /* Caché local primero para no consumir cuota innecesariamente */
                App.SubtitleCache.get(item).then(function (cached) {
                    if (cached && cached.text) {
                        App.UI.Modal.choose('El subtítulo de este episodio está guardado en el televisor', [
                            { icon: '💾', label: 'Usar el subtítulo guardado',
                              hint: 'NO GASTA CUOTA', value: 'cache' },
                            { icon: '🌐', label: 'Descargar otra vez (si falla)',
                              hint: '1 descarga', value: 'fresh' }
                        ], { message: cached.name ? U.truncate(cached.name, 60) : label })
                            .then(function (c) {
                                if (c === 'cache') { loadFromCache(item, cached); }
                                else if (c === 'fresh') { runSearch(q, label); }
                            });
                        return;
                    }
                    runSearch(q, label);
                });
            }

            function seasonEpisodes() {
                var cur = App.Player.getItem();
                if (!cur || cur.type !== 'episode') { return []; }
                var ctx = App.Player.getContext();
                var out = [];
                for (var i = 0; i < ctx.items.length; i++) {
                    var it = ctx.items[i];
                    if (it && it.type === 'episode' &&
                        U.toInt(it.season, 0) === U.toInt(cur.season, 0)) {
                        out.push(it);
                    }
                }
                return out;
            }

            function runBatch(todo) {
                batch.running = true;
                batch.cancel = false;

                var ok = 0, miss = 0, i = 0;
                var stopReason = '';

                App.UI.Loading.show('Descargando subtítulos de la temporada...', { delay: 0 });

                function finish() {
                    if (!batch.running) { return; }
                    batch.running = false;
                    App.UI.Loading.hide(true);
                    if (hooks.isDestroyed()) { return; }

                    App.UI.Modal.alert('Subtítulos de la temporada',
                        (stopReason ? (stopReason + '\n\n') : '') +
                        'Descargados: ' + ok + '\n' +
                        'Sin coincidencia: ' + miss + '\n\n' +
                        'Los subtítulos guardados se cargan al abrir cada episodio.');

                    hooks.autoLoadCachedSubtitle(App.Player.getItem());
                }

                function step() {
                    if (hooks.isDestroyed()) { finish(); return; }
                    if (batch.cancel) { stopReason = 'Operación detenida.'; finish(); return; }
                    if (i >= todo.length) { finish(); return; }

                    var ep = todo[i++];
                    App.UI.Loading.setProgress(
                        i + ' / ' + todo.length + '   •   T' + U.pad2(ep.season) + 'E' + U.pad2(ep.episodeNum) +
                        '   •   encontrados: ' + ok);

                    var q = App.OpenSubtitles.queryFor(ep, seriesTitleFromContext());
                    if (!q || !q.query) { miss++; return step(); }

                    /* Un solo .catch() al final asegura capturar fallos tanto de búsqueda como de descarga */
                    App.OpenSubtitles.search(q).then(function (list) {
                        if (!list.length) { miss++; return null; }

                        return App.OpenSubtitles.download(list[0].fileId).then(function (res) {
                            return App.SubtitleCache.put(ep, list[0].language, {
                                text: res.text,
                                name: list[0].release || res.fileName,
                                language: list[0].language
                            }).then(function () {
                                ok++;
                                return res;
                            });
                        });
                    }).then(function (res) {
                        if (res && res.remaining !== null && res.remaining !== undefined &&
                            res.remaining <= 0) {
                            stopReason = 'Se acabó tu cuota diaria de descargas.';
                            finish();
                            return;
                        }
                        step();
                    })['catch'](function (err) {
                        var e = App.AppError.wrap(err);
                        if (/quota|limit|cuota/i.test(String(e.detail || '') + ' ' + String(e.message || ''))) {
                            stopReason = 'Se acabó tu cuota diaria de descargas.';
                            finish();
                            return;
                        }
                        miss++;
                        step();
                    });
                }

                step();
            }

            function downloadSeasonFlow() {
                if (!App.OpenSubtitles.isConfigured()) { downloadSubtitleFlow(); return; }

                var eps = seasonEpisodes();
                if (!eps.length) { App.UI.Toast.warn('No se encontraron episodios de la temporada'); return; }

                var lang = App.Settings.get('subtitleSearchLang') || 'es';

                var checks = [];
                for (var i = 0; i < eps.length; i++) { checks.push(App.SubtitleCache.has(eps[i], lang)); }

                Promise.all(checks).then(function (flags) {
                    var todo = [];
                    for (var j = 0; j < eps.length; j++) {
                        if (!flags[j]) { todo.push(eps[j]); }
                    }
                    var already = eps.length - todo.length;

                    if (!todo.length) {
                        App.UI.Modal.alert('Ya están descargados',
                            'Los subtítulos de los ' + eps.length + ' episodios ya están guardados en el televisor.\n' +
                            'Se cargan solos al abrir cada episodio.');
                        return;
                    }

                    App.UI.Modal.confirm('¿Descargar los subtítulos de la temporada?',
                        'Total: ' + eps.length + ' episodios' +
                        (already ? (', ' + already + ' ya estaban guardados') : '') + '.\n' +
                        'Se descargarán: ' + todo.length + ' episodios.\n\n' +
                        'La cuota diaria de OpenSubtitles se cuenta por archivo.\n' +
                        'Las descargas quedan guardadas en el dispositivo para no repetir cuota.\n\n' +
                        'Puedes cancelar en cualquier momento con ATRÁS.',
                        { okText: 'Descargar' })
                        .then(function (yes) {
                            if (yes) { runBatch(todo); }
                        });
                });
            }

            function chooseOffset() {
                var cur = App.Subtitles.getOffset();
                var opts = [], defaultIndex = 5;

                for (var i = 0; i < OFFSETS.length; i++) {
                    var v = OFFSETS[i];
                    var isCur = (v === cur);
                    if (isCur) { defaultIndex = i; }
                    opts.push({
                        icon: isCur ? '✔' : (v < 0 ? '⏪' : (v > 0 ? '⏩' : '⏺')),
                        label: v === 0 ? 'Sin desplazamiento'
                                       : ((v > 0 ? '+' : '') + (v / 1000).toFixed(1) + ' segundos'),
                        hint: isCur ? 'ACTIVO' : '',
                        current: isCur,
                        value: v
                    });
                }

                App.UI.Modal.choose('Retardo de subtítulos', opts, {
                    message: 'Un valor positivo retrasa el subtítulo y uno negativo lo adelanta.\n\n' +
                             'Si el subtítulo aparece antes, usa +; si aparece tarde, usa -.',
                    defaultIndex: defaultIndex
                }).then(function (v) {
                    if (v === undefined) { return; }
                    App.Subtitles.setOffset(v);
                    hooks.renderExternalSubtitle(App.Player.getPosition());
                    App.UI.Toast.info('Retardo de subtítulos: ' +
                        (v === 0 ? 'sin retardo' : ((v > 0 ? '+' : '') + (v / 1000).toFixed(1) + ' s')));
                });
            }

            return {
                seasonEpisodes: seasonEpisodes,
                downloadSubtitleFlow: downloadSubtitleFlow,
                downloadSeasonFlow: downloadSeasonFlow,
                chooseOffset: chooseOffset
            };
        }
    };
})(window.App = window.App || {});
