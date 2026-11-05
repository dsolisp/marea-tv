/* ============================================================
   views/opensubtitles.js
   ALTYAZI SERVISI AYARLARI (OpenSubtitles)

   Kullanicidan API anahtari ve hesap bilgilerini alir.
   Anahtar UYGULAMAYA GOMULU DEGILDIR: servisin kullanim sartlari
   her uygulamanin kendi anahtarini kullanmasini gerektirir ve
   indirme kotasi anahtarin sahibine yazilir.

   Bilgiler yalnizca bu televizyonda saklanir; sifre
   App.Storage.setSecret() ile gizlenir.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    var log = App.Logger.get('OpenSubsView');

    App.Views = App.Views || {};

    var LANGS = [
        { code: 'es', label: 'Español' },
        { code: 'en', label: 'Inglés' },
        { code: 'pt', label: 'Portugués' },
        { code: 'fr', label: 'Francés' },
        { code: 'de', label: 'Alemán' },
        { code: 'ar', label: 'Árabe' },
        { code: 'ru', label: 'Ruso' }
    ];

    App.Views.opensubtitles = function () {
        var root, f = {}, langRow = null, langIndex = 0;

        function currentLang() { return LANGS[langIndex].code; }

        function setLangFromCode(code) {
            for (var i = 0; i < LANGS.length; i++) {
                if (LANGS[i].code === code) { langIndex = i; return; }
            }
            langIndex = 0;
        }

        function paintLang() {
            if (langRow) {
                langRow.childNodes[1].textContent = LANGS[langIndex].label;
            }
        }

        function cycleLang() {
            langIndex = (langIndex + 1) % LANGS.length;
            paintLang();
        }

        function save() {
            if (!f.apiKey.getValue()) {
                App.UI.Modal.alert('Hace falta la clave de API',
                    'Para buscar subtítulos hace falta una API key de OpenSubtitles.\n\n' +
                    'Como obtenerla:\n\n' +
                    '1. Crea una cuenta gratis en opensubtitles.com\n' +
                    '2. Entra y ve a Mi cuenta > API Consumers\n' +
                    '3. Crea una key con "New Consumer"\n' +
                    '4. Pega aquí la clave que aparece');
                return;
            }

            App.OpenSubtitles.saveConfig({
                apiKey: f.apiKey.getValue(),
                username: f.username.getValue(),
                password: f.password.getValue(),
                language: currentLang()
            });

            /* Hesap girilmediyse de calisir; yalnizca kota daha dusuktur. */
            if (!App.OpenSubtitles.hasAccount()) {
                App.UI.Toast.success(
                    'Guardado. Ya puedes descargar subtítulos desde el reproductor: ' +
                    'abre las acciones con ▼ (en vivo ◀ ▶) y elige Subtítulos. ' +
                    '(Si agregas usuario y contraseña, tu cuota diaria sube.)', 7000);
                App.Router.back();
                return;
            }

            App.UI.Loading.show('Verificando cuenta...', { delay: 0 });
            App.OpenSubtitles.login(true).then(function () {
                App.UI.Loading.hide(true);
                App.UI.Toast.success('Cuenta de OpenSubtitles verificada');
                App.Router.back();
            }, function (err) {
                App.UI.Loading.hide(true);
                var e = App.AppError.wrap(err);
                App.UI.Modal.alert('No se pudo validar',
                    e.message + '\n\n' +
                    'Revisa la API key, el usuario y la contraseña.' +
                    (e.detail ? '\n\n(' + e.detail + ')' : ''));
            });
        }

        function clearAll() {
            App.UI.Modal.confirm('¿Borrar los datos?',
                'Se borrarán la API key, el usuario y la contraseña.',
                { danger: true, okText: 'Borrar' }).then(function (yes) {
                    if (!yes) { return; }
                    App.OpenSubtitles.clearConfig();
                    App.UI.Toast.info('Datos del servicio de subtítulos borrados');
                    App.Router.back();
                });
        }

        return {
            id: 'opensubtitles',
            title: 'Servicio de subtítulos',

            mount: function (container) {
                root = container;

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '💬 Servicio de subtítulos'));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                root.appendChild(bar);

                /* Iki kolonlu kart (giris ekraniyla ayni duzen): solda
                   aciklama, sagda form. Tek kolonda kart ekrana sigmiyordu. */
                var wrap = U.el('div', 'login');
                var card = U.el('div', 'login__card login__card--split');
                var aside = U.el('div', 'login__aside');
                var main = U.el('div', 'login__main');

                aside.appendChild(U.el('div', 't-h1', 'OpenSubtitles'));
                aside.appendChild(U.el('div', 'login__sub',
                    'Si el subtítulo que trae el video falla o falta, la app baja otro. ' +
                    'Con la clave de API basta, se pide una sola vez y queda guardada ' +
                    'en este televisor.'));

                aside.appendChild(U.el('div', 'login__tip',
                    'Cómo obtener la clave (una sola vez, gratis): en opensubtitles.com ' +
                    'crea una cuenta > Mi cuenta > API Consumers > "New Consumer" y copia la ' +
                    'clave aquí. Usuario y contraseña son opcionales; si los pones, sube ' +
                    'tu cuota diaria de descargas.'));
                card.appendChild(aside);

                f.apiKey = App.UI.Field.create({
                    label: 'Clave de API',
                    placeholder: 'OpenSubtitles API key',
                    isDefault: true
                });
                f.username = App.UI.Field.create({
                    label: 'Usuario  -  opcional',
                    placeholder: 'tu usuario de opensubtitles.com',
                    hint: 'Puedes dejarlo vacío. Si lo llenas, sube tu cuota diaria de descargas.'
                });
                f.password = App.UI.Field.create({
                    label: 'Contraseña  -  opcional',
                    placeholder: 'Tu contraseña',
                    type: 'password',
                    onSubmit: save
                });

                main.appendChild(f.apiKey.root);
                main.appendChild(f.username.root);
                main.appendChild(f.password.root);

                /* Sifreyi goster/gizle */
                var eyeRow = U.el('div', 'btn btn--ghost btn--block login__toggle');
                var eyeLbl = U.el('span', '', '👁  Mostrar contraseña');
                eyeRow.appendChild(eyeLbl);
                App.Nav.bind(eyeRow, function () {
                    var secret = !f.password.isSecret();
                    f.password.setSecret(secret);
                    eyeLbl.textContent = secret ? '👁  Mostrar contraseña' : '🙈  Ocultar contraseña';
                });
                main.appendChild(eyeRow);

                /* Arama dili (OK ile siradaki dile gecer) */
                langRow = U.el('div', 'srow');
                var langText = U.el('div', 'srow__text');
                langText.appendChild(U.el('div', 'srow__title', 'Idioma de subtítulos'));
                langText.appendChild(U.el('div', 'srow__desc', 'OK para cambiar'));
                langRow.appendChild(langText);
                langRow.appendChild(U.el('div', 'srow__value', ''));
                App.Nav.bind(langRow, cycleLang);
                main.appendChild(langRow);

                /* Dugmeler */
                var actions = U.el('div', 'login__actions');
                var btnSave = U.el('button', 'btn btn--primary', 'Guardar y verificar');
                App.Nav.bind(btnSave, save);
                var btnClear = U.el('button', 'btn btn--danger', 'Borrar datos');
                App.Nav.bind(btnClear, clearAll);
                actions.appendChild(btnSave);
                actions.appendChild(btnClear);
                main.appendChild(actions);

                card.appendChild(main);
                wrap.appendChild(card);
                root.appendChild(wrap);

                var hints = U.el('div', 'hintbar');
                hints.innerHTML =
                    '<span class="hint"><span class="hint__key">OK</span> Editar texto</span>' +
                    '<span class="hint"><span class="hint__key">RETURN</span> Atrás</span>';
                root.appendChild(hints);

                /* Kayitli degerleri doldur */
                var cfg = App.OpenSubtitles.getConfig();
                f.apiKey.setValue(cfg.apiKey);
                f.username.setValue(cfg.username);
                f.password.setValue(cfg.password);
                setLangFromCode(cfg.language);
                paintLang();

                App.Nav.focus(f.apiKey.box);
            },

            onKey: function () { return false; },

            unmount: function () { f = {}; langRow = null; }
        };
    };
})(window.App = window.App || {});
