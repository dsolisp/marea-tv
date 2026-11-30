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
        'http://tizen.org/feature/platform.version') -> Tizen surumu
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
        { value: 'PLAYER_DISPLAY_MODE_FULL_SCREEN', label: 'Llenar pantalla' },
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
        { value: 4, label: '4 segundos' },
        { value: 6, label: '6 segundos' },
        { value: 10, label: '10 segundos' },
        { value: 15, label: '15 segundos' }
    ];
    var COUNTDOWNS = [
        { value: 5, label: '5 segundos' },
        { value: 10, label: '10 segundos' },
        { value: 15, label: '15 segundos' },
        { value: 20, label: '20 segundos' }
    ];
    var INTRO_LENGTHS = [
        { value: 60, label: '60 segundos' },
        { value: 90, label: '90 segundos' },
        { value: 120, label: '2 minutos' },
        { value: 150, label: '2.5 minutos' }
    ];
    var SEEK_STEPS = [
        { value: 10, label: '10 segundos' },
        { value: 15, label: '15 segundos' },
        { value: 30, label: '30 segundos' }
    ];
    /* Es un PISO, no un temporizador: la apertura se queda hasta que el
       arranque termine (barra al 100 %), y este valor es lo minimo que se
       ve para que la imagen no parpadee. */
    var SPLASH_TIMES = [
        { value: 0, label: 'Desactivado' },
        { value: 1, label: '1 segundo' },
        { value: 2, label: '2 segundos' },
        { value: 3, label: '3 segundos' }
    ];
    var LOG_LEVELS = [
        { value: 'info', label: 'Normal' },
        { value: 'debug', label: 'Detallado' },
        { value: 'warn', label: 'Solo avisos' },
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
                    info['Modelo del TV'] = webapis.productinfo.getRealModel
                        ? webapis.productinfo.getRealModel() : webapis.productinfo.getModel();
                    info['Código del modelo'] = webapis.productinfo.getModelCode();
                    info['Firmware'] = webapis.productinfo.getFirmware();
                    info['Panel 4K'] = webapis.productinfo.isUdPanelSupported() ? 'Sí' : 'No';
                }
            } catch (e) { log.debug('sin productinfo'); }

            try {
                if (window.tizen && tizen.systeminfo) {
                    info['Versión de Tizen'] = tizen.systeminfo.getCapability(
                        'http://tizen.org/feature/platform.version');
                }
            } catch (e2) { /* yoksay */ }

            if (App.Android && App.Android.available()) {
                var android = App.Android.info();
                info['Modelo del TV'] = android.model || '-';
                info['Android'] = android.android || '-';
                info['WebView'] = android.webview || '-';
            }
            info['Versión de Marea'] = App.VERSION
                ? ('v' + App.VERSION + (App.BUILD ? (' · build ' + App.BUILD) : ''))
                : '-';
            info['Motor del reproductor'] = App.Player.engineName() === 'android' ? 'Android Media3' : App.Player.engineName() === 'avplay'
                ? 'Samsung AVPlay' : 'Video HTML5 (modo de prueba)';
            info['Pantalla'] = (App.Android && App.Android.available() ? App.Android.info().width || window.innerWidth : document.documentElement.clientWidth || 0) + ' x ' +
                            (App.Android && App.Android.available() ? App.Android.info().height || window.innerHeight : document.documentElement.clientHeight || 0);

            var ks = App.Keys.status();
            info['Teclas registradas'] = ks.registered.length;

            var cs = App.Cache.stats();
            info['Caché'] = cs.disk + ' registros  /  ' + cs.kb + ' KB';
            info['Almacenamiento'] = App.Storage.isPersistent() ? 'Permanente (localStorage)' : 'Temporal (memoria)';
            info['Almacén grande'] = App.BigStore.backend();

            return info;
        }

        function accountInfo() {
            var p = App.Profile.get();
            var out = {};
            if (!p) { return out; }

            out['Servidor'] = p.host;
            out['Usuario'] = p.username;

            var ui = App.Profile.getUserInfo();
            if (ui) {
                out['Estado'] = ui.status;
                out['Vence'] = ui.expiresText;
                if (ui.daysLeft !== null) { out['Tiempo restante'] = ui.daysLeft + ' días'; }
                out['Conexión'] = ui.activeConnections + ' / ' + ui.maxConnections;
                if (ui.isTrial) { out['Cuenta'] = 'De prueba'; }
            }

            out['Favoritos'] = App.Favorites.count() +
                (App.Favorites.count() === 1 ? ' elemento' : ' elementos');
            out['Historial'] = App.History.count() +
                (App.History.count() === 1 ? ' registro' : ' registros');

            if (App.EPG.hasIndex()) {
                var m = App.EPG.meta();
                out['Datos de la guía'] = m.channels + ' canales /  ' + m.programmes + ' programas';
            }
            return out;
        }

        /* Errores guardados en el televisor, mas nuevos primero.
           En la lista corta se cortan las lineas para que quepan en el panel. */
        function errorText(limit, chars) {
            var items = App.Logger.recentErrors();
            var out = [];
            for (var i = 0; i < items.length && out.length < limit; i++) {
                var d = new Date(items[i].t);
                var line = U.ddmmyyyy(d) + ' ' + U.hhmm(d) + '  ' + items[i].line;
                out.push(U.truncate(line, chars));
            }
            if (items.length > out.length) {
                out.push('... ' + (items.length - out.length) + ' más atrás');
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

                { id: 'checkSignal', glyph: '📡', title: 'Comprobar la señal de los canales',
                  desc: 'Verifica si el canal está emitiendo antes de abrirlo.',
                  value: s.checkSignal ? 'Activado' : 'Desactivado',
                  help: 'Al navegar, la app comprueba en segundo plano los canales que estás viendo y\n' +
                        'marca los que no emiten, para no esperar el reintento del reproductor.\n\n' +
                        'Cada comprobación es una petición corta al servidor; el resultado se guarda\n' +
                        'por un rato y no se vuelve a pedir lo mismo.' },

                { id: 'hideDeadChannels', glyph: '⚠', title: 'Esconder los canales sin señal',
                  desc: 'Oculta de la lista los canales comprobados que no emiten.',
                  value: s.hideDeadChannels ? 'Activado' : 'Desactivado',
                  help: 'Solo esconde los canales que la app pudo comprobar de verdad.\n' +
                        'Un canal marcado como muerto puede volver a emitir más tarde:\n' +
                        'vuelve a la lista con «Actualizar contenido» o apagando la TV.' },

                { id: 'hideDuplicates', glyph: '⧉', title: 'Esconder los canales repetidos',
                  desc: 'Oculta las copias de un canal que el proveedor repite con otro identificador.',
                  value: s.hideDuplicates ? 'Activado' : 'Desactivado',
                  help: 'Un canal que aparece dos veces con nombres iguales (por ejemplo «ESPN»\n' +
                        'y «ESPN») se marca con ×2. Con esto activado solo se muestra la primera copia.\n\n' +
                        'El mismo canal repetido en varias carpetas del proveedor NO se marca: eso ya\n' +
                        'se resuelve solo y aparece una sola vez.' },

                { id: 'adultPin', glyph: '🔒', title: 'PIN de la carpeta Adultos',
                  desc: 'Crea, cambia o quita el PIN de acceso a la carpeta Adultos.',
                  value: App.Storage.get('live.adultPin', '') ? 'Configurado' : 'Sin configurar',
                  help: 'Control parental local para la carpeta Adultos en TV en vivo.\n' +
                        'El PIN se guarda únicamente en este dispositivo.' },

                { id: 'epg', glyph: '📅', title: 'Actualizar guía (EPG)',
                  desc: 'Descarga la guía XMLTV.',
                  value: App.EPG.hasIndex() ? 'Cargado' : 'Sin cargar',
                  help: 'Ojo: el archivo XMLTV puede pesar 10-80 MB y su descarga\n' +
                        'puede tardar varios minutos.\n\n' +
                        'En cuentas Xtream la guía de cada canal ya se pide sola; esta\n' +
                        'opción baja la guía completa de una vez y la muestra más rápido.' },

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
                  value: App.Android && App.Android.available() ? 'Android Media3' : labelOf(VOD_PLAYERS, s.vodPlayer),
                  help: App.Android && App.Android.available() ? 'Media3 usa los decodificadores de tu TV. Podés avanzar, retroceder y elegir audio o subtítulos desde el reproductor.' : 'Automático: reproductor de Samsung (AVPlay). Solo los MKV que el TV no puede avanzar ' +
                        'entra solo el reproductor de la app.\n\n\n\n' +
                        'Reproductor de la app: todas las películas y series MKV las lee la app.  ' +
                        'Adelantar va exacto al segundo pedido; saltos cortos como 10 s ' +
                        'es instantáneo.\n\n\n\n' +
                        'Los canales en vivo y los archivos que no son MKV siempre se abren con el reproductor de Samsung.  ' +
                        'Si el reproductor de la app no abre un archivo, ese archivo se abre con el reproductor de Samsung.  ' +
                        'El cambio se aplica la próxima vez que abras la app.' },

                { id: 'mode4K', glyph: '🎞', title: 'Modo 4K',
                  desc: 'Aceleración por hardware para transmisiones UHD.',
                  value: s.mode4K ? 'Activado' : 'Desactivado',
                  help: 'Llama a AVPlay setStreamingProperty("SET_MODE_4K").\n\n' +
                        'Si notas cortes en transmisiones 4K, prueba desactivarlo.' },

                { id: 'seekStep', glyph: '⏩', title: 'Paso de adelanto y retroceso',
                  desc: 'Tiempo que se salta al primer OK.',
                  value: labelOf(SEEK_STEPS, s.seekStep),
                  help: 'Mientras más lo presiones, más sube el paso:\n' +
                        '    1-2 toques  -> paso base\n' +
                        '    3-4 toques  -> x3\n' +
                        '    5-7 toques  -> x6\n' +
                        '    8-10 toques -> x12\n' +
                        '    11+ toques  -> x30 (minutos)\n\n' +
                        'Al soltar se salta de una sola vez: mucho más rápido que\n' +
                        'ir toque por toque.' },

                { id: 'autoNextEpisode', glyph: '⏭', title: 'Siguiente episodio automático',
                  desc: 'Al terminar, pasar al siguiente.',
                  value: s.autoNextEpisode ? 'Activado' : 'Desactivado',
                  help: 'Al final del episodio sale una tarjeta con cuenta regresiva.\n' +
                        'OK: empezar ahora, RETURN: cancelar.\n' +
                        'Si CAMBIA LA TEMPORADA no avanza solo: te pregunta primero.' },

                { id: 'nextEpisodeCountdown', glyph: '⏳', title: 'Cuenta regresiva al siguiente episodio',
                  desc: 'Con cuántos segundos de anticipación sale la tarjeta.',
                  value: labelOf(COUNTDOWNS, s.nextEpisodeCountdown),
                  help: 'Cuando falte este tiempo para terminar, sale la tarjeta\n' +
                        'y arranca la cuenta regresiva.' },

                { id: 'subtitleService', glyph: '💬', title: 'Servicio de subtítulos (OpenSubtitles)',
                  desc: App.OpenSubtitles.isConfigured()
                        ? ('Configurado' + (App.OpenSubtitles.hasAccount() ? '' : ' (falta la cuenta)'))
                        : 'Sin configurar',
                  help: 'Si el subtítulo de la fuente falla, falta o es de imagen,\n' +
                        'desde el reproductor puedes bajarlo tu mismo: abre las\n' +
                        'acciones con ▼ (en vivo ◀ ▶) y elige "Subtítulos".\n\n' +
                        'ES GRATIS. Solo hace falta una clave de API, UNA SOLA VEZ:\n\n' +
                        'opensubtitles.com > Mi cuenta > API Consumers > New Consumer\n\n\n\n' +
                        'Usuario y contraseña son OPCIONALES; si los pones,\n' +
                        'sube tu cuota de descargas.\n\n\n\n' +
                        'La key no viene en la app porque la cuota queda a nombre\n' +
                        'del usuario. Los datos se guardan solo en este televisor.' },

                { id: 'showIntroSkip', glyph: '⏭', title: 'Sugerir saltar el intro',
                  desc: 'Mostrar "Saltar intro" al empezar el episodio.',
                  value: s.showIntroSkip ? 'Activado' : 'Desactivado',
                  help: 'OJO: tu proveedor no dice dónde empieza ni dónde termina el intro.\n' +
                        'Por eso el salto no calcula nada: usa el valor fijo que eliges abajo.' },

                { id: 'introSkipSeconds', glyph: '⏱', title: 'Duración del intro',
                  desc: 'A donde se salta al pulsar Saltar intro.',
                  value: labelOf(INTRO_LENGTHS, s.introSkipSeconds),
                  help: 'En la mayoría de las series el intro dura entre 60 y 120 segundos.\n' +
                        'Ajústalo según la serie que estés viendo.' },

                { id: 'osdTimeout', glyph: '⏱', title: 'Duración del cartel de info',
                  desc: 'Cuánto tiempo se queda el cartel de info en pantalla.',
                  value: labelOf(OSD_TIMES, s.osdTimeout),
                  help: 'Cuántos segundos queda el cartel de canal o programa\n' +
                        'antes de desaparecer de la pantalla.' },

                { id: 'splashSeconds', glyph: '🖼', title: 'Imagen de apertura',
                  desc: 'Imagen de bienvenida que se muestra mientras arranca.',
                  value: labelOf(SPLASH_TIMES, s.splashSeconds),
                  help: 'La barra de abajo dice en qué está el arranque: lo que ha\n' +
                        'bajado del proveedor y lo que falta por ordenar. La imagen se\n' +
                        'va sola cuando llega al 100 %, no antes.\n\n' +
                        'Este valor es el tiempo MÍNIMO que se ve la imagen, para que\n' +
                        'no parpadee en una televisión rápida (0 = sin imagen).\n\n' +
                        'Archivo de imagen: assets/splash.jpg (1920x1080).\n' +
                        'También puedes pasar con cualquier tecla antes de que termine.' },

                { id: 'autoResume', glyph: '⏯', title: 'Continuar donde quedaste',
                  desc: 'Recordar dónde quedaste en películas y episodios.',
                  value: s.autoResume ? 'Activado' : 'Desactivado',
                  help: 'Si está activo, las películas y episodios siguen desde el segundo donde quedaste.' },

                { id: 'logLevel', glyph: '🐞', title: 'Nivel de detalle del registro',
                  desc: 'Registros para diagnosticar problemas.',
                  value: labelOf(LOG_LEVELS, s.logLevel),
                  help: 'Si eliges Detallado, en la pestaña Log de Tizen Studio se ven\n' +
                        'todas las peticiones de red y los eventos del reproductor.' },

                { id: 'errors', glyph: '🩺', title: 'Errores registrados',
                  desc: (function () {
                      var n = App.Logger.recentErrors().length;
                      return n === 0 ? 'Ninguno' : (n === 1 ? '1 error' : n + ' errores');
                  })(),
                  help: (function () {
                      var lines = errorText(3, 150);
                      return (lines.length ? lines.join('\n\n')
                              : 'La app no anotó ningún error.') +
                          '\n\nOK: ver la lista completa o borrarla.\n' +
                          'Sirve para diagnosticar sin conectar el televisor a un PC.';
                  })(),
                  keepHelp: true },

                { id: 'clearFav', glyph: '⭐', title: 'Borrar favoritos',
                  desc: (App.Favorites.count() === 1
                        ? '1 favorito guardado'
                        : App.Favorites.count() + ' favoritos guardados'),
                  help: 'Borra todos los canales, películas y series favoritas. No se puede deshacer.' },

                { id: 'clearHistory', glyph: '🕒', title: 'Borrar historial de reproducción',
                  desc: (App.History.count() === 1
                        ? '1 registro'
                        : App.History.count() + ' registros'),
                  help: 'Borra la lista de vistos y los puntos donde te quedaste.' },

                { id: 'backup', glyph: '💾', title: 'Copia al USB',
                  desc: 'Listas, favoritos e historial.',
                  value: App.Backup.isAvailable() ? '' : 'No disponible',
                  help: App.Android && App.Android.available() ? 'Elegí un archivo en USB o Descargas. Si el TV no tiene selector, podés copiar o pegar el respaldo como texto. Actualizar el APK conserva tus datos. Desinstalar borra los datos locales. La copia incluye contraseñas sin cifrar.' : 'IMPORTANTE: al reinstalar la app (nuevo .wgt), Tizen borra\n' +
                        'TODOS los datos guardados. Por eso saca una copia ANTES\n' +
                        'de instalar otra versión.\n\n' +
                        'El archivo "' + App.Backup.FILE_NAME + '" se escribe en el pendrive\n' +
                        'conectado o, si no hay USB, en la carpeta Descargas del televisor.\n\n' +
                        'Esas carpetas no se borran aunque desinstales la app.\n\n' +
                        '⚠ La copia guarda tus contraseñas sin cifrar.' },

                { id: 'restore', glyph: '📥', title: 'Restaurar desde copia',
                  desc: 'Desde el archivo ' + App.Backup.FILE_NAME + '.',
                  value: App.Backup.isAvailable() ? '' : 'No disponible',
                  help: 'Se lee la copia del pendrive o de la carpeta Descargas.\n' +
                        'Las cuentas ya guardadas no se duplican: solo se agrega\n' +
                        'lo que falta.' },

                { id: 'clearSubs', glyph: '💬', title: 'Limpiar caché de subtítulos',
                  desc: (function () {
                      var st = App.SubtitleCache.stats();
                      return st.count ? (st.count + ' subtítulo,  ' + st.kb + ' KB') : 'No hay subtítulos guardados';
                  })(),
                  help: 'Los subtítulos descargados quedan en el televisor: si abres el mismo\n' +
                        'video otra vez NO SE DESCARGA OTRA VEZ y no se te descuenta del\n' +
                        'límite diario de OpenSubtitles.\n\n' +
                        'Si un subtítulo falla, en el reproductor abre las acciones\n' +
                        '(▼, o ◀ ▶ en vivo) > Subtítulos > "Descargar de nuevo",\n' +
                        'o bórralos todos aquí.' },

                { id: 'clearCache', glyph: '🧹', title: 'Limpiar caché',
                  desc: App.Cache.stats().kb + ' KB en uso.',
                  help: 'Borra las listas descargadas de canales y películas. Los datos de tu\n' +
                        'cuenta SE MANTIENEN. Úsalo si la app se pone lenta o si la lista\n' +
                        'se ve incompleta.' },

                { id: 'playlists', glyph: '📄', title: 'Listas guardadas',
                  desc: App.Profiles.count() + ' lista guardada.',
                  help: 'Puedes guardar varias cuentas Xtream y cambiar de una a otra\n' +
                        'con una tecla.\n\n' +
                        'El código QR para pasar cada cuenta al teléfono también está ahí.' },

                { id: 'logout', glyph: '🚪', title: 'Salir de la cuenta activa',
                  desc: 'Volver a la pantalla de ingreso.',
                  help: 'Solo se quita la cuenta ACTIVA; tus cuentas guardadas\n' +
                        'NO SE BORRAN. Favoritos e historial también se mantienen.\n' +
                        'Para borrar una cuenta entra a "Listas guardadas".' },

                { id: 'wipe', glyph: '⚠', title: 'Restablecer datos de la app',
                  desc: 'Devolver todo a como viene de fábrica.',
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

            if (item.keepHelp) { return; }     /* el panel ya muestra lo propio */

            var data = (item.id === 'about') ? systemInfo() : accountInfo();
            var title = (item.id === 'about') ? 'SISTEMA' : 'CUENTA';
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
                            App.UI.Modal.alert('No se pudo actualizar', App.AppError.wrap(err).message);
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
                    App.UI.Toast.info('Formato de emisión: ' + fm.label);
                    refreshRows(true);
                    return;

                case 'vodPlayer':
                    if (App.Android && App.Android.available()) {
                        App.UI.Modal.alert('Reproductor de Android', 'Media3 reproduce las películas y series en este TV.'); return;
                    }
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
                    App.UI.Toast.info('Imagen de apertura: ' + sp.label);
                    refreshRows(true);
                    return;

                case 'seekStep':
                    var ss = App.Settings.cycle('seekStep', SEEK_STEPS);
                    App.UI.Toast.info('Paso de salto: ' + ss.label);
                    refreshRows(true);
                    return;

                case 'errors':
                    var all = errorText(12, 400);
                    if (!all.length) {
                        App.UI.Toast.info('No hay errores registrados');
                        return;
                    }
                    App.UI.Modal.confirm('Errores registrados', all.join('\n\n'),
                        { okText: 'Borrar', cancelText: 'Cerrar', defaultIndex: 1 })
                        .then(function (yes) {
                            if (!yes) { return; }
                            App.Logger.clearErrors();
                            App.UI.Toast.success('Errores borrados');
                            refreshRows(true);
                        });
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

                case 'checkSignal':
                case 'hideDeadChannels':
                case 'hideDuplicates':
                case 'mode4K':
                case 'autoResume':
                case 'autoNextEpisode':
                case 'showIntroSkip':
                    var on = App.Settings.toggle(item.id);
                    App.UI.Toast.info(item.title + ': ' + (on ? 'Activado' : 'Desactivado'));
                    refreshRows(true);
                    return;

                case 'adultPin':
                    manageAdultPin();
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
                        'También se borrará dónde quedaste.',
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

        function promptNewAdultPin() {
            return App.UI.Modal.promptPin('PIN de Adultos', 'Crea un PIN de 4 a 8 dígitos.')
                .then(function (first) {
                    if (first === undefined) { return; }
                    var pin = String(first).trim();
                    if (!/^\d{4,8}$/.test(pin)) {
                        App.UI.Toast.error('El PIN debe tener de 4 a 8 dígitos');
                        return;
                    }
                    return App.UI.Modal.promptPin('PIN de Adultos', 'Repite el PIN para confirmarlo.')
                        .then(function (again) {
                            if (again === undefined) { return; }
                            if (String(again).trim() !== pin) {
                                App.UI.Toast.error('Los PIN no coinciden');
                                return;
                            }
                            App.Storage.set('live.adultPin', pin);
                            App.UI.Toast.success('PIN de Adultos guardado');
                            refreshRows(true);
                        });
                });
        }

        function manageAdultPin() {
            var saved = String(App.Storage.get('live.adultPin', '') || '');
            if (!saved) { return promptNewAdultPin(); }
            return App.UI.Modal.choose('PIN de Adultos', [
                { label: 'Cambiar PIN', value: 'change', icon: '🔑' },
                { label: 'Quitar PIN', value: 'remove', icon: '🗑' }
            ]).then(function (choice) {
                if (!choice) { return; }
                return App.UI.Modal.promptPin('PIN actual', 'Introduce el PIN actual para continuar.')
                    .then(function (cur) {
                        if (cur === undefined) { return; }
                        if (String(cur).trim() !== saved) {
                            App.UI.Toast.error('PIN incorrecto');
                            return;
                        }
                        if (choice === 'remove') {
                            App.Storage.remove('live.adultPin');
                            App.UI.Toast.info('PIN de Adultos eliminado');
                            refreshRows(true);
                            return;
                        }
                        return promptNewAdultPin();
                    });
            });
        }

        function doBackup() {
            if (!App.Backup.isAvailable()) {
                App.UI.Modal.alert('La copia no está disponible',
                    'Esta función solo funciona en el televisor (tizen.filesystem).\n' +
                    'Si estás probando en un navegador de PC, es normal.');
                return;
            }

            App.UI.Modal.confirm('¿Crear una copia de seguridad?',
                'Listas guardadas, favoritos, historial y ajustes\n' +
                'se escribirá en el archivo "' + App.Backup.FILE_NAME + '".\n\n' +
                (App.Android && App.Android.available() ? 'Elegí dónde guardar el archivo.\n\n' : 'Primero al USB conectado y, si no hay, a la carpeta Descargas.\n\n\n\n') +
                '⚠ El archivo guarda tus contraseñas sin cifrar.',
                { okText: 'Crear copia' })
                .then(function (yes) {
                    if (!yes) { return; }
                    App.UI.Loading.show('Escribiendo la copia...', { delay: 0 });
                    App.Backup.save().then(function (res) {
                        App.UI.Loading.hide(true);
                        if (res.textOnly) { App.UI.Toast.info('Copia mostrada como texto. No se guardó ningún archivo.');refreshRows(true);return; }
                        App.UI.Modal.alert('Copia creada',
                            'Ubicación: ' + res.label + '\n' +
                            'Archivo: ' + App.Backup.FILE_NAME + '\n' +
                            'Tamaño: ' + Math.round(res.bytes / 1024) + ' KB');
                        refreshRows(true);
                    }, function (err) {
                        App.UI.Loading.hide(true);
                        var e = App.AppError.wrap(err);
                        if (e.code === App.ERR.ABORTED) { App.UI.Toast.info('Copia cancelada');return; }
                        App.UI.Modal.alert('No se pudo crear la copia',
                            e.message + '\n\n' +
                            (App.Android && App.Android.available() ? 'Revisá el archivo elegido y el espacio disponible.' : '¿Está conectado el pendrive? En algunos modelos solo se permite guardar en USB.') +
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
                (App.Android && App.Android.available() ? 'Elegí una copia en USB o Descargas. Si no hay selector, pegá su texto.\n' : 'En el pendrive o en la carpeta Descargas del televisor\n') +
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
                            'Cuentas agregadas: ' + sum.profiles + '\n' +
                            'Favorito agregado:  ' + sum.favorites + '\n' +
                            'Registro del historial:  ' + sum.history);
                        refreshRows(true);
                    }, function (err) {
                        App.UI.Loading.hide(true);
                        var e = App.AppError.wrap(err);
                        if (e.code === App.ERR.ABORTED) { App.UI.Toast.info('Restauración cancelada');return; }
                        App.UI.Modal.alert('No se pudo restaurar',
                            e.message + (e.detail ? '\n\n(' + e.detail + ')' : ''));
                    });
                });
        }

        function loadEpg() {
            var url = App.Content.epgUrl();
            if (!url) {
                App.UI.Modal.alert('No hay dirección de EPG',
                    'Tu cuenta no informa una dirección de guía XMLTV.\n' +
                    'Pídesela a tu proveedor y agrégala en la cuenta.');
                return;
            }

            App.UI.Modal.confirm('¿Descargar la guía?',
                'El archivo XMLTV puede ser grande (10-80 MB) y su descarga\n' +
                'puede tardar varios minutos. ¿Seguimos?',
                { okText: 'Descargar' })
                .then(function (yes) {
                    if (!yes) { return; }
                    App.UI.Loading.show('Preparando la guía...', { delay: 0 });

                    App.Content.allEpgChannelIds().then(function (ids) {
                        return App.EPG.loadXmltv(url, {
                            channelIds: ids,
                            onStatus: function (t) { App.UI.Loading.setProgress(t); }
                        });
                    }).then(function (meta) {
                        App.UI.Loading.hide(true);
                        App.UI.Toast.success('Guía cargada: ' + meta.channels + ' canales,  ' +
                                             meta.programmes + ' programas');
                        refreshRows(true);
                    }, function (err) {
                        App.UI.Loading.hide(true);
                        var e = App.AppError.wrap(err);
                        App.UI.Modal.alert('No se pudo cargar la guía',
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
