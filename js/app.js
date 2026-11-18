/* ============================================================
   js/app.js  -  UYGULAMA BASLATICI

   Sirasiyla:
     1. Ayarlari uygula (gunluk seviyesi vb.)
     2. Kumanda tuslarini kaydet (tizen.tvinputdevice)
     3. Ekranlari (view) router'a tanit
     4. Global tus yonlendiricisini kur
     5. Uygulama yasam dongusu olaylarini bagla
     6. Kayitli profil varsa ana ekrani, yoksa giris ekranini ac
   ============================================================ */
(function (App) {
    'use strict';

    var log = App.Logger.get('App');
    var U = App.Utils;
    var KEY = App.Keys.KEY;

    var booted = false;

    /* ============================================================
       ACILIS GORSELI
       Quien pinta y quita la pantalla de apertura es js/ui/splash.js;
       aqui solo se le va diciendo en que etapa esta el arranque y con
       que porcentaje real. Antes esta pantalla se quitaba sola a los N
       segundos, igual si estaba bajando la lista que si estaba colgada:
       el usuario no tenia forma de saber cual de los dos era.
       ============================================================ */
    function hideSplash(immediate) {
        App.Splash.hide(immediate);
    }

    /* ============================================================
       1) GLOBAL TUS YONLENDIRICISI
       Tek bir keydown dinleyicisi vardir; tus su sirayla denenir:
         a) TV klavyesi (IME) acikken -> hicbir sey yapma
         b) Modal acikken             -> Modal.onKey()
         c) Aktif view.onKey()
         d) Odakli sanal liste.onKey()
         e) Varsayilan gezinme (Nav.move / Nav.activate / Router.back)
       ============================================================ */
    function onKeyDown(e) {
        var code = e.keyCode;

        /* (0) Acilis gorseli acikken ilk tus YALNIZCA gorseli kapatir;
               arkadaki ekrana gecmez (yanlislikla bir sey secilmesin). */
        if (App.Splash.visible()) {
            App.Splash.onKey();
            e.preventDefault();
            return;
        }

        /* (a) Metin girisi yapiliyor: tuslar TV klavyesine aittir.
               ui/field.js kendi keydown dinleyicisiyle Enter/Back'i yonetir. */
        if (App.UI.Field.isEditing()) { return; }

        /* (b) Modal her seyin onunde */
        if (App.UI.Modal.isOpen()) {
            App.UI.Modal.onKey(code);
            e.preventDefault();
            return;
        }

        /* Yukleniyor ekrani acikken yalnizca Back calissin (iptal hissi) */
        if (App.UI.Loading.isVisible() && code !== KEY.BACK && code !== KEY.EXIT) {
            e.preventDefault();
            return;
        }

        /* (c) Aktif ekran */
        var view = App.Router.currentView();
        if (view && typeof view.onKey === 'function') {
            var handled = false;
            try { handled = view.onKey(code, e) === true; }
            catch (err) { log.error('view.onKey', err && err.message); }
            if (handled) { e.preventDefault(); return; }
        }

        /* (d) Odakli sanal liste / izgara kendi gezinmesini yapar */
        var focused = App.Nav.get();
        if (focused && focused.__vlist) {
            try {
                if (focused.__vlist.onKey(code, e) === true) { e.preventDefault(); return; }
            } catch (err2) { log.error('vlist.onKey', err2 && err2.message); }
        }

        /* (e) Varsayilan gezinme */
        switch (code) {
            case KEY.LEFT:  App.Nav.move('left');  e.preventDefault(); break;
            case KEY.RIGHT: App.Nav.move('right'); e.preventDefault(); break;
            case KEY.UP:    App.Nav.move('up');    e.preventDefault(); break;
            case KEY.DOWN:  App.Nav.move('down');  e.preventDefault(); break;

            case KEY.ENTER:
                App.Nav.activate();
                e.preventDefault();
                break;

            case KEY.BACK:
                App.Router.back();
                e.preventDefault();
                break;

            case KEY.EXIT:
                App.Router.confirmExit();
                e.preventDefault();
                break;

            default:
                /* Islenmeyen tuslar TV'ye birakilir (ses, guc vb.) */
                break;
        }
    }

    /* ============================================================
       2) UYGULAMA YASAM DONGUSU
       ============================================================ */
    function bindLifecycle() {
        /* Uygulama arka plana alindiginda AVPlay'i durdur.
           config.xml'de background-support="disable" oldugu icin TV
           video kaynagini geri ister; durdurmazsak sonraki acilista
           "resource limit" hatasi alinir. */
        document.addEventListener('visibilitychange', function () {
            if (document.hidden && !(App.Android && App.Android.available())) {
                log.info('app en segundo plano: se detiene el reproductor');
                try { App.Player.stop(); } catch (e) { }
            }
        });

        window.addEventListener('beforeunload', function () {
            try { App.Player.dispose(); } catch (e) { }
            try { App.Keys.unregister(); } catch (e2) { }
        });

        /* Ag durumu degisimi */
        window.addEventListener('offline', function () {
            App.UI.Toast.error('Se cortó la conexión a internet');
        });
        window.addEventListener('online', function () {
            App.UI.Toast.success('Volvió la conexión a internet');
        });

        /* Yakalanmamis hatalar uygulamayi COKERTMESIN */
        window.onerror = function (msg, src, line, col, err) {
            log.error('ERROR NO CAPTURADO:', msg, '@', (src || '').split('/').pop() + ':' + line);
            try { App.UI.Toast.error('Ocurrió un error inesperado'); } catch (e) { }
            return true;   /* varsayilan tarayici davranisini engelle */
        };

        window.addEventListener('unhandledrejection', function (ev) {
            var e = App.AppError.wrap(ev.reason);
            log.error('ERROR DE PROMESA NO MANEJADA:', e.code, e.detail);
            ev.preventDefault();
        });
    }

    /* ============================================================
       3) EKRAN KAYITLARI
       ============================================================ */
    function registerViews() {
        var names = ['login', 'playlists', 'home', 'live', 'movies', 'series', 'seriesDetail',
                     'favorites', 'recent', 'search', 'settings', 'opensubtitles', 'player'];
        for (var i = 0; i < names.length; i++) {
            var n = names[i];
            if (App.Views[n]) {
                App.Router.register(n, App.Views[n]);
            } else {
                log.error('view no encontrado:', n);
            }
        }
        log.info(names.length + ' pantalla guardada');
    }

    /* ============================================================
       4) ACILIS AKISI
       ============================================================ */
    function start() {
        /* Once proje klasorundeki hesaplar.txt okunur. Dosya her build'e
           girdigi icin, Tizen yeniden kurulumda kayitli playlistleri
           silse bile hesap burada kendiliginden geri eklenir ve giris
           ekrani hic gorunmez. Dosya yoksa/bossa hicbir sey yapmaz. */
        App.Splash.stage('cuentas');
        return App.Presets.load().then(function (res) {
            App.Splash.advance();
            var done = [];
            if (res.added) { done.push(res.added === 1 ? 'cuenta agregada' : (res.added + ' cuenta agregada')); }
            if (res.subtitles) { done.push('servicio de subtítulos configurado'); }
            if (done.length) {
                App.UI.Toast.success('cuentas.txt: ' + done.join(', '), 5000);
            }
            return proceed();
        });
    }

    /**
     * Adelanta el indice de canales mientras se ve la pantalla de apertura.
     * El progreso que informa Catalog es de BAJADA (bytes del proveedor),
     * no de reloj, asi que el porcentaje significa lo que parece.
     * @returns {Promise<boolean>} true si el indice quedo listo
     */
    function prefetch() {
        if (!App.Content.supports()) { return Promise.resolve(false); }
        if (App.Catalog.get && App.Catalog.get()) {
            App.Splash.stage('canales');
            App.Splash.set(1);
            return Promise.resolve(true);
        }
        App.Splash.stage('canales');
        return App.Catalog.build(false, function (info) {
            if (info.stage === 'indice') {
                App.Splash.stage('indice');
                App.Splash.set(info.f || 0);
                return;
            }
            App.Splash.bytes(info.loaded, info.total);
        }).then(function () {
            App.Splash.stage('indice');
            App.Splash.set(1);
            return true;
        }, function (err) {
            var e = App.AppError.wrap(err);
            log.warn('el indice no se pudo adelantar en el arranque:', e.code);
            /* No deja la apertura colgada: el trabajo seguira en EN VIVO */
            App.Splash.set(1);
            return false;
        });
    }

    function proceed() {
        if (!App.Profile.isLoggedIn()) {
            log.info('no hay cuenta guardada -> pantalla de ingreso');
            App.Splash.done();
            return App.Router.reset('login');
        }

        App.UI.Loading.show('Preparando...', { delay: 0 });

        return App.Content.init({
            onStatus: function (t) { App.UI.Loading.setProgress(t); }
        }).then(function () {
            /* La lista de canales se baja AQUI, tapada por la pantalla de
               apertura. Es lo que de verdad tarda (miles de filas de un
               unico golpe) y su progreso en bytes es el numero que ve el
               usuario. Si esto falla no se corta la entrada: la pantalla
               EN VIVO lo vuelve a pedir y avisa a su manera. */
            return prefetch();
        }).then(function () {
            /* Xtream ise hesabi arka planda dogrula (bitis tarihi guncellensin).
               Basarisiz olsa bile onbellekten calismaya devam edebiliriz. */
            if (App.Content.sourceType() === 'xtream') {
                App.Xtream.login().then(function (res) {
                    App.Profile.setUserInfo(res.userInfo);
                    if (res.userInfo.daysLeft !== null && res.userInfo.daysLeft <= 3) {
                        App.UI.Toast.warn('A tu cuenta le quedan ' +
                            res.userInfo.daysLeft + ' días', 6000);
                    }
                }, function (err) {
                    var e = App.AppError.wrap(err);
                    log.warn('la verificación en segundo plano falló:', e.code);
                    if (e.code === App.ERR.AUTH || e.code === App.ERR.EXPIRED) {
                        App.UI.Modal.alert('Problema de cuenta', e.message).then(function () {
                            App.Profile.logout();
                            App.Router.reset('login');
                        });
                    } else {
                        App.UI.Toast.warn('No se llegó al servidor, seguimos con la caché');
                    }
                });
            }

            App.UI.Loading.hide(true);
            App.Splash.done();
            var startView = App.Settings.get('startupView') === 'live' ? 'live' : 'home';
            return App.Router.reset(startView);

        }, function (err) {
            App.UI.Loading.hide(true);
            var e = App.AppError.wrap(err);
            log.error('no se pudo abrir', e.code, e.detail);
            /* La barra se queda donde se paro y el motivo se lee en rojo:
               "se detuvo en el 62 % bajando la lista" es un diagnostico;
               una imagen fija no lo es. */
            App.Splash.fail(e.message);

            App.UI.Modal.choose('No se pudo iniciar', [
                { label: 'Reintentar', value: 'retry', icon: '🔄' },
                { label: 'Volver al ingreso', value: 'login', icon: '🚪' }
            ], { message: e.message }).then(function (choice) {
                if (choice === 'retry') { start(); }
                else { App.Router.reset('login'); }
            });
        });
    }

    /* ============================================================
       5) BOOT
       ============================================================ */
    function boot() {
        if (booted) { return; }
        booted = true;

        var t0 = Date.now();
        log.info('=== Marea TV iniciando ===');

        /* Ayarlar (gunluk seviyesi dahil) */
        App.Settings.apply();

        /* Pantalla de apertura con barra de progreso real. El HTML ya la
           pinta en el primer cuadro; aqui solo se enchufa al arranque. */
        App.Splash.init({ seconds: App.Settings.get('splashSeconds') });
        App.Splash.stage('entorno');

        /* Ortam bilgisi - sorun bildiriminde cok ise yarar */
        log.info('webapis:', (window.webapis ? 'SÍ' : 'NO'),
                 '| tizen:', (window.tizen ? 'SÍ' : 'NO'),
                 '| pantalla:', document.documentElement.clientWidth + 'x' +
                             document.documentElement.clientHeight);

        /* Kumanda tuslarini kaydet (medya, kanal, renk, sayi tuslari) */
        App.Keys.register();
        if (App.Android) { App.Android.init(); }

        /* Oynatici motorunu sec (AVPlay veya HTML5) */
        App.Player.init();

        /* Router + ekranlar */
        App.Router.init(document.getElementById('app'));
        registerViews();

        /* Tus ve yasam dongusu dinleyicileri */
        document.addEventListener('keydown', onKeyDown, false);
        bindLifecycle();

        /* Modal kapaninca odak kaybolmus olabilir -> ekranin ilkine don */
        App.Bus.on('modal:close', function () {
            if (!App.Nav.get()) { App.Nav.focusFirst(); }
        });

        log.info('listo (' + (Date.now() - t0) + 'ms)');
        App.Splash.advance();
        start();
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        setTimeout(boot, 0);
    } else {
        document.addEventListener('DOMContentLoaded', boot, false);
    }

    /* Tizen bazi durumlarda DOMContentLoaded'i kacirabiliyor -> guvenlik agi */
    window.addEventListener('load', function () { setTimeout(boot, 0); }, false);

    App.boot = boot;
    App.restart = start;
    App.hideSplash = hideSplash;
})(window.App = window.App || {});
