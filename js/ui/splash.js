/* ============================================================
   js/ui/splash.js - la pantalla de apertura CUENTA lo que falta

   El arranque tarda lo que tarda el proveedor (la lista completa son
   miles de canales, unos pocos MB). Con la imagen sola el usuario no
   puede distinguir "bajando" de "se colgo", que es peor que un error
   visible: se queda mirando y despues apaga la app.

   El porcentaje sale de trabajo medido, nunca de un reloj:
     entorno  - lo que hace la TV antes de pedir nada
     cuentas  - cuentas.txt / perfil guardado
     canales  - BAJADA real de la lista (progreso de XHR en bytes)
     indice   - ordenar y clasificar lo que bajo

   La imagen sigue mandando visualmente; la barra vive encima, en el
   pie. Al terminar se va con el fundido de siempre y el nodo se
   devuelve a la RAM (una foto 1920x1080 abierta ocupa ~8 MB en la TV).
   ============================================================ */
(function (App) {
    'use strict';

    var log = App.Logger.get('Splash');

    /* Lo que vale cada etapa dentro del 100 %. La bajada de canales es
       con diferencia lo mas pesado, asi que lleva la banda mas ancha:
       ahi es donde la barra se mueve de verdad. */
    /* Etiquetas de marca: el usuario ve progreso, no el pipeline interno.
       El detalle de bytes (MB) sigue en `detail` durante la bajada. */
    var STAGES = [
        { id: 'entorno', peso: 6,  label: 'Marea' },
        { id: 'cuentas', peso: 6,  label: 'Tu cuenta' },
        { id: 'canales', peso: 78, label: 'Tu biblioteca' },
        { id: 'indice',  peso: 10, label: 'Casi listo' }
    ];

    var FLOOR_CAP_MS = 3000;   /* la imagen no secuestra la app: piso tope */
    var ERROR_HOLD_MS = 1800;  /* tiempo para leer el motivo del fallo */
    var WATCHDOG_MS = 60000;   /* via de escape si algo se queda colgado */
    var FADE_MS = 500;         /* debe cuadrar con .splash (transition) */

    var root = null, img = null, fillEl = null, pctEl = null, stepEl = null;
    var stageIdx = 0;
    var sub = 0;               /* 0..1 dentro de la etapa actual */
    var detail = '';
    var shown = 0;             /* el numero que se ve: solo sube */
    var t0 = 0;                /* cuando empezo a verse */
    var floorMs = 900;         /* minimo que permanece la imagen */
    var hideTimer = null;
    var watchTimer = null;
    var dead = false;          /* ya quitada del DOM */
    /* "Entregada": la apertura ya no interfiere. Se pone al pedir su propia
       salida (termino el arranque o el usuario pidio pasar), para que las
       teclas lleguen a la app MIENTRAS se funde la imagen. Si no, habria
       medio segundo de pantalla sorda justo despues de estar lista. */
    var handoff = false;

    function pesoTotal() {
        var t = 0;
        for (var i = 0; i < STAGES.length; i++) { t += STAGES[i].peso; }
        return t;
    }

    function baseDe(i) {
        var b = 0;
        for (var k = 0; k < i; k++) { b += STAGES[k].peso; }
        return b;
    }

    /** 0..100 de lo que se lleva hecho */
    function objetivo() {
        var s = STAGES[stageIdx];
        if (!s) { return 100; }
        return Math.round((baseDe(stageIdx) + s.peso * sub) / pesoTotal() * 100);
    }

    function texto() {
        var s = STAGES[stageIdx];
        var lab = (s && s.label) || '';
        return detail ? (lab + '  ·  ' + detail) : lab;
    }

    function paint() {
        if (!root || dead) { return; }
        var o = objetivo();
        /* Un porcentaje que baja se lee como averia: solo crece. */
        if (o > shown) { shown = o; }
        if (fillEl) {
            fillEl.style.transform = 'scaleX(' + (shown / 100) + ')';
        }
        if (pctEl) { pctEl.textContent = shown + '%'; }
        if (stepEl) { stepEl.textContent = texto(); }
    }

    function mb(n) {
        if (!n || n < 0) { return '0 MB'; }
        return (n / 1048576).toFixed(1) + ' MB';
    }

    function clearTimers() {
        if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
        if (watchTimer) { clearTimeout(watchTimer); watchTimer = null; }
    }

    function remove() {
        if (root && root.parentNode) { root.parentNode.removeChild(root); }
        dead = true;
    }

    function doHide(immediate) {
        if (!root || dead) { return; }
        handoff = true;
        clearTimers();
        /* El piso existe para que el logo no parpadee en una maquina
           rapida; con la barra en marcha el usuario ya ve que entro. */
        var esperar = immediate ? 0 : Math.max(0, floorMs - (Date.now() - t0));
        hideTimer = setTimeout(function () {
            hideTimer = null;
            if (dead) { return; }
            root.classList.add('is-hiding');
            setTimeout(remove, FADE_MS);
        }, esperar);
    }

    var S = {
        /**
         * Toma el DOM del splash (viene puesto en index.html, para que se
         * pinte con la primera cuadro, antes de cualquier script).
         * @param {object} [opts] {seconds: piso de permanencia en segundos}
         */
        init: function (opts) {
            root = document.getElementById('splash');
            dead = false;
            handoff = false;
            stageIdx = 0;
            sub = 0;
            detail = '';
            shown = 0;
            /* Sin pantalla (la desactivo el usuario, o la quitó otra pantalla)
               el estado se limpia igual: los demas llamados quedan inocuos. */
            if (!root) { clearTimers(); return false; }
            img = document.getElementById('splash-img');
            fillEl = document.getElementById('splash-fill');
            pctEl = document.getElementById('splash-pct');
            stepEl = document.getElementById('splash-step');

            /* Versión en pantalla: confirma el build instalado (Tizen/Android/Web). */
            var verEl = document.getElementById('splash-ver');
            if (verEl) {
                var ver = App.VERSION ? String(App.VERSION) : '';
                var plat = (App.Android && App.Android.available()) ? 'Android'
                    : (typeof window.tizen !== 'undefined' ? 'Tizen' : 'Web');
                verEl.textContent = ver
                    ? ('v' + ver + (App.BUILD ? (' · ' + App.BUILD) : '') + ' · ' + plat)
                    : verEl.textContent;
            }

            var secs = (opts && typeof opts.seconds === 'number') ? opts.seconds : 2;
            floorMs = secs <= 0 ? 0 : Math.min(secs, FLOOR_CAP_MS / 1000) * 1000;

            /* La foto puede faltar o estar rota: la informacion del arranque
               importa mas que la foto, asi que se quita la foto y la barra
               sigue su sitio sobre el negro. */
            if (img) {
                img.onerror = function () {
                    log.warn('no se pudo cargar la imagen de apertura: assets/splash.jpg');
                    img.style.display = 'none';
                };
            }

            t0 = Date.now();
            paint();

            /* Via de escape: si una etapa se queda colgada (servidor que no
               responde y temporizador que no se dispara), la pantalla de
               apertura no puede ser un callejon sin salida. */
            clearTimers();
            watchTimer = setTimeout(function () {
                watchTimer = null;
                if (!dead) {
                    log.warn('arranque sin senas de vida tras ' + WATCHDOG_MS + ' ms: se levanta la apertura');
                    doHide(false);
                }
            }, WATCHDOG_MS);
            return true;
        },

        /**
         * @param {string} id etapa (entorno|cuentas|canales|indice)
         * @param {string} [info] detalle bajo la barra
         * Rellevar la misma etapa no pisa el progreso que llevaba: la bajada
         * de canales llama una vez por bloque recibido.
         */
        stage: function (id, info) {
            for (var i = 0; i < STAGES.length; i++) {
                if (STAGES[i].id === id) {
                    if (i < stageIdx) { return; }   /* etapa atras: no se retrocede */
                    if (i > stageIdx) { stageIdx = i; sub = 0; }
                    if (info !== undefined) { detail = info || ''; }
                    paint();
                    return;
                }
            }
            log.warn('etapa de arranque desconocida:', id);
        },

        /**
         * Progreso DENTRO de la etapa actual.
         * @param {number} f 0..1
         * @param {string} [info] detalle que se ve bajo la barra
         */
        set: function (f, info) {
            if (typeof f !== 'number' || isNaN(f)) { return; }
            sub = f < 0 ? 0 : (f > 1 ? 1 : f);
            if (info !== undefined) { detail = info; }
            paint();
        },

        /**
         * Progreso de una bajada, medido en bytes.
         * Sin Content-Length (servidor que envia a trozos o con gzip) no hay
         * total: la barra avanza acercandose al final sin prometerlo, para
         * que se vea movimiento sin prometer un 100 % falso.
         */
        bytes: function (loaded, total) {
            if (total > 0) {
                this.set(Math.min(0.995, loaded / total), mb(loaded) + ' de ' + mb(total));
            } else {
                var f = 1 - Math.exp(-loaded / 900000);
                this.set(f * 0.97, mb(loaded));
            }
        },

        /** Etapa terminada: pasa a la siguiente */
        advance: function () {
            sub = 1;
            paint();
            if (stageIdx < STAGES.length - 1) {
                stageIdx++;
                sub = 0;
                detail = '';
                paint();
            }
        },

        /** Todo listo: 100 % y fuera (respetando el piso) */
        done: function () {
            stageIdx = STAGES.length - 1;
            sub = 1;
            detail = '';
            paint();
            doHide(false);
        },

        /**
         * El arranque no va a terminar bien: se dice por que y se quita la
         * pantalla (el modal de la app es el que ofrece las salidas).
         */
        fail: function (msg) {
            if (!root || dead) { return; }
            clearTimers();
            root.classList.add('is-error');
            if (stepEl) { stepEl.textContent = msg || 'No se pudo completar el arranque'; }
            if (pctEl) { pctEl.textContent = shown + '%'; }
            log.warn('arranque detenido:', msg);
            hideTimer = setTimeout(function () {
                hideTimer = null;
                root.classList.remove('is-error');
                doHide(true);
            }, ERROR_HOLD_MS);
        },

        /**
         * Cualquier tecla: el usuario quiere entrar ya. El piso de
         * permanencia existe para que la imagen no parpadee sola, no para
         * retener a quien pidio pasar; por eso aqui se va sin esperar.
         */
        onKey: function () {
            if (!root || dead) { return; }
            if (shown < 100) { shown = 100; }
            paint();
            doHide(true);
        },

        hide: function (immediate) { doHide(immediate); },
        /** @returns {boolean} sigue tapando el arranque (intercepta teclas) */
        visible: function () { return !!root && !dead && !handoff; },

        /* ----- para los tests ----- */
        percent: function () { return shown; },
        label: function () { return stepEl ? stepEl.textContent : ''; },
        floorMs: function () { return floorMs; }
    };

    App.Splash = S;
    App.Splash._stages = STAGES;
    App.Splash._mb = mb;
})(window.App = window.App || {});
