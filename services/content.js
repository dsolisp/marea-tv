/* ============================================================
   services/content.js
   FACHADA DE CONTENIDO.

   Las pantallas (views/*) no hablan con el servidor: piden todo aqui:

       App.Content.getLiveCategories()
       App.Content.getLiveChannels(categoryId)
       App.Content.streamUrl(item)

   Los canales en vivo, las peliculas y las series salen de App.Catalog,
   el indice local que se arma con UNA sola peticion de toda la lista:
   cambiar de carpeta deja de ser una peticion de red y el orden pasa a
   ser A-Z en vez del orden del servidor. Si el indice no se puede armar,
   se vuelve al camino viejo (una peticion por carpeta).

   La unica fuente es Xtream Codes (live, peliculas y series).
   ============================================================ */
(function (App) {
    'use strict';


    var U = App.Utils;

    var type = null;              /* 'xtream' cuando hay cuenta activa */

    var ALL_ID = '__all__';
    var FAV_ID = '__fav__';

    var C = {
        ALL_ID: ALL_ID,
        FAV_ID: FAV_ID,

        sourceType: function () { return type; },

        /**
         * Prepara el cliente con la cuenta guardada.
         * Se llama al arrancar y despues de ingresar.
         */
        init: function () {
            var p = App.Profile.get();
            if (!p) {
                type = null;
                return Promise.resolve(false);
            }
            type = 'xtream';
            App.Xtream.configure(p);
            /* Las listas completas de peliculas y series ya no se guardan en
               disco (no caben en la cuota de la TV): se borra lo que
               quedo de versiones anteriores para liberar el espacio. */
            try {
                App.Cache.dropDisk(App.Profile.key('vod.streams.all'));
                App.Cache.dropDisk(App.Profile.key('series.list.all'));
            } catch (e) { /* sin efecto */ }
            return Promise.resolve(true);
        },

        /** Si la cuenta activa tiene contenido en esa seccion */
        supports: function () {
            return type === 'xtream';
        },

        /* ==================== CANALES EN VIVO ==================== */

        /**
         * Carpetas del proveedor, con cuantos canales tiene cada una cuando
         * el indice ya esta armado (la pantalla de en vivo lo muestra al lado
         * del nombre y deja de ser una lista a ciegas).
         */
        getLiveCategories: function (force) {
            if (type !== 'xtream') {
                return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
            }
            return App.Xtream.getLiveCategories(force).then(function (cats) {
                var rows = [];
                for (var i = 0; i < cats.length; i++) {
                    var n = App.Catalog.countOf(cats[i].id);
                    /* Carpeta entera de adultos: ya no tiene canales fuera de «Adultos». */
                    if (!n && App.Catalog.isAdultFolder(cats[i].id)) { continue; }
                    rows.push({
                        id: cats[i].id,
                        name: cats[i].name,
                        count: n
                    });
                }
                return [{ id: ALL_ID, name: 'Todos los canales',
                           count: App.Catalog.countOf(ALL_ID) }].concat(rows);
            });
        },

        /**
         * Canales de una carpeta. Primero contesta el indice local; si todavia
         * no existe, se arma y se contesta de el. Si armarlo falla (servidor
         * lento, cuenta sin lista completa), se pide solo esa carpeta para no
         * dejar la pantalla vacia.
         */
        getLiveChannels: function (categoryId, force) {
            if (type !== 'xtream') {
                return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
            }
            if (categoryId === App.Catalog.ADULT_ID) {
                /* Solo existe con el indice armado; el PIN se pide en la pantalla. */
                return Promise.resolve(App.Catalog.adultChannels());
            }
            var cid = (categoryId === ALL_ID) ? '' : categoryId;
            var indexed = force ? null : App.Catalog.channelsOf(cid);
            if (indexed) { return Promise.resolve(indexed); }

            /* Camino de red (sin indice): nunca deja pasar canales de adultos. */
            var noAdult = function (list) {
                return (list || []).filter(function (c) { return !App.Catalog.isAdultItem(c); });
            };
            return App.Catalog.build(force).then(function () {
                var list = App.Catalog.channelsOf(cid);
                return list || App.Xtream.getLiveStreams(cid, force).then(noAdult);
            }, function (err) {
                if (cid) { return App.Xtream.getLiveStreams(cid, force).then(noAdult); }
                throw err;
            });
        },

        /* ==================== PELICULAS ==================== */

        /**
         * Carpetas del proveedor con su conteo real cuando el indice local
         * ya esta armado (mismo modelo que el en vivo).
         */
        getMovieCategories: function (force) {
            if (type !== 'xtream') {
                return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
            }
            return App.Xtream.getVodCategories(force).then(function (cats) {
                var rows = [];
                for (var i = 0; i < cats.length; i++) {
                    var n = App.Catalog.vod.countOf(cats[i].id);
                    if (!n && App.Catalog.vod.isAdultFolder(cats[i].id)) { continue; }
                    rows.push({
                        id: cats[i].id,
                        name: cats[i].name,
                        count: n
                    });
                }
                return [{ id: ALL_ID, name: 'Todas las películas',
                           count: App.Catalog.vod.countOf(ALL_ID) }].concat(rows);
            });
        },

        /**
         * Peliculas de una carpeta (o de una vista 'fam:'/'pais:'). Primero
         * contesta el indice local; si no existe, se arma con UNA peticion
         * de toda la lista. Si armarlo falla, se pide solo esa carpeta para
         * no dejar la pantalla vacia (el camino de siempre).
         */
        getMovies: function (categoryId, force) {
            if (type !== 'xtream') {
                return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
            }
            if (categoryId === App.Catalog.ADULT_ID) {
                return Promise.resolve(App.Catalog.vod.adultItems());
            }
            var cid = (categoryId === ALL_ID) ? '' : categoryId;
            var indexed = force ? null : App.Catalog.vod.itemsOf(cid);
            if (indexed) { return Promise.resolve(indexed); }

            var noAdult = function (list) {
                return (list || []).filter(function (m) { return !App.Catalog.isAdultItem(m); });
            };
            return App.Catalog.vod.build(force).then(function () {
                var list = App.Catalog.vod.itemsOf(cid);
                return list || App.Xtream.getVodStreams(cid, force).then(noAdult);
            }, function (err) {
                if (cid) { return App.Xtream.getVodStreams(cid, force).then(noAdult); }
                throw err;
            });
        },

        getMovieInfo: function (item) {
            return App.Xtream.getVodInfo(item.id);
        },

        /* ==================== SERIES ==================== */

        getSeriesCategories: function (force) {
            if (type !== 'xtream') {
                return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
            }
            return App.Xtream.getSeriesCategories(force).then(function (cats) {
                var rows = [];
                for (var i = 0; i < cats.length; i++) {
                    var n = App.Catalog.series.countOf(cats[i].id);
                    if (!n && App.Catalog.series.isAdultFolder(cats[i].id)) { continue; }
                    rows.push({
                        id: cats[i].id,
                        name: cats[i].name,
                        count: n
                    });
                }
                return [{ id: ALL_ID, name: 'Todas las series',
                           count: App.Catalog.series.countOf(ALL_ID) }].concat(rows);
            });
        },

        getSeriesList: function (categoryId, force) {
            if (type !== 'xtream') {
                return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
            }
            if (categoryId === App.Catalog.ADULT_ID) {
                return Promise.resolve(App.Catalog.series.adultItems());
            }
            var cid = (categoryId === ALL_ID) ? '' : categoryId;
            var indexed = force ? null : App.Catalog.series.itemsOf(cid);
            if (indexed) { return Promise.resolve(indexed); }

            var noAdult = function (list) {
                return (list || []).filter(function (s) { return !App.Catalog.isAdultItem(s); });
            };
            return App.Catalog.series.build(force).then(function () {
                var list = App.Catalog.series.itemsOf(cid);
                return list || App.Xtream.getSeries(cid, force).then(noAdult);
            }, function (err) {
                if (cid) { return App.Xtream.getSeries(cid, force).then(noAdult); }
                throw err;
            });
        },

        getSeriesInfo: function (seriesId) {
            return App.Xtream.getSeriesInfo(seriesId);
        },

        /* ==================== URL DEL STREAM ==================== */

        /**
         * Arma la direccion que se va a reproducir.
         * @param {object} item  elemento de contenido ya normalizado
         * @param {string} [ext] 'm3u8' | 'ts' para canales en vivo
         */
        streamUrl: function (item, ext) {
            if (!item) { return ''; }

            /* Favoritos e historial pueden traer la direccion ya armada */
            if (item.url) { return item.url; }

            if (type !== 'xtream') { return ''; }

            if (item.type === 'live') {
                /* Entra en juego Ajustes > "Formato de emisión preferido".
                   Si no abre, player/controller.js prueba el otro con altStreamUrl(). */
                return App.Xtream.liveUrl(item.id, ext || App.Settings.get('preferredFormat') || 'm3u8');
            }
            if (item.type === 'movie') {
                return App.Xtream.movieUrl(item.id, item.containerExtension || 'mp4');
            }
            if (item.type === 'episode') {
                return App.Xtream.episodeUrl(item.id, item.containerExtension || 'mp4');
            }
            return '';
        },

        /** Formato alterno para canales en vivo (m3u8 <-> ts) */
        altStreamUrl: function (item, currentUrl) {
            if (!item || item.type !== 'live' || type !== 'xtream') { return ''; }
            var isHls = /\.m3u8(\?|$)/i.test(currentUrl || '');
            return App.Xtream.liveUrl(item.id, isHls ? 'ts' : 'm3u8');
        },

        /* ==================== BUSQUEDA ==================== */

        /**
         * @param {string} query
         * @param {string} scope 'live' | 'movie' | 'series' | 'all'
         * @returns {Promise<{live:[], movies:[], series:[]}>}
         */
        search: function (query, scope) {
            var q = U.normalize(query);
            if (q.length < 2) {
                return Promise.resolve({ live: [], movies: [], series: [] });
            }
            scope = scope || 'all';

            function match(list) {
                return U.filterByQuery(list, query, 300);
            }

            var jobs = [];

            if (scope === 'all' || scope === 'live') {
                jobs.push(C.getLiveChannels(ALL_ID).then(match, function () { return []; }));
            } else { jobs.push(Promise.resolve([])); }

            if (scope === 'all' || scope === 'movie') {
                jobs.push(C.getMovies(ALL_ID).then(match, function () { return []; }));
            } else { jobs.push(Promise.resolve([])); }

            if (scope === 'all' || scope === 'series') {
                jobs.push(C.getSeriesList(ALL_ID).then(match, function () { return []; }));
            } else { jobs.push(Promise.resolve([])); }

            return Promise.all(jobs).then(function (r) {
                return { live: r[0], movies: r[1], series: r[2] };
            });
        },

        /* ==================== MANTENIMIENTO ==================== */

        /** Bota la cache y vuelve a pedir todo al servidor */
        refresh: function () {
            App.Cache.invalidate(App.Profile.id());
            App.Catalog.invalidate();
            return C.init();
        },

        /** epg_channel_id de todos los canales (para filtrar el XMLTV) */
        allEpgChannelIds: function () {
            return C.getLiveChannels(ALL_ID).then(function (list) {
                var ids = [];
                for (var i = 0; i < list.length; i++) {
                    if (list[i].epgChannelId) { ids.push(list[i].epgChannelId); }
                }
                return ids;
            }, function () { return []; });
        },

        /** Direccion de la guia (XMLTV) */
        epgUrl: function () {
            var p = App.Profile.get();
            if (!p) { return ''; }
            if (p.epgUrl) { return p.epgUrl; }
            if (type === 'xtream') {
                try { return App.Xtream.xmltvUrl(); } catch (e) { return ''; }
            }
            return '';
        }
    };

    App.Content = C;
})(window.App = window.App || {});
