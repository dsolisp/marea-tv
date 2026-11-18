/* ============================================================
   js/core/logger.js
   TV'de console cikisini Tizen Studio "Log" sekmesinden veya
   sdb dlog uzerinden izleyebilirsiniz. Uretimde LEVEL='warn'
   yaparak gereksiz string birlestirme maliyetini sifirlayin.
   ============================================================ */
(function (App) {
    'use strict';

    var LEVELS = { debug: 10, info: 20, warn: 30, error: 40, none: 100 };
    var current = LEVELS.debug;
    var buffer = [];              /* registros de esta ejecucion; ver dump() */
    var MAX_BUFFER = 200;

    /* Los errores tambien guardan copia en el televisor: en la TV no hay consola
       que el usuario pueda abrir, y asi quedan a la vista en Ajustes. */
    var ERR_KEY = 'errors';
    var ERR_MAX = 12;
    var ERR_CHARS = 240;

    function rememberError(line) {
        var S = App.Storage;
        if (!S) { return; }
        try {
            var items = S.get(ERR_KEY, []) || [];
            items.push({ t: Date.now(), line: String(line).slice(0, ERR_CHARS) });
            S.trySet(ERR_KEY, items.slice(-ERR_MAX));
        } catch (e) { /* sin almacenamiento se pierde la copia, no la app */ }
    }

    function write(level, tag, args) {
        if (LEVELS[level] < current) { return; }
        var parts = ['[' + tag + ']'];
        for (var i = 0; i < args.length; i++) {
            var a = args[i];
            if (a && typeof a === 'object') {
                try { parts.push(JSON.stringify(a)); } catch (e) { parts.push(String(a)); }
            } else {
                parts.push(String(a));
            }
        }
        var line = parts.join(' ');
        if (App.Android && App.Android.available()) {
            line = line.replace(/https?:\/\/[^\s]+/gi, '[address]');
            if (App.Xtream && App.Xtream.isConfigured()) {
                var credentials = App.Xtream.getConfig();
                [credentials.username, credentials.password].forEach(function (secret) {
                    if (secret) { line = line.split(secret).join('[redacted]'); }
                });
            }
            line = line.replace(/(password|token|api[-_]?key)["':=\s]+[^,\s}]+/gi, '$1=[redacted]');
        }

        buffer.push({ t: Date.now(), level: level, line: line });
        if (buffer.length > MAX_BUFFER) { buffer.shift(); }

        try {
            if (level === 'error' && console.error) { console.error(line); }
            else if (level === 'warn' && console.warn) { console.warn(line); }
            else if (console.log) { console.log(line); }
        } catch (e) { /* en la TV a veces no hay console */ }

        if (level === 'error') { rememberError(line); }
    }

    function make(tag) {
        return {
            debug: function () { write('debug', tag, arguments); },
            info:  function () { write('info',  tag, arguments); },
            warn:  function () { write('warn',  tag, arguments); },
            error: function () { write('error', tag, arguments); }
        };
    }

    App.Logger = {
        get: make,
        setLevel: function (name) { if (LEVELS[name] !== undefined) { current = LEVELS[name]; } },
        getLevel: function () {
            for (var k in LEVELS) {
                if (LEVELS[k] === current) { return k; }
            }
            return 'debug';
        },
        dump: function () { return buffer.slice(); },

        /** ultimos errores guardados en el televisor, mas nuevos primero */
        recentErrors: function () {
            var S = App.Storage;
            if (!S) { return []; }
            var items = [];
            try { items = S.get(ERR_KEY, []) || []; } catch (e) { return []; }
            return items.slice().reverse();
        },

        /** borra la copia del televisor (la de esta ejecucion sigue en dump) */
        clearErrors: function () {
            try { App.Storage.remove(ERR_KEY); } catch (e) { /* ya no estaba */ }
        },
        clear: function () { buffer.length = 0; }
    };
})(window.App = window.App || {});
