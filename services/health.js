/* ============================================================
   services/health.js
   ESTADO DE SENAL DE LOS CANALES EN VIVO

   PROBLEMA: hay canales que no emiten. Al abrirlos el
   reproductor prueba otro formato, reintenta dos veces y recien
   ahi avisa: el usuario espera medio minuto para descubrir que
   ese canal esta muerto.

   QUE SE HACE AQUI:
   1. Una "sonda" (probe) que comprueba si un canal tiene señal
      ANTES de abrirlo: pide la playlist HLS y luego el primer
      segmento. Si el playlist no existe, el canal no esta
      emitiendo.
   2. Una cache con caducidad (Storage) para no reprobar lo
      mismo cada vez que se navega.
   3. Una regla de veredicto CONSERVADORA: a un canal solo se le
      declara muerto con una NEGATIVA CLARA del panel. Un error de
      red, un tiempo agotado o una pagina rara NO condenan a
      nadie: no se puede distinguir "canal muerto" de "el panel
      no me deja mirar la respuesta".
   4. El reproductor alimenta el estado: un canal que se abre
      bien queda 'ok', uno que fallo todas las pruebas queda
      'sin'. Es la senal mas fiable que existe.

   COMO RESPONDE ESTE PANEL (medido, no supuesto):
     - canal vivo   -> 302 a un origen que devuelve 200 con la
                       playlist (#EXTM3U) y despues los segmentos .ts
     - canal muerto -> 302 a un origen que devuelve 200 con un
                       texto plano: "Cannot read .../streams/<id>_.m3u8"
     - id inexistente-> 404 / 405
     - la redireccion va a OTRO origen, asi que el primer segmento
       se resuelve contra la URL FINAL (la que quedo tras la
       redireccion), no contra la del panel.

   ESTADOS: 'ok' | 'sin' | null (desconocido)
   ============================================================ */
(function (App) {
    'use strict';

    var log = App.Logger.get('Health');

    var KEY = 'live.health';          /* { "<streamId>": {s:'ok'|'sin', t:epoch} } */
    /* La marca tiene que DURAR MAS que el rato que se tarda en recorrer la
       lista. Con 10 minutos el parte se evaporaba: el canal seguia escrito
       en el almacenamiento y la fila salia limpia (probado en la TV: 141
       canales marcados 'sin' y ninguna marca en pantalla). 'sin' aguanta la
       sesion entera; lo que caduca rapido es lo contrario, el 'ok', porque
       un canal vivo si puede caerse. */
    var TTL_OK = 30 * 60 * 1000;               /* 30 min */
    var TTL_SIN = 6 * 60 * 60 * 1000;          /* 6 h */
    var CONCURRENCY = 3;              /* sondas simultaneas (menos carga al panel) */
    var T_PLAYLIST = 15000;            /* el origen puede tardar 12 s en responder */
    var T_SEG = 6000;                 /* ms para recibir el primer segmento */

    var cache = null;                 /* {id: {s, t}} en memoria */
    var calibrated = false;           /* ya sabemos que la sonda funciona */
    var queue = [];
    var running = 0;
    var active = {};                  /* id -> sondeo en curso; no se duplica */
    var waiters = {};                 /* id -> [resolve] */

    /* ---------------- Cache ---------------- */

    function load() {
        if (cache) { return cache; }
        var raw = App.Storage.get(KEY, null);
        cache = (raw && typeof raw === 'object') ? raw : {};
        return cache;
    }

    function save() {
        App.Storage.trySet(KEY, cache);
    }

    function fresh(entry) {
        if (!entry) { return false; }
        var ttl = entry.s === 'ok' ? TTL_OK : TTL_SIN;
        return (Date.now() - entry.t) < ttl;
    }

    /**
     * Estado cacheado de un canal.
     * @param {string|number} id stream_id
     * @returns {string|null} 'ok' | 'sin' | null
     */
    function state(id) {
        if (id === undefined || id === null) { return null; }
        var e = load()[String(id)];
        if (!e || !fresh(e)) { return null; }
        return e.s;
    }

    /**
     * Marca el estado a mano (el reproductor sabe la verdad).
     * @param {string|number} id
     * @param {string} s 'ok' | 'sin'
     */
    function mark(id, s) {
        if (id === undefined || id === null) { return; }
        load()[String(id)] = { s: s, t: Date.now() };
        if (s === 'ok') { calibrated = true; }
        save();
        notify(String(id));
    }

    function notify(id) {
        var list = waiters[id];
        if (!list) { return; }
        delete waiters[id];
        for (var i = 0; i < list.length; i++) {
            clearTimeout(list[i].timer);
            try { list[i].fn(state(id)); } catch (e) { /* ignora */ }
        }
    }

    /**
     * Espera a que se sepa el estado de un canal (para pintar la fila).
     * @param {string|number} id
     * @param {number} [ms] espera maxima
     * @returns {Promise<string|null>}
     */
    function when(id, ms) {
        var s = state(id);
        if (s) { return Promise.resolve(s); }
        var key = String(id);
        return new Promise(function (resolve) {
            var list = waiters[key] || (waiters[key] = []);
            var w = { fn: resolve, timer: null };
            list.push(w);
            w.timer = setTimeout(function () {
                var l = waiters[key] || [];
                var i = l.indexOf(w);
                if (i !== -1) { l.splice(i, 1); }
                resolve(null);
            }, ms || 8000);
        });
    }

    /* ---------------- HTTP de la sonda ---------------- */

    function header(xhr, name) {
        try {
            if (typeof xhr.getResponseHeader !== 'function') { return ''; }
            return xhr.getResponseHeader(name) || '';
        } catch (e) { return ''; }
    }

    /** URL final de la respuesta (tras la redireccion del panel). */
    function finalUrl(xhr) {
        try { return xhr.responseURL || ''; } catch (e) { return ''; }
    }

    /**
     * Pide una URL y devuelve {status, bytes, text, url, type} o un error.
     * El texto se lee COMPLETO (la playlist son 200 bytes); el binario se
     * corta en cuanto llegan los primeros bytes: un segmento en vivo pesa
     * megabytes y no se quiere bajar entero.
     */
    function grab(url, opts) {
        opts = opts || {};
        if (App.Android && App.Android.available()) {
            return App.Android.http(url, { timeout: opts.timeout || T_SEG, binary: !!opts.binary });
        }
        return new Promise(function (resolve, reject) {
            var xhr = new XMLHttpRequest();
            var settled = false;

            function done(fn, arg) {
                if (settled) { return; }
                settled = true;
                fn(arg);
            }

            try {
                xhr.open('GET', url, true);
            } catch (e) {
                return done(reject, { kind: 'open' });
            }
            xhr.timeout = opts.timeout || T_SEG;
            try { xhr.responseType = opts.binary ? 'arraybuffer' : 'text'; } catch (e) { /* ignora */ }

            xhr.onload = function () {
                /* Con responseType='arraybuffer' leer responseText lanza
                   StateError y la sonda se queda colgada para siempre:
                   el texto solo se lee en modo 'text'. */
                var bytes = 0;
                var text = '';
                var unknown = false;          /* el cuerpo no se pudo medir */
                try {
                    if (opts.binary) {
                        var r = xhr.response;
                        if (r && typeof r.byteLength === 'number') { bytes = r.byteLength; }
                        else if (r && typeof r.length === 'number') { bytes = r.length; }
                        else if (typeof r === 'string') { bytes = r.length; }
                        else { unknown = true; }
                    } else {
                        text = xhr.responseText || '';
                        bytes = text.length;
                    }
                } catch (e) {
                    bytes = 0;
                    unknown = true;
                }
                done(resolve, {
                    status: xhr.status,
                    bytes: bytes,
                    text: text,
                    unknown: unknown,
                    url: finalUrl(xhr),
                    type: header(xhr, 'content-type')
                });
            };
            xhr.onprogress = function (ev) {
                /* El texto se quiere entero: la playlist decide el veredicto. */
                if (!opts.binary) { return; }
                if (ev.loaded > 0) {
                    /* llego algo: no hace falta seguir descargando. Se resuelve
                       ANTES de abortar porque abort() puede disparar onabort
                       de inmediato y el resultado se perderia. */
                    done(resolve, {
                        status: xhr.status || 200,
                        bytes: ev.loaded,
                        text: '',
                        unknown: false,
                        url: finalUrl(xhr),
                        type: header(xhr, 'content-type')
                    });
                    try { xhr.abort(); } catch (e) { /* ignora */ }
                }
            };
            xhr.onerror = function () { done(reject, { kind: 'network', status: xhr.status }); };
            xhr.ontimeout = function () { done(reject, { kind: 'timeout' }); };
            xhr.onabort = function () { done(reject, { kind: 'abort' }); };

            try { xhr.send(); } catch (e) { done(reject, { kind: 'send' }); }
        });
    }

    /** Primer segmento de una playlist HLS. */
    function firstSegment(playlistText) {
        var lines = String(playlistText || '').split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var l = lines[i].trim();
            if (!l || l.charAt(0) === '#') { continue; }
            return l;
        }
        return '';
    }

    /**
     * Resuelve el segmento contra la URL FINAL de la playlist.
     * El panel redirige a un origen donde los segmentos cuelgan de la RAIZ
     * (/hls/...): resolverlos contra el directorio de la playlist da 509.
     */
    function resolveSegment(seg, baseUrl) {
        if (!seg || !baseUrl) { return ''; }
        if (/^https?:\/\//i.test(seg)) { return seg; }
        var m = /^(https?:\/\/[^\/]+)/i.exec(baseUrl);
        if (!m) { return ''; }
        if (seg.charAt(0) === '/') { return m[1] + seg; }
        return baseUrl.replace(/[^\/]*$/, '') + seg;
    }

    /**
     * ¿El cuerpo es la negativa del panel? Solo se condeno a un canal
     * cuando el origen dice explicitamente que no puede leer su archivo.
     * Una pagina larga (un portal de captura, un login) NO es un veredicto.
     */
    function deadBody(body) {
        var b = String(body || '');
        if (!b || b.length > 500) { return false; }
        return /cannot read|no such file|stream not found/i.test(b);
    }

    /**
     * Sonda de un canal.
     * @param {object} item canal normalizado ({id, type:'live'})
     * @returns {Promise<string|null>} 'ok' | 'sin' | null (desconocido)
     */
    function probe(item) {
        if (!item || item.id === undefined || item.id === null) { return Promise.resolve(null); }
        var cached = state(item.id);
        if (cached) { return Promise.resolve(cached); }

        var m3u8 = App.Xtream.liveUrl(item.id, 'm3u8');

        function remember(res) {
            if (res === 'ok') {
                calibrated = true;
                load()[String(item.id)] = { s: 'ok', t: Date.now() };
            } else if (res === 'sin') {
                load()[String(item.id)] = { s: 'sin', t: Date.now() };
            } else {
                res = null;
            }
            save();
            notify(String(item.id));
            return res;
        }

        return grab(m3u8, { timeout: T_PLAYLIST }).then(function (pl) {
            var body = pl.text || '';

            /* El panel responde 404/410 a un canal que no existe. */
            if (pl.status === 404 || pl.status === 410) { return 'sin'; }

            /* Este panel responde 405 a un stream_id que no existe. Solo se
               cree cuando ya sabemos que la ruta funciona (una sonda
               calibrada): si el 405 fuera cosa del proxy, no condemnaria
               a la lista entera. */
            if (pl.status === 405) { return calibrated ? 'sin' : null; }

            if (pl.status < 200 || pl.status >= 300) { return null; }

            /* Una playlist de verdad empieza por #EXTM3U: el canal existe.
               Se confirma con el primer segmento. */
            if (/#EXTM3U/i.test(body)) {
                return checkSegment(pl);
            }

            /* El origen responde 200 con un texto plano cuando no puede
               leer el archivo del canal: esa es una negativa clara. */
            if (deadBody(body)) { return 'sin'; }

            /* Cualquier otra cosa (pagina de error, portal, HTML del
               panel) no prueba nada: el canal queda sin veredicto. */
            return null;
        }, function (err) {
            /* Red, CORS o tiempo agotado: no se puede distinguir de un
               canal muerto. Nadie se condemna. */
            log.debug('sonda sin respuesta:', item.id, err && err.kind);
            return null;
        }).then(function (res) {
            if (res === 'ok' || res === 'sin') { return remember(res); }
            notify(String(item.id));
            return null;
        });
    }

    /**
     * Confirma la playlist con el primer segmento.
     * @param {object} pl respuesta de la playlist
     * @returns {Promise<string|null>}
     */
    function checkSegment(pl) {
        var seg = firstSegment(pl.text);
        if (!seg) { return Promise.resolve(null); }
        var url = resolveSegment(seg, pl.url);
        if (!url) {
            /* La playlist llego, pero sin la URL final no se puede pedir el
               primer segmento: el canal queda sin confirmar, no "ok". */
            return Promise.resolve(null);
        }
        return grab(url, { timeout: T_SEG, binary: true }).then(function (r) {
            /* El estado manda antes que el cuerpo: un 404 con bytes de error
               no es senal. */
            if (r.status === 404 || r.status === 410) { return 'sin'; }
            if (r.status >= 200 && r.status < 300 && r.bytes > 0) { return 'ok'; }
            return null;
        }, function () {
            /* El segmento no llego: no se puede distinguir de un corte de
               red. El canal se queda sin veredicto (el reproductor lo
               diria al abrirlo). */
            return null;
        });
    }

    /* ---------------- Cola ---------------- */

    function run(job) {
        var id = String(job.item.id);
        active[id] = job;
        running++;
        probe(job.item).then(function (res) {
            job.resolve(res);
        }, function () {
            job.resolve(null);
        }).then(function () {
            delete active[id];
            running--;
            pump();
        });
    }

    function pump() {
        while (running < CONCURRENCY && queue.length) { run(queue.shift()); }
    }

    /**
     * Encola una sonda. No lanza nunca el mismo canal dos veces a la vez.
     * @param {object} item
     * @returns {Promise<string|null>}
     */
    function check(item) {
        if (!item || item.id === undefined || item.id === null) { return Promise.resolve(null); }
        var s = state(item.id);
        if (s) { return Promise.resolve(s); }
        var id = String(item.id);
        /* Ya se esta sondeando: se comparte ese resultado en vez de abrir
           una segunda peticion al mismo canal. */
        if (active[id]) { return active[id].promise; }
        for (var i = 0; i < queue.length; i++) {
            if (String(queue[i].item.id) === id) { return queue[i].promise; }
        }
        var job = { item: item };
        job.promise = new Promise(function (resolve) { job.resolve = resolve; });
        queue.push(job);
        pump();
        return job.promise;
    }

    /**
     * Comprueba varios canales en segundo plano.
     * @param {Array} items
     * @param {function} [onResult] se llama con el estado de cada canal
     * @returns {Promise<number>} cuantos respondieron con senal
     */
    function checkAll(items, onResult) {
        var list = items || [];
        if (!list.length) { return Promise.resolve(0); }
        return new Promise(function (resolve) {
            var pending = list.length;
            var alive = 0;
            for (var i = 0; i < list.length; i++) {
                (function (item) {
                    check(item).then(function (res) {
                        if (res === 'ok') { alive++; }
                        if (onResult) { onResult(res, item); }
                        pending--;
                        if (pending <= 0) { resolve(alive); }
                    });
                })(list[i]);
            }
        });
    }

    /** Cuantas sondas estan esperando o corriendo (para no encolar de mas). */
    function pending() {
        return queue.length + running;
    }

    function clear() {
        cache = {};
        calibrated = false;
        save();
    }

    App.Health = {
        state: state,
        mark: mark,
        when: when,
        probe: probe,
        check: check,
        checkAll: checkAll,
        pending: pending,
        clear: clear,
        isCalibrated: function () { return calibrated; }
    };
})(window.App = window.App || {});
