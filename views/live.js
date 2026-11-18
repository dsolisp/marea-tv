/* ============================================================
   views/live.js
   TV EN VIVO
     Izquierda : donde mirar (temas, paises, carpetas del proveedor)
     Centro    : la lista de canales, ordenada A-Z (lista virtual)
     Derecha   : logo del canal + programa ahora/despues

   La lista sale de App.Catalog: una sola descarga de todos los canales
   alimenta las carpetas, sus conteos y el orden A-Z. Cambiar de carpeta
   ya no es una peticion de red.

   Mando (el de esta TV no tiene numeros, ni teclas de color, ni CH+/CH-):
     ▲ ▼        una fila; al mantener, salta una pantalla
     ◀ ▶        cambiar de columna
     OK         abrir el canal a pantalla completa
     ▶ / ▼ fin  abrir la barra de acciones (★, letra, mis canales, refresco)
     ◀ ▶ dentro  de la barra: moverse   OK: elegir   ▲: volver
     ▲ desde la lista: escribir en el buscador de la columna
     RETURN: volver al pantalla anterior
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var KEY = App.Keys.KEY;
    var log = App.Logger.get('Live');

    App.Views = App.Views || {};

    App.Views.live = function () {
        var root, catHost, catHeadEl, chHost, sideEl, chHeadEl, chLetterEl, azBar;
        var catList = null, chList = null;
        var categories = [];      /* las filas que se ven en la columna */
        var rawCats = [];         /* las carpetas tal como las manda el proveedor */
        var catMode = 'themes';   /* 'themes' | 'countries' | 'folders' */
        var allChannels = [];   /* TUM los canales de donde se esta mirando */
        var channels = [];      /* los que pasaron el filtro: los de pantalla */
        var filterField = null;
        var epgTimer = null, chanTimer = null;
        var loadedCatId = null;      /* evita pedir dos veces lo mismo */
        var numBuffer = '', numTimer = null, numEl = null;
        var marks = null;            /* salto A-Z de la lista en pantalla */
        var azChips = [];
        var azOpen = false;
        var azFirstRowY = 0;         /* altura de la primera fila de la tira */
        var destroyed = false;
        var fSel = {};            /* facetas elegidas: { calidad:'hd', ... } */
        var sheetHost = null;     /* columna donde vive el panel de filtros */

        var K_LAST_CAT = 'live.lastCategory';
        var K_CAT_MODE = 'live.catMode';
        var K_FACETS = 'live.facets';
        var RESUME_ID = '__resume__';
        var GO_PAIS = '__go_paises__';
        var GO_CARP = '__go_carpetas__';
        var BACK_TEMAS = '__back_temas__';
        var MODE_NAME = { themes: 'temas', countries: 'países', folders: 'carpetas' };

        /* ---------------- Kategori satiri ---------------- */
        /* ISKELET DESENI (performans):
           Satirin DOM yapisi HAVUZ OGESI BASINA BIR KEZ kurulur; kaydirma
           sirasinda yalnizca metin/gorsel guncellenir. Onceki surumde her
           satir her kaydirma adiminda sifirdan yeniden olusturuluyordu ve
           bu, TV'de gozle gorulur kasmaya yol aciyordu. */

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
            /* Las filas que cambian de vista no son canales: se leen como
               una ficha, no como una categoria mas de la misma lista. */
            U.toggleClass(node, 'cat--go', !!item.go);
        }

        /* ---------------- Kanal satiri ---------------- */
        function createChannel(node) {
            node.style.height = U.rem(5.5) + 'px';
            var texts = U.el('div', 'ch__texts');
            var r = node.__r = {
                logo: U.el('div', 'ch__logo'),
                name: U.el('div', 'ch__name'),
                epg: U.el('div', 'ch__epg'),
                flag: U.el('span', 'ch__flag'),
                fav: U.el('span', 'ch__fav')
            };
            texts.appendChild(r.name);
            texts.appendChild(r.epg);
            node.appendChild(r.logo);
            node.appendChild(texts);
            node.appendChild(r.flag);
            node.appendChild(r.fav);
        }

        /* El estado del canal en una linea: se usa para la bandera de la
           fila y para el panel de la derecha.
           ⚠ = el canal no emite (ya lo sabemos, no hay que abrirlo)
           ×N = hay N canales con el mismo nombre */
        function flagState(item) {
            if (!item) { return null; }
            if (App.Health.state(item.id) === 'sin') {
                return {
                    glyph: '\u26A0',
                    kind: 'dead',
                    text: 'Sin señal (la última prueba falló)'
                };
            }
            if (App.Catalog.isDuplicate(item)) {
                var n = item.dupCount || 2;
                return {
                    glyph: '\u00D7' + n,
                    kind: 'dup',
                    text: 'Canal repetido (' + n + ' veces)'
                };
            }
            return null;
        }

        function flagOf(item) {
            var st = flagState(item);
            return st ? st.glyph : '';
        }

        function updateChannel(node, item) {
            var r = node.__r;
            /* Sin numero: el del proveedor (2783, 3604) no se puede marcar en
               este mando y solo estorba al leer la lista de arriba abajo. */
            r.name.textContent = item.name;

            /* Bellekte XMLTV varsa satirda da program adini goster (ag istegi yok) */
            var nn = App.EPG.fromIndex(item.epgChannelId);
            r.epg.textContent = (nn && nn.now) ? nn.now.title : '';

            r.fav.textContent = App.Favorites.has(item) ? '★' : '';
            var st = flagState(item);
            r.flag.textContent = st ? st.glyph : '';
            r.flag.title = st ? st.text : '';
            App.UI.ImageLoader.into(r.logo, item.logo, U.initials(item.name));
        }

        /* ---------------- Comprobacion de senal ----------------
           Al navegar se comprueban en segundo plano los canales que
           estan cerca de la lista que se esta mirando: son unos cuantos
           por pantalla y llegan marcados ANTES de que el usuario los
           abra. La comprobacion no bloquea la navegacion. */
        var checkTimer = null;

        function channelIndex(item) {
            if (!chList || !item) { return -1; }
            var items = chList.getItems();
            for (var i = 0; i < items.length; i++) {
                if (items[i].id === item.id) { return i; }
            }
            return -1;
        }

        function repaintChannel(item) {
            var idx = channelIndex(item);
            if (idx >= 0) { chList.refreshIndex(idx); }
        }

        function probeOne(item) {
            if (!item) { return; }
            App.Health.check(item).then(function (res) {
                repaintChannel(item);
                /* Si el ajuste esta activo, el canal muerto se aparta de
                   la lista en el momento en que se comprueba. */
                if (res === 'sin' && App.Settings.get('hideDeadChannels')) {
                    applyFilter();
                }
            });
        }

        function checkAround(idx) {
            if (!chList || !App.Settings.get('checkSignal')) { return; }
            var items = chList.getItems();
            var from = Math.max(0, idx - 3);
            var to = Math.min(items.length - 1, idx + 6);
            for (var i = from; i <= to; i++) { probeOne(items[i]); }
        }

        function scheduleCheck(item) {
            if (!item || !App.Settings.get('checkSignal')) { return; }
            if (App.Health.state(item.id)) { return; }
            /* La sonda tarda: el panel puede pasar 10 s antes de responder.
               Si ya hay muchas en cola, esta espera: el usuario esta
               recorriendo la lista y no necesita un parte de cada canal. */
            if (App.Health.pending() > 8) { return; }
            if (checkTimer) { clearTimeout(checkTimer); }
            checkTimer = setTimeout(function () {
                checkTimer = null;
                checkAround(chList ? chList.getIndex() : 0);
            }, 400);
        }

        /* Revision por TANDAS: pedir los 2500 canales de golpe es una
           salvajada para el panel del proveedor (y tarda minutos). Cada
           pulsacion revisa una tanda y la siguiente sigue donde termino la
           anterior, asi que el usuario barre la carpeta a su ritmo. Los
           ya comprobados quedan en la cache y no se vuelven a pedir. */
        var CHECK_BATCH = 150;
        var checkCursor = 0;

        function checkFolder() {
            if (!chList || !chList.count()) { return; }
            var items = chList.getItems();
            var total = items.length;
            if (!total) { return; }

            var start = checkCursor % total;
            var batch = [], k, it;
            for (k = 0; k < total && batch.length < CHECK_BATCH; k++) {
                it = items[(start + k) % total];
                if (!App.Health.state(it.id)) { batch.push(it); }
            }
            checkCursor = (start + CHECK_BATCH) % total;

            if (!batch.length) {
                App.UI.Toast.info('Esta carpeta ya está comprobada');
                return;
            }

            var toast = App.UI.Toast.info('Comprobando ' + batch.length + ' canales…', 900000);
            var done = 0, alive = 0, dead = 0, quiet = 0;
            App.Health.checkAll(batch, function (res) {
                done++;
                if (res === 'ok') { alive++; }
                else if (res === 'sin') { dead++; }
                else { quiet++; }
                if (toast && toast.textContent !== undefined) {
                    toast.textContent = 'Comprobando ' + done + ' de ' + batch.length +
                        '… (' + alive + ' con señal, ' + dead + ' sin señal)';
                }
                repaintChannel(batch[done - 1]);
            }).then(function () {
                if (toast && toast.parentNode) { toast.parentNode.removeChild(toast); }
                /* El recuento dice las TRES cosas: los que tienen señal, los
                   que no la tienen y los que no respondieron (que no es lo
                   mismo que estar muertos: a lo mejor el panel tardó). */
                var msg = alive + ' con señal · ' + dead + ' sin señal';
                if (quiet) { msg += ' · ' + quiet + ' sin respuesta'; }
                App.UI.Toast.info(msg + ' (de ' + batch.length + ')');
            });
        }

        /* ---------------- Sag panel ---------------- */
        function renderSide(item) {
            U.empty(sideEl);
            if (!item) {
                sideEl.appendChild(U.el('div', 'empty__desc', 'Elige un canal'));
                return;
            }

            var logoBox = U.el('div', 'side__logo');
            sideEl.appendChild(logoBox);
            App.UI.ImageLoader.into(logoBox, item.logo, U.initials(item.name));

            sideEl.appendChild(U.el('div', 'side__name', item.name));

            /* El panel de datos dice de donde salio el canal. Con la lista
               agrupada por tema, la fila elegida ya no es su carpeta: se lee
               la del proveedor, sin adornos, y se cae a la cruda si el
               indice no la conoce. */
            var catName = App.Catalog.cleanFolder(App.Catalog.catName(item.categoryId));
            if (!catName) {
                for (var i = 0; i < rawCats.length; i++) {
                    if (rawCats[i].id === item.categoryId) { catName = rawCats[i].name; }
                }
            }
            var fam = App.Catalog.familyOf(catName);
            if (catName && fam && fam !== 'otro') {
                catName = catName + '  ·  ' + App.Catalog.familyName(fam);
            }
            sideEl.appendChild(U.el('div', 'side__cat', catName || 'Sin categoría'));

            var epgWrap = U.el('div', '');
            epgWrap.setAttribute('data-epg', '1');
            epgWrap.appendChild(U.el('div', 'side__sec', 'Guía de programación'));
            epgWrap.appendChild(U.el('div', 'side__prog', 'Cargando...'));
            sideEl.appendChild(epgWrap);

            if (App.Favorites.has(item)) {
                var fav = U.el('div', 'badge badge--ok', '★ En favoritos');
                fav.style.marginTop = '1rem';
                sideEl.appendChild(fav);
            }

            /* El estado del canal, escrito: la bandera de la fila es un
               glifo y en la TV a veces no se lee de un vistazo. */
            var stt = flagState(item);
            if (stt) {
                var badge = U.el('div', 'badge ' + (stt.kind === 'dead' ? 'badge--warn' : 'badge--mute'),
                                 stt.text);
                badge.style.marginTop = '0.6rem';
                sideEl.appendChild(badge);
            }
        }

        function renderEpgInto(wrap, nn) {
            U.empty(wrap);
            wrap.appendChild(U.el('div', 'side__sec', 'Ahora'));

            if (!nn || !nn.now) {
                wrap.appendChild(U.el('div', 'side__prog c-mute', 'No hay información del programa'));
            } else {
                wrap.appendChild(U.el('div', 'side__prog', nn.now.title));
                wrap.appendChild(U.el('div', 'side__time', App.EPG.timeRange(nn.now)));

                var pct = App.EPG.progressOf(nn.now);
                if (pct > 0) {
                    var bar = U.el('div', 'pbar side__prog-bar');
                    var fill = U.el('div', 'pbar__fill');
                    fill.style.width = Math.round(pct * 100) + '%';
                    bar.appendChild(fill);
                    wrap.appendChild(bar);
                }
                if (nn.now.desc) {
                    wrap.appendChild(U.el('div', 'side__desc clamp-4', nn.now.desc));
                }
            }

            if (nn && nn.next) {
                wrap.appendChild(U.el('div', 'side__sec', 'Siguiente'));
                wrap.appendChild(U.el('div', 'side__next', nn.next.title));
                wrap.appendChild(U.el('div', 'side__time', App.EPG.timeRange(nn.next)));
            }
        }

        function loadEpgFor(item) {
            if (epgTimer) { clearTimeout(epgTimer); }
            if (!item) { return; }

            /* Kullanici listede hizli gezerken her satirda istek atmayalim */
            epgTimer = setTimeout(function () {
                if (destroyed) { return; }
                var target = chList && chList.getItem();
                if (!target || target.key !== item.key) { return; }

                App.EPG.forChannel(item).then(function (nn) {
                    if (destroyed) { return; }
                    var cur = chList && chList.getItem();
                    if (!cur || cur.key !== item.key) { return; }
                    var wrap = sideEl.querySelector('[data-epg]');
                    if (wrap) { renderEpgInto(wrap, nn); }
                });
            }, 380);
        }

        /* ---------------- Veri yukleme ---------------- */

        /* LOS PROVEEDORES NO PRESENTAN SUS LISTAS: sueltan 21 paises
           mezclados con «& DEPORTES +3Mbps» y «P+ CINE Y SERIES FHD/HD», y
           esa columna no se puede leer. Aqui se reordena por tema, con el
           pais como bloque aparte y las carpetas crudas detras de un
           interruptor, para quien las necesite de verdad. */

        function shortcuts() {
            var rows = [];
            var recent = App.History.list('live').length;
            if (recent) {
                rows.push({ id: RESUME_ID, name: 'Seguir viendo', glyph: '▶',
                            count: Math.min(recent, 60) });
            }
            rows.push({ id: App.Content.FAV_ID, name: 'Mis canales', glyph: '★',
                        count: App.Favorites.list('live').length });
            return rows;
        }

        function goRow(id, name, glyph, count, go) {
            return { id: id, name: name, glyph: glyph, count: count, go: go };
        }

        /* Las carpetas_crudas que el proveedor de verdad mando, sin el
           pseudo-registro «Todos los canales» que añade Content. */
        function providerFolders() {
            var out = [], i;
            for (i = 0; i < rawCats.length; i++) {
                if (rawCats[i].id !== App.Content.ALL_ID) { out.push(rawCats[i]); }
            }
            return out;
        }

        function themeRows() {
            var fams = App.Catalog.families();
            if (!fams || !fams.length) { return null; }   /* indice no fiable */
            var rows = shortcuts().concat(fams);
            var paises = App.Catalog.countries();
            if (paises && paises.length) {
                rows.push(goRow(GO_PAIS, 'Ver por país', '🗺', paises.length, 'countries'));
            }
            rows.push({ id: App.Content.ALL_ID, name: 'Todos los canales',
                        glyph: '📺', count: App.Catalog.countOf('') });
            rows.push(goRow(GO_CARP, 'Carpetas del proveedor', '🗂',
                            providerFolders().length, 'folders'));
            return rows;
        }

        function countryRows() {
            var paises = App.Catalog.countries();
            if (!paises || !paises.length) { return null; }
            return shortcuts()
                .concat([goRow(BACK_TEMAS, 'Volver a temas', '↩', '', 'themes')])
                .concat(paises);
        }

        function folderRows() {
            /* El orden del proveedor no se lee: A-Z natural sobre el nombre
               limpio (sin &, P+, VIP |, FHD/HD, +3Mbps: identifican calidad,
               no contenido). «Todos los canales» queda arriba, fijo. */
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
            return rows;
        }

        /* La primera eleccion debe tener canales: los atajos de arriba suelen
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

        function loadCategories() {
            catMode = App.Storage.get(K_CAT_MODE, 'themes');
            fSel = App.Storage.get(K_FACETS, {}) || {};
            /* El indice se arma con UNA peticion de toda la lista. Si el
               servidor esta lento o la cuenta no contesta, la pantalla abre
               igual: carpetas sin conteo y canales pedidos por red al entrar
               (el camino de siempre). */
            return App.Catalog.build().catch(function (err) {
                log.warn('índice no disponible:', (err && err.detail) || err);
                return null;
            }).then(function () {
                return App.Content.getLiveCategories();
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
                /* Ni eleccion guardada (o una carpeta que ya no existe): se abre
                   una carpeta con canales, no los atajos de arriba, que la
                   primera vez suelen estar vacios. */
                if (startIdx < 0) { startIdx = defaultCatIndex(); }
                catList.setIndex(startIdx, { silent: true });
                return loadChannels(categories[startIdx]);
            });
        }

        /* Una fila «go» no tiene canales: rearma la columna con la otra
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
                              : (mode === 'countries' ? 'Canales por país'
                                                       : 'Carpetas del proveedor'));
            if (row && !row.go) { return loadChannels(row); }
            return Promise.resolve();
        }

        function loadChannels(cat) {
            if (!cat) { return Promise.resolve(); }
            if (cat.go) { return setCatMode(cat.go); }
            App.Storage.trySet(K_LAST_CAT, cat.id);
            loadedCatId = cat.id;
            chHeadEl.textContent = 'CANALES  —    ' + cat.name;

            App.UI.ImageLoader.flush();

            if (cat.id === RESUME_ID) {
                allChannels = App.Catalog.resumeChannels();
                applyFilter();
                return Promise.resolve();
            }

            if (cat.id === App.Content.FAV_ID) {
                allChannels = App.Favorites.list('live');
                applyFilter();
                return Promise.resolve();
            }

            /* ONEMLI: Liste BOSALTILMAZ.
               Onceden her kategori degisiminde liste once bosaltilip
               "Cargando..." gosteriliyordu; bu, hizli gezinirken
               titremeye ve odagin kaybolmasina yol aciyordu. Artik eski
               icerik yerinde kalir, yalnizca baslikta durum belirtilir. */
            chHeadEl.textContent += '  •  cargando...';

            return App.Content.getLiveChannels(cat.id).then(function (list) {
                if (destroyed) { return; }
                allChannels = list || [];
                applyFilter();
            }, function (err) {
                if (destroyed) { return; }
                var e = App.AppError.wrap(err);
                log.error('lista de canales', e.code, e.detail);
                loadedCatId = null;      /* tekrar denenebilsin */
                allChannels = [];
                channels = [];
                chList.setItems([], {
                    emptyText: e.message.split('\n')[0],
                    emptyIcon: '⚠'
                });
                App.UI.Toast.fromError(e, 'No se pudieron cargar los canales:');
            });
        }

        /**
         * Arama kutusundaki metne gore kanallari suzer ve listeyi tazeler.
         * Turkce karakter duyarsizdir: "guclu" ile "FUERTE" eslesir.
         * Oynatici baglami da (kanal degistirme) EKRANDA GORUNEN listedir.
         */
        /* Si el usuario cambia en Ajustes «esconder los canales sin señal»
           o «esconder los repetidos», la lista se entera al instante. */
        function onSettingsChange(ev) {
            var k = ev && ev.key;
            if (k !== 'hideDeadChannels' && k !== 'hideDuplicates' && k !== '*') { return; }
            if (!chList) { return; }
            applyFilter();
        }

        function applyFilter() {
            var raw = filterField ? filterField.getValue() : '';
            var q = U.normalize(raw);
            var hideDead = App.Settings.get('hideDeadChannels');
            var hideDup = App.Settings.get('hideDuplicates');

            var cur = chList && chList.getItem();
            var curIdx = chList ? chList.getIndex() : 0;
            /* Primero las facetas (calidad e idioma las dice el nombre de la
               carpeta), despues el texto y lo que esconden los ajustes. */
            var narrowed = App.UI.Filters.narrow(App.Catalog, allChannels, fSel);
            channels = [];
            for (var i = 0; i < narrowed.length; i++) {
                var it = narrowed[i];
                if (q && U.normalize(it.name).indexOf(q) === -1) { continue; }
                /* Los ajustes de esconder solo apartan lo que se sabe de
                   verdad: un canal comprobado sin señal y una copia con
                   el mismo nombre. Lo demas sigue a la vista. */
                if (hideDead && App.Health.state(it.id) === 'sin') { continue; }
                if (hideDup && App.Catalog.isDuplicate(it)) { continue; }
                channels.push(it);
            }
            /* La lista no vuelve arriba: el canal que se estaba mirando se
               busca en la lista nueva y se deja enfocado. */
            var keepIdx = 0;
            if (cur) {
                var found = false;
                for (var k = 0; k < channels.length; k++) {
                    if (channels[k].id === cur.id) { keepIdx = k; found = true; break; }
                }
                if (!found) {
                    /* El canal enfocado desaparecio (muerto u oculto): la
                       lista se queda en su lugar, no vuelve arriba. */
                    keepIdx = Math.min(Math.max(0, curIdx), Math.max(0, channels.length - 1));
                }
            }

            var byFacets = narrowed !== allChannels;

            chList.setItems(channels, {
                index: keepIdx,
                emptyText: q ? ('"' + raw + '" no tiene canales')
                             : (byFacets ? 'Ningún canal cumple el filtro'
                                         : 'No hay canales en esta categoría'),
                emptyIcon: q ? '🔍' : (byFacets ? '⚙' : '📭')
            });

            marks = null;
            hideLetters();

            var cat = catList && catList.getItem();
            chHeadEl.textContent = 'CANALES  —    ' + ((cat && cat.name) || '') +
                App.UI.Filters.note(fSel) +
                '  (' + channels.length + ((q || byFacets) ? (' / ' + allChannels.length) : '') + ')';

            var cur = chList.getItem();
            paintLetter(cur);
            renderSide(cur);
            loadEpgFor(cur);
        }

        /* ---------------- Salto A-Z ----------------
           Este mando no tiene numeros y el teclado de la TV se mueve letra por
           letra, asi que la via rapida para caer en «ESPN» es una fila de
           letras: ◀ ▶ para elegirla, OK para saltar. Solo aparece cuando la
           lista es larga de verdad. */

        function paintLetter(item) {
            if (!chLetterEl) { return; }
            var l = (item && channels.length >= 30) ? App.Catalog.letterOfItem(item) : '';
            chLetterEl.textContent = l === '#' ? '#' : l.toUpperCase();
            U.toggleClass(chLetterEl, 'hidden', !l);
        }

        function ensureMarks() {
            if (!marks) { marks = App.Catalog.letters(channels); }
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
                    chip.setAttribute('id', 'az-c-' + idx);
                    chip.setAttribute('data-no-auto-focus', 'true');
                    App.Nav.bind(chip, function () { jumpLetter(mark); });
                    azBar.appendChild(chip);
                    azChips.push(chip);
                })(m[i], i);
            }
            /* La tira se parte en dos filas y Nav busca por geometria: el
               ultimo chip de la primera fila no tiene nada a su derecha.
               Encadenarlos por indice cruza el salto de fila sin sorpresas. */
            for (var j = 0; j < azChips.length; j++) {
                if (j > 0) { azChips[j].setAttribute('data-nav-left', '#az-c-' + (j - 1)); }
                if (j < azChips.length - 1) {
                    azChips[j].setAttribute('data-nav-right', '#az-c-' + (j + 1));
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
            if (channels.length < 30) {
                App.UI.Toast.info('La lista es corta: se recorre con ▼');
                return false;
            }
            buildLetters();
            azOpen = true;
            azBar.classList.remove('hidden');
            /* hasta aqui la tira estaba en display:none y no tenia medida */
            azFirstRowY = azChips.length ? azChips[0].offsetTop : 0;
            /* cae en la letra del canal que se esta mirando */
            var cur = chList.getItem();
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
            chList.setIndex(mark.index, { jump: true });
            paintLetter(chList.getItem());
            App.Nav.focus(chHost);
        }

        /* Kategori odagi degisince kanallari getir (gecikmeli).
           Gecikme, kullanici kategoriler arasinda hizlica gezerken her
           satirda ag istegi acilmasini onler. */
        function onCategoryFocus(cat) {
            if (chanTimer) { clearTimeout(chanTimer); }
            if (!cat || cat.go) { return; }
            if (cat.id === loadedCatId) { return; }
            chanTimer = setTimeout(function () {
                chanTimer = null;
                if (!destroyed) { loadChannels(cat); }
            }, 260);
        }

        /* Kategoride OK'a basildi: bekleyen gecikmeyi iptal edip HEMEN yukle,
           sonra kanal kolonuna gec. */
        function selectCategory(cat) {
            if (chanTimer) { clearTimeout(chanTimer); chanTimer = null; }
            if (cat && cat.go) { return setCatMode(cat.go); }
            var p = (cat && cat.id !== loadedCatId) ? loadChannels(cat) : Promise.resolve();
            App.Nav.focus(chHost);
            return p;
        }

        /* ---------------- Eylemler ---------------- */

        function startChannel(item, index) {
            App.Router.go('player', {
                item: item,
                context: { items: channels, index: index },
                returnTo: 'live'
            });
        }

        /* El siguiente canal con señal (para saltar los muertos). */
        function nextAlive(index) {
            var total = channels.length;
            for (var i = 1; i <= total; i++) {
                var it = channels[(index + i) % total];
                if (it && App.Health.state(it.id) !== 'sin') { return it; }
            }
            return null;
        }

        /* Un canal que ya sabemos que no emite se AVISA antes de abrirlo:
           así el usuario no pierde medio minuto en reconexiones de un
           canal muerto, y decide si lo intenta igual o salta al siguiente. */
        function openChannel(item, index) {
            if (!item) { return; }

            if (item.type === 'live' && App.Health.state(item.id) === 'sin') {
                App.UI.Modal.choose('Este canal no daba señal', [
                    { label: 'Saltar al siguiente', value: 'skip', icon: '\u23ED' },
                    { label: 'Intentarlo de todos modos', value: 'try', icon: '\u25B6' }
                ], { message: 'La última prueba falló. Puede que ya esté emitiendo otra vez.' })
                    .then(function (choice) {
                        if (choice === 'skip') {
                            var nx = nextAlive(index);
                            if (!nx) {
                                App.UI.Toast.info('No hay más canales con señal en esta lista');
                                return;
                            }
                            startChannel(nx, channels.indexOf(nx));
                            return;
                        }
                        /* Solo se abre si el usuario lo pide: cancelar el
                           aviso (ATRAS) deja el canal como estaba. */
                        if (choice === 'try') { startChannel(item, index); }
                    });
                return;
            }

            startChannel(item, index);
        }

        function toggleFav() {
            var item = chList && chList.getItem();
            if (!item) { return; }
            var on = App.Favorites.toggle(item);
            App.UI.Toast.info(on ? ('★ ' + item.name + ' agregado a favoritos')
                                 : (item.name + ' quitado de favoritos'));
            chList.refreshIndex(chList.getIndex());
            renderSide(item);
            loadEpgFor(item);

            /* Favoriler kategorisindeysek listeden dus */
            var cat = catList.getItem();
            if (cat && cat.id === App.Content.FAV_ID && !on) { loadChannels(cat); }
        }

        /* Ir a la categoria de favoritos (atajo: tecla AZUL) */
        function goFavCategory() {
            var favIdx = catList.jumpTo(function (c) {
                return c.id === App.Content.FAV_ID;
            });
            if (favIdx > -1) {
                App.Nav.focus(catHost);
                loadChannels(categories[favIdx]);
            }
        }

        /* Volver a descargar TODA la lista (atajo: tecla ROJO). Con el indice
           esto es una peticion, no una por carpeta, y trae los conteos nuevos. */
        function refreshList() {
            App.UI.Loading.show('Actualizando la lista...');
            App.Catalog.build(true).then(function () {
                return loadCategories();
            }).then(function () {
                App.UI.Loading.hide();
                App.UI.Toast.success('Lista actualizada');
            }, function (err) {
                App.UI.Loading.hide();
                loadedCatId = null;         /* que se pueda volver a intentar */
                App.UI.Toast.fromError(err, 'No se pudo actualizar:');
            });
        }

        /* Sayi tuslariyla kanal numarasina atlama */
        function pushNumber(digit) {
            numBuffer += String(digit);
            if (numBuffer.length > 4) { numBuffer = numBuffer.substr(-4); }

            if (!numEl) {
                numEl = U.el('div', 'numpad');
                root.appendChild(numEl);
            }
            numEl.textContent = numBuffer;
            numEl.classList.remove('hidden');

            if (numTimer) { clearTimeout(numTimer); }
            numTimer = setTimeout(function () {
                var n = U.toInt(numBuffer, -1);
                numBuffer = '';
                if (numEl) { numEl.classList.add('hidden'); }
                if (n < 0) { return; }

                var found = chList.jumpTo(function (it) { return U.toInt(it.num, -1) === n; });
                if (found === -1 && n >= 1 && n <= channels.length) {
                    chList.setIndex(n - 1, { jump: true });
                    found = n - 1;
                }
                if (found === -1) { App.UI.Toast.warn(n + ' no se encontró el canal número'); }
                else { App.Nav.focus(chHost); }
            }, 1200);
        }

        var onFavChange = function () {
            if (chList) { chList.refresh(); }
        };

        /* Con 20 000 canales, escribir no es el camino: se elige calidad e
           idioma con flechas y la lista se estrecha al instante. */
        function openFilters() {
            return App.UI.Filters.openFor(sheetHost, {
                section: App.Catalog,
                items: function () { return allChannels; },
                text: function () { return filterField ? filterField.getValue() : ''; },
                sel: fSel,
                unit: 'canales',
                storageKey: K_FACETS,
                onFilter: applyFilter,
                onDone: function () { App.Nav.focus(chHost); }
            });
        }

        return {
            id: 'live',
            title: 'TV en vivo',

            mount: function (container) {
                root = container;
                destroyed = false;

                /* --- Ust bar --- */
                var bar = U.el('div', 'topbar');
                bar.appendChild(U.el('div', 'topbar__title', '📡 TV en vivo'));
                bar.appendChild(U.el('div', 'topbar__spacer'));
                var meta = U.el('div', 'topbar__meta');
                meta.appendChild(U.el('span', 'topbar__clock', U.hhmm(new Date())));
                bar.appendChild(meta);
                root.appendChild(bar);

                /* --- Uc kolon --- */
                var body = U.el('div', 'body');
                var cols = U.el('div', 'cols');

                /* Kategoriler */
                var colCat = U.el('div', 'col col--cats');
                catHeadEl = U.el('div', 'col__head', 'DÓNDE MIRAR');
                colCat.appendChild(catHeadEl);
                catHost = U.el('div', 'col__body');
                colCat.appendChild(catHost);
                cols.appendChild(colCat);

                /* Kanallar (+ kolon ici arama) */
                var colCh = U.el('div', 'col col--channels');
                sheetHost = colCh;
                var chHead = U.el('div', 'col__head');
                chHeadEl = U.el('span', 'col__title', 'CANALES');
                chHead.appendChild(chHeadEl);
                chLetterEl = U.el('span', 'col__badge hidden', '');
                chHead.appendChild(chLetterEl);

                var filterWrap = U.el('div', 'col__tool');
                filterField = App.UI.Field.create({
                    placeholder: '🔍  Buscar en esta lista...',
                    onChange: function () { applyFilter(); },
                    onSubmit: function () {
                        applyFilter();
                        App.Nav.focus(chHost);
                    }
                });
                filterWrap.appendChild(filterField.root);
                chHead.appendChild(filterWrap);
                colCh.appendChild(chHead);

                chHost = U.el('div', 'col__body');
                colCh.appendChild(chHost);

                /* Tira A-Z: vive oculta y solo se ve mientras se elige letra */
                azBar = U.el('div', 'azbar hidden');
                colCh.appendChild(azBar);

                cols.appendChild(colCh);

                /* EPG paneli */
                var colSide = U.el('div', 'col col--side');
                colSide.appendChild(U.el('div', 'col__head', 'DATOS DEL CANAL'));
                var sideBody = U.el('div', 'col__body');
                sideEl = U.el('div', 'side');
                sideBody.appendChild(sideEl);
                colSide.appendChild(sideBody);
                cols.appendChild(colSide);

                body.appendChild(cols);
                root.appendChild(body);

                /* --- Acciones ---
                   Antes solo vivian en las teclas de color. Los mandos
                   Samsung sin teclado numerico tardan ~10 toques en llegar;
                   aqui son botones: ▶ (o ▼ al final de la lista) abre la
                   barra, ◀ ▶ recorre, OK ejecuta, ▲ devuelve a la lista.
                   Las teclas de color siguen siendo atajo, pero el boton ya
                   no dice «AMARILLO» a quien no tiene tecla amarilla. */
                App.UI.ActionBar.render(root, [
                    {
                        keyText: '★',
                        label: function () {
                            var it = chList && chList.getItem();
                            return (it && App.Favorites.has(it))
                                ? 'Quitar de favoritos' : 'Poner en favoritos';
                        },
                        enabled: function () { return !!(chList && chList.getItem()); },
                        run: function () { toggleFav(); }
                    },
                    { keyText: '⚙', label: 'Filtrar: calidad e idioma',
                      enabled: function () { return !!App.Catalog.facets(allChannels).length; },
                      disabledHelp: App.UI.Filters.noWhere,
                      run: openFilters },
                    { keyText: '🔤', label: 'Saltar a la letra',
                      enabled: function () { return channels.length >= 30; },
                      disabledHelp: 'La lista es corta: se recorre con ▼',
                      run: showLetters },
                    { keyText: '♥', label: 'Ir a mis canales',
                      enabled: function () { return !!App.Favorites.count(); },
                      run: goFavCategory },
                    { keyText: '📡', label: 'Revisar la señal de esta carpeta',
                      enabled: function () { return !!(chList && chList.count()); },
                      run: function () { checkFolder(); } },
                    { keyText: '↻', label: 'Actualizar la lista', run: refreshList }
                ], { help: '▶ / ▼  abrir     ◀ ▶  mover     OK  elegir     ▲  volver' });

                /* --- Sanal listeler --- */
                catList = App.UI.VirtualList.create({
                    container: catHost,
                    itemHeight: U.rem(4.5),
                    create: createCategory,
                    update: updateCategory,
                    onFocusChange: onCategoryFocus,
                    onSelect: selectCategory,
                    onEdge: function (dir) {
                        if (dir === 'right') { selectCategory(catList.getItem()); return true; }
                        return false;
                    },
                    emptyText: 'No se encontraron categorías'
                });

                chList = App.UI.VirtualList.create({
                    container: chHost,
                    itemHeight: U.rem(5.5),
                    create: createChannel,
                    update: updateChannel,
                    onFocusChange: function (item) {
                        paintLetter(item);
                        renderSide(item);
                        loadEpgFor(item);
                        scheduleCheck(item);
                    },
                    onSelect: openChannel,
                    onEdge: function (dir) {
                        if (dir === 'left') { App.Nav.focus(catHost); return true; }
                        if (dir === 'up') { filterField.focusBox(); return true; }
                        /* ▶ (y ▼ al final de la lista) abren la barra de acciones */
                        if (dir === 'right' || dir === 'down') { return App.UI.ActionBar.focus(0); }
                        return false;
                    },
                    emptyText: 'No se encontraron canales'
                });

                App.Nav.bind(catHost, function () { catList.select(); }, {
                    onFocus: function () { catList.setActive(true); },
                    onBlur: function () { catList.setActive(false); }
                });
                App.Nav.bind(chHost, function () { chList.select(); }, {
                    onFocus: function () { chList.setActive(true); },
                    onBlur: function () { chList.setActive(false); },
                    isDefault: true
                });

                App.Bus.on('favorites:change', onFavChange);
                App.Bus.on('settings:change', onSettingsChange);

                /* Veri yuklemesi router gecisini BLOKLAMAZ: ekran hemen acilir,
                   liste "Cargando..." gosterir. Boylece yavas bir sunucuda
                   kullanici RETURN ile hemen geri donebilir. */
                App.Nav.focus(chHost);
                App.UI.Loading.show('Cargando categorías...');
                loadCategories().then(function () {
                    App.UI.Loading.hide();
                    if (destroyed) { return; }
                    App.Nav.focus(chHost);
                    if (chList.count()) { chList.setActive(true); }
                }, function (err) {
                    App.UI.Loading.hide();
                    if (destroyed) { return; }
                    var e = App.AppError.wrap(err);
                    App.UI.Modal.retry('No se pudieron cargar los canales', e.message)
                        .then(function (c) {
                            if (c === 'retry') {
                                App.UI.Loading.show('Reintentando...');
                                loadCategories().then(function () { App.UI.Loading.hide(); },
                                                      function () { App.UI.Loading.hide(); App.Router.back(); });
                            } else {
                                App.Router.back();
                            }
                        });
                });
            },

            onResume: function () {
                if (chList) { chList.refresh(); }
                var cur = chList && chList.getItem();
                if (cur) { renderSide(cur); loadEpgFor(cur); }
            },

            onKey: function (code) {
                /* El panel de filtros esta abierto: las teclas son suyas. */
                if (App.UI.Filters.onKey(code)) { return true; }
                /* La tira A-Z es una capa encima de la lista: ▲ o Atras
                   cierran la tira, no la pantalla. */
                if (azOpen && (code === KEY.BACK || (code === KEY.UP && azOnFirstRow()))) {
                    hideLetters();
                    App.Nav.focus(chHost);
                    return true;
                }
                if (App.Keys.isNumberKey(code)) {
                    pushNumber(App.Keys.numberOf(code));
                    return true;
                }
                if (code === KEY.YELLOW) { toggleFav(); return true; }
                if (code === KEY.BLUE) { goFavCategory(); return true; }
                if (code === KEY.RED) { refreshList(); return true; }
                if (code === KEY.SEARCH) { App.Router.go('search'); return true; }
                return false;
            },

            onBack: function () {
                if (azOpen) {
                    hideLetters();
                    App.Nav.focus(chHost);
                    return true;
                }
                /* En una vista secundaria (paises, carpetas del proveedor),
                   ATRAS vuelve a temas: es el camino por el que se entro. */
                if (catMode !== 'themes') {
                    setCatMode('themes');
                    App.Nav.focus(catHost);
                    return true;
                }
                /* Kanal listesindeysek once kategori kolonuna don */
                if (App.Nav.get() === chHost && catList && catList.count() > 1) {
                    App.Nav.focus(catHost);
                    return true;
                }
                return false;   /* Router bir ust ekrana donsun */
            },

            unmount: function () {
                destroyed = true;
                if (epgTimer) { clearTimeout(epgTimer); }
                if (chanTimer) { clearTimeout(chanTimer); }
                if (numTimer) { clearTimeout(numTimer); }
                App.Bus.off('favorites:change', onFavChange);
                App.Bus.off('settings:change', onSettingsChange);
                App.UI.Filters.abort();
                App.UI.ActionBar.destroy();
                App.UI.ImageLoader.flush();
                if (catList) { catList.destroy(); }
                if (chList) { chList.destroy(); }
                catList = chList = null;
                filterField = null;
                sheetHost = null;
                azChips = [];
                marks = null;
                azOpen = false;
                azFirstRowY = 0;
            }
        };
    };
})(window.App = window.App || {});
