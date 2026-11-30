/* ============================================================
   js/core/utils.js - Genel yardimci fonksiyonlar
   ============================================================ */
(function (App) {
    'use strict';

    var U = {};

    /* ---------------- DOM ---------------- */
    U.qs = function (sel, root) { return (root || document).querySelector(sel); };
    U.qsa = function (sel, root) {
        var n = (root || document).querySelectorAll(sel), out = [];
        for (var i = 0; i < n.length; i++) { out.push(n[i]); }
        return out;
    };

    /**
     * Element olusturucu.
     * U.el('div', 'sinif adi', 'metin')  veya  U.el('div', {className:'x', html:'<b>a</b>'})
     */
    U.el = function (tag, clsOrOpts, text) {
        var e = document.createElement(tag);
        if (typeof clsOrOpts === 'string') {
            if (clsOrOpts) { e.className = clsOrOpts; }
            if (text !== undefined && text !== null) { e.textContent = String(text); }
        } else if (clsOrOpts) {
            var o = clsOrOpts;
            if (o.className) { e.className = o.className; }
            if (o.id) { e.id = o.id; }
            if (o.text !== undefined) { e.textContent = String(o.text); }
            if (o.html !== undefined) { e.innerHTML = o.html; }
            if (o.attrs) {
                for (var k in o.attrs) {
                    if (Object.prototype.hasOwnProperty.call(o.attrs, k)) {
                        e.setAttribute(k, o.attrs[k]);
                    }
                }
            }
            if (o.style) {
                for (var s in o.style) {
                    if (Object.prototype.hasOwnProperty.call(o.style, s)) { e.style[s] = o.style[s]; }
                }
            }
        }
        return e;
    };

    U.empty = function (node) {
        if (!node) { return; }
        while (node.firstChild) { node.removeChild(node.firstChild); }
    };

    U.addClass = function (el, c) { if (el) { el.classList.add(c); } };
    U.removeClass = function (el, c) { if (el) { el.classList.remove(c); } };
    U.toggleClass = function (el, c, on) {
        if (!el) { return; }
        if (on) { el.classList.add(c); } else { el.classList.remove(c); }
    };

    /**
     * CAPA DE VIDEO DETRAS DE LA PAGINA
     *
     * Tizen dibuja AVPlay y Android el SurfaceView nativo DEBAJO del
     * documento, asi que durante la reproduccion todo fondo opaco tapa el
     * video: el <html> pinta --bg en el viewport completo y la pantalla
     * queda oscura aunque el audio y los segundos avancen. La clase tiene
     * que salir de los dos elementos (html y body), no solo del body.
     */
    U.playerSurface = function (on) {
        U.toggleClass(document.documentElement, 'player-active', on);
        U.toggleClass(document.body, 'player-active', on);
    };

    U.escapeHtml = function (s) {
        if (s === null || s === undefined) { return ''; }
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    };

    /* ---------------- Metin ---------------- */

    /** Base64 -> UTF-8 metin. Xtream EPG basliklari base64 gelir. */
    U.b64decode = function (str) {
        if (!str) { return ''; }
        try {
            var bin = window.atob(String(str).replace(/\s/g, ''));
            /* UTF-8 cozumleme (Turkce karakterler icin sart) */
            try {
                return decodeURIComponent(bin.split('').map(function (c) {
                    return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
                }).join(''));
            } catch (e2) {
                return bin;
            }
        } catch (e) {
            return String(str);
        }
    };

    /* Mapa de respaldo para firmwares sin String.prototype.normalize (Tizen viejos). */
    var ACCENT_MAP = {
        'á': 'a', 'à': 'a', 'ä': 'a', 'â': 'a', 'ã': 'a', 'å': 'a',
        'é': 'e', 'è': 'e', 'ë': 'e', 'ê': 'e',
        'í': 'i', 'ì': 'i', 'ï': 'i', 'î': 'i',
        'ó': 'o', 'ò': 'o', 'ö': 'o', 'ô': 'o', 'õ': 'o',
        'ú': 'u', 'ù': 'u', 'ü': 'u', 'û': 'u',
        'ñ': 'n', 'ç': 'c'
    };

    /** Normalización para búsqueda (ES/EN): sin tildes, sin puntuación, minúsculas. */
    U.normalize = function (s) {
        if (!s) { return ''; }
        var out = String(s).toLowerCase();
        if (out.normalize) {
            try { out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
            catch (e) { /* respaldo abajo */ }
        }
        out = out.replace(/[áàäâãåéèëêíìïîóòöôõúùüûñç]/g, function (ch) {
            return ACCENT_MAP[ch] || ch;
        });
        return out
            .replace(/['’‘`´]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    };

    /**
     * Puntuación de coincidencia entre un título normalizado y una consulta.
     * 0 = no coincide, 1 = todas las palabras en cualquier orden,
     * 2 = frase contigua, 3 = empieza con la consulta (o exacta).
     */
    U.matchScore = function (normText, normQuery, tokens, compactQuery) {
        if (!normQuery) { return 1; }
        if (!normText) { return 0; }
        if (normText === normQuery || normText.indexOf(normQuery + ' ') === 0 ||
            normText.indexOf(normQuery) === 0) {
            return 3;
        }
        if (normText.indexOf(normQuery) !== -1) { return 2; }
        if (tokens.length > 1) {
            for (var i = 0; i < tokens.length; i++) {
                if (normText.indexOf(tokens[i]) === -1) { return 0; }
            }
            return 1;
        }
        /* Una sola palabra compuesta sin espacio: "spiderman" -> "spider man" */
        if (compactQuery && compactQuery.length >= 4 &&
            normText.replace(/ /g, '').indexOf(compactQuery) !== -1) {
            return 1;
        }
        return 0;
    };

    /**
     * Filtra y ordena por relevancia una lista de elementos con propiedad `name`.
     * Cachea `_norm` en cada elemento para que buscar letra por letra sobre
     * decenas de miles de títulos sea instantáneo.
     */
    U.filterByQuery = function (list, query, limit) {
        var q = U.normalize(query);
        if (!q) { return list ? list.slice() : []; }
        var tokens = q.split(' ');
        var compact = tokens.length === 1 ? q : '';
        var b3 = [], b2 = [], b1 = [];
        var max = limit || 0;
        var total = 0;
        for (var i = 0; i < list.length; i++) {
            var it = list[i];
            if (!it) { continue; }
            var norm = it._norm;
            if (norm === undefined) {
                norm = U.normalize(it.name);
                it._norm = norm;
            }
            var sc = U.matchScore(norm, q, tokens, compact);
            if (!sc) { continue; }
            if (sc === 3) { b3.push(it); }
            else if (sc === 2) { b2.push(it); }
            else { b1.push(it); }
            total++;
            /* Con límite: si ya llenamos b3 (mejores coincidencias), podemos cortar pronto. */
            if (max && b3.length >= max) { break; }
        }
        var out = b3.concat(b2, b1);
        return (max && out.length > max) ? out.slice(0, max) : out;
    };

    U.initials = function (name) {
        if (!name) { return '?'; }
        var parts = String(name).replace(/[^\wçğıöşüÇĞİÖŞÜ ]/g, ' ').trim().split(/\s+/);
        var s = (parts[0] || '').charAt(0);
        if (parts.length > 1) { s += (parts[1] || '').charAt(0); }
        return s.toUpperCase() || '?';
    };

    U.truncate = function (s, n) {
        s = String(s || '');
        return s.length > n ? s.substr(0, n - 1) + '…' : s;
    };

    /* ---------------- Sayi / zaman ---------------- */
    U.pad2 = function (n) { return (n < 10 ? '0' : '') + n; };

    U.clamp = function (v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); };

    U.toInt = function (v, def) {
        var n = parseInt(v, 10);
        return isNaN(n) ? (def === undefined ? 0 : def) : n;
    };

    /** 09:45 */
    U.hhmm = function (d) {
        if (!d) { return '--:--'; }
        if (!(d instanceof Date)) { d = new Date(d); }
        if (isNaN(d.getTime())) { return '--:--'; }
        return U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes());
    };

    /** 30.08.2026 */
    U.ddmmyyyy = function (d) {
        if (!d) { return '-'; }
        if (!(d instanceof Date)) { d = new Date(d); }
        if (isNaN(d.getTime())) { return '-'; }
        return U.pad2(d.getDate()) + '/' + U.pad2(d.getMonth() + 1) + '/' + d.getFullYear();
    };

    /** Saniye -> 1:23:45 / 4:05 */
    U.duration = function (sec) {
        sec = Math.max(0, Math.floor(sec || 0));
        var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        return h > 0 ? (h + ':' + U.pad2(m) + ':' + U.pad2(s)) : (m + ':' + U.pad2(s));
    };

    /**
     * Xtream API tarih alanlari cok farkli formatlarda gelebilir:
     *  - unix timestamp (saniye, string)
     *  - "2026-08-30 21:00:00"
     *  - ISO 8601
     * Hepsini Date'e cevirir, cozemezse null doner.
     */
    U.parseDate = function (v) {
        if (v === null || v === undefined || v === '') { return null; }
        if (v instanceof Date) { return isNaN(v.getTime()) ? null : v; }
        var s = String(v).trim();
        if (/^\d{9,13}$/.test(s)) {
            var num = parseInt(s, 10);
            if (s.length <= 10) { num *= 1000; }
            var d0 = new Date(num);
            return isNaN(d0.getTime()) ? null : d0;
        }
        /* "2026-08-30 21:00:00" -> Safari/eski webkit icin "T" ile duzelt */
        var d = new Date(s.replace(' ', 'T'));
        if (isNaN(d.getTime())) { d = new Date(s); }
        return isNaN(d.getTime()) ? null : d;
    };

    /**
     * XMLTV tarih formati: "20260830210000 +0300"
     * Zaman dilimi ofsetini dikkate alir.
     */
    U.parseXmltvDate = function (s) {
        if (!s) { return null; }
        var m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(String(s).trim());
        if (!m) { return null; }
        var ms = Date.UTC(
            parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10),
            parseInt(m[4], 10), parseInt(m[5], 10), parseInt(m[6] || '0', 10)
        );
        if (m[7]) {
            var sign = m[7].charAt(0) === '-' ? 1 : -1;
            var oh = parseInt(m[7].substr(1, 2), 10), om = parseInt(m[7].substr(3, 2), 10);
            ms += sign * (oh * 3600 + om * 60) * 1000;
        }
        var d = new Date(ms);
        return isNaN(d.getTime()) ? null : d;
    };

    /* ---------------- Fonksiyonel ---------------- */
    U.debounce = function (fn, wait) {
        var t = null;
        return function () {
            var ctx = this, args = arguments;
            if (t) { clearTimeout(t); }
            t = setTimeout(function () { t = null; fn.apply(ctx, args); }, wait);
        };
    };

    U.throttle = function (fn, wait) {
        var last = 0, timer = null;
        return function () {
            var ctx = this, args = arguments, now = Date.now();
            var remain = wait - (now - last);
            if (remain <= 0) {
                if (timer) { clearTimeout(timer); timer = null; }
                last = now; fn.apply(ctx, args);
            } else if (!timer) {
                timer = setTimeout(function () {
                    last = Date.now(); timer = null; fn.apply(ctx, args);
                }, remain);
            }
        };
    };

    /** Uzun donguleri parcalayarak TV arayuzunu kilitlememek icin */
    U.chunked = function (items, chunkSize, worker, onProgress) {
        return new Promise(function (resolve, reject) {
            var i = 0, total = items.length;
            function step() {
                var end = Math.min(i + chunkSize, total);
                try {
                    for (; i < end; i++) { worker(items[i], i); }
                } catch (e) { return reject(e); }
                if (onProgress) { onProgress(i, total); }
                if (i < total) { setTimeout(step, 0); } else { resolve(); }
            }
            step();
        });
    };

    /* ---------------- Olcu ----------------
       CSS'te her sey rem cinsindendir (html font-size = 100vw/120).
       Sanal liste satir yuksekligi gibi JS'te piksel gereken yerlerde
       U.rem(4.5) -> o anki ekranda kac piksel ettigini verir.
       Boylece 1080p ve 4K'da ayni kod calisir. */
    /* PERFORMANS: getComputedStyle() ZORUNLU SENKRON LAYOUT tetikler.
       Bu fonksiyon sanal listede her satir icin cagriliyor; onbelleklenmezse
       her kaydirma adiminda onlarca layout hesabi yapilir ve TV gozle gorulur
       sekilde kasar. Deger yalnizca ekran boyutu degisince gecersiz olur. */
    var _remBase = 0;
    U.rem = function (n) {
        if (!_remBase) {
            _remBase = parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
        }
        return Math.round(n * _remBase);
    };
    U.invalidateRem = function () { _remBase = 0; };
    window.addEventListener('resize', function () { _remBase = 0; }, false);

    /* ---------------- URL ---------------- */

    /** "1.2.3.4:8080" -> "http://1.2.3.4:8080" ; sondaki / ve /player_api.php temizlenir */
    U.normalizeHost = function (host) {
        var h = String(host || '').trim();
        if (!h) { return ''; }
        h = h.replace(/\s+/g, '');
        if (!/^https?:\/\//i.test(h)) { h = 'http://' + h; }
        h = h.replace(/\/+$/, '');
        h = h.replace(/\/(player_api\.php|panel_api\.php|get\.php|xmltv\.php).*$/i, '');
        return h;
    };

    U.buildQuery = function (params) {
        var parts = [];
        for (var k in params) {
            if (Object.prototype.hasOwnProperty.call(params, k)) {
                var v = params[k];
                if (v === undefined || v === null || v === '') { continue; }
                parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));
            }
        }
        return parts.join('&');
    };

    /** Basit deterministik hash - profil anahtari uretmek icin */
    U.hash = function (str) {
        var h = 5381, s = String(str || '');
        for (var i = 0; i < s.length; i++) { h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; }
        return h.toString(36);
    };

    /** Dizi guvenli okuma: U.arr(x) daima dizi doner */
    U.arr = function (v) {
        if (Array.isArray(v)) { return v; }
        if (v === null || v === undefined || v === '') { return []; }
        if (typeof v === 'object') {
            /* Bazi Xtream panelleri diziyi {"0":{...},"1":{...}} olarak dondurur */
            var out = [];
            for (var k in v) {
                if (Object.prototype.hasOwnProperty.call(v, k)) { out.push(v[k]); }
            }
            return out;
        }
        return [];
    };

    /* ---------------- Idiomas: en pantalla siempre en espanol ----------------
       El proveedor manda codigos ISO ('eng', 'en'), nombres en ingles
       ('English'), en el idioma del canal ('Türkçe') o la mezcla con el
       codec ('Turkish (AC3 5.1)'). El menu de audio y subtitulos del
       televisor no puede salir en un idioma que quien mira no habla: el valor
       se pliega (sin tildes ni simbolos) y se busca en la lista. Si no esta,
       se conserva el texto del proveedor — no se inventa nada. */
    var LANG_ES = {
        /* codigos ISO y nombres en ingles/espanol -> espanol */
        tur: 'Turco', tr: 'Turco', turkish: 'Turco', eng: 'Ingl\u00e9s', en: 'Ingl\u00e9s',
        english: 'Ingl\u00e9s', lat: 'Espa\u00f1ol', latino: 'Espa\u00f1ol',
        ger: 'Alem\u00e1n', deu: 'Alem\u00e1n', de: 'Alem\u00e1n',
        german: 'Alem\u00e1n', deutsch: 'Alem\u00e1n',
        fre: 'Franc\u00e9s', fra: 'Franc\u00e9s', fr: 'Franc\u00e9s',
        french: 'Franc\u00e9s',
        spa: 'Espa\u00f1ol', es: 'Espa\u00f1ol', spanish: 'Espa\u00f1ol',
        ita: 'Italiano', it: 'Italiano', italian: 'Italiano',
        rus: 'Ruso', ru: 'Ruso', russian: 'Ruso',
        ara: '\u00c1rabe', ar: '\u00c1rabe', arabic: '\u00c1rabe',
        kur: 'Kurdo', ku: 'Kurdo', kurdish: 'Kurdo',
        aze: 'Azerbaiyano', az: 'Azerbaiyano', azerbaijani: 'Azerbaiyano',
        jpn: 'Japon\u00e9s', ja: 'Japon\u00e9s', japanese: 'Japon\u00e9s',
        kor: 'Coreano', ko: 'Coreano', korean: 'Coreano',
        chi: 'Chino', zho: 'Chino', zh: 'Chino', chinese: 'Chino',
        por: 'Portugu\u00e9s', pt: 'Portugu\u00e9s', portuguese: 'Portugu\u00e9s',
        nld: 'Neerland\u00e9s', nl: 'Neerland\u00e9s', dut: 'Neerland\u00e9s',
        gre: 'Griego', el: 'Griego', ell: 'Griego', greek: 'Griego',
        bul: 'B\u00falgaro', bg: 'B\u00falgaro', bulgarian: 'B\u00falgaro',
        ron: 'Rumano', ro: 'Rumano', romanian: 'Rumano',
        srp: 'Serbio', sr: 'Serbio', serbian: 'Serbio',
        hrv: 'Croata', hr: 'Croata', croatian: 'Croata',
        pol: 'Polaco', pl: 'Polaco', polish: 'Polaco',
        ukr: 'Ucraniano', ua: 'Ucraniano', uzbek: 'Uzbeko',
        fas: 'Farsi', per: 'Farsi', fa: 'Farsi', persian: 'Farsi',
        hin: 'Hindi', hi: 'Hindi', hindi: 'Hindi',
        urd: 'Urdu', ur: 'Urdu', urdu: 'Urdu',
        cze: 'Checo', ces: 'Checo', cs: 'Checo', czech: 'Checo',
        dan: 'Dan\u00e9s', da: 'Dan\u00e9s', danish: 'Dan\u00e9s',
        swe: 'Sueco', sv: 'Sueco', swedish: 'Sueco',
        nor: 'Noruego', no: 'Noruego', norwegian: 'Noruego',
        fin: 'Finland\u00e9s', fi: 'Finland\u00e9s', finnish: 'Finland\u00e9s',
        hun: 'H\u00fangaro', hu: 'H\u00fangaro', hungarian: 'H\u00fangaro',
        heb: 'Hebreo', he: 'Hebreo', iw: 'Hebreo', hebrew: 'Hebreo',
        tha: 'Tailand\u00e9s', th: 'Tailand\u00e9s', thai: 'Tailand\u00e9s',
        vie: 'Vietnamita', vi: 'Vietnamita', vietnamese: 'Vietnamita',
        ind: 'Indonesio', id: 'Indonesio', indonesia: 'Indonesio',
        est: 'Estonio', et: 'Estonio', lav: 'Let\u00f3n', lv: 'Let\u00f3n',
        lit: 'Lituano', lt: 'Lituano', slo: 'Esloveno', slk: 'Eslovaco',
        kat: 'Georgiano', hye: 'Armenio', mac: 'Macedonio', sqp: 'Alban\u00e9s',

        /* el proveedor tambien escribe el nombre en espa\u00f1ol o con acentos */
        turco: 'Turco', ingles: 'Ingl\u00e9s', inglesin: 'Ingl\u00e9s',
        aleman: 'Alem\u00e1n', frances: 'Franc\u00e9s', francais: 'Franc\u00e9s',
        espanol: 'Espa\u00f1ol', portugues: 'Portugu\u00e9s',
        ruso: 'Ruso', arabe: '\u00c1rabe', griego: 'Griego', kurdo: 'Kurdo',
        italiano: 'Italiano', polaco: 'Polaco', croata: 'Croata',
        serbio: 'Serbio', rumano: 'Rumano', bulgaro: 'B\u00falgaro',
        ucraniano: 'Ucraniano', checo: 'Checo', hungaro: 'H\u00fangaro',
        sueco: 'Sueco', noruego: 'Noruego', danes: 'Dan\u00e9s',
        finlandes: 'Finland\u00e9s', hebreo: 'Hebreo', chino: 'Chino',
        japones: 'Japon\u00e9s', coreano: 'Coreano', indonesio: 'Indonesio',
        vietnamita: 'Vietnamita', tailandes: 'Tailand\u00e9s',
        farsi: 'Farsi', neerlandes: 'Neerland\u00e9s',
        azerbaiyano: 'Azerbaiyano', estonio: 'Estonio', lituano: 'Lituano',
        nederlands: 'Neerland\u00e9s', dutch: 'Neerland\u00e9s',
        gaelic: 'Ga\u00e9lico', kelt: 'Ga\u00e9lico'
    };

    /* 'und'/'other'/'unknown' no son un idioma: es que el proveedor no lo dice */
    var LANG_NODATA = { und: 1, nod: 1, other: 1, others: 1, unknown: 1,
                        none: 1, nul: 1, belirsiz: 1 };

    /* 'Türkçe' -> 'turkce': primero NFD (quita las virgulillas), luego las
       letras turcas que NFD no descompone (ı, ş, ğ) y al final solo a-z. */
    var TR_LETTERS = { '\u00e7': 'c', '\u011f': 'g', '\u0131': 'i',
                       '\u015f': 's', '\u00f6': 'o', '\u00fc': 'u' };

    function foldLang(value) {
        var s = (value === null || value === undefined) ? '' : String(value);
        if (s.normalize) {
            try { s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
            catch (e) { /* firmware sin normalize: se sigue con el texto tal cual */ }
        }
        s = s.toLowerCase();
        s = s.replace(/[\u00e7\u011f\u0131\u015f\u00f6\u00fc]/g, function (c) {
            return TR_LETTERS[c] || c;
        });
        return s.replace(/[^a-z]/g, '');
    }

    /** Nombre en espanol del idioma, o '' si no se conoce */
    U.langSpanish = function (value) {
        var key = foldLang(value);
        if (!key || LANG_NODATA[key]) { return ''; }
        var direct = LANG_ES[key];
        if (direct) { return direct; }
        if (value === null || value === undefined) { return ''; }
        /* 'Türkçe Seslendirme', 'Audio: Turkish', 'İngilizce [AC3]' ->
           el nombre del idioma va casi siempre en la primera palabra. Se
           ignoran las de dos letras: ahi 'no' o 'it' serian un falso positivo
           dentro de una frase. */
        var words = String(value).split(/[^0-9A-Za-z\u00c0-\u024f]+/);
        for (var i = 0; i < words.length; i++) {
            var k = foldLang(words[i]);
            if (k.length < 3) { continue; }
            var w = LANG_ES[k];
            if (w) { return w; }
        }
        return '';
    };

    /** Nombre para mostrar: idioma conocido -> en espanol; codigo suelto ->
        mayusculas (ENG); texto desconocido -> se deja como lo dio el proveedor. */
    U.langName = function (value, fallback) {
        var s = U.langSpanish(value);
        if (s) { return s; }
        var raw = (value === null || value === undefined) ? '' : String(value).trim();
        if (!raw || LANG_NODATA[foldLang(raw)]) { return fallback; }
        return foldLang(raw).length <= 3 ? raw.toUpperCase() : raw;
    };

    App.Utils = U;
})(window.App = window.App || {});
