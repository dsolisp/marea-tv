/* ============================================================
   services/catalogTaxonomy.js
   TAXONOMIA PURA DEL CATALOGO (SOLID: sin estado ni persistencia).
   Orden natural A-Z, salto por letra, temas (en vivo, peliculas,
   series), paises, facetas de filtrado, deduplicacion y filtro Adultos.
   ============================================================ */
(function (App) {
    'use strict';

    var U = App.Utils;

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
        var raw = String(name || '');
        if (/(?:^|[^a-z0-9])(?:\+18|18\+)(?:$|[^a-z0-9])/i.test(raw)) { return true; }
        var parts = fold(raw).replace(/[^a-z0-9]+/g, ' ').split(' ');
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


    App.CatalogTaxonomy = {
        FAM: FAM,
        VOD_FAM: VOD_FAM,
        SERIES_FAM: SERIES_FAM,
        ADULT_ID: ADULT_ID,
        sortKeyOf: sortKeyOf,
        cmpText: cmpText,
        cmpChannel: cmpChannel,
        letterOf: letterOf,
        sortByName: sortByName,
        letters: letters,
        indexOfLetter: indexOfLetter,
        cleanFolder: cleanFolder,
        countryOf: countryOf,
        familyOf: familyOf,
        vodFamilyOf: vodFamilyOf,
        seriesFamilyOf: seriesFamilyOf,
        facetMatch: facetMatch,
        facetsOfName: facetsOfName,
        ensureFacets: ensureFacets,
        facetGroupsOf: facetGroupsOf,
        addFacets: addFacets,
        filterByFacets: filterByFacets,
        facetsFor: facetsFor,
        anyFacet: anyFacet,
        facetLabels: facetLabels,
        dupKey: dupKey,
        isAdultText: isAdultText,
        splitAdult: splitAdult
    };
})(window.App = window.App || {});
