/* ============================================================
   views/recent.js
   SON IZLENENLER
   Tek listede en son izlenenden en eskiye dogru siralanir.
   Film ve bolumlerde izleme yuzdesi ve "donde quedaste" gosterilir.

   OK   -> devam et / oynat
   SARI -> kayittan sil
   MAVI -> gecmisi tamamen temizle
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    App.Views = App.Views || {};

    App.Views.recent = function () {
        var root, listHost, headEl;
        var list = null;
        var items = [];

        function timeAgo(ts) {
            var diff = Date.now() - (ts || 0);
            var min = Math.floor(diff / 60000);
            if (min < 1) { return 'hace un momento'; }
            if (min < 60) { return 'hace ' + min + ' min'; }
            var h = Math.floor(min / 60);
            if (h < 24) { return 'hace ' + h + ' h'; }
            var d = Math.floor(h / 24);
            if (d < 7) { return 'hace ' + d + ' d'; }
            return U.ddmmyyyy(new Date(ts));
        }

        function renderItem(node, item) {
            U.empty(node);
            node.style.height = U.rem(6) + 'px';

            node.appendChild(U.el('span', 'ch__num', App.Actions.typeGlyph(item.type)));

            var logo = U.el('div', 'ch__logo');
            node.appendChild(logo);
            App.UI.ImageLoader.into(logo, item.logo, U.initials(item.name));

            var texts = U.el('div', 'ch__texts');
            texts.appendChild(U.el('div', 'ch__name', item.name));

            var sub = [App.Actions.typeName(item.type), timeAgo(item.watchedAt)];
            if (item.type === 'episode' && item.season) {
                sub.splice(1, 0, 'T' + U.pad2(item.season) + 'E' + U.pad2(item.episodeNum));
            }
            if (item.type !== 'live' && item.position > 0 && item.duration > 0) {
                sub.push(U.duration(item.position) + ' / ' + U.duration(item.duration));
            }
            texts.appendChild(U.el('div', 'ch__epg', sub.join('  •  ')));

            if (item.type !== 'live' && item.duration > 0 && item.position > 0) {
                var bar = U.el('div', 'pbar');
                bar.style.marginTop = '.35rem';
                var fill = U.el('div', 'pbar__fill');
                fill.style.transform = 'scaleX(' +
                    Math.max(0, Math.min(1, item.position / item.duration)) + ')';
                bar.appendChild(fill);
                texts.appendChild(bar);
            }

            node.appendChild(texts);
            if (App.Favorites.has(item)) { node.appendChild(U.el('span', 'ch__fav', '★')); }
        }

        function reload() {
            items = App.History.list().filter(function (it) {
                return !(it && it.type === 'live' && App.Catalog.isAdultItem(it));
            });
            headEl.textContent = 'VISTOS HACE POCO  (' + items.length + ')';
            App.UI.ImageLoader.flush();
            list.setItems(items, {
                emptyText: 'Todavía no has visto nada',
                emptyIcon: '🕒'
            });
        }

        function openCurrent(item, index) {
            App.Actions.open(item, { items: items, index: index, returnTo: 'recent' });
        }

        function removeCurrent() {
            var item = list && list.getItem();
            if (!item) { return; }
            App.History.remove(item.key);
            reload();
            App.UI.Toast.info('Eliminado del historial');
            App.UI.ActionBar.refresh();
        }

        function clearAll() {
            App.UI.Modal.confirm('¿Borrar el historial de reproducción?',
                'También se borrará dónde quedaste.', { danger: true, okText: 'Borrar' })
                .then(function (yes) {
                    if (!yes) { return; }
                    App.History.clear();
                    reload();
                    App.UI.Toast.success('Historial borrado');
                    App.UI.ActionBar.refresh();
                });
        }

        return {
            id: 'recent',
            title: 'Vistos hace poco',

            mount: function (container) {
                root = container;

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '🕒 Vistos hace poco'));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                root.appendChild(bar);

                var body = U.el('div', 'body');
                var col = U.el('div', 'col fill');
                headEl = U.el('div', 'col__head', 'VISTOS HACE POCO');
                col.appendChild(headEl);
                listHost = U.el('div', 'col__body');
                col.appendChild(listHost);
                body.appendChild(col);
                root.appendChild(body);

                /* --- Acciones ---
                   ▶ / ▼ al final de la lista abren la barra; OK ejecuta;
                   ▲ vuelve a la lista. Los colores siguen siendo atajos. */
                App.UI.ActionBar.render(root, [
                    { key: KEY.YELLOW, label: 'Quitar del historial',
                      enabled: function () { return !!(list && list.getItem()); },
                      run: removeCurrent },
                    { key: KEY.BLUE, label: 'Borrar todo el historial', run: clearAll }
                ], { help: '▶ / ▼  abrir     ◀ ▶  mover     OK  elegir     ▲  volver' });

                list = App.UI.VirtualList.create({
                    container: listHost,
                    itemHeight: U.rem(6),
                    render: renderItem,
                    onSelect: openCurrent,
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

                reload();
                App.Nav.focus(listHost);
                list.setActive(true);
            },

            onResume: reload,

            onKey: function (code) {
                if (code === KEY.YELLOW) { removeCurrent(); return true; }
                if (code === KEY.BLUE) { clearAll(); return true; }
                return false;
            },

            unmount: function () {
                App.UI.ActionBar.destroy();
                App.UI.ImageLoader.flush();
                if (list) { list.destroy(); }
                list = null;
            }
        };
    };
})(window.App = window.App || {});
