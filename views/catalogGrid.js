/* ============================================================
   views/catalogGrid.js
   FABRICA COMPARTIDA DE REJILLA DE CATALOGO (Peliculas y Series)
     Izq : temas / paises / carpetas del proveedor (indice local)
     Der : rejilla virtual de posters con busqueda global, filtros,
           carril A-Z y carpeta Adultos protegida por PIN.

   DRY: views/movies.js y views/series.js solo aportan su
   configuracion de seccion (endpoints, etiquetas y accion OK).
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    App.Views = App.Views || {};

    /**
     * Crea una vista de catalogo en rejilla (Peliculas o Series).
     * @param {Object} cfg Configuracion especifica de la seccion.
     */
    App.Views.createCatalogGrid = function (cfg) {
        var log = App.Logger.get(cfg.logTag);

        var root, catHost, gridHost, headEl, catHeadEl;
        var catList = null, grid = null;
        var categories = [];
        var rawCats = [];
        var allItems = [];      /* todos los elementos de la carpeta elegida */
        var items = [];         /* filtrados, los que se ven EN PANTALLA */
        var filterField = null;
        var chanTimer = null;
        var destroyed = false;

        var catMode = 'themes';   /* 'themes' | 'countries' | 'folders' */
        var loadedCatId = null;
        var azRail = null;
        var fSel = {};            /* facetas elegidas: { plataforma:'netflix', ... } */
        var sheetHost = null;     /* columna donde vive el panel de filtros */

        var K_LAST_CAT = cfg.storagePrefix + '.lastCategory';
        var K_CAT_MODE = cfg.storagePrefix + '.catMode';
        var K_FACETS = cfg.storagePrefix + '.facets';
        var RESUME_ID = '__resume__';
        var GO_PAIS = '__go_paises__';
        var GO_CARP = '__go_carpetas__';
        var BACK_TEMAS = '__back_temas__';
        var MODE_NAME = { themes: 'temas', countries: 'países', folders: 'carpetas' };

        function section() { return App.Catalog[cfg.catalogKey]; }

        /* ---------------- Renderizado (patron esqueleto) ---------------- */

        function createCategory(node) {
            node.style.height = U.rem(4.5) + 'px';
            var r = node.__r = {
                glyph: U.el('span', 'cat__glyph'),
                name: U.el('span', 'cat__name'),
                count: U.el('span', 'cat__count')
            };
            node.appendChild(r.glyph);
            node.appendChild(r.name);
            node.appendChild(r.count);
        }

        function updateCategory(node, item) {
            var r = node.__r;
            r.glyph.textContent = item.glyph || '';
            r.name.textContent = item.name;
            r.count.textContent = item.count ? item.count : '';
            U.toggleClass(node, 'cat--go', !!item.go);
        }

        function createPoster(node) {
            var p = U.el('div', 'poster');
            var r = node.__r = {
                img: U.el('div', 'poster__img'),
                cap: U.el('div', 'poster__cap clamp-2'),
                badge: U.el('div', 'poster__badge')
            };
            p.appendChild(r.img);
            p.appendChild(r.cap);
            p.appendChild(r.badge);
            if (cfg.showProgress) {
                r.bar = U.el('div', 'pbar');
                r.fill = U.el('div', 'pbar__fill');
                r.bar.appendChild(r.fill);
                r.bar.style.position = 'absolute';
                r.bar.style.left = '0';
                r.bar.style.right = '0';
                r.bar.style.bottom = U.rem(3.5) + 'px';   /* altura de .poster__cap */
                p.appendChild(r.bar);
            }
            node.appendChild(p);
        }

        function updatePoster(node, item) {
            var r = node.__r;
            r.cap.textContent = item.name;

            var badge = '';
            if (App.Favorites.has(item)) { badge = '★'; }
            else if (item.rating) { badge = '★ ' + String(item.rating).substr(0, 3); }
            r.badge.textContent = badge;
            r.badge.style.display = badge ? '' : 'none';

            if (cfg.showProgress && r.bar) {
                var prog = App.History.progressOf(item.key);
                r.bar.style.display = prog > 0.02 ? '' : 'none';
                r.fill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, prog)) + ')';
            }

            App.UI.ImageLoader.into(r.img, item.logo, cfg.icon);
        }

        /* ---------------- Columna izquierda: temas / paises / carpetas ---------------- */

        function shortcuts() {
            var rows = [];
            var recent = cfg.recentCount();
            if (recent) {
                rows.push({
                    id: RESUME_ID, name: 'Seguir viendo', glyph: '▶',
                    count: Math.min(recent, 60)
                });
            }
            rows.push({
                id: App.Content.FAV_ID, name: cfg.favLabel, glyph: '★',
                count: App.Favorites.list(cfg.favType).length
            });
            return rows;
        }

        function goRow(id, name, glyph, count, target) {
            return { id: id, name: name, glyph: glyph, count: count, go: target };
        }

        function providerFolders() {
            var out = [], i;
            for (i = 0; i < rawCats.length; i++) {
                if (rawCats[i].id !== App.Content.ALL_ID) { out.push(rawCats[i]); }
            }
            return out;
        }

        function themeRows() {
            var sec = section();
            var fams = sec.families();
            if (!fams || !fams.length) { return null; }
            var rows = shortcuts().concat(fams);
            var paises = sec.countries();
            if (paises && paises.length) {
                rows.push(goRow(GO_PAIS, 'Ver por país', '🗺', paises.length, 'countries'));
            }
            rows.push({
                id: App.Content.ALL_ID, name: cfg.allLabel,
                glyph: cfg.icon, count: sec.countOf('')
            });
            rows.push(goRow(GO_CARP, 'Carpetas del proveedor', '🗂',
                            providerFolders().length, 'folders'));
            return rows;
        }

        function countryRows() {
            var paises = section().countries();
            if (!paises || !paises.length) { return null; }
            return shortcuts()
                .concat([goRow(BACK_TEMAS, 'Volver a temas', '↩', '', 'themes')])
                .concat(paises);
        }

        function folderRows() {
            return shortcuts()
                .concat([goRow(BACK_TEMAS, 'Volver a temas', '↩', '', 'themes')])
                .concat(App.Catalog.folderRowsOf(rawCats, App.Content.ALL_ID));
        }

        function catHeadTitle() {
            return catMode === 'themes' ? 'DÓNDE MIRAR' : 'CATEGORÍAS — ' + MODE_NAME[catMode];
        }

        function buildCategoryRows(cats) {
            rawCats = cats || [];
            var rows = null;
            if (catMode === 'countries') { rows = countryRows(); }
            if (!rows && catMode !== 'folders') { rows = themeRows(); }
            if (!rows) {
                catMode = 'folders';
                rows = folderRows();
            }
            var nAdult = section().adultCount();
            if (nAdult) {
                rows.push({
                    id: App.Catalog.ADULT_ID, name: 'Adultos',
                    glyph: App.UI.Modal.adultPin.isOpen() ? '\uD83D\uDD13' : '\uD83D\uDD12',
                    count: nAdult
                });
            }
            return rows;
        }

        function defaultCatIndex() {
            for (var i = 0; i < categories.length; i++) {
                var id = categories[i].id;
                if (categories[i].go || id === RESUME_ID || id === App.Content.FAV_ID ||
                    id === App.Catalog.ADULT_ID) { continue; }
                return i;
            }
            return 0;
        }

        /* ---------------- Carga de datos ---------------- */

        function loadCategories() {
            var savedMode = App.Storage.get(K_CAT_MODE, 'themes');
            catMode = (savedMode === 'countries' || savedMode === 'folders') ? savedMode : 'themes';
            fSel = App.Storage.get(K_FACETS, {}) || {};

            return section().build().catch(function (err) {
                log.warn('índice no disponible:', (err && err.detail) || err);
                return null;
            }).then(function () {
                return cfg.getCategories();
            }).then(function (cats) {
                categories = buildCategoryRows(cats);
                if (catHeadEl) { catHeadEl.textContent = catHeadTitle(); }
                catList.setItems(categories, { silent: true });

                var lastId = App.Storage.get(K_LAST_CAT, null);
                var startIdx = -1;
                if (lastId && lastId !== App.Catalog.ADULT_ID) {
                    for (var i = 0; i < categories.length; i++) {
                        if (categories[i].id === lastId && !categories[i].go) {
                            startIdx = i; break;
                        }
                    }
                }
                if (startIdx < 0) { startIdx = defaultCatIndex(); }
                catList.setIndex(startIdx, { silent: true });
                return loadItems(categories[startIdx]);
            });
        }

        function setCatMode(mode) {
            if (mode === catMode) { return Promise.resolve(); }
            catMode = mode;
            App.Storage.trySet(K_CAT_MODE, mode);
            var keep = catList && catList.getItem();
            categories = buildCategoryRows(rawCats);
            if (catHeadEl) { catHeadEl.textContent = catHeadTitle(); }
            catList.setItems(categories, { silent: true });

            var idx = 0, i;
            if (keep) {
                for (i = 0; i < categories.length; i++) {
                    if (categories[i].id === keep.id) { idx = i; break; }
                }
            }
            catList.setIndex(idx, { silent: true });

            var row = categories[idx];
            App.UI.Toast.info(mode === 'themes' ? 'Carpetas por tema'
                              : (mode === 'countries' ? cfg.byCountryToast
                                                       : 'Carpetas del proveedor'));
            if (row && !row.go) { return loadItems(row); }
            return Promise.resolve();
        }

        function loadItems(cat) {
            if (!cat) { return Promise.resolve(); }
            if (cat.go) { return setCatMode(cat.go); }
            if (filterField && filterField.getValue()) { filterField.setValue(''); }
            if (cat.id === App.Catalog.ADULT_ID && !App.UI.Modal.adultPin.isOpen()) {
                loadedCatId = cat.id;
                headEl.textContent = 'ADULTOS  —  bloqueada: OK para el PIN';
                allItems = [];
                applyFilter();
                return Promise.resolve();
            }
            App.Storage.trySet(K_LAST_CAT, cat.id);
            loadedCatId = cat.id;
            headEl.textContent = cfg.upperTitle + '  —    ' + cat.name;
            App.UI.ImageLoader.flush();

            if (cat.id === RESUME_ID) {
                allItems = section().resumeItems();
                applyFilter();
                return Promise.resolve();
            }

            if (cat.id === App.Content.FAV_ID) {
                allItems = App.Favorites.list(cfg.favType);
                applyFilter();
                return Promise.resolve();
            }

            headEl.textContent += '  •  cargando...';

            return cfg.getItems(cat.id).then(function (list) {
                if (destroyed) { return; }
                allItems = list || [];
                applyFilter();
            }, function (err) {
                if (destroyed) { return; }
                var e = App.AppError.wrap(err);
                log.error(cfg.listErrorLog, e.code, e.detail);
                loadedCatId = null;
                allItems = [];
                items = [];
                grid.setItems([], { emptyText: e.message.split('\n')[0], emptyIcon: '⚠' });
                App.UI.Toast.fromError(e, cfg.listErrorToast);
            });
        }

        /* ---------------- Busqueda global y filtros ---------------- */

        var globalItems = null;
        var globalReq = null;

        function ensureGlobalItems() {
            if (globalItems) { return Promise.resolve(globalItems); }
            if (globalReq) { return globalReq; }
            globalReq = cfg.getItems(App.Content.ALL_ID).then(function (list) {
                globalItems = list || [];
                globalReq = null;
                return globalItems;
            }, function () {
                globalReq = null;
                return allItems;
            });
            return globalReq;
        }

        var applyFilterSoon = U.debounce(function () { applyFilter(); }, 150);

        function applyFilter() {
            var raw = filterField ? filterField.getValue() : '';
            var q = U.normalize(raw);

            /* Con texto, se busca en TODA la seccion, no solo en la carpeta actual. */
            if (q && !globalItems) {
                ensureGlobalItems().then(function () {
                    if (!destroyed && filterField && U.normalize(filterField.getValue())) {
                        applyFilter();
                    }
                });
            }

            var source = (q && globalItems) ? globalItems : allItems;
            var cur = grid && grid.getItem();
            var curIdx = grid ? grid.getIndex() : 0;
            var narrowed = q ? source : App.UI.Filters.narrow(section(), source, fSel);
            items = q ? U.filterByQuery(narrowed, raw) : narrowed;

            var keepIdx = 0;
            if (!q && cur) {
                var found = false;
                for (var k = 0; k < items.length; k++) {
                    if (items[k].key === cur.key) { keepIdx = k; found = true; break; }
                }
                if (!found) {
                    keepIdx = Math.min(Math.max(0, curIdx), Math.max(0, items.length - 1));
                }
            }

            var byFacets = !q && narrowed !== allItems;

            grid.setItems(items, {
                index: keepIdx,
                emptyText: q ? ('"' + raw + '" no tiene resultados')
                             : (byFacets ? cfg.emptyFacetText : cfg.emptyCatText),
                emptyIcon: q ? '🔍' : (byFacets ? '⚙' : '📭')
            });

            var cat = catList && catList.getItem();
            headEl.textContent = q
                ? ('BUSCAR ' + cfg.upperTitle + '  —  "' + raw + '"  (' + items.length + ')')
                : (cfg.upperTitle + '  —    ' + ((cat && cat.name) || '') +
                    App.UI.Filters.note(fSel) +
                    '  (' + items.length + (byFacets ? (' / ' + allItems.length) : '') + ')');
        }

        function onCategoryFocus(cat) {
            if (chanTimer) { clearTimeout(chanTimer); }
            if (!cat || cat.go) { return; }
            if (cat.id === loadedCatId) { return; }
            chanTimer = setTimeout(function () {
                chanTimer = null;
                if (!destroyed) { loadItems(cat); }
            }, 260);
        }

        function selectCategory(cat) {
            if (chanTimer) { clearTimeout(chanTimer); chanTimer = null; }
            if (cat && cat.go) { return setCatMode(cat.go); }
            if (cat && cat.id === App.Catalog.ADULT_ID && !App.UI.Modal.adultPin.isOpen()) {
                return App.UI.Modal.adultPin.unlock().then(function (ok) {
                    if (!ok || destroyed) { return; }
                    for (var i = 0; i < categories.length; i++) {
                        if (categories[i].id === App.Catalog.ADULT_ID) {
                            categories[i].glyph = '\uD83D\uDD13';
                            catList.refreshIndex(i);
                            break;
                        }
                    }
                    return loadItems(cat).then(function () {
                        if (!destroyed) { App.Nav.focus(gridHost); }
                    });
                });
            }
            var p = (cat && cat.id !== loadedCatId) ? loadItems(cat) : Promise.resolve();
            App.Nav.focus(gridHost);
            return p;
        }

        /* ---------------- Acciones ---------------- */

        function openItem(item, index) {
            cfg.onOpen(item, index, {
                getItems: function () { return items; },
                refreshIndex: function (i) { if (grid) { grid.refreshIndex(i); } }
            });
        }

        function toggleFav() {
            var item = grid && grid.getItem();
            if (!item) { return; }
            var on = App.Favorites.toggle(item);
            App.UI.Toast.info(on ? '★ Agregado a favoritos' : 'Quitado de favoritos');
            grid.refreshIndex(grid.getIndex());
            var cat = catList.getItem();
            if (cat && cat.id === App.Content.FAV_ID && !on) { loadItems(cat); }
        }

        function openFilters() {
            return App.UI.Filters.openFor(sheetHost, {
                section: section(),
                items: function () { return allItems; },
                text: function () { return filterField ? filterField.getValue() : ''; },
                sel: fSel,
                unit: cfg.unit,
                storageKey: K_FACETS,
                onFilter: applyFilter,
                onDone: function () { App.Nav.focus(gridHost); }
            });
        }

        return {
            id: cfg.id,
            title: cfg.title,

            mount: function (container) {
                root = container;
                destroyed = false;

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', cfg.icon + ' ' + cfg.title));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                root.appendChild(bar);

                var body = U.el('div', 'body');
                var cols = U.el('div', 'cols');

                var colCat = U.el('div', 'col col--cats');
                catHeadEl = U.el('div', 'col__head', 'DÓNDE MIRAR');
                colCat.appendChild(catHeadEl);
                catHost = U.el('div', 'col__body');
                colCat.appendChild(catHost);
                cols.appendChild(colCat);

                var colGrid = U.el('div', 'col fill');
                sheetHost = colGrid;
                var head = U.el('div', 'col__head');
                headEl = U.el('span', 'col__title', cfg.upperTitle);
                head.appendChild(headEl);

                var filterWrap = U.el('div', 'col__tool');
                filterField = App.UI.Field.create({
                    placeholder: cfg.searchPlaceholder,
                    onChange: function () { applyFilterSoon(); },
                    onSubmit: function () {
                        applyFilter();
                        App.Nav.focus(gridHost);
                    }
                });
                filterWrap.appendChild(filterField.root);
                head.appendChild(filterWrap);
                colGrid.appendChild(head);

                gridHost = U.el('div', 'col__body col__body--bare');
                colGrid.appendChild(gridHost);

                var skLayer = U.el('div', 'skeleton-layer');
                colGrid.appendChild(skLayer);
                if (App.UI.Skeleton) {
                    App.UI.Skeleton.mount(skLayer, { kind: 'posters', count: 8 });
                }

                cols.appendChild(colGrid);
                body.appendChild(cols);
                root.appendChild(body);

                App.UI.ActionBar.render(root, [
                    {
                        key: KEY.YELLOW,
                        label: function () {
                            var it = grid && grid.getItem();
                            return (it && App.Favorites.has(it))
                                ? 'Quitar de favoritos' : 'Poner en favoritos';
                        },
                        enabled: function () { return !!(grid && grid.getItem()); },
                        run: function () { toggleFav(); }
                    },
                    {
                        keyText: '⚙', label: 'Filtrar: plataforma, calidad, idioma',
                        enabled: function () { return !!section().facets(allItems).length; },
                        disabledHelp: App.UI.Filters.noWhere,
                        run: openFilters
                    },
                    {
                        keyText: '▲', label: cfg.searchActionLabel,
                        run: function () { filterField.focusBox(); }
                    },
                    {
                        label: 'Buscar en todo el catálogo',
                        run: function () { App.Router.go('search', { scope: cfg.searchScope }); }
                    }
                ], { help: '▼ / ▶  abrir     ◀ ▶  mover     OK  elegir     ▲  volver' });

                catList = App.UI.VirtualList.create({
                    container: catHost,
                    itemHeight: U.rem(4.5),
                    create: createCategory,
                    update: updateCategory,
                    onFocusChange: onCategoryFocus,
                    onSelect: selectCategory,
                    onEdge: function (dir) {
                        if (dir === 'right') { App.Nav.focus(gridHost); return true; }
                        return false;
                    }
                });

                var gs = App.UI.VirtualList.posterGrid(gridHost);

                grid = App.UI.VirtualList.create({
                    container: gridHost,
                    itemHeight: gs.itemHeight,
                    columns: gs.columns,
                    gapX: gs.gapX,
                    gapY: gs.gapY,
                    itemClass: 'grid__item',
                    create: createPoster,
                    update: updatePoster,
                    onSelect: openItem,
                    onEdge: function (dir) {
                        if (dir === 'left') { App.Nav.focus(catHost); return true; }
                        if (dir === 'up') { filterField.focusBox(); return true; }
                        if (dir === 'right' && azRail.focusFor(grid.getItem())) { return true; }
                        if (dir === 'right' || dir === 'down') { return App.UI.ActionBar.focus(0); }
                        return false;
                    }
                });

                azRail = App.UI.LetterRail.create({
                    column: colGrid,
                    body: gridHost,
                    list: function () { return grid; }
                });
                azRail.render();

                App.Nav.bind(catHost, function () { catList.select(); }, {
                    onFocus: function () { catList.setActive(true); },
                    onBlur: function () { catList.setActive(false); }
                });
                App.Nav.bind(gridHost, function () { grid.select(); }, {
                    onFocus: function () { grid.setActive(true); },
                    onBlur: function () { grid.setActive(false); },
                    isDefault: true
                });

                App.Nav.focus(gridHost);
                loadCategories().then(function () {
                    if (skLayer) {
                        if (App.UI.Skeleton) { App.UI.Skeleton.clear(skLayer); }
                        skLayer.classList.add('hidden');
                    }
                    if (destroyed) { return; }
                    App.Nav.focus(gridHost);
                    grid.setActive(true);
                }, function (err) {
                    if (skLayer) {
                        if (App.UI.Skeleton) { App.UI.Skeleton.clear(skLayer); }
                        skLayer.classList.add('hidden');
                    }
                    if (destroyed) { return; }
                    var e = App.AppError.wrap(err);
                    App.UI.Modal.alert(cfg.loadErrorTitle, e.message)
                        .then(function () { App.Router.back(); });
                });
            },

            onResume: function () { if (grid) { grid.refresh(); } },

            onKey: function (code) {
                if (App.UI.Filters.onKey(code)) { return true; }
                if (code === KEY.YELLOW) { toggleFav(); return true; }
                if (code === KEY.SEARCH) {
                    App.Router.go('search', { scope: cfg.searchScope });
                    return true;
                }
                return false;
            },

            onBack: function () {
                if (azRail && azRail.hasFocus()) { azRail.back(); return true; }
                if (catMode !== 'themes') {
                    setCatMode('themes');
                    App.Nav.focus(catHost);
                    return true;
                }
                if (App.Nav.get() === gridHost && catList && catList.count() > 1) {
                    App.Nav.focus(catHost);
                    return true;
                }
                return false;
            },

            unmount: function () {
                destroyed = true;
                if (chanTimer) { clearTimeout(chanTimer); }
                App.UI.Filters.abort();
                App.UI.ActionBar.destroy();
                App.UI.ImageLoader.flush();
                if (catList) { catList.destroy(); }
                if (grid) { grid.destroy(); }
                catList = grid = null;
                filterField = null;
                sheetHost = null;
                if (azRail) { azRail.destroy(); azRail = null; }
            }
        };
    };
})(window.App = window.App || {});
