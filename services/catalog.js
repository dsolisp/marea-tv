/* ============================================================
   services/catalog.js
   INDICE LOCAL DEL CANAL EN VIVO.

   El proveedor manda dos listas: las carpetas (get_live_categories)
   y los canales (get_live_streams). Cada canal YA trae su
   category_id, asi que con UNA sola peticion de todos los canales
   se puede saber cuantos hay en cada carpeta, armar cada carpeta
   sin volver a la red y ordenar todo A-Z.

   Sin este indice pasaba lo que se ve en pantalla:
     - cambiar de carpeta era una peticion de red nueva cada vez;
     - el orden era el del servidor, asi que «ESPN» salia repartido
       entre USA, LIB, F1, MX y ARG;
     - las carpetas no mostraban cuantos canales tenian.

   MEMORIA (la TV anda con ~450 MB libres):
     - el indice no copia canales, guarda referencias a los objetos
       que ya devolvio Xtream;
     - la lista cruda vive en Cache/BigStore; el meta del indice
       (orden, temas, paises, duplicados) se guarda slim en BigStore
       para no reordenar 100k canales en cada arranque frio;
     - las facetas se calculan lazy al abrir filtros;
     - una sola construccion a la vez.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var log = App.Logger.get('Catalog');

    var ALL_ID = '__all__';

    var index = null;         /* {owner, all, byCat, counts, cats, total, byCatUsable} */
    var building = null;      /* single-flight */
    var buildGen = 0;         /* evita que un build viejo borre el building actual */
    /* Sube cada vez que se bota un indice, el del en vivo o el de una
       seccion: quien tenga datos derivados (la lista A-Z de «Buscar») sabe
       asi que le toca volver a armarlos. */
    var generation = 0;

    /* El indice pertenece a la cuenta con la que se armo. Cambiar de lista
       sin reiniciar la app no debe contestar con los canales de la anterior. */
    function mine() {
        return !!index && index.owner === App.Profile.id();
    }

    /* Taxonomia pura (services/catalogTaxonomy.js) */
    var T = App.CatalogTaxonomy;
    var FAM = T.FAM;
    var VOD_FAM = T.VOD_FAM;
    var SERIES_FAM = T.SERIES_FAM;
    var ADULT_ID = T.ADULT_ID;
    var sortKeyOf = T.sortKeyOf;
    var cmpText = T.cmpText;
    var cmpChannel = T.cmpChannel;
    var letterOf = T.letterOf;
    var sortByName = T.sortByName;
    var letters = T.letters;
    var indexOfLetter = T.indexOfLetter;
    var cleanFolder = T.cleanFolder;
    var countryOf = T.countryOf;
    var familyOf = T.familyOf;
    var vodFamilyOf = T.vodFamilyOf;
    var seriesFamilyOf = T.seriesFamilyOf;
    var facetMatch = T.facetMatch;
    var facetsOfName = T.facetsOfName;
    var ensureFacets = T.ensureFacets;
    var facetGroupsOf = T.facetGroupsOf;
    var addFacets = T.addFacets;
    var filterByFacets = T.filterByFacets;
    var facetsFor = T.facetsFor;
    var anyFacet = T.anyFacet;
    var facetLabels = T.facetLabels;
    var dupKey = T.dupKey;
    var isAdultText = T.isAdultText;
    var splitAdult = T.splitAdult;

    /**
     * Nucleo del indice, compartido por en vivo, peliculas y series:
     * orden natural A-Z, carpetas con conteo, temas/paises y duplicados.
     * No copia elementos: guarda referencias a los objetos que ya devolvio
     * Xtream (la TV anda con ~450 MB libres).
     * @param {Array} items lista completa ya normalizada
     * @param {Array} cats carpetas del proveedor
     * @param {function} famFn clasificador de carpeta (familyOf, vodFamilyOf...)
     */
    function indexList(items, cats, famFn) {
        var byCat = {}, counts = {}, names = {}, i, ch, cid;

        for (i = 0; i < items.length; i++) { sortKeyOf(items[i]); }
        items.sort(cmpChannel);

        for (i = 0; i < items.length; i++) {
            ch = items[i];
            cid = ch.categoryId || '';
            if (!byCat[cid]) { byCat[cid] = []; }
            byCat[cid].push(ch);
            counts[cid] = (counts[cid] || 0) + 1;
        }

        /* Guardado de fiabilidad: hay paneles que numeran las carpetas de
           una forma en get_*_categories y de otra en los elementos. Si
           casi ninguna carpeta encuentra elementos, el indice no sirve para
           responder por carpeta y Content vuelve a pedir por red. */
        var empty = 0;
        var rows = [];
        for (i = 0; i < cats.length; i++) {
            var n = counts[cats[i].id] || 0;
            names[cats[i].id] = cats[i].name;
            if (!n) { empty++; }
            rows.push({ id: cats[i].id, name: cats[i].name, count: n });
        }
        var byCatUsable = cats.length === 0 || empty < cats.length * 0.5;

        /* Temas y paises: cada carpeta del proveedor cae en UNA familia,
           asi que los elementos se agrupan sin tocar la lista cruda y sin
           copiar objetos. Aqui se guarda QUE carpetas forman cada tema;
           la mezcla se hace al pedirlas, una sola vez por tema.
           COSTE: una vista mezclada es un array de referencias del tamano
           del tema y queda en memoria hasta el proximo invalidate. */
        var famOf = {}, famOrder = {}, famCounts = {};
        var countryOrder = {}, countryCounts = {};
        if (byCatUsable) {
            for (i = 0; i < cats.length; i++) {
                cid = cats[i].id;
                var fid = famFn(cats[i].name);
                famOf[cid] = fid;
                famCounts[fid] = (famCounts[fid] || 0) + (counts[cid] || 0);
                if (!famOrder[fid]) { famOrder[fid] = []; }
                famOrder[fid].push(cid);

                var pais = countryOf(cats[i].name);
                if (pais) {
                    if (!countryOrder[pais]) { countryOrder[pais] = []; }
                    countryOrder[pais].push(cid);
                    countryCounts[pais] = (countryCounts[pais] || 0) + (counts[cid] || 0);
                }
            }
        }

        /* ---------------- Duplicados ----------------
           Dos cosas distintas se llaman «duplicado»:
           a) El MISMO elemento en varias carpetas: el proveedor lo repite
              con el mismo id. En una vista que mezcla carpetas (tema, pais)
              apareceria DOS veces.
           b) DOS elementos distintos con el mismo nombre: en el en vivo es
              un duplicado de verdad y se marca para poder esconderlo. En
              peliculas y series el mismo nombre suele ser OTRO corte (idioma,
              calidad, version): se cuenta pero no se esconde por defecto.
           Se distinguen con el id: si coincide, es el mismo y se muestra una vez. */
        var seenById = {}, dupIds = {}, dupNames = {}, i2, ch2, nameKey;
        var unique = [];
        for (i2 = 0; i2 < items.length; i2++) {
            ch2 = items[i2];
            var sid = String(ch2.id);
            if (!seenById[sid]) {
                seenById[sid] = true;
                unique.push(ch2);
            }
            nameKey = dupKey(ch2.name);
            if (!dupNames[nameKey]) { dupNames[nameKey] = []; }
            if (dupNames[nameKey].indexOf(sid) === -1) { dupNames[nameKey].push(sid); }
        }
        /* La primera aparicion de cada nombre se queda; las demas se
           marcan como duplicado (ocultables con un solo ajuste en el en vivo). */
        var firstOfName = {};
        for (i2 = 0; i2 < unique.length; i2++) {
            ch2 = unique[i2];
            nameKey = dupKey(ch2.name);
            if (firstOfName[nameKey] === undefined) {
                firstOfName[nameKey] = true;
                ch2.dupCount = dupNames[nameKey].length;
            } else {
                dupIds[String(ch2.id)] = true;
                ch2.dup = true;
                ch2.dupCount = dupNames[nameKey].length;
            }
        }

        var idx = {
            owner: App.Profile.id(),
            all: items,
            unique: unique,
            dupIds: dupIds,
            dupNames: dupNames,
            byCat: byCat,
            counts: counts,
            names: names,
            cats: rows,
            total: items.length,
            byCatUsable: byCatUsable,
            famOf: famOf,
            famOrder: byCatUsable ? famOrder : null,
            famCounts: famCounts,
            countryOrder: byCatUsable ? countryOrder : null,
            countryCounts: countryCounts,
            views: {},            /* mezclas ya calculadas, por id de vista */
            builtAt: Date.now()
        };
        /* Los conteos de un tema o de un pais tienen que ser los elementos
           DE VERDAD: el proveedor repite el mismo elemento en varias
           carpetas y al mezclar una vista ese elemento es UNO. Sin esto la
           fila de «Mexico» diria 834 y la lista traeria 833. */
        if (idx.famOrder) {
            for (var fid2 in idx.famOrder) {
                if (!Object.prototype.hasOwnProperty.call(idx.famOrder, fid2)) { continue; }
                idx.famCounts[fid2] = countMerged(idx, idx.famOrder[fid2]);
            }
        }
            if (idx.countryOrder) {
            for (var cid2 in idx.countryOrder) {
                if (!Object.prototype.hasOwnProperty.call(idx.countryOrder, cid2)) { continue; }
                idx.countryCounts[cid2] = countMerged(idx, idx.countryOrder[cid2]);
            }
        }
        /* Facetas: lazy via ensureFacets (abrir filtros / aplicar sel). */
        return idx;
    }

    var INDEX_META_TTL = 6 * 60 * 60 * 1000; /* 6 h: alineado con carpetas */

    function indexMetaKey(kind) {
        return App.Profile.key('catalog.' + (kind || 'live') + '.meta');
    }

    /** Meta slim: orden + mapas. Sin arrays de canales (referencias en RAM). */
    function serializeIndexMeta(idx) {
        var order = [], uniqueIds = [], i;
        for (i = 0; i < idx.all.length; i++) { order.push(idx.all[i].id); }
        for (i = 0; i < idx.unique.length; i++) { uniqueIds.push(idx.unique[i].id); }
        return {
            v: 1,
            owner: idx.owner,
            total: idx.total,
            byCatUsable: idx.byCatUsable,
            cats: idx.cats,
            names: idx.names,
            counts: idx.counts,
            famOf: idx.famOf,
            famOrder: idx.famOrder,
            famCounts: idx.famCounts,
            countryOrder: idx.countryOrder,
            countryCounts: idx.countryCounts,
            dupIds: idx.dupIds,
            dupNames: idx.dupNames,
            order: order,
            uniqueIds: uniqueIds,
            builtAt: idx.builtAt
        };
    }

    /**
     * Reconstruye el indice desde meta + lista cruda. Evita sort y el
     * barrido de duplicados si el total y el dueño coinciden.
     * @returns {object|null}
     */
    function hydrateIndex(items, cats, meta) {
        if (!meta || meta.v !== 1 || !meta.order || !items || !items.length) { return null; }
        if (meta.owner !== App.Profile.id()) { return null; }
        if (meta.total !== items.length || meta.order.length !== items.length) { return null; }
        if ((cats || []).length !== (meta.cats || []).length) { return null; }

        /* Colas por id: el mismo stream_id puede aparecer en varias carpetas. */
        var bags = {}, i, ch, cid, sid, bag;
        for (i = 0; i < items.length; i++) {
            sid = String(items[i].id);
            if (!bags[sid]) { bags[sid] = []; }
            bags[sid].push(items[i]);
        }

        var all = [];
        for (i = 0; i < meta.order.length; i++) {
            bag = bags[String(meta.order[i])];
            if (!bag || !bag.length) { return null; }
            all.push(bag.shift());
        }

        var unique = [];
        var seenU = {};
        for (i = 0; i < (meta.uniqueIds || []).length; i++) {
            sid = String(meta.uniqueIds[i]);
            if (seenU[sid]) { return null; }
            seenU[sid] = true;
            ch = null;
            for (var u = 0; u < all.length; u++) {
                if (String(all[u].id) === sid) { ch = all[u]; break; }
            }
            if (!ch) { return null; }
            unique.push(ch);
            if (meta.dupIds && meta.dupIds[sid]) {
                ch.dup = true;
                ch.dupCount = (meta.dupNames && meta.dupNames[dupKey(ch.name)])
                    ? meta.dupNames[dupKey(ch.name)].length : 2;
            } else {
                ch.dup = false;
                ch.dupCount = (meta.dupNames && meta.dupNames[dupKey(ch.name)])
                    ? meta.dupNames[dupKey(ch.name)].length : 1;
            }
        }

        var byCat = {};
        for (i = 0; i < all.length; i++) {
            ch = all[i];
            cid = ch.categoryId || '';
            if (!byCat[cid]) { byCat[cid] = []; }
            byCat[cid].push(ch);
        }

        return {
            owner: meta.owner,
            all: all,
            unique: unique,
            dupIds: meta.dupIds || {},
            dupNames: meta.dupNames || {},
            byCat: byCat,
            counts: meta.counts || {},
            names: meta.names || {},
            cats: meta.cats || [],
            total: meta.total,
            byCatUsable: !!meta.byCatUsable,
            famOf: meta.famOf || {},
            famOrder: meta.famOrder || null,
            famCounts: meta.famCounts || {},
            countryOrder: meta.countryOrder || null,
            countryCounts: meta.countryCounts || {},
            views: {},
            builtAt: meta.builtAt || Date.now()
        };
    }

    function persistIndexMeta(kind, idx) {
        if (!App.BigStore || !idx) { return; }
        App.BigStore.set(indexMetaKey(kind), serializeIndexMeta(idx), INDEX_META_TTL)
            .then(null, function () { /* IDB/cuota: el indice sigue en RAM */ });
    }

    function loadIndexMeta(kind) {
        if (!App.BigStore) { return Promise.resolve(undefined); }
        return App.BigStore.get(indexMetaKey(kind)).then(null, function () {
            return undefined;
        });
    }

    /**
     * @param {boolean} [force]
     * @param {function({stage:string, loaded?:number, total?:number, f?:number})} [onProgress]
     *        progreso REAL: 'canales' son bytes que van llegando y 'indice'
     *        es el orden de lo que ya bajo. Nunca puede romper el indice:
     *        lo que tire la pantalla se aqui se traga.
     */
    function build(force, onProgress) {
        function emit(info) {
            if (!onProgress) { return; }
            try { onProgress(info); } catch (e) { /* la barra no es el trabajo */ }
        }
        if (App.Content.sourceType() !== 'xtream') {
            return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
        }
        if (index && !force && mine()) { return Promise.resolve(index); }
        if (building && !force) { return building; }

        /* Generación: un build(force) nuevo no deja que el .then viejo
           borre `building` del build actual (carrera → 3er download). */
        var gen = ++buildGen;
        building = Promise.all([
            App.Xtream.getLiveStreams('', force, {
                onProgress: function (loaded, total) {
                    emit({ stage: 'canales', loaded: loaded, total: total });
                }
            }),
            App.Xtream.getLiveCategories(force),
            force ? Promise.resolve(undefined) : loadIndexMeta('live')
        ]).then(function (res) {
            if (gen === buildGen) { building = null; }
            emit({ stage: 'indice', f: 0 });
            var streams = res[0] || [];
            var cats = res[1] || [];
            var meta = res[2];
            var split = splitAdult(streams, cats);
            var hydrated = (!force && meta) ? hydrateIndex(split.clean, cats, meta) : null;
            if (hydrated) {
                index = hydrated;
                log.info('indice hidratado:', index.total, 'canales (sin reordenar)');
            } else {
                index = indexList(split.clean, cats, familyOf);
                persistIndexMeta('live', index);
                log.info('indice listo:', index.total, 'canales |', index.cats.length,
                        'carpetas |', index.byCatUsable ? ('temas: ' + rankCount(index.famOrder)) : 'carpetas sin coincidir');
            }
            index.adult = split.adult;
            index.adultFolders = split.folders;
            index.adultKeys = split.keys;
            emit({ stage: 'indice', f: 1 });
            return index;
        }, function (err) {
            if (gen === buildGen) { building = null; }
            throw err;
        });

        return building;
    }

    /**
     * Cuantos elementos REALES tiene una vista mezclada: el mismo elemento
     * en dos carpetas del proveedor se cuenta una vez.
     * @param {object} idx indice de la seccion
     * @param {Array} catIds carpetas que se mezclan
     * @returns {number}
     */
    function countMerged(idx, catIds) {
        var seen = {}, n = 0, i, k, list, sid;
        for (i = 0; i < catIds.length; i++) {
            list = idx.byCat[catIds[i]] || [];
            for (k = 0; k < list.length; k++) {
                sid = String(list[k].id);
                if (seen[sid]) { continue; }
                seen[sid] = true;
                n++;
            }
        }
        return n;
    }

    /**
     * Canales de una carpeta desde el indice.
     * @returns {Array|null} null = el indice no puede responder (que venga de red)
     */
    function channelsOf(categoryId) {
        if (!mine()) { return null; }
        if (categoryId === ADULT_ID) { return index.adult || []; }
        /* Todos los canales: una vez cada canal. El proveedor repite la
           entrada del mismo canal en cada carpeta en que esta; en la lista
           unificada eso son duplicados que el usuario ve. */
        if (!categoryId || categoryId === ALL_ID) { return index.unique || index.all; }

        var view = viewOf(index, categoryId);
        if (view !== null) { return view; }

        if (!index.byCatUsable) { return null; }
        return index.byCat[categoryId] || [];
    }

    /* ---------------- Vistas: temas y paises ----------------
       La pantalla de en vivo navega por «fam:deportes» o «pais:México» igual
       que por una carpeta del proveedor: Content pide los canales con ese id y
       el indice los mezcla. Nada de eso toca la lista cruda ni la cache. */

    var FAM_ID = 'fam:';
    var PAIS_ID = 'pais:';

    /* Cuantas familias tienen canales (para el log de construccion). */
    function rankCount(order) {
        var n = 0, k;
        for (k in order) {
            if (Object.prototype.hasOwnProperty.call(order, k)) { n++; }
        }
        return n;
    }

    /** Mezcla las carpetas de una vista y las ordena A-Z; se calcula una vez. */
    function mergeView(idx, key, catIds) {
        if (idx.views[key]) { return idx.views[key]; }
        var out = [], i, k, list;
        var seen = {};
        for (i = 0; i < catIds.length; i++) {
            list = idx.byCat[catIds[i]] || [];
            for (k = 0; k < list.length; k++) {
                /* Un tema mezcla varias carpetas del proveedor y el mismo
                   elemento suele estar en mas de una: se muestra una vez. */
                var sid = String(list[k].id);
                if (seen[sid]) { continue; }
                seen[sid] = true;
                out.push(list[k]);
            }
        }
        if (catIds.length > 1) { out.sort(cmpChannel); }
        idx.views[key] = out;
        return out;
    }

    /**
     * Elementos de una vista tematica.
     * @returns {Array|null} null = ese id no es una vista (carpeta normal)
     */
    function viewOf(idx, id) {
        if (!id || !idx.famOrder) { return null; }
        if (id.indexOf(FAM_ID) === 0) {
            var fam = idx.famOrder[id.slice(FAM_ID.length)];
            return fam ? mergeView(idx, id, fam) : [];
        }
        if (idx.countryOrder && id.indexOf(PAIS_ID) === 0) {
            var p = idx.countryOrder[id.slice(PAIS_ID.length)];
            return p ? mergeView(idx, id, p) : [];
        }
        return null;
    }

    /**
     * Filas de temas, alfabeticas y sin las vacias. El orden de la tabla es
     * interno (primera palabra que gana): en pantalla se leen A-Z, igual
     * que los paises.
     * @returns {Array|null} null = el indice no agrupa: mostrar carpetas
     */
    function famRows(idx, famTable) {
        if (!idx || !idx.famOrder) { return null; }
        var rows = [], i, f, n;
        for (i = 0; i < famTable.length; i++) {
            f = famTable[i];
            if (f.id === 'pais') { continue; }
            n = idx.famCounts[f.id] || 0;
            if (!n) { continue; }
            rows.push({ id: FAM_ID + f.id, name: f.name, glyph: f.glyph, count: n });
        }
        rows.sort(function (a, b) { return cmpText(U.normalize(a.name), U.normalize(b.name)); });
        return rows;
    }

    /**
     * Filas de carpetas crudas del proveedor, A-Z natural sobre el nombre
     * ya limpio (sin adornos FHD/HD, +3Mbps...). El orden con que el
     * proveedor las manda no se lee; «4K» va antes que «60 FPS» y
     * «ESTRENOS 2025» antes que «ESTRENOS 2026». El pseudo-registro
     * «Todas» (pinnedId) queda arriba: no es una carpeta y no compite.
     */
    function folderRowsOf(cats, pinnedId) {
        var rows = [], pinned = null, i, c, row;
        for (i = 0; i < (cats || []).length; i++) {
            c = cats[i];
            row = { id: c.id, name: cleanFolder(c.name), glyph: '', count: c.count };
            if (pinnedId && c.id === pinnedId) { pinned = row; continue; }
            rows.push(row);
        }
        rows.sort(function (a, b) { return cmpText(U.normalize(a.name), U.normalize(b.name)); });
        return pinned ? [pinned].concat(rows) : rows;
    }

    /** Filas de paises, alfabeticas, con los elementos de todas sus carpetas. */
    function countryRowsOf(idx) {
        if (!idx || !idx.countryOrder) { return null; }
        var rows = [], label;
        for (label in idx.countryOrder) {
            if (!Object.prototype.hasOwnProperty.call(idx.countryOrder, label)) { continue; }
            rows.push({ id: PAIS_ID + label, name: label, glyph: '',
                        count: idx.countryCounts[label] || 0 });
        }
        rows.sort(function (a, b) { return cmpText(U.normalize(a.name), U.normalize(b.name)); });
        return rows;
    }

    /** Cuantos elementos hay en una vista, sin mezclarla todavia. */
    function countOfViewIn(idx, id) {
        if (!idx || !idx.famOrder) { return 0; }
        var cats = null;
        if (id.indexOf(FAM_ID) === 0) {
            cats = idx.famOrder[id.slice(FAM_ID.length)];
        } else if (idx.countryOrder && id.indexOf(PAIS_ID) === 0) {
            cats = idx.countryOrder[id.slice(PAIS_ID.length)];
        }
        if (!cats) { return 0; }
        return countMerged(idx, cats);
    }

    function families() {
        if (!mine()) { return null; }
        return famRows(index, FAM);
    }

    function countries() {
        if (!mine()) { return null; }
        return countryRowsOf(index);
    }

    function countOfView(id) {
        if (!mine()) { return 0; }
        return countOfViewIn(index, id);
    }

    /** Elemento de adultos (en vivo, película o serie): por índice, carpeta o nombre. */
    function isAdultIn(idxObj, item) {
        if (!idxObj || idxObj.owner !== App.Profile.id()) { return false; }
        if (idxObj.adultKeys && idxObj.adultKeys[item.key]) { return true; }
        if (idxObj.adultFolders && idxObj.adultFolders[String(item.categoryId || '')]) { return true; }
        return false;
    }

    function isAdultItem(item) {
        if (!item) { return false; }
        if (isAdultIn(index, item)) { return true; }
        if (Cat && Cat.vod && isAdultIn(Cat.vod.get(), item)) { return true; }
        if (Cat && Cat.series && isAdultIn(Cat.series.get(), item)) { return true; }
        if (item.categoryName && isAdultText(item.categoryName)) { return true; }
        return isAdultText(item.name);
    }

    /**
     * Canales vistos hace poco, resueltos contra el indice para que tengan
     * logo, categoria y guia actuales. Los que ya no estan en la lista del
     * proveedor se devuelven con el registro viejo y quedan al final.
     */
    function resumeChannels(limit) {
        var recents = App.History.list('live');
        var idx = mine() ? index : null;
        var want = {}, i, out = [], missing = [];

        limit = limit || 60;
        for (i = 0; i < recents.length && i < limit; i++) {
            if (recents[i] && recents[i].key) { want[recents[i].key] = recents[i]; }
        }
        if (idx) {
            for (i = 0; i < idx.all.length && out.length < limit; i++) {
                if (want[idx.all[i].key]) { out.push(idx.all[i]); delete want[idx.all[i].key]; }
            }
        }
        for (i = 0; i < recents.length && missing.length < limit; i++) {
            if (recents[i] && want[recents[i].key] && !isAdultItem(recents[i])) { missing.push(recents[i]); }
        }
        return out.concat(missing);
    }

    /* ---------------- Secciones VOD y series ----------------
       El mismo indice local que el en vivo, pero por seccion: UNA peticion
       de toda la lista (get_vod_streams / get_series sin carpeta) arma los
       conteos, el orden A-Z, los temas y los paises. Cambiar de carpeta
       deja de ser una peticion de red. La lista completa ya vive solo en
       memoria (no cabe en la cuota de la TV): el indice guarda referencias
       a esos mismos objetos, no copias. Si la lista completa no se puede
       bajar, Content vuelve al camino viejo: una peticion por carpeta. */
    function createSection(kind, famFn, famTable, histType) {
        var idx = null;
        var pending = null;

        function mineS() { return !!idx && idx.owner === App.Profile.id(); }

        function build(force) {
            if (App.Content.sourceType() !== 'xtream') {
                return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
            }
            if (idx && !force && mineS()) { return Promise.resolve(idx); }
            if (pending && !force) { return pending; }

            var metaKind = kind === 'movie' ? 'vod' : 'series';
            var listP = kind === 'movie' ? App.Xtream.getVodStreams('', force)
                                         : App.Xtream.getSeries('', force);
            var catsP = kind === 'movie' ? App.Xtream.getVodCategories(force)
                                         : App.Xtream.getSeriesCategories(force);
            pending = Promise.all([
                listP, catsP,
                force ? Promise.resolve(undefined) : loadIndexMeta(metaKind)
            ]).then(function (res) {
                pending = null;
                var split = splitAdult(res[0] || [], res[1] || []);
                var hydrated = (!force && res[2]) ? hydrateIndex(split.clean, res[1] || [], res[2]) : null;
                if (hydrated) {
                    idx = hydrated;
                    log.info('indice', kind, 'hidratado:', idx.total, 'elementos');
                } else {
                    idx = indexList(split.clean, res[1] || [], famFn);
                    persistIndexMeta(metaKind, idx);
                    log.info('indice', kind, 'listo:', idx.total, 'elementos |',
                            idx.cats.length, 'carpetas');
                }
                idx.adult = split.adult;
                idx.adultFolders = split.folders;
                idx.adultKeys = split.keys;
                return idx;
            }, function (err) {
                pending = null;
                throw err;
            });
            return pending;
        }

        /** @returns {Array|null} null = el indice no puede responder (que venga de red) */
        function itemsOf(categoryId) {
            if (!mineS()) { return null; }
            if (categoryId === ADULT_ID) { return idx.adult || []; }
            if (!categoryId || categoryId === ALL_ID) { return idx.unique || idx.all; }
            var view = viewOf(idx, categoryId);
            if (view !== null) { return view; }
            if (!idx.byCatUsable) { return null; }
            return idx.byCat[categoryId] || [];
        }

        /**
         * «Seguir viendo»: lo ultimo visto, resuelto contra el indice para
         * que tenga poster y categoria actuales. En series se agrupa por
         * serie (el historial guarda episodios): una fila por serie, la
         * mas reciente primero. Lo que ya no esta en la lista del proveedor
         * se devuelve con el registro viejo y sigue abriendose.
         */
        function resumeItems(limit) {
            var recents = App.History.list(histType);
            limit = limit || 60;
            var byKey = {}, i;
            if (mineS()) {
                for (i = 0; i < idx.all.length; i++) { byKey[idx.all[i].key] = idx.all[i]; }
            }
            var out = [], seen = {};
            for (i = 0; i < recents.length && out.length < limit; i++) {
                var rec = recents[i];
                if (!rec) { continue; }
                var key, item;
                if (histType === 'episode') {
                    if (!rec.seriesId) { continue; }
                    key = 'series:' + rec.seriesId;
                    if (seen[key]) { continue; }
                    seen[key] = true;
                    item = byKey[key] || {
                        key: key, type: 'series', id: rec.seriesId,
                        name: rec.seriesName || rec.name, logo: rec.logo || ''
                    };
                } else {
                    key = rec.key;
                    if (!key || seen[key]) { continue; }
                    seen[key] = true;
                    item = byKey[key] || rec;
                }
                if (isAdultItem(item)) { continue; }
                out.push(item);
            }
            return out;
        }

        return {
            build: build,
            get: function () { return idx; },
            itemsOf: itemsOf,
            adultItems: function () { return mineS() && idx.adult ? idx.adult : []; },
            adultCount: function () { return mineS() && idx.adult ? idx.adult.length : 0; },
            isAdultFolder: function (id) {
                return !!(mineS() && idx.adultFolders && idx.adultFolders[String(id)]);
            },
            countOf: function (categoryId) {
                if (!mineS()) { return 0; }
                if (!categoryId || categoryId === ALL_ID) {
                    return (idx.unique || idx.all).length;
                }
                return idx.counts[categoryId] || 0;
            },
            countOfView: function (id) { return mineS() ? countOfViewIn(idx, id) : 0; },
            families: function () { return mineS() ? famRows(idx, famTable) : null; },
            countries: function () { return mineS() ? countryRowsOf(idx) : null; },
            facets: function (items) { return mineS() ? facetsFor(idx, items) : []; },
            facetOf: function (categoryId) {
                if (!mineS() || !categoryId) { return null; }
                ensureFacets(idx);
                return idx.catFacets[categoryId] || null;
            },
            filter: function (items, sel) {
                if (!mineS() || !anyFacet(sel)) { return items; }
                return filterByFacets(idx, items, sel);
            },
            facetLabels: facetLabels,
            catName: function (categoryId) {
                return (mineS() && categoryId) ? (idx.names[categoryId] || '') : '';
            },
            resumeItems: resumeItems,
            invalidate: function () {
                idx = null; pending = null; generation++;
                if (App.BigStore) {
                    App.BigStore.remove(indexMetaKey(kind === 'movie' ? 'vod' : 'series'));
                }
            }
        };
    }

    var Cat = {
        build: build,
        get: function () { return index; },
        channelsOf: channelsOf,
        countOf: function (categoryId) {
            if (!mine()) { return 0; }
            if (!categoryId || categoryId === ALL_ID) {
                return (index.unique || index.all).length;
            }
            return index.counts[categoryId] || 0;
        },
        /** Cuantos canales distintos hay con ese nombre (2 = duplicado). */
        dupCountOf: function (item) {
            if (!mine() || !item) { return 0; }
            var names = index.dupNames || {};
            var n = names[dupKey(item.name)];
            return n ? n.length : 0;
        },
        /** true si este canal es una copia de otro con el mismo nombre. */
        isDuplicate: function (item) {
            if (!mine() || !item) { return false; }
            return !!(index.dupIds && index.dupIds[String(item.id)]);
        },
        /** Nombre de la carpeta del proveedor, '' si el indice no la conoce */
        catName: function (categoryId) {
            if (!mine() || !categoryId) { return ''; }
            return index.names[categoryId] || '';
        },
        familyName: function (famId) {
            for (var i = 0; i < FAM.length; i++) {
                if (FAM[i].id === famId) { return FAM[i].name; }
            }
            return '';
        },
        families: families,
        countries: countries,
        facets: function (items) { return mine() ? facetsFor(index, items) : []; },
        facetOf: function (categoryId) {
            if (!mine() || !categoryId) { return null; }
            ensureFacets(index);
            return index.catFacets[categoryId] || null;
        },
        facetGroupIds: ['plataforma', 'calidad', 'idioma'],
        filter: function (items, sel) {
            if (!mine() || !anyFacet(sel)) { return items; }
            return filterByFacets(index, items, sel);
        },
        facetLabels: facetLabels,
        countOfView: countOfView,
        cleanFolder: cleanFolder,
        folderRowsOf: folderRowsOf,
        familyOf: familyOf,
        countryOf: countryOf,
        FAM_ID: FAM_ID,
        PAIS_ID: PAIS_ID,
        letters: letters,
        sortByName: sortByName,
        /* El mismo criterio con que se ordena la lista A-Z, suelto: sirve para
           mezclar dos listas ya ordenadas sin volver a ordenar el total. */
        cmpName: function (a, b) { return cmpText(sortKeyOf(a), sortKeyOf(b)); },
        generation: function () { return generation; },
        letterOfItem: function (item) { return letterOf(sortKeyOf(item)); },
        indexOfLetter: indexOfLetter,
        resumeChannels: resumeChannels,
        ADULT_ID: ADULT_ID,
        adultChannels: function () { return mine() && index && index.adult ? index.adult : []; },
        adultCount: function () { return mine() && index && index.adult ? index.adult.length : 0; },
        isAdultItem: isAdultItem,
        isAdultFolder: function (id) {
            return !!(mine() && index && index.adultFolders && index.adultFolders[String(id)]);
        },
        _isAdultText: isAdultText,
        _splitAdult: splitAdult,
        invalidate: function () {
            index = null; building = null; generation++;
            if (App.BigStore) { App.BigStore.remove(indexMetaKey('live')); }
            Cat.vod.invalidate();
            Cat.series.invalidate();
        },

        /* Indices locales de peliculas y series: mismo modelo que el en vivo */
        vod: createSection('movie', vodFamilyOf, VOD_FAM, 'movie'),
        series: createSection('series', seriesFamilyOf, SERIES_FAM, 'episode'),

        /* expuesto para las pruebas de logica suelta */
        _cmpChannel: cmpChannel,
        _letters: letters,
        _letterOf: letterOf,
        _dupKey: dupKey,
        _facetMatch: facetMatch,
        _facetGroupsOf: facetGroupsOf,
        _facetsOfName: facetsOfName,
        _facetLabels: facetLabels,
        _filterByFacets: filterByFacets,
        _addFacets: addFacets,
        _ensureFacets: ensureFacets,
        _vodFamilyOf: vodFamilyOf,
        _seriesFamilyOf: seriesFamilyOf,
        _indexList: indexList,
        _famRows: famRows
    };

    App.Catalog = Cat;
})(window.App = window.App || {});
