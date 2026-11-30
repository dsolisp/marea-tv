/* ============================================================
   views/series.js
   SERIES
     Izq : temas / paises / carpetas del proveedor (indice local)
     Der : rejilla de posters de series
   OK -> views/seriesDetail.js (temporadas y episodios)

   El mismo modelo de navegacion que TV en vivo y Peliculas: la columna
   izquierda agrupa las carpetas del proveedor por tema (plataformas,
   novelas, anime...) y por pais, con conteos reales. Cambiar de carpeta
   no pide red: contesta el indice local.

   NOT: el soporte de series existe solo en fuentes Xtream Codes.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    var log = App.Logger.get('Series');

    App.Views = App.Views || {};

    App.Views.series = function () {
        var root, catHost, gridHost, headEl, catHeadEl;
        var catList = null, grid = null;
        var categories = [];
        var rawCats = [];
        var allItems = [];      /* todas las series de la carpeta elegida */
        var items = [];         /* filtradas, las que se ven EN PANTALLA */
        var filterField = null;
        var chanTimer = null;
        var destroyed = false;

        var catMode = 'themes';   /* 'themes' | 'countries' | 'folders' */
        var loadedCatId = null;
        var azRail = null;
        var fSel = {};            /* facetas elegidas: { plataforma:'netflix', ... } */
        var sheetHost = null;     /* columna donde vive el panel de filtros */

        var K_LAST_CAT = 'series.lastCategory';
        var K_CAT_MODE = 'series.catMode';
        var K_FACETS = 'series.facets';
        var RESUME_ID = '__resume__';
        var GO_PAIS = '__go_paises__';
        var GO_CARP = '__go_carpetas__';
        var BACK_TEMAS = '__back_temas__';
        var MODE_NAME = { themes: 'temas', countries: 'países', folders: 'carpetas' };

        /* PATRON ESQUELETO (rendimiento): la estructura DOM de cada fila se
           monta UNA vez por elemento del pool; al desplazar solo se actualizan
           texto e imagen. */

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
            /* Las filas que cambian de vista se leen como ficha, no como
               una categoria mas de la misma lista. */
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
            node.appendChild(p);
        }

        function updatePoster(node, item) {
            var r = node.__r;
            r.cap.textContent = item.name;

            var badge = App.Favorites.has(item) ? '★' : (item.rating ? ('★ ' + item.rating) : '');
            r.badge.textContent = badge;
            r.badge.style.display = badge ? '' : 'none';

            App.UI.ImageLoader.into(r.img, item.logo, '📺');
        }

        /* ---------------- Columna izquierda: temas / paises / carpetas ---------------- */

        /* El historial guarda EPISODIOS: para «Seguir viendo» se cuenta una
           fila por serie, no por capitulo. */
        function recentSeriesCount() {
            var rec = App.History.list('episode');
            var seen = {}, n = 0, i;
            for (i = 0; i < rec.length; i++) {
                if (rec[i] && rec[i].seriesId && !seen[rec[i].seriesId]) {
                    seen[rec[i].seriesId] = true;
                    n++;
                }
            }
            return Math.min(n, 60);
        }

        function shortcuts() {
            var rows = [];
            var recent = recentSeriesCount();
            if (recent) {
                rows.push({ id: RESUME_ID, name: 'Seguir viendo', glyph: '▶', count: recent });
            }
            rows.push({ id: App.Content.FAV_ID, name: 'Series favoritas', glyph: '★',
                        count: App.Favorites.list('series').length });
            return rows;
        }

        function goRow(id, name, glyph, count, go) {
            return { id: id, name: name, glyph: glyph, count: count, go: go };
        }

        /* Las carpetas crudas que el proveedor de verdad mando, sin el
           pseudo-registro «Todas las series» que anade Content. */
        function providerFolders() {
            var out = [], i;
            for (i = 0; i < rawCats.length; i++) {
                if (rawCats[i].id !== App.Content.ALL_ID) { out.push(rawCats[i]); }
            }
            return out;
        }

        function themeRows() {
            var fams = App.Catalog.series.families();
            if (!fams || !fams.length) { return null; }   /* indice no fiable */
            var rows = shortcuts().concat(fams);
            var paises = App.Catalog.series.countries();
            if (paises && paises.length) {
                rows.push(goRow(GO_PAIS, 'Ver por país', '🗺', paises.length, 'countries'));
            }
            rows.push({ id: App.Content.ALL_ID, name: 'Todas las series',
                        glyph: '📺', count: App.Catalog.series.countOf('') });
            rows.push(goRow(GO_CARP, 'Carpetas del proveedor', '🗂',
                            providerFolders().length, 'folders'));
            return rows;
        }

        function countryRows() {
            var paises = App.Catalog.series.countries();
            if (!paises || !paises.length) { return null; }
            return shortcuts()
                .concat([goRow(BACK_TEMAS, 'Volver a temas', '↩', '', 'themes')])
                .concat(paises);
        }

        function folderRows() {
            /* El orden del proveedor no se lee: A-Z natural sobre el nombre
               limpio (sin FHD/HD, 4K, +3Mbps: identifican calidad, no
               contenido). «Todas las series» queda arriba, fija. */
            return shortcuts()
                .concat([goRow(BACK_TEMAS, 'Volver a temas', '↩', '', 'themes')])
                .concat(App.Catalog.folderRowsOf(rawCats, App.Content.ALL_ID));
        }

        function buildCategoryRows(cats) {
            rawCats = cats || [];
            var rows = null;
            if (catMode === 'countries') { rows = countryRows(); }
            if (!rows && catMode !== 'folders') { rows = themeRows(); }
            if (!rows) {
                /* Sin indice que agrupe (o el modo elegido es el crudo): la
                   lista del proveedor, esta vez con los conteos del indice. */
                catMode = 'folders';
                rows = folderRows();
            }
            var nAdult = App.Catalog.series.adultCount();
            if (nAdult) {
                rows.push({ id: App.Catalog.ADULT_ID, name: 'Adultos',
                            glyph: App.UI.Modal.adultPin.isOpen() ? '\uD83D\uDD13' : '\uD83D\uDD12', count: nAdult });
            }
            return rows;
        }

        /* La primera eleccion debe tener series: los atajos de arriba suelen
           estar vacios la primera vez y las filas «go» no cargan nada. */
        function defaultCatIndex() {
            for (var i = 0; i < categories.length; i++) {
                var id = categories[i].id;
                if (categories[i].go) { continue; }
                if (id !== RESUME_ID && id !== App.Content.FAV_ID) { return i; }
            }
            return 0;
        }

        function catHeadTitle() {
            return catMode === 'themes' ? 'DÓNDE MIRAR' : 'CATEGORÍAS — ' + MODE_NAME[catMode];
        }

        /* ---------------- Carga de datos ---------------- */

        function loadCategories() {
            catMode = App.Storage.get(K_CAT_MODE, 'themes');
            fSel = App.Storage.get(K_FACETS, {}) || {};
            /* El indice se arma con UNA peticion de toda la lista. Si el
               servidor esta lento o la cuenta no contesta, la pantalla abre
               igual: carpetas sin conteo y series pedidas por red al entrar
               (el camino de siempre). */
            return App.Catalog.series.build().catch(function (err) {
                log.warn('índice no disponible:', (err && err.detail) || err);
                return null;
            }).then(function () {
                return App.Content.getSeriesCategories();
            }).then(function (cats) {
                categories = buildCategoryRows(cats);
                if (catHeadEl) { catHeadEl.textContent = catHeadTitle(); }
                catList.setItems(categories, { silent: true });

                var lastId = App.Storage.get(K_LAST_CAT, null);
                var startIdx = -1;
                if (lastId) {
                    for (var i = 0; i < categories.length; i++) {
                        if (categories[i].id === lastId) { startIdx = i; break; }
                    }
                }
                if (startIdx < 0) { startIdx = defaultCatIndex(); }
                catList.setIndex(startIdx, { silent: true });
                return loadSeries(categories[startIdx]);
            });
        }

        /* Una fila «go» no tiene series: rearma la columna con la otra vista
           y deja el foco donde estaba, o en la primera fila util. */
        function setCatMode(mode) {
            if (mode === catMode) { return Promise.resolve(); }
            catMode = mode;
            App.Storage.trySet(K_CAT_MODE, mode);

            var keep = catList && catList.getItem();
            categories = buildCategoryRows(rawCats);
            catHeadEl.textContent = catHeadTitle();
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
                              : (mode === 'countries' ? 'Series por país'
                                                       : 'Carpetas del proveedor'));
            if (row && !row.go) { return loadSeries(row); }
            return Promise.resolve();
        }

        function loadSeries(cat) {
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
            headEl.textContent = 'SERIES  —    ' + cat.name;
            App.UI.ImageLoader.flush();

            if (cat.id === RESUME_ID) {
                allItems = App.Catalog.series.resumeItems();
                applyFilter();
                return Promise.resolve();
            }

            if (cat.id === App.Content.FAV_ID) {
                allItems = App.Favorites.list('series');
                applyFilter();
                return Promise.resolve();
            }

            /* La rejilla NO se vacia mientras carga: el contenido anterior
               queda en su sitio y solo el titulo anuncia el estado. */
            headEl.textContent += '  •  cargando...';

            return App.Content.getSeriesList(cat.id).then(function (list) {
                if (destroyed) { return; }
                allItems = list || [];
                applyFilter();
            }, function (err) {
                if (destroyed) { return; }
                var e = App.AppError.wrap(err);
                log.error('lista de series', e.code, e.detail);
                loadedCatId = null;      /* que se pueda reintentar */
                allItems = [];
                items = [];
                grid.setItems([], { emptyText: e.message.split('\n')[0], emptyIcon: '⚠' });
                App.UI.Toast.fromError(e, 'No se pudieron cargar las series:');
            });
        }

        /**
         * Lo que se ve = facetas elegidas y, encima, el texto del buscador.
         * Las facetas las calcula el indice local al leer el nombre de cada
         * carpeta; sin indice, la lista pasa intacta.
         */
        var globalSeries = null;
        var globalReq = null;

        function ensureGlobalSeries() {
            if (globalSeries) { return Promise.resolve(globalSeries); }
            if (globalReq) { return globalReq; }
            globalReq = App.Content.getSeriesList(App.Content.ALL_ID).then(function (list) {
                globalSeries = list || [];
                globalReq = null;
                return globalSeries;
            }, function () {
                globalReq = null;
                return allItems;
            });
            return globalReq;
        }

        /* Texto del filtro activo para el titulo: «· Netflix · 4K / UHD». */
        function facetNote() { return App.UI.Filters.note(fSel); }

        var applyFilterSoon = U.debounce(function () { applyFilter(); }, 150);

        function applyFilter() {
            var raw = filterField ? filterField.getValue() : '';
            var q = U.normalize(raw);

            /* Con texto, se busca en TODAS las series, no solo en la carpeta actual. */
            if (q && !globalSeries) {
                ensureGlobalSeries().then(function () {
                    if (!destroyed && filterField && U.normalize(filterField.getValue())) {
                        applyFilter();
                    }
                });
            }

            var source = (q && globalSeries) ? globalSeries : allItems;
            var cur = grid && grid.getItem();
            var curIdx = grid ? grid.getIndex() : 0;
            var narrowed = q ? source : App.UI.Filters.narrow(App.Catalog.series, source, fSel);
            items = q ? U.filterByQuery(narrowed, raw) : narrowed;

            /* La lista no vuelve arriba: la serie que se estaba mirando se
               busca en la lista nueva y se deja enfocada. */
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
                             : (byFacets ? 'Ninguna serie cumple el filtro'
                                         : 'No hay series en esta categoría'),
                emptyIcon: q ? '🔍' : (byFacets ? '⚙' : '📭')
            });


            var cat = catList && catList.getItem();
            headEl.textContent = q
                ? ('BUSCAR SERIES  —  "' + raw + '"  (' + items.length + ')')
                : ('SERIES  —    ' + ((cat && cat.name) || '') + facetNote() +
                    '  (' + items.length + (byFacets ? (' / ' + allItems.length) : '') + ')');
        }

        /* Al cambiar el foco de categoria se cargan las series (con retraso):
           el retraso evita una peticion por fila al recorrer la columna
           rapido. Las filas «go» no cargan nada. */
        function onCategoryFocus(cat) {
            if (chanTimer) { clearTimeout(chanTimer); }
            if (!cat || cat.go) { return; }
            if (cat.id === loadedCatId) { return; }
            chanTimer = setTimeout(function () {
                chanTimer = null;
                if (!destroyed) { loadSeries(cat); }
            }, 260);
        }

        /* OK en una categoria: cancela el retraso, carga YA y pasa a la
           rejilla. */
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
                    return loadSeries(cat).then(function () {
                        if (!destroyed) { App.Nav.focus(gridHost); }
                    });
                });
            }
            var p = (cat && cat.id !== loadedCatId) ? loadSeries(cat) : Promise.resolve();
            App.Nav.focus(gridHost);
            return p;
        }

        /* ---------------- Acciones ---------------- */

        function openSeries(item) {
            App.Router.go('seriesDetail', { series: item });
        }

        function toggleFav() {
            var item = grid && grid.getItem();
            if (!item) { return; }
            var on = App.Favorites.toggle(item);
            App.UI.Toast.info(on ? '★ Agregado a favoritos' : 'Quitado de favoritos');
            grid.refreshIndex(grid.getIndex());
            var cat = catList.getItem();
            if (cat && cat.id === App.Content.FAV_ID && !on) { loadSeries(cat); }
        }

        /* Filtros de verdad, con el mando: una fila por grupo, ◀ ▶ mover,
           OK aplicar. La vista «Por plataforma» deja de ser un saco donde
           Netflix, HBO y Disney se mezclan. */
        function openFilters() {
            return App.UI.Filters.openFor(sheetHost, {
                section: App.Catalog.series,
                items: function () { return allItems; },
                text: function () { return filterField ? filterField.getValue() : ''; },
                sel: fSel,
                unit: 'series',
                storageKey: K_FACETS,
                onFilter: applyFilter,
                onDone: function () { App.Nav.focus(gridHost); }
            });
        }

        return {
            id: 'series',
            title: 'Series',

            mount: function (container) {
                root = container;
                destroyed = false;

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '📺 Series'));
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
                headEl = U.el('span', 'col__title', 'SERIES');
                head.appendChild(headEl);

                var filterWrap = U.el('div', 'col__tool');
                filterField = App.UI.Field.create({
                    placeholder: '🔍  Buscar en todas las series...',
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

                /* --- Acciones ---
                   ▼ (o ▶ en la esquina) abre la barra, ◀ ▶ recorren,
                   OK ejecuta, ▲ vuelve a la rejilla. Las teclas de color
                   siguen siendo un atajo. */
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
                    { keyText: '⚙', label: 'Filtrar: plataforma, calidad, idioma',
                      enabled: function () { return !!App.Catalog.series.facets(allItems).length; },
                      disabledHelp: App.UI.Filters.noWhere,
                      run: openFilters },
                    { keyText: '▲', label: 'Buscar series',
                      run: function () { filterField.focusBox(); } },
                    { label: 'Buscar en todo el catálogo',
                      run: function () { App.Router.go('search', { scope: 'series' }); } }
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
                    onSelect: openSeries,
                    onEdge: function (dir) {
                        if (dir === 'left') { App.Nav.focus(catHost); return true; }
                        if (dir === 'up') { filterField.focusBox(); return true; }
                        /* ▼ al final de la rejilla (y ▶ en la esquina) abren la barra */
                        if (dir === 'right' && azRail.focusFor(grid.getItem())) { return true; }
                        if (dir === 'right' || dir === 'down') { return App.UI.ActionBar.focus(0); }
                        return false;
                    }
                });

                /* Carril A-Z a la derecha de la lista (listas >= 30) */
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

                /* La carga de datos NO bloquea la transicion del router: la
                   pantalla abre al instante y la lista muestra «Cargando...». */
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
                    App.UI.Modal.alert('No se pudieron cargar las series', e.message)
                        .then(function () { App.Router.back(); });
                });
            },

            onResume: function () { if (grid) { grid.refresh(); } },

            onKey: function (code) {
                /* El panel de filtros esta abierto: las teclas son suyas. */
                if (App.UI.Filters.onKey(code)) { return true; }
                if (code === KEY.YELLOW) { toggleFav(); return true; }
                if (code === KEY.SEARCH) { App.Router.go('search', { scope: 'series' }); return true; }
                return false;
            },

            onBack: function () {
                if (azRail && azRail.hasFocus()) { azRail.back(); return true; }
                /* En una vista secundaria (paises, carpetas del proveedor),
                   ATRAS vuelve a temas: es el camino por el que se entro. */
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