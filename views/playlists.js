/* ============================================================
   views/playlists.js
   MIS LISTAS  -  varias cuentas Xtream guardadas, cambiar entre ellas

   Izquierda : cuentas guardadas (+ la fila "Agregar lista")
   Derecha   : datos de la cuenta elegida + CODIGO QR

   PARA QUE SIRVE EL QR
   Al escanearlo con el telefono se pasa la direccion de la cuenta, para
   llevarla a otro equipo o como respaldo. Para cuentas Xtream se arma el
   enlace estandar get.php (funciona en cualquier reproductor IPTV).

   OJO: el QR lleva usuario y contrasena; por eso la pantalla lo avisa.

   Control remoto:
     OK       abrir esta cuenta
     ▶ / ▼    abren la barra de acciones (agregar, editar, borrar) con flechas + OK
     VERDE / AMARILLO / ROJO siguen funcionando como atajo
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    var log = App.Logger.get('Playlists');

    App.Views = App.Views || {};

    App.Views.playlists = function () {
        var root, listHost, sideEl, headEl;
        var list = null;
        var rows = [];
        var destroyed = false;

        /* ---------------- Satir cizimi ---------------- */

        function createRow(node) {
            node.style.height = U.rem(6) + 'px';
            var texts = U.el('div', 'ch__texts');
            var r = node.__r = {
                glyph: U.el('span', 'srow__glyph'),
                name: U.el('div', 'ch__name'),
                sub: U.el('div', 'ch__epg'),
                mark: U.el('span', 'ch__fav')
            };
            texts.appendChild(r.name);
            texts.appendChild(r.sub);
            node.appendChild(r.glyph);
            node.appendChild(texts);
            node.appendChild(r.mark);
        }

        function updateRow(node, item) {
            var r = node.__r;

            if (item.__add) {
                r.glyph.textContent = '➕';
                r.name.textContent = 'Agregar lista';
                r.sub.textContent = 'Agrega una cuenta Xtream Codes';
                r.mark.textContent = '';
                return;
            }

            r.glyph.textContent = '🔑';
            r.name.textContent = item.name;
            r.sub.textContent = item.host + '  •  ' + item.username;
            r.mark.textContent = (item.id === App.Profiles.activeId()) ? '✔' : '';
        }

        /* ---------------- Sag panel ---------------- */

        function showSide(item) {
            U.empty(sideEl);
            if (!item) { return; }

            if (item.__add) {
                var e = U.el('div', 'empty');
                e.appendChild(U.el('div', 'empty__icon', '➕'));
                e.appendChild(U.el('div', 'empty__title', 'Agregar lista'));
                e.appendChild(U.el('div', 'empty__desc',
                    'Guarda varias cuentas Xtream y cambia de una a otra con una tecla. ' +
                    'Quedan guardadas en el televisor.'));
                sideEl.appendChild(e);
                return;
            }

            sideEl.appendChild(U.el('div', 'col__head', item.name));

            var info = {};
            info['Servidor'] = item.host;
            info['Usuario'] = item.username;
            info['Agregada'] = U.ddmmyyyy(new Date(item.createdAt));
            info['Estado'] = (item.id === App.Profiles.activeId()) ? 'Activa' : 'Guardada';

            if (item.id === App.Profiles.activeId()) {
                var ui = App.Profile.getUserInfo();
                if (ui && ui.expiresText) { info['Vence'] = ui.expiresText; }
            }

            for (var k in info) {
                if (!Object.prototype.hasOwnProperty.call(info, k)) { continue; }
                var row = U.el('div', 'info-row');
                row.appendChild(U.el('span', 'info-row__k', k));
                row.appendChild(U.el('span', 'info-row__v', String(info[k])));
                sideEl.appendChild(row);
            }

            renderQr(item);
        }

        function renderQr(item) {
            var url = App.Profiles.shareUrl(item.id);

            var box = U.el('div', 'qr-box');
            sideEl.appendChild(box);

            if (!url) {
                box.appendChild(U.el('div', 't-sm', 'No se pudo generar un enlace para compartir esta lista.'));
                return;
            }

            box.appendChild(U.el('div', 'side__sec', 'Pasar al teléfono'));

            var canvasWrap = U.el('div', 'qr-box__code');
            box.appendChild(canvasWrap);

            try {
                App.UI.QRCode.render(canvasWrap, url, {
                    size: U.rem(15),
                    level: 'L',          /* dusuk ECC -> uzun URL'de daha kucuk kod */
                    margin: 3
                });
            } catch (e) {
                log.warn('QR no generado', e && e.message);
                U.empty(canvasWrap);
                canvasWrap.appendChild(U.el('div', 't-sm c-danger',
                    'La dirección es muy larga para el código QR.'));
                return;
            }

            box.appendChild(U.el('div', 't-xs',
                'Escanea con la camara del telefono. La dirección de la lista pasa a tu telefono;  ' +
                'puedes guardarlo para usarlo en otro equipo o como respaldo.'));
            box.appendChild(U.el('div', 't-xs c-gold',
                '⚠  Este código incluye tu usuario y contraseña. No lo compartas.'));
        }

        /* ---------------- Veri ---------------- */

        function reload(keepIndex) {
            var idx = keepIndex && list ? list.getIndex() : 0;
            rows = [{ __add: true }].concat(App.Profiles.list());
            headEl.textContent = 'LISTAS  (' + (rows.length - 1) + ')';
            list.setItems(rows, { index: Math.min(idx, rows.length - 1), silent: true,
                                  keepScroll: !!keepIndex });
            showSide(rows[Math.min(idx, rows.length - 1)]);
        }

        /* ---------------- Eylemler ---------------- */

        function onSelect(item) {
            if (item.__add) {
                App.Router.go('login', { mode: 'add' });
                return;
            }
            if (item.id === App.Profiles.activeId() && App.Content.sourceType()) {
                App.UI.Toast.info('Esta lista ya está activa');
                return;
            }
            activate(item);
        }

        function activate(item) {
            App.UI.Loading.show('"' + item.name + '" cargando...', { delay: 0 });

            App.Profiles.setActive(item.id);
            App.EPG.clear();

            App.Content.init({
                onStatus: function (t) { App.UI.Loading.setProgress(t); }
            }).then(function () {
                if (App.Content.sourceType() !== 'xtream') { return null; }
                return App.Xtream.login().then(function (res) {
                    App.Profile.setUserInfo(res.userInfo);
                }, function (err) {
                    /* Dogrulama basarisiz olsa da onbellekten calisabiliriz */
                    log.warn('verificación fallida', App.AppError.wrap(err).code);
                    throw err;
                });
            }).then(function () {
                App.UI.Loading.hide(true);
                App.UI.Toast.success(item.name + ' activada');
                App.Router.reset('home');
            }, function (err) {
                App.UI.Loading.hide(true);
                var e = App.AppError.wrap(err);
                App.UI.Modal.choose('No se pudo abrir la lista', [
                    { label: 'Editar datos', value: 'edit', icon: '✏' },
                    { label: 'Reintentar', value: 'retry', icon: '🔄' },
                    { label: 'Cancelar', value: 'cancel', icon: '✖' }
                ], { message: item.name + '\n\n' + e.message }).then(function (c) {
                    if (c === 'edit') { App.Router.go('login', { editId: item.id }); }
                    else if (c === 'retry') { activate(item); }
                    else { reload(true); }
                });
            });
        }

        function editCurrent() {
            var item = list.getItem();
            if (!item || item.__add) { return; }
            App.Router.go('login', { editId: item.id });
        }

        function deleteCurrent() {
            var item = list.getItem();
            if (!item || item.__add) { return; }

            App.UI.Modal.confirm('¿Borrar la lista?',
                item.name + '\n\nSe borrarán los datos guardados y la cache de esta lista.\n' +
                'Tus favoritos y tu historial se mantienen.',
                { danger: true, okText: 'Borrar' })
                .then(function (yes) {
                    if (!yes) { return; }
                    var wasActive = (item.id === App.Profiles.activeId());
                    App.Profiles.remove(item.id);
                    App.UI.Toast.info(item.name + ' eliminada');

                    if (wasActive) {
                        var remaining = App.Profiles.list();
                        if (remaining.length) {
                            activate(remaining[0]);
                        } else {
                            App.Router.reset('login');
                        }
                        return;
                    }
                    reload(true);
                });
        }

        var onProfilesChange = function () { if (!destroyed) { reload(true); } };

        return {
            id: 'playlists',
            title: 'Mis listas',

            mount: function (container) {
                root = container;
                destroyed = false;

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '📄 Mis listas'));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                root.appendChild(bar);

                var body = U.el('div', 'body');
                var cols = U.el('div', 'cols');

                var colL = U.el('div', 'col');
                colL.style.flex = '0 0 52rem';
                headEl = U.el('div', 'col__head', 'LISTAS');
                colL.appendChild(headEl);
                listHost = U.el('div', 'col__body');
                colL.appendChild(listHost);
                cols.appendChild(colL);

                var colR = U.el('div', 'col fill');
                colR.appendChild(U.el('div', 'col__head', 'INFORMACIÓN'));
                var sideBody = U.el('div', 'col__body');
                sideEl = U.el('div', 'side');
                sideBody.appendChild(sideEl);
                colR.appendChild(sideBody);
                cols.appendChild(colR);

                body.appendChild(cols);
                root.appendChild(body);

                /* --- Acciones ---
                   ▶ / ▼ al final de la lista abren la barra; OK ejecuta;
                   ▲ vuelve a la lista. Los colores siguen siendo atajos. */
                App.UI.ActionBar.render(root, [
                    { key: KEY.GREEN, label: 'Agregar otra lista',
                      run: function () { App.Router.go('login', { mode: 'add' }); } },
                    { key: KEY.YELLOW, label: 'Editar esta lista',
                      enabled: function () { return !!(list && list.getItem()); },
                      run: editCurrent },
                    { key: KEY.RED, label: 'Borrar esta lista',
                      enabled: function () { return !!(list && list.getItem()); },
                      run: deleteCurrent }
                ], { help: '▶ / ▼  abrir     ◀ ▶  mover     OK  elegir     ▲  volver' });

                list = App.UI.VirtualList.create({
                    container: listHost,
                    itemHeight: U.rem(6),
                    create: createRow,
                    update: updateRow,
                    onFocusChange: showSide,
                    onSelect: onSelect,
                    onEdge: function (dir) {
                        /* ▶ / ▼ abren la barra de acciones */
                        if (dir === 'right' || dir === 'down') { return App.UI.ActionBar.focus(0); }
                        return false;
                    }
                });

                App.Nav.bind(listHost, function () { list.select(); }, {
                    onFocus: function () { list.setActive(true); },
                    onBlur: function () { list.setActive(false); },
                    isDefault: true
                });

                App.Bus.on('profiles:change', onProfilesChange);

                reload(false);
                App.Nav.focus(listHost);
                list.setActive(true);
            },

            onResume: function () { reload(true); },

            onKey: function (code) {
                if (code === KEY.GREEN) { App.Router.go('login', { mode: 'add' }); return true; }
                if (code === KEY.YELLOW) { editCurrent(); return true; }
                if (code === KEY.RED) { deleteCurrent(); return true; }
                return false;
            },

            unmount: function () {
                destroyed = true;
                App.UI.ActionBar.destroy();
                App.Bus.off('profiles:change', onProfilesChange);
                if (list) { list.destroy(); }
                list = null;
            }
        };
    };
})(window.App = window.App || {});
