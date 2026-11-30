/* ============================================================
   views/movies.js
   PELICULAS (VOD)
     Izq : temas / paises / carpetas del proveedor (indice local)
     Der : rejilla de posters (virtual, columnas segun pantalla)

   El mismo modelo de navegacion que TV en vivo: la columna izquierda
   agrupa las carpetas del proveedor por genero y por pais, con conteos
   reales, y las carpetas crudas quedan detras de un interruptor.
   Cambiar de carpeta no pide red: contesta el indice local.

   OK  -> detalle de la pelicula + opciones de reproduccion
   AMARILLO -> favoritos
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    var log = App.Logger.get('Movies');

    App.Views = App.Views || {};

    App.Views.movies = function () {
        var root, catHost, gridHost, headEl, catHeadEl;
        var catList = null, grid = null;
        var categories = [];
        var rawCats = [];
        var allMovies = [];     /* todas las peliculas de la carpeta elegida */
        var movies = [];        /* filtradas, las que se ven EN PANTALLA */
        var filterField = null;
        var chanTimer = null;
        var destroyed = false;

        var catMode = 'themes';   /* 'themes' | 'countries' | 'folders' */
        var loadedCatId = null;
        var azRail = null;
        var fSel = {};            /* facetas elegidas: { plataforma:'netflix', ... } */
        var sheetHost = null;     /* columna donde vive el panel de filtros */

        var K_LAST_CAT = 'movies.lastCategory';
        var K_CAT_MODE = 'movies.catMode';
        var K_FACETS = 'movies.facets';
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
            r.bar = U.el('div', 'pbar');
            r.fill = U.el('div', 'pbar__fill');
            r.bar.appendChild(r.fill);
            r.bar.style.position = 'absolute';
            r.bar.style.left = '0';
            r.bar.style.right = '0';
            r.bar.style.bottom = U.rem(3.5) + 'px';   /* altura de .poster__cap */
            p.appendChild(r.bar);
            node.appendChild(p);
        }

        function updatePoster(node, item) {
            var r = node.__r;
            r.cap.textContent = item.name;

            var badge = App.Favorites.has(item) ? '★' : (item.rating ? ('★ ' + item.rating) : '');
            r.badge.textContent = badge;
            r.badge.style.display = badge ? '' : 'none';

            var prog = App.History.progressOf(item.key);
            r.bar.style.display = prog > 0.02 ? '' : 'none';
            r.fill.style.transform = 'scaleX(' + Math.max(0, Math.min(1, prog)) + ')';

            App.UI.ImageLoader.into(r.img, item.logo, '🎬');
        }

        /* ---------------- Columna izquierda: temas / paises / carpetas ----------------
           El proveedor suelta las carpetas de VOD sin presentar: generos
           mezclados con paises, idiomas y calidades. Aqui se reordenan por
           tema, con el pais como bloque aparte y las carpetas crudas detras
           de un interruptor, para quien las necesite de verdad. */

        function shortcuts() {
            var rows = [];
            var recent = App.History.list('movie').length;
            if (recent) {
                rows.push({ id: RESUME_ID, name: 'Seguir viendo', glyph: '▶',
                            count: Math.min(recent, 60) });
            }
            rows.push({ id: App.Content.FAV_ID, name: 'Películas favoritas', glyph: '★',
                        count: App.Favorites.list('movie').length });
            return rows;
        }

        function goRow(id, name, glyph, count, go) {
            return { id: id, name: name, glyph: glyph, count: count, go: go };
        }

        /* Las carpetas crudas que el proveedor de verdad mando, sin el
           pseudo-registro «Todas las peliculas» que anade Content. */
        function providerFolders() {
            var out = [], i;
            for (i = 0; i < rawCats.length; i++) {
                if (rawCats[i].id !== App.Content.ALL_ID) { out.push(rawCats[i]); }
            }
            return out;
        }

        function themeRows() {
            var fams = App.Catalog.vod.families();
            if (!fams || !fams.length) { return null; }   /* indice no fiable */
            var rows = shortcuts().concat(fams);
            var paises = App.Catalog.vod.countries();
            if (paises && paises.length) {
                rows.push(goRow(GO_PAIS, 'Ver por país', '🗺', paises.length, 'countries'));
            }
            rows.push({ id: App.Content.ALL_ID, name: 'Todas las películas',
                        glyph: '🎬', count: App.Catalog.vod.countOf('') });
            rows.push(goRow(GO_CARP, 'Carpetas del proveedor', '🗂',
                            providerFolders().length, 'folders'));
            return rows;
        }

        function countryRows() {
            var paises = App.Catalog.vod.countries();
            if (!paises || !paises.length) { return null; }
            return shortcuts()
                .concat([goRow(BACK_TEMAS, 'Volver a temas', '↩', '', 'themes')])
                .concat(paises);
        }

        function folderRows() {
            /* El orden del proveedor no se lee: A-Z natural sobre el nombre
               limpio (sin FHD/HD, 4K, +3Mbps: identifican calidad, no
               contenido). «Todas las películas» queda arriba, fija. */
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
            var nAdult = App.Catalog.vod.adultCount();
            if (nAdult) {
                rows.push({ id: App.Catalog.ADULT_ID, name: 'Adultos',
                            glyph: App.UI.Modal.adultPin.isOpen() ? '\uD83D\uDD13' : '\uD83D\uDD12', count: nAdult });
            }
            return rows;
        }

        /* La primera eleccion debe tener peliculas: los atajos de arriba
           suelen estar vacios la primera vez y las filas «go» no cargan nada. */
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
               igual: carpetas sin conteo y peliculas pedidas por red al
               entrar (el camino de siempre). */
            return App.Catalog.vod.build().catch(function (err) {
                log.warn('índice no disponible:', (err && err.detail) || err);
                return null;
            }).then(function () {
                return App.Content.getMovieCategories();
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
                return loadMovies(categories[startIdx]);
            });
        }

        /* Una fila «go» no tiene peliculas: rearma la columna con la otra
           vista y deja el foco donde estaba, o en la primera fila util. */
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
                              : (mode === 'countries' ? 'Películas por país'
                                                       : 'Carpetas del proveedor'));
            if (row && !row.go) { return loadMovies(row); }
            return Promise.resolve();
        }

        function loadMovies(cat) {
            if (!cat) { return Promise.resolve(); }
            if (cat.go) { return setCatMode(cat.go); }
            if (filterField && filterField.getValue()) { filterField.setValue(''); }
            if (cat.id === App.Catalog.ADULT_ID && !App.UI.Modal.adultPin.isOpen()) {
                loadedCatId = cat.id;
                headEl.textContent = 'ADULTOS  —  bloqueada: OK para el PIN';
                allMovies = [];
                applyFilter();
                return Promise.resolve();
            }
            App.Storage.trySet(K_LAST_CAT, cat.id);
            loadedCatId = cat.id;
            headEl.textContent = 'PELÍCULAS  —    ' + cat.name;
            App.UI.ImageLoader.flush();

            if (cat.id === RESUME_ID) {
                allMovies = App.Catalog.vod.resumeItems();
                applyFilter();
                return Promise.resolve();
            }

            if (cat.id === App.Content.FAV_ID) {
                allMovies = App.Favorites.list('movie');
                applyFilter();
                return Promise.resolve();
            }

            /* La rejilla NO se vacia mientras carga: el contenido anterior
               queda en su sitio y solo el titulo anuncia el estado. Vaciarla
               en cada cambio de carpeta producia parpadeo y perdida de foco. */
            headEl.textContent += '  •  cargando...';

            return App.Content.getMovies(cat.id).then(function (list) {
                if (destroyed) { return; }
                allMovies = list || [];
                applyFilter();
            }, function (err) {
                if (destroyed) { return; }
                var e = App.AppError.wrap(err);
                log.error('lista de películas', e.code, e.detail);
                loadedCatId = null;      /* que se pueda reintentar */
                allMovies = [];
                movies = [];
                grid.setItems([], { emptyText: e.message.split('\n')[0], emptyIcon: '⚠' });
                App.UI.Toast.fromError(e, 'No se pudieron cargar las películas:');
            });
        }

        var globalMovies = null;
        var globalReq = null;

        function ensureGlobalMovies() {
            if (globalMovies) { return Promise.resolve(globalMovies); }
            if (globalReq) { return globalReq; }
            globalReq = App.Content.getMovies(App.Content.ALL_ID).then(function (list) {
                globalMovies = list || [];
                globalReq = null;
                return globalMovies;
            }, function () {
                globalReq = null;
                return allMovies;
            });
            return globalReq;
        }

        var applyFilterSoon = U.debounce(function () { applyFilter(); }, 150);

        function applyFilter() {
            var raw = filterField ? filterField.getValue() : '';
            var q = U.normalize(raw);

            /* Con texto, se busca en TODAS las películas, no solo en la carpeta actual. */
            if (q && !globalMovies) {
                ensureGlobalMovies().then(function () {
                    if (!destroyed && filterField && U.normalize(filterField.getValue())) {
                        applyFilter();
                    }
                });
            }

            var source = (q && globalMovies) ? globalMovies : allMovies;
            var cur = grid && grid.getItem();
            var curIdx = grid ? grid.getIndex() : 0;
            var narrowed = q ? source : App.UI.Filters.narrow(App.Catalog.vod, source, fSel);
            movies = q ? U.filterByQuery(narrowed, raw) : narrowed;

            /* La lista no vuelve arriba: la pelicula que se estaba mirando
               se busca en la lista nueva y se deja enfocada. */
            var keepIdx = 0;
            if (!q && cur) {
                var found = false;
                for (var k = 0; k < movies.length; k++) {
                    if (movies[k].key === cur.key) { keepIdx = k; found = true; break; }
                }
                if (!found) {
                    keepIdx = Math.min(Math.max(0, curIdx), Math.max(0, movies.length - 1));
                }
            }

            var byFacets = !q && narrowed !== allMovies;

            grid.setItems(movies, {
                index: keepIdx,
                emptyText: q ? ('"' + raw + '" no tiene resultados')
                             : (byFacets ? 'Ninguna película cumple el filtro'
                                         : 'No hay películas en esta categoría'),
                emptyIcon: q ? '🔍' : (byFacets ? '⚙' : '📭')
            });


            var cat = catList && catList.getItem();
            headEl.textContent = q
                ? ('BUSCAR PELÍCULAS  —  "' + raw + '"  (' + movies.length + ')')
                : ('PELÍCULAS  —    ' + ((cat && cat.name) || '') +
                    App.UI.Filters.note(fSel) +
                    '  (' + movies.length + (byFacets ? (' / ' + allMovies.length) : '') + ')');
        }

        /* Al cambiar el foco de categoria se cargan las peliculas (con
           retraso): el retraso evita una peticion por fila cuando el usuario
           recorre la columna rapido. Las filas «go» no cargan nada. */
        function onCategoryFocus(cat) {
            if (chanTimer) { clearTimeout(chanTimer); }
            if (!cat || cat.go) { return; }
            if (cat.id === loadedCatId) { return; }
            chanTimer = setTimeout(function () {
                chanTimer = null;
                if (!destroyed) { loadMovies(cat); }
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
                    return loadMovies(cat).then(function () {
                        if (!destroyed) { App.Nav.focus(gridHost); }
                    });
                });
            }
            var p = (cat && cat.id !== loadedCatId) ? loadMovies(cat) : Promise.resolve();
            App.Nav.focus(gridHost);
            return p;
        }

        /* ---------------- Acciones ---------------- */

        function openMovie(item, index) {
            App.UI.Loading.show('Cargando datos de la película...');
            App.Content.getMovieInfo(item).then(function (info) {
                App.UI.Loading.hide();
                showMovieSheet(item, info, index);
            }, function () {
                App.UI.Loading.hide();
                /* Aunque no se pueda obtener el detalle, se puede reproducir */
                showMovieSheet(item, null, index);
            });
        }

        function showMovieSheet(item, info, index) {
            var resumeSec = App.History.resumeOf(item.key);
            var opts = [];

            if (resumeSec > 0) {
                opts.push({
                    label: 'Continuar donde quedaste  (' + U.duration(resumeSec) + ')',
                    value: 'resume', icon: '▶'
                });
                opts.push({ label: 'Reproducir desde el inicio', value: 'play', icon: '⏮' });
            } else {
                opts.push({ label: 'Reproducir', value: 'play', icon: '▶' });
            }

            opts.push({
                label: App.Favorites.has(item) ? 'Quitar de favoritos' : 'Agregar a favoritos',
                value: 'fav', icon: '★'
            });

            var lines = [];
            if (info) {
                if (info.releaseDate) { lines.push('Año: ' + String(info.releaseDate).substr(0, 4)); }
                if (info.genre) { lines.push('Género: ' + info.genre); }
                if (info.duration) { lines.push('Duración:  ' + info.duration); }
                else if (info.durationSecs) { lines.push('Duración:  ' + U.duration(info.durationSecs)); }
                if (info.rating) { lines.push('Puntuación: ' + info.rating); }
                if (info.director) { lines.push('Director: ' + info.director); }
                if (info.cast) { lines.push('Reparto: ' + U.truncate(info.cast, 120)); }
                if (info.plot) { lines.push('\n' + U.truncate(info.plot, 340)); }
            }

            App.UI.Modal.choose(item.name, opts, {
                message: lines.join('\n')
            }).then(function (choice) {
                if (choice === 'fav') {
                    App.Favorites.toggle(item);
                    grid.refreshIndex(index);
                    return;
                }
                if (choice === 'play' || choice === 'resume') {
                    if (info && info.containerExtension) {
                        item.containerExtension = info.containerExtension;
                    }
                    App.Router.go('player', {
                        item: item,
                        context: { items: movies, index: index },
                        startMs: choice === 'play' ? 0 : (resumeSec * 1000),
                        returnTo: 'movies'
                    });
                }
            });
        }

        function toggleFav() {
            var item = grid && grid.getItem();
            if (!item) { return; }
            var on = App.Favorites.toggle(item);
            App.UI.Toast.info(on ? '★ Agregado a favoritos' : 'Quitado de favoritos');
            grid.refreshIndex(grid.getIndex());
            var cat = catList.getItem();
            if (cat && cat.id === App.Content.FAV_ID && !on) { loadMovies(cat); }
        }

        /* Filtros de verdad, con el mando: una fila por grupo, ◀ ▶ mover,
           OK aplicar. «Por plataforma» deja de ser un saco donde Netflix,
           HBO y Disney se mezclan. */
        function openFilters() {
            return App.UI.Filters.openFor(sheetHost, {
                section: App.Catalog.vod,
                items: function () { return allMovies; },
                text: function () { return filterField ? filterField.getValue() : ''; },
                sel: fSel,
                unit: 'películas',
                storageKey: K_FACETS,
                onFilter: applyFilter,
                onDone: function () { App.Nav.focus(gridHost); }
            });
        }

        return {
            id: 'movies',
            title: 'Películas',

            mount: function (container) {
                root = container;
                destroyed = false;

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '🎬 Películas'));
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
                headEl = U.el('span', 'col__title', 'PELÍCULAS');
                head.appendChild(headEl);

                var filterWrap = U.el('div', 'col__tool');
                filterField = App.UI.Field.create({
                    placeholder: '🔍  Buscar en todas las películas...',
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

                /* Skeleton de posters mientras llega el índice (sin spinner modal). */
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
                      enabled: function () { return !!App.Catalog.vod.facets(allMovies).length; },
                      disabledHelp: App.UI.Filters.noWhere,
                      run: openFilters },
                    { keyText: '▲', label: 'Buscar películas',
                      run: function () { filterField.focusBox(); } },
                    { label: 'Buscar en todo el catálogo',
                      run: function () { App.Router.go('search', { scope: 'movie' }); } }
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

                /* El tamano del poster se calcula segun el contenedor (caben
                   dos filas exactas) -> mismo aspecto en 1080p y 4K */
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
                    onSelect: openMovie,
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
                   pantalla abre al instante y la lista muestra «Cargando...».
                   Asi, en un servidor lento, el usuario puede volver con
                   ATRAS de inmediato. */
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
                    App.UI.Modal.alert('No se pudieron cargar las películas', e.message)
                        .then(function () { App.Router.back(); });
                });
            },

            onResume: function () { if (grid) { grid.refresh(); } },

            onKey: function (code) {
                /* El panel de filtros esta abierto: las teclas son suyas. */
                if (App.UI.Filters.onKey(code)) { return true; }
                if (code === KEY.YELLOW) { toggleFav(); return true; }
                if (code === KEY.SEARCH) { App.Router.go('search', { scope: 'movie' }); return true; }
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