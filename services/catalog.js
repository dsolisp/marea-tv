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

    /* ---------------- Orden ---------------- */

    /* Clave de orden: 'MX | ESPN 3 HD' -> 'mx espn 3 hd'.
       U.normalize ya baja a minusculas y deshace las letras turcas. */
    /* El pliegue turco de U.normalize deja las tildes espanolas donde estaban,
       y eso cuelga «Ámbar» despues de la Z y lo mete en la letra M de la tira
       A-Z (letterOf toma la primera a-z que encuentra). Para ordenar y para
       las letras se pliegan tambien los acentos: NFD quita las virgulillas y
       deja la letra base. Limite a conciencia: «N» y «Ñ» quedan juntas, que
       es lo que hace cualquier lista de TV; el orden espanol estricto (Ñ
       despues de N) tendria que ensenar una tabla de colacion propia. */
    function foldAccents(s) {
        /* La inmensa mayoria de los nombres ya vienen en ASCII y no tienen
           nada que plegar: llamar a normalize('NFD') fila por fila sobre un
           catalogo de 100 000 elementos cuesta mas que el ordenamiento. */
        if (!s.normalize || /^[\x00-\x7f]*$/.test(s)) { return s; }
        try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
        catch (e) { /* firmware sin normalize: se sigue con el texto tal cual */ }
        return s;
    }

    function sortKeyOf(item) {
        if (item.__sk) { return item.__sk; }
        var k = foldAccents(U.normalize(item.name || ''));
        /* El nombre se ordena por lo que se lee. Los adornos con que el
           proveedor envuelve algunos titulos («"Sr." - 2022»,
           «##### IT- DECUMENTARY», «#1 AMC HD») no son una letra: dejaban
           esas filas delante de toda la A y la tira de letras salia
           desordenada. Se quitan del criterio, no de la pantalla. Si el
           nombre no empieza por ninguna letra ni digito (cirilico, kanji),
           se conserva el criterio original para que no colapse con los
           demas. */
        var s = k.replace(/^[^a-z0-9]+/, '');
        item.__sk = s || k;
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
     * Orden A-Z natural de una lista de elementos, con el mismo criterio con
     * el que despues se leen las letras. Lo usa la pantalla de busqueda para
     * recorrer el catalogo sin escribir nada: una lista desordenada no tiene
     * saltos A-Z que valgan. Ordena en el sitio y devuelve la misma lista.
     */
    function sortByName(items) {
        items.sort(function (a, b) { return cmpText(sortKeyOf(a), sortKeyOf(b)); });
        return items;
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
        /* La tira se lee como un alfabeto, no como lo que el proveedor fue
           soltando: '#' (digitos y simbolos) abre y despues a-z. */
        out.sort(function (a, b) {
            if (a.letter === b.letter) { return 0; }
            if (a.letter === '#') { return -1; }
            if (b.letter === '#') { return 1; }
            return a.letter < b.letter ? -1 : 1;
        });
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
                    'TENIS','TENNIS','GOLF','BASQUET','BASN','RED BULL','TRECELE','TUDN',
                    /* Ligas / packs que el proveedor suele dejar en carpeta propia */
                    'PREMIER','LEAGUE','EPL','BUNDESLIGA','CALCIO','SERIE A','LALIGA',
                    'LA LIGA','LIGUE','EREDIVISIE','MLS PASS','ESPN','DAZN','BEIN',
                    'SKY SPORTS','FOX SPORTS','TYC','DIRECTV SPORTS','MOTOGP',' F1 ',
                    'NASCAR','RUGBY','CRICKET','HANDBALL','VOLLEY','PADDEL','PICKLE'],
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
        /* sin tildes, sin mayusculas: el proveedor escribe «SEÑOR» y «Señor»,
           «MÉXICO» y «MEXICO». normalize deshace las letras turcas; las
           tildes espanolas se quitan aqui para que las tablas (escritas sin
           tilde) encuentren ambas formas. */
        return (' ' + U.normalize(String(name || '')) + ' ')
            .replace(/[áàâä]/g, 'a').replace(/[éèêë]/g, 'e')
            .replace(/[íìîï]/g, 'i').replace(/[óòôö]/g, 'o')
            .replace(/[úùûü]/g, 'u').replace(/ñ/g, 'n')
            .replace(/\s+/g, ' ');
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
        return familyWith(name, FAM, FAM_WORDS);
    }

    /* El mismo motor para las tres secciones: la primera familia cuya
       palabra aparece en el nombre gana; sin tema, el pais es el tema;
       sin nada, «otro» (que sigue accesible en las carpetas crudas). */
    function familyWith(name, famTable, wordTable) {
        var f = fold(cleanFolder(name));
        for (var k = 0; k < famTable.length; k++) {
            var id = famTable[k].id;
            if (id === 'pais' || id === 'otro') { continue; }
            var words = wordTable[id] || [];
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

    /* ---------------- Temas de PELICULAS ----------------
       Las carpetas de VOD se nombran por genero («ACCION», «TERROR FHD»,
       «ESTRENOS 2026») o por pais/idioma («PELICULAS LATINO», «ESPANA»).
       Limite a conciencia: se clasifica por el NOMBRE DE LA CARPETA; una
       carpeta mal nombrada cae en «Otras peliculas» y sigue accesible en
       las carpetas del proveedor. La via de mejora es usar el genero que
       trae get_vod_info por pelicula (una peticion por titulo: caro). */
    var VOD_FAM = [
        { id: 'estrenos', name: 'Estrenos', glyph: '\u2728' },
        { id: 'infantil', name: 'Infantil y animaci\u00F3n', glyph: '\uD83E\uDDF8' },
        { id: 'accion',   name: 'Acci\u00F3n y aventura', glyph: '\uD83D\uDCA5' },
        { id: 'comedia',  name: 'Comedia', glyph: '\uD83D\uDE04' },
        { id: 'drama',    name: 'Drama', glyph: '\uD83C\uDFAD' },
        { id: 'terror',   name: 'Terror y suspenso', glyph: '\uD83D\uDC7B' },
        { id: 'scifi',    name: 'Ciencia ficci\u00F3n y fantas\u00EDa', glyph: '\uD83D\uDE80' },
        { id: 'romance',  name: 'Romance', glyph: '\u2764' },
        { id: 'crimen',   name: 'Crimen y misterio', glyph: '\uD83D\uDD75' },
        { id: 'doc',      name: 'Documentales', glyph: '\uD83C\uDF3F' },
        { id: 'musica',   name: 'M\u00FAsica y conciertos', glyph: '\uD83C\uDFB5' },
        { id: 'clasicos', name: 'Cl\u00E1sicos', glyph: '\uD83C\uDF9E' },
        { id: 'pais',     name: 'Por pa\u00EDs', glyph: '\uD83C\uDF0E' },
        { id: 'otro',     name: 'Otras pel\u00EDculas', glyph: '\uD83D\uDCE6' }
    ];

    var VOD_WORDS = {
        estrenos: ['ESTRENO', 'NUEVO', 'NUEVA', 'NEW', 'RECENT', '2025', '2026'],
        infantil: ['INFANT', 'KID', 'NINO', 'NINOS', 'FAMILIA', 'FAMILY', 'DISNEY',
                   'ANIM', 'CARTOON', 'ANIME', 'PIXAR', 'NICKELODEON', 'DIBUJ', 'TOON'],
        accion:   ['ACCION', 'ACTION', 'AVENTURA', 'ADVENTURE', 'BELICO', 'WAR',
                   'WESTERN', 'SUPERHEROE', 'MARVEL'],
        comedia:  ['COMEDIA', 'COMEDY', 'HUMOR', 'STANDUP', 'STAND UP'],
        drama:    ['DRAMA', 'DRAME'],
        terror:   ['TERROR', 'HORROR', 'SUSPENSO', 'THRILLER', 'MIEDO'],
        scifi:    ['CIENCIA FICCION', 'SCI FI', 'SCIFI', 'SCI-FI', 'FICCION',
                   'FANTASIA', 'FANTASY'],
        romance:  ['ROMANCE', 'ROMANTIC', 'ROMANTICA', 'AMOR'],
        crimen:   ['CRIMEN', 'CRIME', 'POLICIAL', 'DETECTIVE', 'MISTERIO',
                   'MYSTERY', 'MAFIA'],
        doc:      ['DOC', 'DOCUMENTAL', 'DOCUMENTARY', 'BIOGRAF', 'NAT GEO',
                   'DISCOVERY'],
        musica:   ['MUSICA', 'MUSIC', 'MUSICAL', 'CONCIERTO', 'CONCERT', 'OPERA'],
        clasicos: ['CLASIC', 'CLASSIC', 'ANTIGU', 'RETRO', 'VINTAGE']
    };

    /** Genero de una carpeta de peliculas (mismo motor que el en vivo). */
    function vodFamilyOf(name) {
        return familyWith(name, VOD_FAM, VOD_WORDS);
    }

    /* ---------------- Temas de SERIES ----------------
       Las carpetas de series se nombran por plataforma («NETFLIX», «HBO»),
       por formato («ANIMES», «NOVELAS TURCAS», «K-DRAMA») o por pais. */
    var SERIES_FAM = [
        { id: 'novelas',    name: 'Novelas y doramas', glyph: '\uD83D\uDC94' },
        { id: 'anim',       name: 'Animaci\u00F3n y anime', glyph: '\uD83E\uDDF8' },
        { id: 'plataforma', name: 'Por plataforma', glyph: '\uD83D\uDCE1' },
        { id: 'reality',    name: 'Reality y concursos', glyph: '\uD83C\uDFA4' },
        { id: 'doc',        name: 'Documentales', glyph: '\uD83C\uDF3F' },
        { id: 'pais',       name: 'Por pa\u00EDs', glyph: '\uD83C\uDF0E' },
        { id: 'otro',       name: 'Otras series', glyph: '\uD83D\uDCE6' }
    ];

    var SERIES_WORDS = {
        novelas:    ['NOVELA', 'TELENOVELA', 'CULEBRON', 'TURCA', 'TURCO',
                     'K DRAMA', 'KDRAMA', 'K-DRAMA', 'DORAMA'],
        anim:       ['ANIME', 'ANIM', 'CARTOON', 'DIBUJ', 'KIDS', 'INFANT', 'TOON'],
        plataforma: ['NETFLIX', 'HBO', 'DISNEY', 'AMAZON', 'PRIME', 'APPLE',
                     'PARAMOUNT', 'HULU', 'STARZ', 'MOVISTAR', 'CRUNCHYROLL', 'PEACOCK'],
        reality:    ['REALITY', 'SHOW', 'GRAN HERMANO', 'GRANJA', 'CONCURSO', 'TALENT'],
        doc:        ['DOC', 'DOCUMENTAL', 'DISCOVERY', 'NAT GEO', 'HISTORIA']
    };

    /** Tema de una carpeta de series. */
    function seriesFamilyOf(name) {
        return familyWith(name, SERIES_FAM, SERIES_WORDS);
    }

    /* ---------------- Facetas (filtros de verdad) ----------------
       Una FAMILIA mete la carpeta entera en un solo tema: «Por plataforma»
       mezcla Netflix, HBO y Disney y quien mira no puede separarlos. Una
       FACETA lee las piezas sueltas del mismo nombre de carpeta: donde se ve
       («NETFLIX»), con que calidad («4K») y en que idioma («LATINO»). Una
       carpeta puede aportar las tres a la vez, y por eso la faceta filtra sin
       depender de como el proveedor agrupó las carpetas.
       Mismo limite declarado que familyOf: se lee el NOMBRE. Una carpeta mal
       nombrada no aporta faceta; su contenido sigue entrando cuando el grupo
       está en «Todas», que es el estado inicial. */

    var PLATFORMS = [
        { id: 'netflix',     label: 'Netflix',     words: ['NETFLIX', 'NFLX'] },
        { id: 'hbo',         label: 'HBO',         words: ['HBO'] },
        { id: 'disney',      label: 'Disney+',     words: ['DISNEY'] },
        { id: 'prime',       label: 'Prime Video', words: ['AMAZON', 'PRIME'] },
        { id: 'apple',       label: 'Apple TV+',   words: ['APPLE'] },
        { id: 'paramount',   label: 'Paramount',   words: ['PARAMOUNT'] },
        { id: 'movistar',    label: 'Movistar+',   words: ['MOVISTAR'] },
        { id: 'hulu',        label: 'Hulu',        words: ['HULU'] },
        { id: 'starz',       label: 'Starz',       words: ['STARZ'] },
        { id: 'crunchyroll', label: 'Crunchyroll', words: ['CRUNCHYROLL'] },
        { id: 'peacock',     label: 'Peacock',     words: ['PEACOCK'] },
        { id: 'vix',         label: 'Vix',         words: ['VIX'] },
        { id: 'telemundo',   label: 'Telemundo',   words: ['TELEMUNDO'] },
        { id: 'caracol',     label: 'Caracol',     words: ['CARACOL'] }
    ];

    /* El orden importa: «HD» no puede ganar donde dice «FHD» o «UHD». */
    var QUALITIES = [
        { id: '4k',  label: '4K / UHD', words: ['4K', 'UHD', '2160'] },
        { id: 'fhd', label: 'Full HD',  words: ['FHD', '1080'] },
        { id: 'hd',  label: 'HD',       words: ['HD', '720'] },
        { id: 'sd',  label: 'SD',       words: ['SD', '480'] }
    ];

    var LANGUAGES = [
        { id: 'latino',     label: 'Latino',       words: ['LATINO', 'LATIN'] },
        { id: 'castellano', label: 'Castellano',   words: ['CASTELLANO', 'ESPANOL', 'ESPAÑOL'] },
        { id: 'subtitulado', label: 'Subtitulado', words: ['SUBTITULADO', 'LEGENDADO', 'SUB ESPANOL'] },
        { id: 'ingles',     label: 'Inglés',       words: ['INGLES', 'ENGLISH', 'V.O.'] },
        { id: 'portugues',  label: 'Portugués',    words: ['PORTUGUES', 'PORTUGUESE'] },
        { id: 'turco',      label: 'Turco',        words: ['TURCO', 'TURCA', 'DIZI'] },
        { id: 'coreano',    label: 'Coreano',      words: ['COREANO', 'KOREAN', 'K DRAMA', 'KDRAMA'] },
        { id: 'japones',    label: 'Japonés',      words: ['JAPONES', 'JAPANESE'] },
        { id: 'italiano',   label: 'Italiano',     words: ['ITALIANO', 'ITALIAN'] },
        { id: 'frances',    label: 'Francés',      words: ['FRANCES', 'FRENCH'] },
        { id: 'aleman',     label: 'Alemán',       words: ['ALEMAN', 'GERMAN'] },
        { id: 'arabe',      label: 'Árabe',        words: ['ARABE', 'ARAB'] },
        { id: 'hindi',      label: 'Hindi',        words: ['HINDI', 'BOLLYWOOD'] }
    ];

    /* Grupos que ofrece el panel de filtros, en el orden en que se ven. */
    var FACET_GROUPS = [
        { id: 'plataforma', name: 'Plataforma', glyph: '\uD83D\uDCE1', table: PLATFORMS },
        { id: 'calidad',    name: 'Calidad',    glyph: '\uD83D\uDCFA', table: QUALITIES },
        { id: 'idioma',     name: 'Idioma',     glyph: '\uD83D\uDDDC', table: LANGUAGES }
    ];

    var NO_FACETS = { plataforma: '', calidad: '', idioma: '' };

    /** Que plataforma pone la carpeta en su nombre ('' si ninguna). */
    function facetMatch(name, table) {
        /* Se lee el nombre CRUDO: cleanFolder quita justo los adornos de
           calidad («... FHD», «(4K)»), que son la unica pista que existe.
           Los parentesis y las barras se vuelven espacio: el proveedor
           escribe «(UHD)» y «FHD/HD», y hasWord busca por palabras. */
        var f = fold(name).replace(/[^a-z0-9.]+/g, ' '), i, j;
        for (i = 0; i < table.length; i++) {
            for (j = 0; j < table[i].words.length; j++) {
                if (hasWord(f, table[i].words[j])) { return table[i].id; }
            }
        }
        return '';
    }

    /** Las tres facetas de una carpeta, de una vez (se memoiza por carpeta). */
    function facetsOfName(name) {
        return {
            plataforma: facetMatch(name, PLATFORMS),
            calidad: facetMatch(name, QUALITIES),
            idioma: facetMatch(name, LANGUAGES)
        };
    }

    /**
     * Facetas on-demand: indexList no las calcula. Se arman al abrir el
     * panel de filtros o al estrechar la lista con una seleccion.
     */
    function ensureFacets(idx) {
        if (!idx || idx.catFacets) { return idx; }
        return addFacets(idx);
    }

    /**
     * Grupos y valores que ofrece UNA lista concreta (lo que se esta viendo).
     * Los conteos se hacen sobre esa lista: un chip que dice 40 tiene que
     * dejar 40 elementos, y un grupo sin de donde elegir no se muestra.
     */
    function facetGroupsOf(idx, list) {
        ensureFacets(idx);
        var counts = {}, groups = [], g, i, f, k, row, values, id;
        for (g = 0; g < FACET_GROUPS.length; g++) { counts[FACET_GROUPS[g].id] = {}; }
        for (i = 0; i < list.length; i++) {
            f = (idx.catFacets || {})[list[i].categoryId] || NO_FACETS;
            for (g = 0; g < FACET_GROUPS.length; g++) {
                k = f[FACET_GROUPS[g].id];
                if (k) { counts[FACET_GROUPS[g].id][k] = (counts[FACET_GROUPS[g].id][k] || 0) + 1; }
            }
        }
        for (g = 0; g < FACET_GROUPS.length; g++) {
            row = FACET_GROUPS[g];
            values = [];
            for (i = 0; i < row.table.length; i++) {
                id = row.table[i].id;
                if (!counts[row.id][id]) { continue; }
                values.push({ id: id, label: row.table[i].label, count: counts[row.id][id] });
            }
            /* Mas usados primero: con el mando se llega antes a lo grande. */
            values.sort(function (a, b) {
                if (b.count !== a.count) { return b.count - a.count; }
                return cmpText(U.normalize(a.label), U.normalize(b.label));
            });
            /* Un grupo con un solo valor no filtra nada: todo lo de la lista
               tendria esa misma faceta. */
            if (values.length < 2) { continue; }
            groups.push({ id: row.id, name: row.name, glyph: row.glyph, values: values });
        }
        return groups;
    }

    /**
     * Carpeta -> facetas (se memoiza por carpeta) y grupos del indice entero,
     * que es lo que ofrece la vista «Todas».
     */
    function addFacets(idx) {
        var per = {}, i, cid;
        for (i = 0; i < idx.cats.length; i++) {
            cid = idx.cats[i].id;
            per[cid] = facetsOfName(idx.names[cid] || idx.cats[i].name || '');
        }
        idx.catFacets = per;
        idx.facetGroups = facetGroupsOf(idx, idx.unique || idx.all);
        return idx;
    }

    /**
     * Elements que pasan un juego de facetas. AND entre grupos, un valor por
     * grupo (asi se navega sin teclado: un chip, una decision).
     */
    function filterByFacets(idx, items, sel) {
        ensureFacets(idx);
        var per = (idx && idx.catFacets) || {}, out = [], i, ch, f, g, gid, want;
        for (i = 0; i < items.length; i++) {
            ch = items[i];
            f = per[ch.categoryId] || NO_FACETS;
            for (g = 0; g < FACET_GROUPS.length; g++) {
                gid = FACET_GROUPS[g].id;
                want = sel ? sel[gid] : '';
                if (want && f[gid] !== want) { f = null; break; }
            }
            if (f) { out.push(ch); }
        }
        return out;
    }

    /**
     * Facetas de la lista que se esta viendo, con una ranura de cache por
     * indice: la barra de acciones pregunta en cada cambio de foco y una
     * lista de en vivo puede tener 20 000 canales.
     */
    function facetsFor(idx, list) {
        if (!idx) { return []; }
        /* Cero elementos delante son cero elementos, no «todos los elementos»:
           una carpeta vacia no tiene facetas que ofrecer ni conteos que
           prometer. Sin argumento (list == null) si se pide el indice entero. */
        if (list && !list.length) { return []; }
        list = list || idx.unique || idx.all;
        if (idx.__facetMemo && idx.__facetMemo.list === list) { return idx.__facetMemo.groups; }
        var groups = facetGroupsOf(idx, list);
        idx.__facetMemo = { list: list, groups: groups };
        return groups;
    }

    /** Hay alguna faceta elegida? Sin seleccion no hace falta copiar la lista. */
    function anyFacet(sel) {
        var i;
        for (i = 0; i < FACET_GROUPS.length; i++) {
            if (sel && sel[FACET_GROUPS[i].id]) { return true; }
        }
        return false;
    }

    /** Etiquetas legibles de una seleccion, para el titulo de la pantalla. */
    function facetLabels(sel) {
        var out = [], i, j, g, v;
        for (i = 0; i < FACET_GROUPS.length; i++) {
            g = FACET_GROUPS[i];
            if (!sel || !sel[g.id]) { continue; }
            for (j = 0; j < g.table.length; j++) {
                v = g.table[j];
                if (v.id === sel[g.id]) { out.push(v.label); }
            }
        }
        return out;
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

    /* ---------------- Adultos (solo en vivo) ----------------
       Un canal con nombre de adulto no vive en «Deportes» ni en la busqueda:
       se aparta del indice antes de armar carpetas, temas, A-Z y facetas, y
       solo aparece en la carpeta «Adultos» (con PIN). Se mira el nombre del
       canal y el de su carpeta del proveedor. Las palabras son fuertes a
       proposito: «SEX» suelto no entra, marcaria «Sexto». */
    var ADULT_ID = 'adultos:';
    var ADULT_PREFIX = ['porn', 'xxx', 'hentai', 'erotic', 'playboy', 'brazzer',
                        'hustler', 'nsfw', 'adult'];
    var ADULT_EXACT = ['+18', '18+', 'sex', 'sexy'];

    function isAdultText(name) {
        var parts = fold(name).replace(/[^a-z0-9+]+/g, ' ').split(' ');
        for (var i = 0; i < parts.length; i++) {
            var t = parts[i], j;
            if (!t) { continue; }
            for (j = 0; j < ADULT_EXACT.length; j++) {
                if (t === ADULT_EXACT[j]) { return true; }
            }
            for (j = 0; j < ADULT_PREFIX.length; j++) {
                if (t.indexOf(ADULT_PREFIX[j]) === 0) { return true; }
            }
        }
        return false;
    }

    /** Parte la lista en vivo: { clean, adult, folders, keys }. */
    function splitAdult(streams, cats) {
        var folders = {}, keys = {}, clean = [], adult = [], i, s, cid;
        for (i = 0; i < (cats || []).length; i++) {
            if (isAdultText(cats[i].name)) { folders[String(cats[i].id)] = true; }
        }
        for (i = 0; i < (streams || []).length; i++) {
            s = streams[i];
            cid = String(s.categoryId || '');
            if (folders[cid] || isAdultText(s.name)) {
                adult.push(s);
                keys[s.key] = true;
            } else {
                clean.push(s);
            }
        }
        for (i = 0; i < adult.length; i++) { sortKeyOf(adult[i]); }
        adult.sort(cmpChannel);
        return { clean: clean, adult: adult, folders: folders, keys: keys };
    }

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
