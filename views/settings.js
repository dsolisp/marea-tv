/* ============================================================
   views/settings.js
   AYARLAR
     Sol : ayar satirlari
     Sag : secili satirin aciklamasi + hesap / sistem bilgisi

   KULLANILAN TIZEN API'LERI (bilgi paneli icin)
     webapis.productinfo.getModel()        -> TV model adi
     webapis.productinfo.getFirmware()     -> firmware surumu
     webapis.productinfo.isUdPanelSupported() -> 4K panel mi
     tizen.systeminfo.getCapability(
        'http://tizen.org/feature/platform.versión') -> Tizen surumu
   Hepsi try/catch icindedir; PC tarayicisinda "-" gosterilir.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    var log = App.Logger.get('Settings');

    App.Views = App.Views || {};

    var DISPLAY_MODES = [
        { value: 'PLAYER_DISPLAY_MODE_LETTER_BOX', label: 'Mantener proporción (Letterbox)' },
        { value: 'PLAYER_DISPLAY_MODE_FULL_SCREEN', label: 'Ekrani Doldur' },
        { value: 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO', label: 'Automático' }
    ];
    var FORMATS = [
        { value: 'm3u8', label: 'HLS (.m3u8)' },
        { value: 'ts', label: 'MPEG-TS (.ts)' }
    ];
    var VOD_PLAYERS = [
        { value: 'auto', label: 'Automático (recomendado)' },
        { value: 'mse', label: 'Reproductor de la app' }
    ];
    var OSD_TIMES = [
        { value: 4, label: '4 saniye' },
        { value: 6, label: '6 saniye' },
        { value: 10, label: '10 saniye' },
        { value: 15, label: '15 saniye' }
    ];
    var COUNTDOWNS = [
        { value: 5, label: '5 saniye' },
        { value: 10, label: '10 saniye' },
        { value: 15, label: '15 saniye' },
        { value: 20, label: '20 saniye' }
    ];
    var INTRO_LENGTHS = [
        { value: 60, label: '60 saniye' },
        { value: 90, label: '90 saniye' },
        { value: 120, label: '2 dakika' },
        { value: 150, label: '2.5 dakika' }
    ];
    var SEEK_STEPS = [
        { value: 10, label: '10 saniye' },
        { value: 15, label: '15 saniye' },
        { value: 30, label: '30 saniye' }
    ];
    var SPLASH_TIMES = [
        { value: 0, label: 'Desactivado' },
        { value: 2, label: '2 saniye' },
        { value: 3, label: '3 saniye' },
        { value: 5, label: '5 saniye' },
        { value: 8, label: '8 saniye' },
        { value: 10, label: '10 saniye' }
    ];
    var LOG_LEVELS = [
        { value: 'info', label: 'Normal' },
        { value: 'debug', label: 'Ayrintili' },
        { value: 'warn', label: 'Sadece uyarilar' },
        { value: 'none', label: 'Desactivado' }
    ];

    App.Views.settings = function () {
        var root, listHost, sideEl;
        var list = null;
        var rows = [];

        /* ---------------- Sistem bilgisi ---------------- */
        function systemInfo() {
            var info = {};

            try {
                if (window.webapis && webapis.productinfo) {
                    info['TV Modeli'] = webapis.productinfo.getRealModel
                        ? webapis.productinfo.getRealModel() : webapis.productinfo.getModel();
                    info['Model Kodu'] = webapis.productinfo.getModelCode();
                    info['Firmware'] = webapis.productinfo.getFirmware();
                    info['4K Panel'] = webapis.productinfo.isUdPanelSupported() ? 'Evet' : 'Hayir';
                }
            } catch (e) { log.debug('sin productinfo'); }

            try {
                if (window.tizen && tizen.systeminfo) {
                    info['Tizen Surumu'] = tizen.systeminfo.getCapability(
                        'http://tizen.org/feature/platform.versión');
                }
            } catch (e2) { /* yoksay */ }

            info['Motor del reproductor'] = App.Player.engineName() === 'avplay'
                ? 'Samsung AVPlay' : 'Video HTML5 (modo de prueba)';
            info['Ekran'] = (document.documentElement.clientWidth || 0) + ' x ' +
                            (document.documentElement.clientHeight || 0);

            var ks = App.Keys.status();
            info['Teclas registradas'] = ks.registered.length + ' cantidad';

            var cs = App.Cache.stats();
            info['Caché'] = cs.disk + ' kayit  /  ' + cs.kb + ' KB';
            info['Almacenamiento'] = App.Storage.isPersistent() ? 'Kalici (localStorage)' : 'Gecici (bellek)';
            info['Almacén grande'] = App.BigStore.backend();

            return info;
        }

        function accountInfo() {
            var p = App.Profile.get();
            var out = {};
            if (!p) { return out; }

            out['Tipo de fuente'] = p.type === 'xtream' ? 'Xtream Codes' : 'M3U Playlist';

            if (p.type === 'xtream') {
                out['Servidor'] = p.host;
                out['Usuario'] = p.username;
                var ui = App.Profile.getUserInfo();
                if (ui) {
                    out['Durum'] = ui.status;
                    out['Bitis Tarihi'] = ui.expiresText;
                    if (ui.daysLeft !== null) { out['Tiempo restante'] = ui.daysLeft + ' gun'; }
                    out['Conexión'] = ui.activeConnections + ' / ' + ui.maxConnections;
                    if (ui.isTrial) { out['Tipo de cuenta'] = 'Deneme'; }
                }
            } else {
                out['Playlist'] = U.truncate(p.m3uUrl, 60);
                if (p.epgUrl) { out['EPG'] = U.truncate(p.epgUrl, 60); }
                var st = App.Content.stats();
                if (st) {
                    out['Oge Sayisi'] = st.items;
                    out['Grup Sayisi'] = st.groups;
                }
            }

            out['Favoritos'] = App.Favorites.count() + ' oge';
            out['Historial'] = App.History.count() + ' kayit';

            if (App.EPG.hasIndex()) {
                var m = App.EPG.meta();
                out['EPG Verisi'] = m.channels + ' canal /  ' + m.programmes + ' program';
            }
            return out;
        }

        /* ---------------- Satirlar ---------------- */

        function buildRows() {
            var s = App.Settings.get();

            function labelOf(opts, value) {
                for (var i = 0; i < opts.length; i++) {
                    if (opts[i].value === value) { return opts[i].label; }
                }
                return String(value);
            }

            return [
                { id: 'refresh', glyph: '🔄', title: 'Actualizar contenido',
                  desc: 'Vuelve a descargar del servidor las categorías y las listas de canales y películas.',
                  help: 'Úsalo si agregaron canales o si la lista se ve incompleta.\n' +
                        'Se borra la caché y todo se vuelve a descargar.' },

                { id: 'epg', glyph: '📅', title: 'Actualizar guía (EPG)',
                  desc: 'Descarga la guía XMLTV.',
                  value: App.EPG.hasIndex() ? 'Cargado' : 'Sin cargar',
                  help: 'Ojo: el archivo XMLTV puede pesar 10-80 MB y su descarga\n' +
                        'puede tardar varios minutos. En cuentas Xtream, canal por canal\n' +
                        'la guía ya se descarga sola; esta opción fuerza la de todos los canales\n' +
                        'carga la guia completa de una vez y la muestra rápida en la lista.' },

                { id: 'displayMode', glyph: '🖼', title: 'Relación de aspecto',
                  desc: 'Cómo se ajusta el video a la pantalla.',
                  value: labelOf(DISPLAY_MODES, s.displayMode),
                  help: 'Mantener proporción: la imagen no se deforma, puede haber franjas negras.\n' +
                        'Llenar pantalla: la imagen se estira, sin franjas.\n' +
                        'Corresponde a la llamada AVPlay setDisplayMethod().' },

                { id: 'preferredFormat', glyph: '📶', title: 'Formato de emisión preferido',
                  desc: 'Formato que se prueba primero en canales en vivo.',
                  value: labelOf(FORMATS, s.preferredFormat),
                  help: 'HLS (.m3u8): más compatible, algo más de retardo.\n' +
                        'MPEG-TS (.ts): menos retardo y más estable en algunos servidores.\n' +
                        'Si el formato elegido no abre, la app prueba el otro solo.' },

                { id: 'vodPlayer', glyph: '🎬', title: 'Reproductor de películas y series',
                  desc: 'Reproductor que se usa con películas y series MKV.',
                  value: labelOf(VOD_PLAYERS, s.vodPlayer),
                  help: 'Automático: reproductor de Samsung (AVPlay). Solo los MKV que el TV no puede avanzar ' +
                        'entra solo el reproductor de la app.\n\n\n\n' +
                        'Reproductor de la app: todas las películas y series MKV las lee la app.  ' +
                        'Adelantar va exacto al segundo pedido; saltos cortos como 10 s ' +
                        'es instantáneo.\n\n\n\n' +
                        'Los canales en vivo y los archivos que no son MKV siempre se abren con el reproductor de Samsung.  ' +
                        'Si el reproductor de la app no abre un archivo, ese archivo se abre con el reproductor de Samsung.  ' +
                        'El cambio se aplica la próxima vez que abras la app.' },

                { id: 'mode4K', glyph: '🎞', title: '4K Modu',
                  desc: 'Aceleración por hardware para transmisiones UHD.',
                  value: s.mode4K ? 'Activado' : 'Desactivado',
                  help: 'Llama a AVPlay setStreamingProperty("SET_MODE_4K").\n\n' +
                        'Si notas cortes en transmisiones 4K, prueba desactivarlo.' },

                { id: 'seekStep', glyph: '⏩', title: 'Paso de adelanto y retroceso',
                  desc: 'Tiempo que se salta al primer OK.',
                  value: labelOf(SEEK_STEPS, s.seekStep),
                  help: 'Mientras más lo presiones, más sube el paso:\n' +
                        '    1-2 toques  -> paso base\n\n' +
                        '    3-4 toques  -> x3\n\n' +
                        '    5-7 toques  -> x6\n\n' +
                        '    8-10 toques -> x12\n\n' +
                        '    11+ toques  -> x30 (minutos)\n\n' +
                        'Al soltar se salta de una sola vez; así es mucho\n\n' +
                        'más rápido que ir toque por toque.' },

                { id: 'autoNextEpisode', glyph: '⏭', title: 'Siguiente episodio automático',
                  desc: 'Al terminar, pasar al siguiente.',
                  value: s.autoNextEpisode ? 'Activado' : 'Desactivado',
                  help: 'Al final del episodio sale una tarjeta con cuenta regresiva.\n' +
                        'OK: empezar ahora, RETURN: cancelar.\n' +
                        'Si CAMBIA LA TEMPORADA no avanza solo: te pregunta primero.' },

                { id: 'nextEpisodeCountdown', glyph: '⏳', title: 'Cuenta regresiva al siguiente episodio',
                  desc: 'Con cuántos segundos de anticipación sale la tarjeta.',
                  value: labelOf(COUNTDOWNS, s.nextEpisodeCountdown),
                  help: 'Cuando falte este tiempo para terminar, aparece\n' +
                        'aparece la tarjeta y arranca la cuenta regresiva.' },

                { id: 'subtitleService', glyph: '💬', title: 'Servicio de subtítulos (OpenSubtitles)',
                  desc: App.OpenSubtitles.isConfigured()
                        ? ('Yapilandirildi' + (App.OpenSubtitles.hasAccount() ? '' : ' (hesap eksik)'))
                        : 'Yapilandirilmadi',
                  help: 'Si el subtítulo de la fuente falla, falta o es de imagen,\n' +
                        'desde el reproductor puedes bajar subtítulos con AMARILLO.\n\n' +
                        'ES GRATIS. Solo hace falta una clave de API, UNA SOLA VEZ:\n\n' +
                        'opensubtitles.com > Mi cuenta > API Consumers > New Consumer\n\n\n\n' +
                        'Usuario y contraseña son OPCIONALES; si los pones,\n' +
                        'sube tu cuota de descargas.\n\n\n\n' +
                        'La key no viene en la app porque la cuota queda a nombre\n' +
                        'del usuario. Los datos se guardan solo en este televisor.' },

                { id: 'showIntroSkip', glyph: '⏭', title: 'Sugerir saltar el intro',
                  desc: 'Mostrar "Saltar intro" al empezar el episodio.',
                  value: s.showIntroSkip ? 'Activado' : 'Desactivado',
                  help: 'OJO: las fuentes Xtream y M3U no dicen donde empieza ni donde termina\n\n' +
                        'el intro. Por eso el salto no es una estimacion: usa el valor fijo\n\n' +
                        'que eliges abajo.' },

                { id: 'introSkipSeconds', glyph: '⏱', title: 'Duración del intro',
                  desc: 'A donde se salta al pulsar Saltar intro.',
                  value: labelOf(INTRO_LENGTHS, s.introSkipSeconds),
                  help: 'En la mayoría de las series el intro dura entre 60 y 120 segundos.\n' +
                        'Ajustalo según la serie que estes viendo.' },

                { id: 'osdTimeout', glyph: '⏱', title: 'Duración del cartel de info',
                  desc: 'Cuánto tiempo se queda el cartel de info en pantalla.',
                  value: labelOf(OSD_TIMES, s.osdTimeout),
                  help: 'Cuántos segundos queda el cartel de canal o programa\n' +
                        'antes de desaparecer de la pantalla.' },

                { id: 'splashSeconds', glyph: '🖼', title: 'Imagen de apertura',
                  desc: 'Imagen de bienvenida que se muestra al abrir la app.',
                  value: labelOf(SPLASH_TIMES, s.splashSeconds),
                  help: 'Archivo de imagen: assets/splash.jpg\n' +
                        'Reemplaza este archivo para poner tu propia foto\n' +
                        '(se recomienda 1920x1080).\n\n' +
                        'También puedes pasar con cualquier tecla antes de que termine.' },

                { id: 'showChannelNumbers', glyph: '🔢', title: 'Mostrar números de canal',
                  desc: 'Columna con el número de canal en la lista.',
                  value: s.showChannelNumbers ? 'Activado' : 'Desactivado',
                  help: 'Si lo apagas, queda más espacio para los nombres de canal.' },

                { id: 'autoResume', glyph: '⏯', title: 'Continuar donde quedaste',
                  desc: 'Recordar dónde quedaste en películas y episodios.',
                  value: s.autoResume ? 'Activado' : 'Desactivado',
                  help: 'Si está activo, las películas y episodios siguen desde el segundo donde quedaste.' },

                { id: 'logLevel', glyph: '🐞', title: 'Nivel de detalle del registro',
                  desc: 'Registros para diagnosticar problemas.',
                  value: labelOf(LOG_LEVELS, s.logLevel),
                  help: 'Si eliges Detallado, en la pestaña Log de Tizen Studio se ven todas\n\n' +
                        'las peticiones de red y los eventos del reproductor.' },

                { id: 'clearFav', glyph: '⭐', title: 'Borrar favoritos',
                  desc: App.Favorites.count() + ' favorito guardado.',
                  help: 'Borra todos los canales, películas y series favoritas. No se puede deshacer.' },

                { id: 'clearHistory', glyph: '🕒', title: 'Borrar historial de reproducción',
                  desc: App.History.count() + ' kayit.',
                  help: 'Borra la lista de vistos y los puntos donde te quedaste.' },

                { id: 'backup', glyph: '💾', title: 'Copia al USB',
                  desc: 'Listas, favoritos e historial.',
                  value: App.Backup.isAvailable() ? '' : 'Kullanilamiyor',
                  help: 'IMPORTANTE: al reinstalar la app (nuevo .wgt),\n' +
                        'Tizen borra TODOS los datos guardados. Por eso, tras una\n' +
                        'Saca una copia ANTES de instalar otra versión.\n\n' +
                        'Copia de seguridad "' + App.Backup.FILE_NAME + '" adiyla once takili USB\n' +
                        'o, si no hay USB, en la carpeta Descargas del televisor.\n\n' +
                        'Estas carpetas no se borran aunque desinstales la app.\n\n' +
                        '⚠ La copia de seguridad guarda tus contraseñas sin cifrar.' },

                { id: 'restore', glyph: '📥', title: 'Restaurar desde copia',
                  desc: App.Backup.FILE_NAME + ' dosyasindan.',
                  value: App.Backup.isAvailable() ? '' : 'Kullanilamiyor',
                  help: 'La copia de seguridad del pendrive o de la carpeta Descargas\n' +
                        'se leera el archivo. Las listas ya guardadas no se\n\n' +
                        'duplican: solo se agrega lo que falta.' },

                { id: 'clearSubs', glyph: '💬', title: 'Limpiar caché de subtítulos',
                  desc: (function () {
                      var st = App.SubtitleCache.stats();
                      return st.count ? (st.count + ' subtítulo,  ' + st.kb + ' KB') : 'No hay subtítulos guardados';
                  })(),
                  help: 'Los subtítulos descargados quedan en el televisor; si repites\n' +
                        'al reabrirlo NO SE DESCARGA OTRA VEZ y el límite diario de OpenSubtitles\n' +
                        'no se te descuenta.\n\n\n\n' +
                        'Si un subtítulo falla, en el reproductor usa AMARILLO > "Descargar de nuevo"\n' +
                        'o borrarlos todos de golpe aquí.' },

                { id: 'clearCache', glyph: '🧹', title: 'Limpiar caché',
                  desc: App.Cache.stats().kb + ' KB kullaniliyor.',
                  help: 'Borra las listas descargadas de canales y películas. Los datos de cuenta y\n' +
                        'SE MANTIENEN. Si la app se pone lenta o la lista no está\n' +
                        'completa, usa esto.' },

                { id: 'playlists', glyph: '📄', title: 'Listas guardadas',
                  desc: App.Profiles.count() + ' lista guardada.',
                  help: 'Puedes guardar varias cuentas Xtream o listas M3U y\n' +
                        'puedes cambiar de una a otra con una tecla.\n\n' +
                        'El código QR para pasar cada lista al teléfono también está en esta pantalla.' },

                { id: 'logout', glyph: '🚪', title: 'Salir de la cuenta activa',
                  desc: 'Volver a la pantalla de ingreso.',
                  help: 'Solo se quita la selección ACTIVA; tus listas guardadas\n' +
                        'NO SE BORRA. Los favoritos y el historial también se mantienen.\n' +
                        'Para borrar listas entra a "Listas guardadas".' },

                { id: 'wipe', glyph: '⚠', title: 'Restablecer datos de la app',
                  desc: 'Devolver todo a como viene de fabrica.',
                  help: 'Cuenta, favoritos, historial, ajustes y caché\n' +
                        'inclusive, se borran TODOS los datos. No se puede deshacer.' },

                { id: 'about', glyph: 'ℹ', title: 'Info del sistema',
                  desc: 'Modelo de TV, versión de Tizen, motor del reproductor.',
                  help: 'En el panel derecho se muestran los datos técnicos.\n\n' +
                        'Compártelos si pides soporte.' }
            ];
        }

        function renderRow(node, item) {
            U.empty(node);
            node.className = 'srow';
            /* .srow CSS'inde position yok (normal akista da kullaniliyor);
               sanal listede mutlak konumlandirma gerektigi icin burada veriyoruz.
               Satir yuksegi 5.25rem, satir araligi 5.75rem -> 0.5rem bosluk. */
            node.style.position = 'absolute';
            node.style.left = '0';
            node.style.right = '0';
            node.style.marginBottom = '0';
            node.style.height = U.rem(5.25) + 'px';

            node.appendChild(U.el('div', 'srow__glyph', item.glyph));

            var t = U.el('div', 'srow__text');
            t.appendChild(U.el('div', 'srow__title', item.title));
            t.appendChild(U.el('div', 'srow__desc ellipsis', item.desc || ''));
            node.appendChild(t);

            if (item.value !== undefined) {
                node.appendChild(U.el('div', 'srow__value', item.value));
            }
        }

        /* ---------------- Sag panel ---------------- */

        function showSide(item) {
            U.empty(sideEl);
            if (!item) { return; }

            sideEl.appendChild(U.el('div', 'col__head', item.title));
            if (item.help) {
                sideEl.appendChild(U.el('div', 'settings__help', item.help));
            }

            var data = (item.id === 'about') ? systemInfo() : accountInfo();
            var title = (item.id === 'about') ? 'SISTEM' : 'CUENTA';
            sideEl.appendChild(U.el('div', 'side__sec', title));

            for (var k in data) {
                if (!Object.prototype.hasOwnProperty.call(data, k)) { continue; }
                var row = U.el('div', 'info-row');
                row.appendChild(U.el('span', 'info-row__k', k));
                row.appendChild(U.el('span', 'info-row__v', String(data[k])));
                sideEl.appendChild(row);
            }
        }

        function refreshRows(keepIndex) {
            var idx = keepIndex ? list.getIndex() : 0;
            rows = buildRows();
            /* keepScroll: bir ayari degistirince liste yerinde kalsin
               (onceden her OK'ta odakli satir ortaya zipliyordu) */
            list.setItems(rows, { index: idx, silent: true, keepScroll: !!keepIndex });
            showSide(rows[idx]);
        }

        /* ---------------- Eylemler ---------------- */

        function activate(item) {
            switch (item.id) {

                case 'refresh':
                    App.UI.Loading.show('Actualizando contenido...', { delay: 0 });
                    App.Content.refresh(function (t) { App.UI.Loading.setProgress(t); })
                        .then(function () {
                            App.UI.Loading.hide(true);
                            App.UI.Toast.success('Contenido actualizado');
                            refreshRows(true);
                        }, function (err) {
                            App.UI.Loading.hide(true);
                            App.UI.Modal.alert('Yenilenemedi', App.AppError.wrap(err).message);
                        });
                    return;

                case 'epg':
                    loadEpg();
                    return;

                case 'displayMode':
                    var dm = App.Settings.cycle('displayMode', DISPLAY_MODES);
                    App.Player.setDisplayMode(dm.value);
                    App.UI.Toast.info('Relación de aspecto:  ' + dm.label);
                    refreshRows(true);
                    return;

                case 'preferredFormat':
                    var fm = App.Settings.cycle('preferredFormat', FORMATS);
                    App.UI.Toast.info('Yayin formati: ' + fm.label);
                    refreshRows(true);
                    return;

                case 'vodPlayer':
                    var vp = App.Settings.cycle('vodPlayer', VOD_PLAYERS);
                    App.UI.Toast.info('Reproductor de películas y series:  ' + vp.label);
                    refreshRows(true);
                    return;

                case 'osdTimeout':
                    var ot = App.Settings.cycle('osdTimeout', OSD_TIMES);
                    App.UI.Toast.info('Cartel de info: ' + ot.label);
                    refreshRows(true);
                    return;

                case 'logLevel':
                    var lv = App.Settings.cycle('logLevel', LOG_LEVELS);
                    App.UI.Toast.info('Registro: ' + lv.label);
                    refreshRows(true);
                    return;

                case 'nextEpisodeCountdown':
                    var nc = App.Settings.cycle('nextEpisodeCountdown', COUNTDOWNS);
                    App.UI.Toast.info('Cuenta regresiva:  ' + nc.label);
                    refreshRows(true);
                    return;

                case 'introSkipSeconds':
                    var il = App.Settings.cycle('introSkipSeconds', INTRO_LENGTHS);
                    App.UI.Toast.info('Duración del intro: ' + il.label);
                    refreshRows(true);
                    return;

                case 'splashSeconds':
                    var sp = App.Settings.cycle('splashSeconds', SPLASH_TIMES);
                    App.UI.Toast.info('Acilis gorseli: ' + sp.label);
                    refreshRows(true);
                    return;

                case 'seekStep':
                    var ss = App.Settings.cycle('seekStep', SEEK_STEPS);
                    App.UI.Toast.info('Sarma adimi: ' + ss.label);
                    refreshRows(true);
                    return;

                case 'subtitleService':
                    App.Router.go('opensubtitles');
                    return;

                case 'backup':
                    doBackup();
                    return;

                case 'restore':
                    doRestore();
                    return;

                case 'mode4K':
                case 'showChannelNumbers':
                case 'autoResume':
                case 'autoNextEpisode':
                case 'showIntroSkip':
                    var on = App.Settings.toggle(item.id);
                    App.UI.Toast.info(item.title + ': ' + (on ? 'Activado' : 'Desactivado'));
                    refreshRows(true);
                    return;

                case 'clearFav':
                    App.UI.Modal.confirm('¿Borrar los favoritos?',
                        App.Favorites.count() + ' se borrará el registro. Esta acción no se puede deshacer.',
                        { danger: true, okText: 'Borrar' })
                        .then(function (yes) {
                            if (!yes) { return; }
                            App.Favorites.clear();
                            App.UI.Toast.success('Favoritos borrados');
                            refreshRows(true);
                        });
                    return;

                case 'clearHistory':
                    App.UI.Modal.confirm('¿Borrar el historial de reproducción?',
                        'Kaldiginiz yer bilgileri de silinecek.',
                        { danger: true, okText: 'Borrar' })
                        .then(function (yes) {
                            if (!yes) { return; }
                            App.History.clear();
                            App.UI.Toast.success('Historial borrado');
                            refreshRows(true);
                        });
                    return;

                case 'clearSubs':
                    var subSt = App.SubtitleCache.stats();
                    if (!subSt.count) {
                        App.UI.Toast.info('No hay subtítulos guardados');
                        return;
                    }
                    App.UI.Modal.confirm('¿Borrar la caché de subtítulos?',
                        subSt.count + ' subtítulo (' + subSt.kb + '  KB) se borrarán.\n\n' +
                        'Si lo necesitas otra vez, tendrás que descargarlo de nuevo\n' +
                        'y se descuenta de tu cuota diaria.',
                        { danger: true, okText: 'Borrar' })
                        .then(function (yes) {
                            if (!yes) { return; }
                            App.SubtitleCache.clear().then(function () {
                                App.UI.Toast.success('Caché de subtítulos limpia');
                                refreshRows(true);
                            });
                        });
                    return;

                case 'clearCache':
                    App.UI.Modal.confirm('¿Limpiar la caché?',
                        'Las listas de canales y películas se descargan de nuevo la próxima vez.\n' +
                        'Tus datos de cuenta y tus favoritos SE MANTIENEN.',
                        { okText: 'Limpiar' })
                        .then(function (yes) {
                            if (!yes) { return; }
                            var n = App.Cache.clear();
                            App.EPG.clear();
                            App.BigStore.clear();     /* buyuk playlist deposu */
                            App.UI.Toast.success(n + ' registro de caché borrado');
                            refreshRows(true);
                        });
                    return;

                case 'logout':
                    App.UI.Modal.confirm('¿Salir de la cuenta activa?',
                        'Tus listas NO SE BORRAN, solo se quita la selección activa.\n' +
                        'Tus favoritos y tu historial se mantienen.',
                        { danger: true, okText: 'Salir' })
                        .then(function (yes) {
                            if (!yes) { return; }
                            App.Profile.logout();
                            App.EPG.clear();
                            App.UI.Toast.info('Sesión cerrada');
                            App.Router.reset('login');
                        });
                    return;

                case 'wipe':
                    App.UI.Modal.confirm('¿BORRAR TODOS LOS DATOS?',
                        'Cuenta, favoritos, historial de reproducción, ajustes y\n' +
                        'la cache incluida.\n\nEsta accion NO SE PUEDE DESHACER.',
                        { danger: true, okText: 'Borrar todo', defaultIndex: 1 })
                        .then(function (yes) {
                            if (!yes) { return; }
                            App.Profile.wipe();
                            App.Favorites.invalidate();
                            App.History.invalidate();
                            App.Settings.reset();
                            App.EPG.clear();
                            App.UI.Toast.success('App restablecida');
                            App.Router.reset('login');
                        });
                    return;

                case 'playlists':
                    App.Router.go('playlists');
                    return;

                case 'about':
                    showSide(item);
                    return;
            }
        }

        /* ---------------- Yedekleme ---------------- */

        function doBackup() {
            if (!App.Backup.isAvailable()) {
                App.UI.Modal.alert('La copia no está disponible',
                    'Esta función solo funciona en el televisor (tizen.filesystem).\n' +
                    'Si estás probando en un navegador de PC, es normal.');
                return;
            }

            App.UI.Modal.confirm('¿Crear una copia de seguridad?',
                'Listas guardadas, favoritos, historial y ajustes\n' +
                '"' + App.Backup.FILE_NAME + '" dosyasina yazilacak.\n\n' +
                'Primero al USB conectado y, si no hay, a la carpeta Descargas.\n\n\n\n' +
                '⚠ El archivo guarda tus contraseñas sin cifrar.',
                { okText: 'Yedekle' })
                .then(function (yes) {
                    if (!yes) { return; }
                    App.UI.Loading.show('Escribiendo la copia...', { delay: 0 });
                    App.Backup.save().then(function (res) {
                        App.UI.Loading.hide(true);
                        App.UI.Modal.alert('Copia creada',
                            'Konum: ' + res.label + '\n' +
                            'Dosya: ' + App.Backup.FILE_NAME + '\n' +
                            'Boyut: ' + Math.round(res.bytes / 1024) + ' KB');
                        refreshRows(true);
                    }, function (err) {
                        App.UI.Loading.hide(true);
                        var e = App.AppError.wrap(err);
                        App.UI.Modal.alert('No se pudo crear la copia',
                            e.message + '\n\n' +
                            '¿Está conectado el pendrive? En algunos modelos de TV la\n' +
                            'solo se permite en un USB.' +
                            (e.detail ? '\n\n(' + e.detail + ')' : ''));
                    });
                });
        }

        function doRestore() {
            if (!App.Backup.isAvailable()) {
                App.UI.Modal.alert('La restauración no está disponible',
                    'Esta función solo esta disponible en el televisor (tizen.filesystem).');
                return;
            }

            App.UI.Modal.confirm('¿Restaurar desde la copia?',
                'En el pendrive o en la carpeta Descargas del televisor\n' +
                'Se leerá el archivo "' + App.Backup.FILE_NAME + '".\n\n' +
                'Las listas ya guardadas NO SE AGREGAN OTRA VEZ.',
                { okText: 'Restaurar' })
                .then(function (yes) {
                    if (!yes) { return; }
                    App.UI.Loading.show('Leyendo la copia...', { delay: 0 });
                    App.Backup.restore().then(function (sum) {
                        App.UI.Loading.hide(true);
                        App.UI.Modal.alert('Restauración completada',
                            'Fuente:  ' + sum.label + '\n' +
                            (sum.createdAt ? ('Fecha de la copia:  ' + U.ddmmyyyy(new Date(sum.createdAt)) + '\n') : '') +
                            '\n' +
                            'Eklenen playlist: ' + sum.profiles + '\n' +
                            'Favorito agregado:  ' + sum.favorites + '\n' +
                            'Registro del historial:  ' + sum.history);
                        refreshRows(true);
                    }, function (err) {
                        App.UI.Loading.hide(true);
                        var e = App.AppError.wrap(err);
                        App.UI.Modal.alert('No se pudo restaurar',
                            e.message + (e.detail ? '\n\n(' + e.detail + ')' : ''));
                    });
                });
        }

        function loadEpg() {
            var url = App.Content.epgUrl();
            if (!url) {
                App.UI.Modal.alert('No hay dirección de EPG',
                    'No se encontró una dirección de guía XMLTV para esta fuente.\n' +
                    'Si usas M3U, puedes poner la dirección del EPG en la pantalla de ingreso.');
                return;
            }

            App.UI.Modal.confirm('¿Descargar la guía?',
                'El archivo XMLTV puede ser grande (10-80 MB) y su descarga\n' +
                'puede tardar varios minutos. ¿Seguimos?',
                { okText: 'Descargar' })
                .then(function (yes) {
                    if (!yes) { return; }
                    App.UI.Loading.show('EPG hazirlaniyor...', { delay: 0 });

                    App.Content.allEpgChannelIds().then(function (ids) {
                        return App.EPG.loadXmltv(url, {
                            channelIds: ids,
                            onStatus: function (t) { App.UI.Loading.setProgress(t); }
                        });
                    }).then(function (meta) {
                        App.UI.Loading.hide(true);
                        App.UI.Toast.success('Guía cargada: ' + meta.channels + ' canal,  ' +
                                             meta.programmes + ' program');
                        refreshRows(true);
                    }, function (err) {
                        App.UI.Loading.hide(true);
                        var e = App.AppError.wrap(err);
                        App.UI.Modal.alert('EPG yuklenemedi',
                            e.message + (e.detail ? '\n\n(' + e.detail + ')' : ''));
                    });
                });
        }

        return {
            id: 'settings',
            title: 'Ajustes',

            mount: function (container) {
                root = container;

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '⚙ Ajustes'));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                root.appendChild(bar);

                var body = U.el('div', 'body');
                var wrap = U.el('div', 'settings');

                listHost = U.el('div', 'settings__list');
                wrap.appendChild(listHost);

                sideEl = U.el('div', 'settings__side');
                wrap.appendChild(sideEl);

                body.appendChild(wrap);
                root.appendChild(body);

                var hints = U.el('div', 'hintbar');
                hints.innerHTML =
                    '<span class="hint"><span class="hint__key">OK</span> Elegir / Cambiar</span>' +
                    '<span class="hint"><span class="hint__key">RETURN</span> Atrás</span>';
                root.appendChild(hints);

                list = App.UI.VirtualList.create({
                    container: listHost,
                    itemHeight: U.rem(5.75),
                    gapY: 0,
                    itemClass: 'srow',
                    render: renderRow,
                    onFocusChange: showSide,
                    onSelect: activate
                });

                App.Nav.bind(listHost, function () { list.select(); }, {
                    onFocus: function () { list.setActive(true); },
                    onBlur: function () { list.setActive(false); },
                    isDefault: true
                });

                rows = buildRows();
                list.setItems(rows);
                showSide(rows[0]);
                App.Nav.focus(listHost);
                list.setActive(true);
            },

            onResume: function () { refreshRows(true); },

            onKey: function () { return false; },

            unmount: function () {
                if (list) { list.destroy(); }
                list = null;
            }
        };
    };
})(window.App = window.App || {});
