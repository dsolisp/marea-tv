/* ============================================================
   views/search.js
   ARAMA
   Ust satir : metin kutusu + kapsam secicileri (Tumu/Kanal/Film/Dizi)
   Alt       : sonuc listesi

   Arama, indirilmis listeler uzerinde YEREL olarak yapilir
   (Xtream API'de guvenilir bir arama endpointi yoktur).
   Turkce karakterler normalize edilir: "guclu" ile "fuerte" eslesir.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    App.Views = App.Views || {};

    App.Views.search = function () {
        var root, listHost, headEl, field, scopeEl;
        var list = null;
        var results = [];
        var scope = 'all';
        var scopeChips = [];
        var searchTimer = null;
        var destroyed = false;

        var SCOPES = [
            { id: 'all', label: 'Todos' },
            { id: 'live', label: 'Canales' },
            { id: 'movie', label: 'Películas' },
            { id: 'series', label: 'Series' }
        ];

        function renderItem(node, item) {
            U.empty(node);
            node.style.height = U.rem(5.5) + 'px';

            node.appendChild(U.el('span', 'ch__num', App.Actions.typeGlyph(item.type)));

            var logo = U.el('div', 'ch__logo');
            node.appendChild(logo);
            App.UI.ImageLoader.into(logo, item.logo, U.initials(item.name));

            var texts = U.el('div', 'ch__texts');
            texts.appendChild(U.el('div', 'ch__name', item.name));
            var sub = [App.Actions.typeName(item.type)];
            if (item.num) { sub.push('Canal ' + item.num); }
            /* El resultado suelto no dice de donde viene: con la carpeta al
               lado, «ESPN 3 HD» deja de ser uno entre cuatro homonimos. */
            var cat = item.categoryName || App.Catalog.catName(item.categoryId);
            if (cat) { sub.push(cat); }
            texts.appendChild(U.el('div', 'ch__epg', sub.join('  •  ')));
            node.appendChild(texts);

            node.appendChild(U.el('span', 'ch__fav', App.Favorites.has(item) ? '★' : ''));
        }

        function setScope(id) {
            scope = id;
            for (var i = 0; i < scopeChips.length; i++) {
                U.toggleClass(scopeChips[i], 'is-selected', SCOPES[i].id === id);
            }
            doSearch();
        }

        function doSearch() {
            var q = field.getValue();
            if (searchTimer) { clearTimeout(searchTimer); }

            if (q.length < 2) {
                results = [];
                headEl.textContent = 'RESULTADOS';
                list.setItems([], {
                    emptyText: 'Escribe al menos 2 letras para buscar',
                    emptyIcon: '🔍'
                });
                return;
            }

            list.setItems([], { emptyText: 'Buscando...', emptyIcon: '⏳' });

            searchTimer = setTimeout(function () {
                if (destroyed) { return; }
                App.Content.search(q, scope).then(function (r) {
                    if (destroyed) { return; }
                    results = [].concat(r.live, r.movies, r.series);
                    headEl.textContent = 'RESULTADOS  (' + results.length + ')';
                    list.setItems(results, {
                        emptyText: '"' + q + '" no tiene resultados',
                        emptyIcon: '🔍'
                    });
                }, function (err) {
                    if (destroyed) { return; }
                    var e = App.AppError.wrap(err);
                    list.setItems([], { emptyText: e.message.split('\n')[0], emptyIcon: '⚠' });
                });
            }, 400);
        }

        function openCurrent(item, index) {
            var sameType = results.filter(function (x) { return x.type === item.type; });
            var idx = 0;
            for (var i = 0; i < sameType.length; i++) {
                if (sameType[i].key === item.key) { idx = i; break; }
            }
            App.Actions.open(item, { items: sameType, index: idx, returnTo: 'search' });
        }

        function toggleFavCurrent() {
            var item = list && list.getItem();
            if (!item) { return; }
            var on = App.Favorites.toggle(item);
            App.UI.Toast.info(on ? '★ Agregado a favoritos' : 'Quitado de favoritos');
            list.refreshIndex(list.getIndex());
        }

        return {
            id: 'search',
            title: 'Buscar',

            mount: function (container, params) {
                root = container;
                destroyed = false;
                if (params && params.scope) { scope = params.scope; }

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '🔍 Buscar'));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                root.appendChild(bar);

                var body = U.el('div', 'body');

                /* --- Arama cubugu --- */
                var barRow = U.el('div', 'search__bar');
                field = App.UI.Field.create({
                    label: 'Buscar',
                    placeholder: 'Nombre de canal, película o serie',
                    isDefault: true,
                    onChange: doSearch,
                    onSubmit: function () {
                        doSearch();
                        setTimeout(function () { App.Nav.focus(listHost); }, 450);
                    }
                });
                barRow.appendChild(field.root);

                scopeEl = U.el('div', 'search__scope');
                scopeChips = [];
                for (var i = 0; i < SCOPES.length; i++) {
                    (function (s) {
                        var chip = U.el('div', 'scope-chip', s.label);
                        App.Nav.bind(chip, function () { setScope(s.id); });
                        scopeEl.appendChild(chip);
                        scopeChips.push(chip);
                    })(SCOPES[i]);
                }
                barRow.appendChild(scopeEl);
                body.appendChild(barRow);

                /* --- Sonuclar --- */
                var col = U.el('div', 'search__results');
                headEl = U.el('div', 'col__head', 'RESULTADOS');
                col.appendChild(headEl);
                listHost = U.el('div', 'col__body');
                col.appendChild(listHost);
                body.appendChild(col);

                root.appendChild(body);

                /* --- Acciones ---
                   La barra solo aparece cuando hay resultados: ▼ o ▶ al final
                   de la lista la abre, OK ejecuta, ▲ vuelve al cuadro de texto. */
                App.UI.ActionBar.render(root, [
                    {
                        key: KEY.YELLOW,
                        label: function () {
                            var it = list && list.getItem();
                            return (it && App.Favorites.has(it))
                                ? 'Quitar de favoritos' : 'Poner en favoritos';
                        },
                        visible: function () { return !!(list && list.getItem()); },
                        run: toggleFavCurrent
                    }
                ], { help: '▶ / ▼  abrir     ◀ ▶  mover     OK  elegir     ▲  volver' });

                list = App.UI.VirtualList.create({
                    container: listHost,
                    itemHeight: U.rem(5.5),
                    render: renderItem,
                    onSelect: openCurrent,
                    onEdge: function (dir) {
                        if (dir === 'up') { field.focusBox(); return true; }
                        /* ▶ / ▼ abren la barra de acciones */
                        if (dir === 'right' || dir === 'down') { return App.UI.ActionBar.focus(0); }
                        return false;
                    }
                });

                App.Nav.bind(listHost, function () { list.select(); }, {
                    onFocus: function () { list.setActive(true); },
                    onBlur: function () { list.setActive(false); }
                });

                setScope(scope);
                field.focusBox();
            },

            onResume: function () { if (list) { list.refresh(); } },

            onKey: function (code) {
                if (code === KEY.YELLOW) {
                    if (App.Nav.get() === listHost) { toggleFavCurrent(); }
                    return true;
                }
                return false;
            },

            onBack: function () {
                if (App.Nav.get() === listHost) { field.focusBox(); return true; }
                return false;
            },

            unmount: function () {
                destroyed = true;
                if (searchTimer) { clearTimeout(searchTimer); }
                App.UI.ActionBar.destroy();
                App.UI.ImageLoader.flush();
                if (list) { list.destroy(); }
                list = null;
                scopeChips = [];
            }
        };
    };
})(window.App = window.App || {});
