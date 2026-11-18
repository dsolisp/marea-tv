/* ============================================================
   views/search.js
   BUSCAR
   Arriba : cuadro de texto + alcance (Todo/Canales/Películas/Series)
   Abajo  : lista de resultados, con el panel de filtros y la tira A-Z encima

   La busqueda es LOCAL sobre las listas descargadas (Xtream no tiene
   un endpoint de busqueda fiable). Se normalizan los acentos: «guclu»
   encuentra a «fuerte».

   Escribir en el mando es lo ultimo que uno quiere, y aqui era lo UNICO:
   se entraba a «Buscar», la pantalla no mostraba nada hasta la segunda
   letra y todo el camino pasaba por el teclado. Sin consulta la pantalla
   ahora se recorre con dos botones:
     - se muestra TODO el alcance, ordenado A-Z, y se abre con OK;
     - las mismas facetas (plataforma, calidad, idioma) de TV en vivo,
       peliculas y series estrechan esa lista;
     - la tira A-Z lleva a la letra que uno quiere;
     - la ultima busqueda que dio resultados vuelve con un solo OK.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;

    App.Views = App.Views || {};

    /* La lista A-Z con la que «Buscar» se recorre sin escribir nada se arma
       una sola vez por cuenta, alcance y version del indice: ordenar las
       100 000 filas de un proveedor real cuesta segundos, y salir y volver a
       entrar no tiene por que volver a costarlos.
       Limite a conciencia: se guarda solo la ultima copia (la del alcance
       usado); ir y venir entre alcances la vuelve a armar. */
    var browseCache = null;

    /** Identifica lo que hay detras: otra cuenta o un «Actualizar el
        catalogo» cambian las filas y hay que ordenar de nuevo. */
    function browseStamp() {
        return (App.Profile && App.Profile.id ? App.Profile.id() : '') +
               '|' + App.Catalog.generation();
    }

    App.Views.search = function () {
        var root, listHost, headEl, field, scopeEl, resultsEl, azBar;
        var list = null;
        var results = [];       /* lo que da la pantalla: consulta o catalogo */
        var shown = [];         /* lo que se ve: encima, los filtros puestos */
        var fSel = {};          /* { plataforma:'netflix', calidad:'4k', ... } */
        var scope = 'all';
        var scopeChips = [];
        var filterChip = null;  /* el ultimo chip del alcance es ⚙ Filtrar */
        var searchTimer = null;
        var destroyed = false;

        var browsing = false;   /* la lista es el catalogo, no una consulta */
        var browse = null;      /* { scope, items } catalogo ya armado y ordenado */
        var gen = 0;            /* lo que llega tarde no pisa la pantalla */
        var lastQ = '';         /* ultima busqueda que dio resultados */

        var marks = null;       /* saltos A-Z de lo que esta en pantalla */
        var azChips = [];
        var azOpen = false;
        var azFirstRowY = 0;    /* altura de la primera fila de la tira */

        var K_FACETS = 'search.facets';
        var K_LAST = 'search.last';

        /* Una lista por debajo de este numero se recorre mejor con ▼ que con
           una tira de letras: la tira costaria mas teclas de las que ahorra. */
        var AZ_MIN = 30;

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
            /* El numero de canal sirve para sintonizar; el de una pelicula no
               dice nada y «Canal 15045» junto a un poster es mentira. Lo que
               identifica a un resultado repetido es la carpeta de donde salio,
               buscada en el indice de SU seccion (el mismo numero significa
               otra cosa en canales, peliculas y series). */
            if (item.type === 'live' && item.num) { sub.push('Canal ' + item.num); }
            var sec = sectionOf(item);
            var cat = item.categoryName || (sec && sec.catName
                        ? sec.catName(item.categoryId) : '');
            if (cat) { sub.push(cat); }
            texts.appendChild(U.el('div', 'ch__epg', sub.join('  •  ')));
            node.appendChild(texts);

            node.appendChild(U.el('span', 'ch__fav', App.Favorites.has(item) ? '★' : ''));
        }

        /* ---------------- Filtros de verdad (sin teclado) ----------------
           Escribir en la TV es lo ultimo que uno quiere: «Buscar» no tenia
           mas camino que el cuadro de texto. La misma consulta se puede
           estrechar por plataforma, calidad o idioma con el panel de siempre,
           que aqui trabaja sobre una SECCION COMPUESTA: los resultados mezclan
           canales, peliculas y series, y el numero de carpeta no dice de cual
           vienen, asi que las facetas se leen por elemento. */
        function bucketOf(item) {
            var t = item && item.type;
            return t === 'movie' ? 'movie' : (t === 'series' ? 'series' : 'live');
        }

        /* El indice del en vivo ES App.Catalog; peliculas y series son
           secciones hermanas con exactamente la misma cara. */
        function sectionOfKey(key) {
            return key === 'movie' ? App.Catalog.vod
                 : (key === 'series' ? App.Catalog.series : App.Catalog);
        }

        function sectionOf(item) {
            return sectionOfKey(bucketOf(item));
        }

        /** Pasa un elemento la seleccion de grupos? (AND entre grupos) */
        function passesFacets(item, sel) {
            var ids = App.Catalog.facetGroupIds, f = mixed.facetOfItem(item);
            var i, gid;
            for (i = 0; i < ids.length; i++) {
                gid = ids[i];
                if (sel[gid] && (!f || f[gid] !== sel[gid])) { return false; }
            }
            return true;
        }

        /* Grupos de las tres secciones, unidos: «4K» suma sus canales, sus
           peliculas y sus series en un solo chip con el total real. */
        function mergeGroups(items) {
            var buckets = { live: [], movie: [], series: [] }, i;
            for (i = 0; i < items.length; i++) { buckets[bucketOf(items[i])].push(items[i]); }

            var order = ['live', 'movie', 'series'];
            var slots = {}, k, j, g, v, slot;
            for (k = 0; k < order.length; k++) {
                var sec = sectionOfKey(order[k]);
                if (!sec) { continue; }
                /* Una seccion sin nada en la lista que se esta viendo no aporta
                   ni un conteo: pedirle facetas con la lista vacia devuelve el
                   indice entero, y ahi «Ingles» sumaria peliculas y canales que
                   no estan delante del usuario. */
                if (!buckets[order[k]].length) { continue; }
                var groups = sec.facets(buckets[order[k]]);
                for (i = 0; i < groups.length; i++) {
                    g = groups[i];
                    slot = slots[g.id];
                    if (!slot) {
                        slot = slots[g.id] = { name: g.name, glyph: g.glyph, byId: {} };
                    }
                    for (j = 0; j < g.values.length; j++) {
                        v = g.values[j];
                        if (!slot.byId[v.id]) {
                            slot.byId[v.id] = { id: v.id, label: v.label, count: 0 };
                        }
                        slot.byId[v.id].count += v.count;
                    }
                }
            }

            /* Un valor que aparece en dos secciones es el MISMO filtro, y un
               grupo con una sola opcion no estrecha nada. El orden de los
               grupos es el del catalogo, no el de quien llego primero; dentro
               de cada grupo, lo mas usado adelante. */
            var final = [], ids = App.Catalog.facetGroupIds, n, values;
            for (n = 0; n < ids.length; n++) {
                slot = slots[ids[n]];
                if (!slot) { continue; }
                values = [];
                for (v in slot.byId) {
                    if (Object.prototype.hasOwnProperty.call(slot.byId, v)) { values.push(slot.byId[v]); }
                }
                if (values.length < 2) { continue; }
                values.sort(function (a, b) {
                    if (b.count !== a.count) { return b.count - a.count; }
                    return a.label < b.label ? -1 : (a.label > b.label ? 1 : 0);
                });
                final.push({ id: ids[n], name: slot.name, glyph: slot.glyph, values: values });
            }
            return final;
        }

        var memo = null;
        var mixed = {
            facets: function (items) {
                if (memo && memo.list === items) { return memo.groups; }
                memo = { list: items, groups: mergeGroups(items) };
                return memo.groups;
            },
            facetOf: function () { return null; },        /* sin elemento no hay sección */
            facetOfItem: function (item) {
                var sec = sectionOf(item);
                return sec ? sec.facetOf(item.categoryId) : null;
            },
            filter: function (items, sel) {
                var out = [], i;
                for (i = 0; i < items.length; i++) {
                    if (passesFacets(items[i], sel)) { out.push(items[i]); }
                }
                return out;
            }
        };

        function openFilters() {
            return App.UI.Filters.openFor(resultsEl, {
                section: mixed,
                items: function () { return results; },
                text: function () { return ''; },     /* la consulta ya esta aplicada */
                sel: fSel,
                unit: browsing ? 'elementos' : 'resultados',
                storageKey: K_FACETS,
                onFilter: renderResults,
                onDone: function () { App.Nav.focus(listHost); }
            });
        }

        /* ⚙ Filtrar sin bajar la lista: mismo panel, misma explicacion cuando
           no hay de donde elegir. */
        function pickFilters() {
            if (mixed.facets(results).length) { return openFilters(); }
            App.UI.Toast.info(results.length
                ? 'Estos elementos no tienen plataforma, calidad ni idioma que elegir'
                : 'Aún no hay nada en la lista que filtrar');
            return false;
        }

        /* El chip se atenúa solo cuando la lista de ahora no da facetas, para
           que no prometa un botón muerto. */
        function syncFilterChip() {
            if (!filterChip) { return; }
            U.toggleClass(filterChip, 'is-disabled', !mixed.facets(results).length);
        }

        function setScope(id) {
            scope = id;
            for (var i = 0; i < scopeChips.length; i++) {
                U.toggleClass(scopeChips[i], 'is-selected', SCOPES[i].id === id);
            }
            doSearch();
        }

        /* Pinta lo que se ve: `results` es la consulta (o el catalogo entero
           cuando no se escribio nada), `shown` es lo que ademas pasa los
           filtros. El encabezado nunca promete de mas, y la lista vacia dice
           quien la vacio (los filtros, o que aun no llego nada). */
        function renderResults() {
            shown = App.UI.Filters.narrow(mixed, results, fSel);
            marks = null;                       /* la tira apunta a otra lista */
            syncFilterChip();

            var noun = browsing ? 'EXPLORAR' : 'RESULTADOS';

            if (!results.length) {
                headEl.textContent = noun;
                list.setItems([], {
                    emptyText: browsing ? 'El catálogo está vacío'
                                        : '"' + field.getValue() + '" no tiene resultados',
                    emptyIcon: '🔍'
                });
                return;
            }

            headEl.textContent = noun + '  (' + shown.length +
                (shown.length !== results.length ? ' de ' + results.length : '') + ')' +
                App.UI.Filters.note(fSel);
            list.setItems(shown, {
                emptyText: 'Ninguno de los ' + results.length + ' elementos pasa ' +
                           App.UI.Filters.summary(fSel) + '.  AZUL  los quita.',
                emptyIcon: '⚙'
            });
        }

        /* ---------------- Sin escribir nada: recorrer el alcance ----------------
           El catalogo completo del alcance elegido, ordenado A-Z. Se arma una
           sola vez por alcance y se guarda: son miles de referencias a los
           elementos que ya estaban en memoria, no copias.

           Se pinta POR SECCIONES, no al final. En una cuenta real el indice de
           peliculas y series tarda unos veinte segundos en armarse, y veinte
           segundos de reloj de arena son veinte segundos en que el mando no
           puede hacer nada. Cada seccion que llega se ordena sola y se suma al
           resto con un merge lineal: el resultado es exactamente el mismo orden
           que ordenar el total de una vez, por una pasada en vez de tres. */
        function browseJobs(which) {
            var ALL = App.Content.ALL_ID, jobs = [];
            if (which === 'all' || which === 'live') {
                jobs.push(function () { return App.Content.getLiveChannels(ALL); });
            }
            if (which === 'all' || which === 'movie') {
                jobs.push(function () { return App.Content.getMovies(ALL); });
            }
            if (which === 'all' || which === 'series') {
                jobs.push(function () { return App.Content.getSeriesList(ALL); });
            }
            return jobs;
        }

        /** Dos listas ya ordenadas -> una lista ordenada, en una pasada. */
        function mergeSorted(a, b) {
            var out = [], i = 0, j = 0;
            while (i < a.length && j < b.length) {
                if (App.Catalog.cmpName(a[i], b[j]) <= 0) { out.push(a[i]); i++; }
                else { out.push(b[j]); j++; }
            }
            while (i < a.length) { out.push(a[i]); i++; }
            while (j < b.length) { out.push(b[j]); j++; }
            return out;
        }

        function showBrowse() {
            browsing = true;
            var myGen = gen;

            if (browse && browse.scope === scope) {
                results = browse.items;
                renderResults();
                return;
            }
            if (browseCache && browseCache.scope === scope &&
                browseCache.stamp === browseStamp()) {
                browse = browseCache;
                results = browse.items;
                renderResults();
                return;
            }

            var jobs = browseJobs(scope);
            var merged = [], left = jobs.length, failed = 0, firstErr = null;

            var done = function () {
                if (--left > 0) { return; }
                /* Si no llego nada y se cayo todo, lo que se muestra es el
                   error del proveedor, no un «catalogo vacio» que miente. */
                if (!merged.length && failed === jobs.length && firstErr) {
                    var e = App.AppError.wrap(firstErr);
                    list.setItems([], { emptyText: e.message.split('\n')[0], emptyIcon: '⚠' });
                    return;
                }
                browse = { scope: scope, items: merged, stamp: browseStamp() };
                browseCache = browse;
            };
            var landed = function (rows) {
                if (destroyed || myGen !== gen) { return; }
                merged = mergeSorted(merged, App.Catalog.sortByName(rows || []));
                results = merged;
                renderResults();
                done();
            };
            var miss = function (err) {
                if (destroyed || myGen !== gen) { return; }
                failed++;
                if (!firstErr) { firstErr = err; }
                done();
            };

            results = [];
            headEl.textContent = 'EXPLORAR';
            list.setItems([], { emptyText: 'Cargando el catálogo...', emptyIcon: '⏳' });

            for (var i = 0; i < jobs.length; i++) {
                try { jobs[i]().then(landed, miss); }
                catch (syncErr) { miss(syncErr); }
            }
        }

        /** Guarda la ultima busqueda que trajo algo, para volver a ella sin teclado. */
        function remember(query) {
            if (query === lastQ) { return; }
            lastQ = query;
            App.Storage.set(K_LAST, query);
        }

        function repeatLast() {
            if (!lastQ) { return false; }
            field.setValue(lastQ);
            doSearch();
            App.Nav.focus(listHost);
            return true;
        }

        function doSearch() {
            var q = field.getValue();
            gen++;
            if (searchTimer) { clearTimeout(searchTimer); }
            hideLetters();

            if (q.length < 2) { showBrowse(); return; }

            browsing = false;
            results = [];
            list.setItems([], { emptyText: 'Buscando...', emptyIcon: '⏳' });

            var myGen = gen;
            searchTimer = setTimeout(function () {
                if (destroyed || myGen !== gen) { return; }
                App.Content.search(q, scope).then(function (r) {
                    if (destroyed || myGen !== gen) { return; }
                    results = [].concat(r.live, r.movies, r.series);
                    if (results.length) { remember(q); }
                    renderResults();
                }, function (err) {
                    if (destroyed || myGen !== gen) { return; }
                    var e = App.AppError.wrap(err);
                    list.setItems([], { emptyText: e.message.split('\n')[0], emptyIcon: '⚠' });
                });
            }, 400);
        }

        function openCurrent(item, index) {
            /* El reproductor recorre lo que esta en pantalla, no la consulta
               completa: con un filtro puesto, «siguiente» no puede saltar a
               algo que quien mira no ve. */
            var sameType = shown.filter(function (x) { return x.type === item.type; });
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

        /* ---------------- Salto A-Z ----------------
           iguales teclas y igual tira que en TV en vivo, peliculas y series:
           aqui la lista es larga de verdad (miles de elementos), y sin numeros
           en el mando la letra es la unica forma de caer en «T» sin bajar
           400 filas. */

        function ensureMarks() {
            if (!marks) { marks = App.Catalog.letters(shown); }
            return marks;
        }

        function buildLetters() {
            var m = ensureMarks();
            U.empty(azBar);
            azChips = [];
            for (var i = 0; i < m.length; i++) {
                (function (mark, idx) {
                    var chip = U.el('button', 'azchip',
                                    mark.letter === '#' ? '#' : mark.letter.toUpperCase());
                    chip.setAttribute('type', 'button');
                    chip.setAttribute('id', 'az-s-' + idx);
                    chip.setAttribute('data-no-auto-focus', 'true');
                    App.Nav.bind(chip, function () { jumpLetter(mark); });
                    azBar.appendChild(chip);
                    azChips.push(chip);
                })(m[i], i);
            }
            /* La tira se parte en varias filas y Nav busca por geometria: el
               ultimo chip de una fila no tiene nada a su derecha. Encadenarlos
               por indice cruza el salto de fila sin sorpresas. */
            for (var j = 0; j < azChips.length; j++) {
                if (j > 0) { azChips[j].setAttribute('data-nav-left', '#az-s-' + (j - 1)); }
                if (j < azChips.length - 1) {
                    azChips[j].setAttribute('data-nav-right', '#az-s-' + (j + 1));
                }
            }
            azBar.appendChild(U.el('div', 'azbar__hint',
                                   '◀ ▶  letra     OK  saltar     ▲  volver a la lista'));
        }

        /** ▲ solo sale de la tira cuando se esta en su primera fila; si no,
            la fila de arriba pide otra letra. */
        function azOnFirstRow() {
            var el = App.Nav.get();
            return !!el && azChips.indexOf(el) !== -1 && el.offsetTop <= azFirstRowY;
        }

        function showLetters() {
            if (shown.length < AZ_MIN) {
                App.UI.Toast.info('La lista es corta: se recorre con ▼');
                return false;
            }
            buildLetters();
            azOpen = true;
            azBar.classList.remove('hidden');
            /* hasta aqui la tira estaba en display:none y no tenia medida */
            azFirstRowY = azChips.length ? azChips[0].offsetTop : 0;
            /* cae en la letra del elemento que se esta mirando */
            var cur = list && list.getItem();
            var want = cur ? App.Catalog.letterOfItem(cur) : '';
            for (var i = 0; i < azChips.length; i++) {
                if (String(azChips[i].textContent).toLowerCase() === want) {
                    App.Nav.focus(azChips[i]);
                    return true;
                }
            }
            App.Nav.focus(azChips[0]);
            return true;
        }

        function hideLetters() {
            azOpen = false;
            if (azBar) { azBar.classList.add('hidden'); }
        }

        function jumpLetter(mark) {
            hideLetters();
            list.setIndex(mark.index, { jump: true });
            App.Nav.focus(listHost);
        }

        return {
            id: 'search',
            title: 'Buscar',

            mount: function (container, params) {
                root = container;
                destroyed = false;
                if (params && params.scope) { scope = params.scope; }
                /* Los filtros elegidos la ultima vez siguen puestos: en la TV
                   se entra y se sale de la busqueda buscando lo mismo. */
                fSel = App.Storage.get(K_FACETS, {}) || {};
                lastQ = App.Storage.get(K_LAST, '') || '';
                memo = null;
                browse = (browseCache && browseCache.stamp === browseStamp())
                    ? browseCache : null;
                marks = null;
                results = [];
                shown = [];

                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '🔍 Buscar'));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                root.appendChild(bar);

                var body = U.el('div', 'body');

                /* --- Cuadro de texto y alcance --- */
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
                /* El ultimo chip no es un alcance: es la puerta a los filtros.
                   La barra de acciones vive al pie de la lista, y en el catalogo
                   completo ese pie esta a cien mil pulsaciones de ▼. ▶ desde
                   cualquier fila ya trae a esta fila de chips, asi que filtrar
                   queda a dos teclas se este donde se este. */
                filterChip = U.el('div', 'scope-chip scope-chip--action', '⚙ Filtrar');
                App.Nav.bind(filterChip, function () { pickFilters(); });
                scopeEl.appendChild(filterChip);
                barRow.appendChild(scopeEl);
                body.appendChild(barRow);

                /* --- Lista --- */
                var col = U.el('div', 'search__results');
                resultsEl = col;        /* el panel de filtros vive aqui encima */
                headEl = U.el('div', 'col__head', 'EXPLORAR');
                col.appendChild(headEl);
                listHost = U.el('div', 'col__body');
                col.appendChild(listHost);

                /* La tira A-Z vive oculta y solo se ve mientras se elige letra.
                   Va ENCIMA del pie de la lista (absoluta) para que la
                   geometria del virtualList no se desplace al abrirla. */
                azBar = U.el('div', 'azbar hidden');
                col.appendChild(azBar);

                body.appendChild(col);
                root.appendChild(body);

                /* --- Acciones ---
                   La barra se abre con ▼ o ▶ al final de la lista, OK ejecuta
                   y ▲ devuelve el foco a la lista. ⚙ y 🔤 funcionan aunque no
                   se haya escrito nada: recorrer el catalogo sin teclado es
                   justamente para lo que sirve esta pantalla. */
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
                    },
                    { keyText: '⚙', label: 'Filtrar: plataforma, calidad, idioma',
                      enabled: function () { return !!mixed.facets(results).length; },
                      disabledHelp: results.length
                          ? 'Estos elementos no tienen plataforma, calidad ni idioma que elegir'
                          : 'Aún no hay nada en la lista que filtrar',
                      run: openFilters },
                    { keyText: '🔤', label: 'Saltar a la letra',
                      enabled: function () { return shown.length >= AZ_MIN; },
                      disabledHelp: 'La lista es corta: se recorre con ▼',
                      run: showLetters },
                    { keyText: '↺',
                      label: function () { return 'Repetir la última búsqueda: ' + lastQ; },
                      visible: function () { return !!lastQ; },
                      run: repeatLast }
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
                /* El panel de filtros esta abierto: las teclas son suyas. */
                if (App.UI.Filters.onKey(code)) { return true; }
                /* La tira A-Z es una capa encima de la lista: ▲ o ATRAS
                   cierran la tira, no la pantalla. */
                if (azOpen && (code === KEY.BACK || (code === KEY.UP && azOnFirstRow()))) {
                    hideLetters();
                    App.Nav.focus(listHost);
                    return true;
                }
                if (code === KEY.YELLOW) {
                    if (App.Nav.get() === listHost) { toggleFavCurrent(); }
                    return true;
                }
                /* El boton SEARCH del mando ya trae a esta pantalla desde el
                   Inicio. Pulsarlo otra vez es el gesto de «quiero escribir»,
                   así que pasa el foco al cuadro: la lista sigue intacta. */
                if (code === KEY.SEARCH) {
                    hideLetters();
                    field.focusBox();
                    return true;
                }
                return false;
            },

            onBack: function () {
                if (azOpen) {
                    hideLetters();
                    App.Nav.focus(listHost);
                    return true;
                }
                /* ATRAS sobre la lista devuelve el foco al cuadro de texto:
                   lo escrito se conserva, borrarlo es decision de quien mira. */
                if (App.Nav.get() === listHost) { field.focusBox(); return true; }
                return false;
            },

            unmount: function () {
                destroyed = true;
                gen++;
                if (searchTimer) { clearTimeout(searchTimer); }
                App.UI.Filters.abort();
                App.UI.ActionBar.destroy();
                App.UI.ImageLoader.flush();
                if (list) { list.destroy(); }
                list = null;
                scopeChips = [];
                filterChip = null;
                resultsEl = null;
                azChips = [];
                azBar = null;
                azOpen = false;
                azFirstRowY = 0;
                marks = null;
                /* Las filas de esta pantalla se sueltan; la copia ordenada se
                   queda en el modulo para la proxima entrada. */
                browse = null;
                results = [];
                shown = [];
            }
        };
    };
})(window.App = window.App || {});
