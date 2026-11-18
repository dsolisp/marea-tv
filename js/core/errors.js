/* ============================================================
   js/core/errors.js
   Tum hata durumlari icin TEK bir tip: App.AppError.
   Her hatanin bir 'code' degeri ve kullaniciya gosterilecek
   Turkce mesaji vardir. Boylece hicbir yerde ham JS hatasi
   ekrana dusmez, uygulama cokmez.
   ============================================================ */
(function (App) {
    'use strict';

    var CODES = {
        NETWORK:        'NETWORK',        /* Baglanti kurulamadi / DNS / CORS */
        TIMEOUT:        'TIMEOUT',        /* Istek zaman asimina ugradi */
        HTTP:           'HTTP',           /* 4xx / 5xx */
        PARSE:          'PARSE',          /* JSON / M3U / XML cozumlenemedi */
        AUTH:           'AUTH',           /* Kullanici adi veya sifre hatali */
        EXPIRED:        'EXPIRED',        /* Hesap suresi dolmus / banli */
        EMPTY:          'EMPTY',          /* Liste bos dondu */
        NOT_FOUND:      'NOT_FOUND',
        PLAYER:         'PLAYER',         /* AVPlay hatasi */
        UNSUPPORTED:    'UNSUPPORTED',    /* Bu kaynak turu bu ozelligi desteklemiyor */
        OFFLINE:        'OFFLINE',        /* TV internete bagli degil */
        STORAGE:        'STORAGE',        /* localStorage kotasi doldu */
        ABORTED:        'ABORTED',
        SIZE_LIMIT:     'SIZE_LIMIT',
        UNKNOWN:        'UNKNOWN'
    };

    var MESSAGES = {
        NETWORK:     'No se pudo conectar con el servidor.\nRevisa tu conexión a internet y la dirección del servidor.',
        TIMEOUT:     'El servidor no respondió a tiempo.\nLa conexión puede estar lenta, inténtalo de nuevo.',
        HTTP:        'El servidor devolvió una respuesta inesperada.',
        PARSE:       'No se pudo leer la respuesta del servidor.\nConfirma que la dirección sea de un servidor IPTV válido.',
        AUTH:        'Usuario o contraseña incorrectos.\nRevisa los datos e inténtalo de nuevo.',
        EXPIRED:     'Tu cuenta venció o fue desactivada.\nContacta con tu proveedor del servicio.',
        EMPTY:       'No hay contenido para mostrar.',
        NOT_FOUND:   'No se encontró el contenido pedido.',
        PLAYER:      'No se pudo iniciar la emisión.\nPuede que el canal esté fuera de línea por un momento.',
        UNSUPPORTED: 'Esta función no está disponible para el tipo de fuente elegido.',
        OFFLINE:     'El televisor no tiene internet.\nRevisa la configuración de red.',
        STORAGE:     'El almacenamiento del televisor está lleno.\nPuedes limpiar la caché desde Ajustes.',
        ABORTED:     'Acción cancelada.',
        SIZE_LIMIT:  'La respuesta supera el límite de 64 MiB. Pedí al proveedor una lista más pequeña.',
        UNKNOWN:     'Ocurrió un error inesperado.'
    };

    /**
     * @param {string} code   CODES icinden bir deger
     * @param {string} [detail] Teknik detay (log icin, kullaniciya kucuk puntoda)
     * @param {object} [extra]  ek alanlar (status, url ...)
     */
    function AppError(code, detail, extra) {
        this.name = 'AppError';
        this.code = CODES[code] ? code : CODES.UNKNOWN;
        this.message = MESSAGES[this.code] || MESSAGES.UNKNOWN;
        this.detail = detail || '';
        if (extra) {
            for (var k in extra) {
                if (Object.prototype.hasOwnProperty.call(extra, k)) { this[k] = extra[k]; }
            }
        }
        this.stack = (new Error(this.code + ': ' + this.detail)).stack;
    }
    AppError.prototype = Object.create(Error.prototype);
    AppError.prototype.constructor = AppError;

    AppError.prototype.toString = function () {
        return this.code + (this.detail ? ' (' + this.detail + ')' : '');
    };

    /** Herhangi bir seyi AppError'a cevirir - catch bloklarinda kullanilir */
    AppError.wrap = function (e, fallbackCode) {
        if (e instanceof AppError) { return e; }
        if (e && e.code && MESSAGES[e.code]) { return new AppError(e.code, e.detail || e.message); }
        return new AppError(fallbackCode || CODES.UNKNOWN, (e && (e.message || e.name)) || String(e));
    };

    AppError.CODES = CODES;
    AppError.MESSAGES = MESSAGES;

    App.AppError = AppError;
    App.ERR = CODES;
})(window.App = window.App || {});
