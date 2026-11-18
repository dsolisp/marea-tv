/* ============================================================
   views/login.js
   Pantalla de ingreso. Solo Xtream Codes:
   direccion del servidor + usuario + contrasena.

   La contrasena se oculta por defecto; la fila "Mostrar contrasena"
   la muestra y la vuelve a ocultar.

   NOTA: este archivo no trae ninguna direccion real ni cuenta de
   ejemplo; los textos de ayuda usan http://SERVIDOR:PUERTO.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var log = App.Logger.get('Login');

    App.Views = App.Views || {};

    App.Views.login = function () {
        var android = !!(App.Android && App.Android.available());
        var root, card, actions;
        var f = {};                 /* campos */
        var showPassRow = null;
        var editingId = null;       /* lista que se esta editando (null si es nueva) */
        var isAddMode = false;

        function buildPane() {
            var p = U.el('div', 'login__pane is-active');
            p.setAttribute('data-pane', 'xtream');

            f.host = App.UI.Field.create({
                label: 'Dirección del servidor',
                placeholder: 'http://SERVIDOR:PUERTO',
                hint: 'Ejemplo: http://mi-servidor:8080  (si no escribes http:// se agrega solo)',
                name: 'host',
                isDefault: true
            });

            f.username = App.UI.Field.create({
                label: 'Usuario',
                placeholder: 'USUARIO',
                name: 'username'
            });

            f.password = App.UI.Field.create({
                label: 'Contraseña',
                placeholder: 'CONTRASEÑA',
                type: 'password',
                name: 'password',
                onSubmit: function () { submit(); }
            });

            p.appendChild(f.host.root);
            p.appendChild(f.username.root);
            p.appendChild(f.password.root);

            /* Fila para mostrar u ocultar la contrasena (sin emoji) */
            showPassRow = U.el('div', 'btn btn--ghost btn--block login__toggle');
            var lbl = U.el('span', '', 'Mostrar contraseña');
            showPassRow.appendChild(lbl);
            App.Nav.bind(showPassRow, function () {
                var nowSecret = !f.password.isSecret();
                f.password.setSecret(nowSecret);
                lbl.textContent = nowSecret ? 'Mostrar contraseña' : 'Ocultar contraseña';
            });
            p.appendChild(showPassRow);

            return p;
        }

        function buildActions() {
            actions = U.el('div', 'login__actions');

            var connect = U.el('button', 'btn btn--primary', 'Conectar');
            App.Nav.bind(connect, submit);

            var help = U.el('button', 'btn', 'Ayuda');
            App.Nav.bind(help, showHelp);

            actions.appendChild(connect);
            actions.appendChild(help);
            return actions;
        }

        function showHelp() {
            App.UI.Modal.alert(
                'Ayuda de conexión',
                '1) Entra a un campo y pulsa OK: se abre el teclado del TV.\n' +
                '2) Escribe la dirección con el puerto, por ejemplo:\n' +
                '     http://mi-servidor:8080\n' +
                '3) Usuario y contraseña son los que te dio tu proveedor.\n\n' +
                'Si no los tienes a mano, pídelos a quien te dio el servicio.\n' +
                (android ? 'Pulsa OK en un campo para escribir con el teclado del TV.' :
                    'Tip: desde el teléfono puedes escribir en el TV con la app\n' +
                    'SmartThings (elige tu TV y toca el ícono del teclado).')
            );
        }

        /* ---------------- Validacion e ingreso ---------------- */

        function validate() {
            var errors = [];

            f.host.markInvalid(false);
            f.username.markInvalid(false);
            f.password.markInvalid(false);

            if (!f.host.getValue()) {
                errors.push('La dirección del servidor no puede quedar vacía.');
                f.host.markInvalid(true);
            } else if (!/^(https?:\/\/)?[^\s\/]+/.test(f.host.getValue())) {
                errors.push('La dirección del servidor no es válida.');
                f.host.markInvalid(true);
            }
            if (!f.username.getValue()) {
                errors.push('El usuario no puede quedar vacío.');
                f.username.markInvalid(true);
            }
            if (!f.password.getValue()) {
                errors.push('La contraseña no puede quedar vacía.');
                f.password.markInvalid(true);
            }
            return errors;
        }

        function submit() {
            var errors = validate();
            if (errors.length) {
                App.UI.Modal.alert('Faltan datos', errors.join('\n'));
                return;
            }

            var profile = {
                id: editingId,
                name: f.name.getValue(),
                type: 'xtream',
                host: f.host.getValue(),
                username: f.username.getValue(),
                password: f.password.getValue()
            };

            App.UI.Loading.show('Verificando cuenta...', { delay: 0 });

            /* Si es una cuenta nueva y falla, se borra el registro a medias
               (abajo). Si se estaba editando una cuenta que ya funcionaba,
               no se toca para poder volver a ella. */
            var wasNew = !editingId;
            App.Profile.save(profile);
            editingId = App.Profiles.activeId();   /* reintentar no crea copias */
            App.Favorites.invalidate();
            App.History.invalidate();

            App.Content.init().then(function () {
                return App.Xtream.login();
            }).then(function (res) {
                App.Profile.setUserInfo(res.userInfo);
                App.UI.Loading.setMessage('Preparando la lista de canales...');
                /* Traer las categorias antes acelera la pantalla de inicio */
                return App.Content.getLiveCategories(true).then(function () { return res; },
                    function () { return res; });
            }).then(function () {
                App.UI.Loading.hide(true);
                App.UI.Toast.success('Conexión correcta, lista guardada');
                App.Router.reset('home');
            }, function (err) {
                App.UI.Loading.hide(true);
                onLoginError(App.AppError.wrap(err), wasNew);
            });
        }

        function onLoginError(e, wasNew) {
            log.error('no se pudo ingresar', e.code, e.detail);

            /* Se quita la seleccion activa para que la app no intente abrir
               con una cuenta que no responde. */
            var newId = App.Profiles.activeId();
            App.Profile.logout();
            if (wasNew && newId) {
                App.Profiles.remove(newId);
                editingId = null;
            }

            var extra = '';
            if (e.code === App.ERR.NETWORK || e.code === App.ERR.OFFLINE) {
                extra = '\n\nRevisa:\n' +
                        '  • ¿El televisor tiene internet?\n' +
                        '  • ¿La dirección y el puerto del servidor están bien?\n' +
                        '  • ¿La dirección va con http:// o con https://?';
            } else if (e.code === App.ERR.AUTH) {
                extra = '\n\nRevisa mayúsculas y minúsculas del usuario y la contraseña, e inténtalo otra vez.';
            } else if (e.code === App.ERR.PARSE) {
                extra = '\n\nPuede que la dirección no sea un panel Xtream Codes.';
            } else if (e.code === App.ERR.EMPTY) {
                extra = '\n\nLa lista se ve vacía. Revisa la dirección y que tu cuenta esté activa.';
            }

            App.UI.Modal.retry('No se pudo conectar', e.message + extra)
                .then(function (choice) {
                    if (choice === 'retry') { submit(); }
                    else if (f.host) { f.host.focusBox(); }
                });
        }

        /* ---------------- Vista ---------------- */
        return {
            id: 'login',
            title: 'Ingresar',

            mount: function (container, params) {
                root = container;

                /* Dos columnas: a la izquierda la marca y las ayudas, a la
                   derecha el formulario. En una sola columna la tarjeta era
                   mas alta que la pantalla y se cortaba el boton Conectar. */
                var wrap = U.el('div', 'login');
                card = U.el('div', 'login__card login__card--split');
                var aside = U.el('div', 'login__aside');
                var main = U.el('div', 'login__main');

                var brand = U.el('div', 'login__brand');

                /* Icono de la app. Si no carga, queda el degradado de marca. */
                var logoBox = U.el('div', 'login__logo');
                logoBox.appendChild(U.el('span', 'login__logo-mark', 'M'));
                var logoImg = U.el('img', 'login__logo-img');
                logoImg.setAttribute('src', 'assets/icon.png');
                logoImg.setAttribute('alt', 'Marea');
                logoImg.onerror = function () {
                    if (logoImg.parentNode) { logoImg.parentNode.removeChild(logoImg); }
                };
                logoBox.appendChild(logoImg);
                brand.appendChild(logoBox);

                var word = U.el('div', 'login__wordmark');
                word.appendChild(U.el('div', 't-brand', 'Marea'));
                word.appendChild(U.el('div', 'login__wordmark-sub', 'TV'));
                brand.appendChild(word);
                aside.appendChild(brand);
                aside.appendChild(U.el('div', 'login__sub',
                    'Empieza con los datos de tu cuenta. Se guardan solo en este televisor.'));

                /* Escribir direcciones largas con el control remoto es lento.
                   Samsung permite usar el telefono como teclado (SmartThings);
                   es una funcion del TV, no hace falta codigo extra. */
                aside.appendChild(U.el('div', 'login__tip',
                    android ? 'Pulsa OK en un campo para abrir el teclado del TV. Pulsa Atrás para cerrarlo y seguir con el control.' :
                        'Tip: puedes escribir desde el teléfono. Entra a un campo y pulsa OK ' +
                        'y luego, en la app SmartThings del teléfono, elige tu TV ' +
                        'y toca el ícono del teclado.'));
                /* Cada reinstalacion borra las cuentas guardadas; dejar los
                   datos una vez en el archivo de cuentas lo resuelve
                   (services/presets.js). */
                aside.appendChild(U.el('div', 'login__tip login__tip--info',
                    android ? 'Las actualizaciones conservan tus cuentas. Antes de desinstalar, guardá un respaldo desde Ajustes.' :
                        'Para no reescribir tus datos en cada instalación, déjalos ' +
                        'una sola vez en el archivo cuentas.txt de la carpeta. La app ' +
                        'los agrega sola cada vez que se instala.'));
                aside.appendChild(U.el('div', 'login__note',
                    'Esta app no entrega canales ni contenido: solo abre tu cuenta ' +
                    'y reproduce las señales a las que tienes derecho.'));
                card.appendChild(aside);

                /* Nombre de la lista: con este nombre aparece en la lista */
                f.name = App.UI.Field.create({
                    label: 'Nombre de la lista',
                    placeholder: 'Ejemplo: Cuenta de casa',
                    hint: 'Si lo dejas vacío se usa el usuario de la cuenta.',
                    name: 'name'
                });
                main.appendChild(f.name.root);
                main.appendChild(buildPane());
                main.appendChild(buildActions());
                card.appendChild(main);
                wrap.appendChild(card);
                root.appendChild(wrap);

                /* Barra de pistas */
                var hints = U.el('div', 'hintbar');
                hints.innerHTML =
                    '<span class="hint"><span class="hint__key">OK</span> Editar texto</span>' +
                    '<span class="hint"><span class="hint__key">◀ ▶ ▲ ▼</span> Moverse</span>' +
                    '<span class="hint"><span class="hint__key">RETURN</span> Atrás / Cerrar teclado</span>';
                root.appendChild(hints);

                /* Tres modos:
                     params.editId   -> editar una lista guardada
                     params.mode=add -> formulario vacio para una lista nueva
                     (sin parametros) -> editar la cuenta activa (primer arranque) */
                isAddMode = !!(params && params.mode === 'add');
                editingId = (params && params.editId) || null;

                var p = null;
                if (editingId) {
                    p = App.Profiles.get(editingId);
                } else if (!isAddMode) {
                    p = App.Profile.get();
                    if (p) { editingId = App.Profiles.activeId(); }
                }

                if (p) {
                    f.name.setValue(p.name || '');
                    f.host.setValue(p.host || '');
                    f.username.setValue(p.username || '');
                    f.password.setValue(p.password || '');
                }

                App.Nav.focus(f.host.box);
            },

            /* Pantalla inicial: Back abre el aviso de salida (lo maneja Router) */
            onBack: function () { return false; },

            unmount: function () {
                f = {};
                editingId = null;
            }
        };
    };
})(window.App = window.App || {});
