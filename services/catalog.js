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
     - vive solo en memoria. La lista cruda ya la persiste App.Cache,
       asi que al reiniciar la app el indice se reconstruye sin red;
     - una sola construccion a la vez.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;
    var log = App.Logger.get('Catalog');

    var ALL_ID = '__all__';

    var index = null;         /* {owner, all, byCat, counts, cats, total, byCatUsable} */
    var building = null;      /* single-flight */

    /* El indice pertenece a la cuenta con la que se armo. Cambiar de lista
       sin reiniciar la app no debe contestar con los canales de la anterior. */
    function mine() {
        return !!index && index.owner === App.Profile.id();
    }

    /* ---------------- Orden ---------------- */

    /* Clave de orden: 'MX | ESPN 3 HD' -> 'mx espn 3 hd'.
       U.normalize ya baja a minusculas y deshace las letras turcas. */
    function sortKeyOf(item) {
        if (!item.__sk) { item.__sk = U.normalize(item.name || ''); }
        return item.__sk;
    }

    /**
     * Comparador «natural»: 'Kanal 9' va antes que 'Kanal 10'.
     * El alfabetico puro deja 1, 10, 100, 1000, 2 y en una lista de
     * miles de canales eso es ilegible.
     */
    function cmpText(a, b) {
        var i = 0, j = 0, la = a.length, lb = b.length, ca, cb, da, db, va, vb;
        while (i < la && j < lb) {
            ca = a.charCodeAt(i); cb = b.charCodeAt(j);
            da = ca >= 48 && ca <= 57; db = cb >= 48 && cb <= 57;
            if (da && db) {
                va = 0; vb = 0;
                while (i < la && a.charCodeAt(i) >= 48 && a.charCodeAt(i) <= 57) {
                    va = va * 10 + (a.charCodeAt(i++) - 48);
                }
                while (j < lb && b.charCodeAt(j) >= 48 && b.charCodeAt(j) <= 57) {
                    vb = vb * 10 + (b.charCodeAt(j++) - 48);
                }
                if (va !== vb) { return va - vb; }
                continue;
            }
            if (ca !== cb) { return ca < cb ? -1 : 1; }
            i++; j++;
        }
        return (la - i) - (lb - j);
    }

    function cmpChannel(a, b) {
        var r = cmpText(sortKeyOf(a), sortKeyOf(b));
        if (r) { return r; }
        var na = a.num || 0, nb = b.num || 0;
        if (na !== nb) { return na - nb; }
        var ka = String(a.key), kb = String(b.key);
        return ka < kb ? -1 : (ka > kb ? 1 : 0);
    }

    /* ---------------- Letras (salto A-Z) ---------------- */

    /* La letra en la que cae un nombre es la primera que ve el ojo al leer la
       fila: «365 Dizi» empieza con digito y por eso vive en '#', aunque la
       primera letra sea una d. Saltar a 'd' tiene que llevar a los canales que
       se escriben con d, no a los que el proveedor numera. */
    function letterOf(key) {
        var i, c;
        for (i = 0; i < key.length; i++) {
            c = key.charCodeAt(i);
            if (c >= 48 && c <= 57) { return '#'; }
            if (c >= 97 && c <= 122) { return key.charAt(i); }
        }
        return '#';
    }

    /**
     * Marca de entrada de cada letra sobre una lista YA ordenada.
     * @param {Array} items
     * @returns {Array<{letter:string,index:number}>} en el orden de la lista
     */
    function letters(items) {
        var out = [], seen = {}, i, l;
        for (i = 0; i < items.length; i++) {
            l = letterOf(sortKeyOf(items[i]));
            if (seen[l]) { continue; }
            seen[l] = 1;
            out.push({ letter: l, index: i });
        }
        return out;
    }

    /** Indice del primer canal de esa letra, o -1 si no hay. */
    function indexOfLetter(items, marks, letter) {
        for (var i = 0; i < marks.length; i++) {
            if (marks[i].letter === letter) { return marks[i].index; }
        }
        return -1;
    }

    /* ---------------- Temas y paises ----------------
     El proveedor nombra sus carpetas asi: «& DEPORTES +3Mbps»,
     «P+ CINE Y SERIES FHD», «VIP | FORMULA 1 CAMARAS» o directamente
     «HONDURAS». Con 21 paises sueltos mezclados con temas y con
     prefijos de calidad, la lista de carpetas no se puede leer.
     Estas tablas convierten ese nombre en un tema estable.

     Limite a conciencia: se clasifica por el NOMBRE DE LA CARPETA, no
     por el nombre del canal. Una carpeta mal nombrada cae en «Otros» y
     sigue accesible abajo, en las carpetas del proveedor. La via de
     mejora esta nombrada mas abajo, en wordsOf() (palabras del propio
     nombre del canal cuando la carpeta no dice nada). */

    var FAM = [
        { id: 'deportes', name: 'Deportes',    glyph: '\u26BD' },
        { id: 'eventos',  name: 'Eventos y PPV', glyph: '\uD83C\uDF9F' },
        { id: 'cine',     name: 'Cine',        glyph: '\uD83C\uDFAC' },
        { id: 'series',   name: 'Series y novelas', glyph: '\uD83D\uDCFA' },
        { id: 'infantil', name: 'Infantil',    glyph: '\uD83E\uDDF8' },
        { id: 'noticias', name: 'Noticias',    glyph: '\uD83D\uDCF0' },
        { id: 'musica',   name: 'M\u00FAsica',    glyph: '\uD83C\uDFB5' },
        { id: 'cultura',  name: 'Documentales y cultura', glyph: '\uD83C\uDF3F' },
        { id: 'religion', name: 'Religiosos',  glyph: '\u271D' },
        { id: 'pais',     name: 'Por pa\u00EDs',    glyph: '\uD83C\uDF0E' },
        { id: 'otro',     name: 'Otros canales', glyph: '\uD83D\uDCE6' }
    ];

    /* La primera familia que gana. Deportes va antes que eventos porque
       «& NBA PASS» y «& PPV/WWE/UFC PASS» son deporte, no taquilla. */
    var FAM_WORDS = {
        deportes:  ['DEPORT','FUTBOL','FUT ','NFL','NBA','MLB','NHL','MLS','UFC','WWE',
                    'BOXE','BOX ','FORMULA',' LMP','PBR','CICLISMO','MOTOR','TURF',
                    'SPORT','ESPOR','OLIMP','JUEGOS','LIGA','COPA','CHAMPIONS',
                    'LIBERTADORES','SUDAMERICANA','CONMEBOL','CONCACAF','UEFA','EURO',
                    'TENIS','TENNIS','GOLF','BASQUET','BASN','RED BULL','TRECELE','TUDN'],
        eventos:   ['EVENTO','PPV','EN VIVO','VIPEVENTS','FIGHT','PAGUE POR VER',
                    'ESTRENO','FUNCION'],
        cine:      ['CINE','PELICULA','MOVIE','FILM','STARZ','HBO','PARAMOUNT',
                    'UNIVERSAL','SONY','WARNER','PREMIERE','CINEMAX','AXN','FOX'],
        series:    ['SERIE','NOVELA','TELENOVELA','GRAN HERMANO','GRANJA','REALITY',
                    'TEMPORADA','CAPITULO','CLASICOS','FICOS','NOVELAS','ENTRETEN'],
        infantil:  ['INFANT','KID','NINO','NINOS','DISNEY','CARTOON','ANIM','NICKELODEON',
                    'JUNIOR','BABY','PICAR','TOON','DIBUJ'],
        noticias:  ['NOTIC','NEWS','CNN','BBC','TN24','24/7','FORO'],
        musica:    ['MUSICA','MUSIC','HITS','MTV','ROCK','VIPMUSICA','CONCIERTO','OPERA'],
        cultura:   ['DOC','CULTURA','HISTORIA','NAT ','DISCOVERY','CIENCIA','TURISMO',
                    'VIDA','PLANETA','GOURMET','COCINA','TASTE'],
        religion:  ['RELIG','CRISTIAN','CATOLIC','ESPIRITU','MINIST','PALABRA','HITN'],
        pais:      []
    };

    /* Como se escriben los paises en la pantalla (el del proveedor, como viene). */
    var COUNTRIES = [
        ['mexico', 'M\u00E9xico'], ['usa', 'Estados Unidos'],
        ['united states', 'Estados Unidos'], ['argentina', 'Argentina'],
        ['espana', 'Espa\u00F1a'], ['chile', 'Chile'], ['colombia', 'Colombia'],
        ['peru', 'Per\u00FA'], ['brasil', 'Brasil'], ['uruguay', 'Uruguay'],
        ['paraguay', 'Paraguay'], ['venezuela', 'Venezuela'], ['ecuador', 'Ecuador'],
        ['bolivia', 'Bolivia'], ['cuba', 'Cuba'], ['honduras', 'Honduras'],
        ['costa rica', 'Costa Rica'], ['panama', 'Panam\u00E1'],
        ['latino', 'Latinoam\u00E9rica'],
        ['guatemala', 'Guatemala'], ['nicaragua', 'Nicaragua'],
        ['el salvador', 'El Salvador'], ['republica dominicana', 'Rep. Dominicana'],
        ['dominican', 'Rep. Dominicana'], ['puerto rico', 'Puerto Rico'],
        ['canada', 'Canad\u00E1'], ['uk', 'Reino Unido'],
        ['united kingdom', 'Reino Unido'], ['turquia', 'Turqu\u00EDa'],
        ['italia', 'Italia'], ['francia', 'Francia'], ['alemania', 'Alemania'],
        ['portugal', 'Portugal']
    ];

    /* Prefijos de adorno que el proveedor pega a sus carpetas. */
    var QUALITY = '(FHD|HD|UHD|SD|4K|2K|HEVC)';
    var FOLDER_NOISE = [
        /^&\s*/, /^P\+\s*/, /^VIP\s*\|\s*/, /^\|\s*/, /^[-._]+\s*/,
        /\s*\+\s?\d+\s?MBPS\s*$/i,
        new RegExp('\\s*\\(\\s*\\d+\\s?MB\\s?SD\\s*\\)\\s*$', 'i'),
        new RegExp('\\s+\\d+\\s?MB\\s?SD\\s*$', 'i'),
        new RegExp('\\s+' + QUALITY + '(\\s*\\/\\s*' + QUALITY + ')*\\s*$', 'i'),
        new RegExp('\\s*\\(\\s*' + QUALITY + '(\\s*\\/\\s*' + QUALITY + ')*\\s*\\)\\s*$', 'i'),
        /[&|]+\s*$/
    ];

    /* La comparación es por PALABRAS, no por substrings: «LMP» dentro de
       «CLIMATIZACION» no es un deporte. Las entradas que ya empiezan o
       terminan con espacio (« LMP», «FUT ») se buscan tal cual. */
    function hasWord(f, word) {
        var w = word.toLowerCase();
        if (w.charAt(0) === ' ' || w.charAt(w.length - 1) === ' ') {
            return f.indexOf(w) >= 0;
        }
        return f.indexOf(' ' + w) >= 0;
    }

    function fold(name) {
        /* sin tildes, sin mayusculas: el proveedor escribe «SEÑOR» y «Señor» */
        return (' ' + U.normalize(String(name || '')) + ' ').replace(/\s+/g, ' ');
    }

    /** Nombre de carpeta sin adornos, para mostrarlo. */
    function cleanFolder(name) {
        var out = String(name || '').trim();
        for (var i = 0; i < FOLDER_NOISE.length; i++) {
            out = out.replace(FOLDER_NOISE[i], '');
        }
        out = out.replace(/\s{2,}/g, ' ').trim();
        return out || String(name || '');
    }

    /** 'Mexico 2' -> 'México'; '' si la carpeta no es un pais. */
    function countryOf(name) {
        var f = fold(cleanFolder(name)), i, key, rest;
        for (i = 0; i < COUNTRIES.length; i++) {
            key = COUNTRIES[i][0];
            if (f.indexOf(' ' + key) !== 0) { continue; }

            /* El pais va al principio y detras solo queda una variante corta:
               «MEXICO», «MEXICO 2», «USA LATINO», «REPUBLICA DOMINICANA».
               Una carpeta con tema propio («USA MOVIES AND SHOWS») ya lo
               detecto familyOf antes de llegar aqui. */
            rest = f.slice(1 + key.length).trim();
            if (rest === '' || /^\d{1,2}$/.test(rest) || rest.split(' ').length <= 2) {
                return COUNTRIES[i][1];
            }
        }
        return '';
    }

    /** Familia de una carpeta: 'deportes' | 'cine' | ... | 'pais' | 'otro'. */
    function familyOf(name) {
        var f = fold(cleanFolder(name));
        for (var k = 0; k < FAM.length; k++) {
            var id = FAM[k].id;
            if (id === 'pais' || id === 'otro') { continue; }
            var words = FAM_WORDS[id] || [];
            for (var w = 0; w < words.length; w++) {
                if (hasWord(f, words[w])) { return id; }
            }
        }
        /* Sin tema reconocible, el nombre del pais ES el tema: «MEXICO 2».
           Con tema, se agrupa por el: «USA MOVIES AND SHOWS» es cine, no una
           fila mas de Estados Unidos. */
        if (countryOf(name)) { return 'pais'; }
        return 'otro';
    }

    /* ---------------- Construccion ---------------- */

    /**
     * Clave para comparar nombres de canal: sin tildes, sin signos y sin
     * espacios de mas. «ESPN HD» y «Espn  hd» son el mismo canal.
     */
    function dupKey(name) {
        return String(name || '')
            .toLowerCase()
            .replace(/[^a-z0-9\u00C0-\u024F ]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function build(force) {
        if (App.Content.sourceType() !== 'xtream') {
            return Promise.reject(new App.AppError(App.ERR.UNSUPPORTED, 'sin cuenta'));
        }
        if (index && !force && mine()) { return Promise.resolve(index); }
        if (building && !force) { return building; }

        building = Promise.all([
            App.Xtream.getLiveStreams('', force),
            App.Xtream.getLiveCategories(force)
        ]).then(function (res) {
            building = null;
            var channels = res[0] || [];
            var cats = res[1] || [];
            var byCat = {}, counts = {}, names = {}, i, ch, cid;

            for (i = 0; i < channels.length; i++) { sortKeyOf(channels[i]); }
            channels.sort(cmpChannel);

            for (i = 0; i < channels.length; i++) {
                ch = channels[i];
                cid = ch.categoryId || '';
                if (!byCat[cid]) { byCat[cid] = []; }
                byCat[cid].push(ch);
                counts[cid] = (counts[cid] || 0) + 1;
            }

            /* Guardado de fiabilidad: hay paneles que numeran las carpetas de
               una forma en get_live_categories y de otra en los canales. Si
               casi ninguna carpeta encuentra canales, el indice no sirve para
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
               asi que los canales se agrupan sin tocar la lista cruda y sin
               copiar objetos. Aqui se guarda QUE carpetas forman cada tema;
               la mezcla se hace al pedirlas, una sola vez por tema.
               COSTE (la TV anda con ~450 MB libres): una vista mezclada es un
               array de referencias del tamano del tema y queda en memoria
               hasta el proximo invalidate; los paises repiten referencias de
               sus carpetas, nada mas. */
            var famOf = {}, famOrder = {}, famCounts = {};
            var countryOrder = {}, countryCounts = {};
            if (byCatUsable) {
                for (i = 0; i < cats.length; i++) {
                    cid = cats[i].id;
                    var fid = familyOf(cats[i].name);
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
               a) El MISMO canal en varias carpetas: el proveedor lo repite
                  con el mismo stream_id. En una vista que mezcla carpetas
                  (tema, pais) apareceria DOS veces el mismo canal.
               b) DOS canales distintos con el mismo nombre («ESPN» con
                  stream_id 100 y «ESPN» con stream_id 900): ese si es un
                  duplicado de verdad, y se marca para poder esconderlo.
               Se distinguen con stream_id: si el id coincide, es el mismo
               canal y se muestra una vez. */
            var seenById = {}, dupIds = {}, dupNames = {}, i2, ch2, nameKey;
            var unique = [];
            for (i2 = 0; i2 < channels.length; i2++) {
                ch2 = channels[i2];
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
               marcan como duplicado (ocultables con un solo ajuste). */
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

            index = {
                owner: App.Profile.id(),
                all: channels,
                unique: unique,
                dupIds: dupIds,
                dupNames: dupNames,
                byCat: byCat,
                counts: counts,
                names: names,
                cats: rows,
                total: channels.length,
                byCatUsable: byCatUsable,
                famOf: famOf,
                famOrder: byCatUsable ? famOrder : null,
                famCounts: famCounts,
                countryOrder: byCatUsable ? countryOrder : null,
                countryCounts: countryCounts,
                views: {},            /* mezclas ya calculadas, por id de vista */
                builtAt: Date.now()
            };
            /* Los conteos de un tema o de un pais tienen que ser los
               canales DE VERDAD: el proveedor repite el mismo canal en
               varias carpetas y al mezclar una vista ese canal es UNO.
               Sin esto la fila de «Mexico» diria 834 y la lista traeria
               833 canales. */
            if (index.famOrder) {
                for (var fid2 in index.famOrder) {
                    if (!Object.prototype.hasOwnProperty.call(index.famOrder, fid2)) { continue; }
                    index.famCounts[fid2] = countMerged(index.famOrder[fid2]);
                }
            }
            if (index.countryOrder) {
                for (var cid2 in index.countryOrder) {
                    if (!Object.prototype.hasOwnProperty.call(index.countryOrder, cid2)) { continue; }
                    index.countryCounts[cid2] = countMerged(index.countryOrder[cid2]);
                }
            }
            log.info('indice listo:', index.total, 'canales |', rows.length,
                    'carpetas |', byCatUsable ? ('temas: ' + rankCount(famOrder)) : 'carpetas sin coincidir');
            return index;
        }, function (err) {
            building = null;
            throw err;
        });

        return building;
    }

    /**
     * Cuantos canales REALES tiene una vista mezclada: el mismo canal en
     * dos carpetas del proveedor se cuenta una vez.
     * @param {Array} catIds carpetas que se mezclan
     * @returns {number}
     */
    function countMerged(catIds) {
        var seen = {}, n = 0, i, k, list, sid;
        for (i = 0; i < catIds.length; i++) {
            list = index.byCat[catIds[i]] || [];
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
        /* Todos los canales: una vez cada canal. El proveedor repite la
           entrada del mismo canal en cada carpeta en que esta; en la lista
           unificada eso son duplicados que el usuario ve. */
        if (!categoryId || categoryId === ALL_ID) { return index.unique || index.all; }

        var view = channelsOfView(categoryId);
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
    function mergeView(key, catIds) {
        if (index.views[key]) { return index.views[key]; }
        var out = [], i, k, list;
        var seen = {};
        for (i = 0; i < catIds.length; i++) {
            list = index.byCat[catIds[i]] || [];
            for (k = 0; k < list.length; k++) {
                /* Un tema mezcla varias carpetas del proveedor y el mismo
                   canal suele estar en mas de una: se muestra una vez. */
                var sid = String(list[k].id);
                if (seen[sid]) { continue; }
                seen[sid] = true;
                out.push(list[k]);
            }
        }
        if (catIds.length > 1) { out.sort(cmpChannel); }
        index.views[key] = out;
        return out;
    }

    /**
     * Canales de una vista tematica.
     * @returns {Array|null} null = ese id no es una vista (carpeta normal)
     */
    function channelsOfView(id) {
        if (!id || !index.famOrder) { return null; }
        if (id.indexOf(FAM_ID) === 0) {
            var fam = index.famOrder[id.slice(FAM_ID.length)];
            return fam ? mergeView(id, fam) : [];
        }
        if (index.countryOrder && id.indexOf(PAIS_ID) === 0) {
            var p = index.countryOrder[id.slice(PAIS_ID.length)];
            return p ? mergeView(id, p) : [];
        }
        return null;
    }

    /**
     * Filas de temas, en el orden de FAM y sin las vacias.
     * @returns {Array|null} null = el indice no agrupa: mostrar carpetas
     */
    function families() {
        if (!mine() || !index.famOrder) { return null; }
        var rows = [], i, f, n;
        for (i = 0; i < FAM.length; i++) {
            f = FAM[i];
            if (f.id === 'pais') { continue; }
            n = index.famCounts[f.id] || 0;
            if (!n) { continue; }
            rows.push({ id: FAM_ID + f.id, name: f.name, glyph: f.glyph, count: n });
        }
        return rows;
    }

    /** Filas de paises, alfabeticas, con los canales de todas sus carpetas. */
    function countries() {
        if (!mine() || !index.countryOrder) { return null; }
        var rows = [], label;
        for (label in index.countryOrder) {
            if (!Object.prototype.hasOwnProperty.call(index.countryOrder, label)) { continue; }
            rows.push({ id: PAIS_ID + label, name: label, glyph: '',
                        count: index.countryCounts[label] || 0 });
        }
        rows.sort(function (a, b) { return cmpText(U.normalize(a.name), U.normalize(b.name)); });
        return rows;
    }

    /** Cuantos canales hay en una vista, sin mezclarla todavia. */
    function countOfView(id) {
        if (!mine() || !index.famOrder) { return 0; }
        var cats = null;
        if (id.indexOf(FAM_ID) === 0) {
            cats = index.famOrder[id.slice(FAM_ID.length)];
        } else if (index.countryOrder && id.indexOf(PAIS_ID) === 0) {
            cats = index.countryOrder[id.slice(PAIS_ID.length)];
        }
        if (!cats) { return 0; }
        return countMerged(cats);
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
            if (recents[i] && want[recents[i].key]) { missing.push(recents[i]); }
        }
        return out.concat(missing);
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
        countOfView: countOfView,
        cleanFolder: cleanFolder,
        familyOf: familyOf,
        countryOf: countryOf,
        FAM_ID: FAM_ID,
        PAIS_ID: PAIS_ID,
        letters: letters,
        letterOfItem: function (item) { return letterOf(sortKeyOf(item)); },
        indexOfLetter: indexOfLetter,
        resumeChannels: resumeChannels,
        invalidate: function () { index = null; building = null; },

        /* expuesto para las pruebas de logica suelta */
        _cmpChannel: cmpChannel,
        _letters: letters,
        _letterOf: letterOf,
        _dupKey: dupKey
    };

    App.Catalog = Cat;
})(window.App = window.App || {});
